import os
import shutil
import uuid
from typing import List, Optional
import json
import asyncio

from fastapi import FastAPI, File, UploadFile, HTTPException, BackgroundTasks
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from PIL import Image, ImageFilter, ImageDraw
import cv2
import numpy as np
import subprocess
import shlex
from collections import defaultdict


# Try importing YOLO, fallback if not installed yet (waiting for pip)
try:
    from ultralytics import YOLO
    has_yolo = True
except ImportError:
    has_yolo = False
    print("YOLO not installed")

# Robust storage path logic
# If running in Docker (often implied by existance of /app/storage), use that.
# Otherwise use local relative path.
if os.path.exists('/app/storage'):
    STORAGE_DIR = '/app/storage'
else:
    STORAGE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'storage'))

os.makedirs(STORAGE_DIR, exist_ok=True)

app = FastAPI(title="RedactStudio API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve Storage
app.mount("/download", StaticFiles(directory=STORAGE_DIR), name="storage")

# Serve Frontend (Production)
# We assume the frontend is built into ../frontend/build
FRONTEND_BUILD_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "frontend", "build")
# Adjust path logic depending on where main.py is relative to root.
# In Docker, we might copy them to /app/static. Let's make it robust.
# Try generic paths:
POSSIBLE_FE_PATHS = [
    os.path.join(os.getcwd(), "frontend", "build"),
    os.path.join(os.getcwd(), "static"),
    "../frontend/build"
]

fe_dir = None
for p in POSSIBLE_FE_PATHS:
    if os.path.isdir(p):
        fe_dir = p
        break

if fe_dir:
    app.mount("/static", StaticFiles(directory=os.path.join(fe_dir, "static")), name="static")

    # Catch-all for React Router
    @app.get("/{full_path:path}")
    async def serve_react(full_path: str):
        # Allow API calls to pass through
        if full_path.startswith("api/") or full_path.startswith("download") or full_path.startswith("docs") or full_path.startswith("openapi.json"):
             return # Let FastAPI handle docs
        
        # Check if file exists in root of build (e.g. favicon.ico)
        requested_file = os.path.join(fe_dir, full_path)
        if os.path.exists(requested_file) and os.path.isfile(requested_file):
            return FileResponse(requested_file)
            
        # Default to index.html for client-side routing
        return FileResponse(os.path.join(fe_dir, "index.html"))
else:
    print("Warning: Frontend build directory not found. Running API only mode.")

MODEL_CACHE = {}

def get_model(model_name="yolov8n.pt"):
    if not has_yolo:
        return None
    
    # Map friendly names to filenames if needed, or allow direct pass
    valid_models = ["yolov8n.pt", "yolov8s.pt", "yolov8m.pt"]
    if model_name not in valid_models:
        model_name = "yolov8n.pt" # Fallback
        
    if model_name not in MODEL_CACHE:
        print(f"Loading model {model_name}...")
        MODEL_CACHE[model_name] = YOLO(model_name)
        
    return MODEL_CACHE[model_name]

class DetectRequest(BaseModel):
    asset_id: str
    classes: Optional[List[str]] = None # e.g. ["person", "car"] or indices
    model_name: str = "yolov8n.pt"
    conf_threshold: float = 0.25
    sample_rate: int = 1  # 1 = every frame, 2 = every 2nd frame...
    processing_resolution: int = 640 # Resize large videos to this width for inference (maintain aspect)

class RedactVideoRequest(BaseModel):
    asset_id: str
    track_styles: dict[int, str]  # track_id -> style ('blur', 'pixelate', 'black', 'box')
    # Optional: manual keyframes or segments

class ExportImageRequest(BaseModel):
    asset_id: str
    redactions: List[dict] = []
    keep_format: bool = True

@app.post('/upload')
async def upload(file: UploadFile = File(...)):
    ext = os.path.splitext(file.filename)[1]
    #if ext.lower() not in ['.jpg', '.jpeg', '.png', '.mp4', '.webm', '.mov']:
    #    raise HTTPException(status_code=400, detail='Unsupported file type')
    asset_id = str(uuid.uuid4())
    dest = os.path.join(STORAGE_DIR, asset_id + ext)
    with open(dest, 'wb') as f:
        shutil.copyfileobj(file.file, f)
    return {'asset_id': asset_id, 'filename': os.path.basename(dest)}

@app.post('/detect')
async def detect(req: DetectRequest):
    model = get_model()
    if not model:
        return {'asset_id': req.asset_id, 'detections': [], 'note': 'YOLO not installed'}

    found = None
    for fname in os.listdir(STORAGE_DIR):
        if fname.startswith(req.asset_id):
            found = os.path.join(STORAGE_DIR, fname)
            break
    if not found:
        raise HTTPException(status_code=404, detail='Asset not found')
    
    # Check if video or image
    ext = os.path.splitext(found)[1].lower()
    detections = []
    
    if ext in ['.mp4', '.webm', '.mov', '.avi']:
        # Video Tracking
        print(f"Starting video tracking on {found} with {req.model_name}, step={req.sample_rate}, conf={req.conf_threshold}")
        
        # Get video metadata first
        cap = cv2.VideoCapture(found)
        fps = cap.get(cv2.CAP_PROP_FPS)
        orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        cap.release()
        
        # Map class names to IDs if provided
        # YOLO COCO: 0=person, 1=bicycle, 2=car, ... 
        # For MVP we support 'person' (0) and 'all'. If user sends list of names, we map.
        target_classes = [0] # default person
        if req.classes:
            target_classes = []
            # Improved mapping based on user groups
            # COCO: 0=person
            # Vehicles: 1=bicycle, 2=car, 3=motorcycle, 4=airplane, 5=bus, 6=train, 7=truck, 8=boat
            # Screens: 62=tv, 63=laptop, 67=cell phone
            
            for c in req.classes:
                cl = c.lower()
                if cl in ['people', 'person', 'face', 'head']: 
                    target_classes.append(0)
                elif cl in ['vehicles', 'vehicle', 'car', 'license plate']:
                    target_classes.extend([1, 2, 3, 5, 7])
                elif cl in ['screens', 'screen', 'monitor']:
                    target_classes.extend([62, 63, 67])
                elif c.isdigit():
                    target_classes.append(int(c))
            
            target_classes = list(set(target_classes)) # unique
        
        if not target_classes: target_classes = [0]

        if not target_classes: target_classes = [0]

        # Run Tracking
        # To optimize speed: imgsz=req.processing_resolution, vid_stride=req.sample_rate
        # Ultralytics supports vid_stride natively!
        
        # Note: If we use vid_stride, we get fewer result frames. We must interpolate for the UI and Redaction.
        try:
            results = model.track(
                source=found, 
                stream=True, 
                persist=True, 
                classes=target_classes, 
                tracker="bytetrack.yaml", 
                conf=req.conf_threshold,
                imgsz=req.processing_resolution,
                vid_stride=req.sample_rate,
                verbose=False
            )
        except Exception as e:
            print(f"Tracking error: {e}")
            # Fallback to standard detect if track fails?
            return {'asset_id': req.asset_id, 'type': 'video', 'frames': [], 'tracks': [], 'error': str(e)}
        
        video_detections = [] 
        unique_tracks = set()
        
        raw_frames_map = {} # frame_idx -> [detections]

        # Iterate results
        # When using vid_stride, results are returned for the processed frames.
        # We need to map them back to original frame indices approximately.
        # Ultralytics results usually don't explicitly say "Original Frame Index" clearly in stream?
        # Actually they do match the step.
        
        curr_frame = 0
        for r in results:
            # r.orig_shape is (H, W) or similar
            # If we used vid_stride, the logic on 'curr_frame' might need care if generator skips.
            # But typically stream yields 1 result per processed frame.
            
            # Actual frame index:
            # If stride is N, frames 0, N, 2N...
            actual_f_idx = curr_frame * req.sample_rate 
            
            frame_dets = []
            if r.boxes and r.boxes.id is not None:
                boxes = r.boxes.xyxy.cpu().numpy() # These are in original image scale usually, even if resized for inference
                track_ids = r.boxes.id.cpu().numpy()
                confs = r.boxes.conf.cpu().numpy()
                clss = r.boxes.cls.cpu().numpy()
                
                for box, track_id, conf, cls in zip(boxes, track_ids, confs, clss):
                    unique_tracks.add(int(track_id))
                    d = {
                        'track_id': int(track_id),
                        'x1': float(box[0]), 'y1': float(box[1]), 
                        'x2': float(box[2]), 'y2': float(box[3]),
                        'conf': float(conf),
                        'class': int(cls)
                    }
                    frame_dets.append(d)
            
            raw_frames_map[actual_f_idx] = frame_dets
            curr_frame += 1
            
        # Interpolation Logic
        # We want to fill in the gaps so the frontend has smooth boxes and backend redaction is smooth.
        # Linear interpolation for boxes.
        
        full_frames_list = []
        
        # We iterate 0 to total_frames
        # For each frame i, if we have data, use it.
        # If not, find prev_key < i and next_key > i.
        sorted_keys = sorted(raw_frames_map.keys())
        
        if not sorted_keys:
             return {'asset_id': req.asset_id, 'type': 'video', 'frames': [], 'tracks': []}

        # Helper to find neighbors
        import bisect
        
        for f in range(total_frames):
            if f in raw_frames_map:
                full_frames_list.append({'frame_idx': f, 'detections': raw_frames_map[f]})
            else:
                # Interpolate
                # Find prev and next
                idx = bisect.bisect_left(sorted_keys, f)
                # sorted_keys[idx] is >= f
                
                prev_f = sorted_keys[idx-1] if idx > 0 else None
                next_f = sorted_keys[idx] if idx < len(sorted_keys) else None
                
                interp_dets = []
                
                if prev_f is not None and next_f is not None:
                    # We can interpolate overlapping tracks
                    prev_dets = {d['track_id']: d for d in raw_frames_map[prev_f]}
                    next_dets = {d['track_id']: d for d in raw_frames_map[next_f]}
                    
                    # Calculate ratio
                    ratio = (f - prev_f) / (next_f - prev_f)
                    
                    for tid, pd in prev_dets.items():
                        if tid in next_dets:
                            nd = next_dets[tid]
                            # Lerp
                            x1 = pd['x1'] + (nd['x1'] - pd['x1']) * ratio
                            y1 = pd['y1'] + (nd['y1'] - pd['y1']) * ratio
                            x2 = pd['x2'] + (nd['x2'] - pd['x2']) * ratio
                            y2 = pd['y2'] + (nd['y2'] - pd['y2']) * ratio
                            
                            interp_dets.append({
                                'track_id': tid,
                                'x1': x1, 'y1': y1, 'x2': x2, 'y2': y2,
                                'conf': pd['conf'], # legacy
                                'class': pd['class']
                            })
                
                # If we are at the tail or head, we might just carry over (nearest neighbor) or leave empty?
                # Simple approach: Nearest Neighbor if one side missing (or just copy)
                elif prev_f is not None:
                     interp_dets = raw_frames_map[prev_f] # Hold last known position
                elif next_f is not None:
                     interp_dets = raw_frames_map[next_f] # Hold first known position
                     
                full_frames_list.append({'frame_idx': f, 'detections': interp_dets})
        
        # Save tracks to Cache
        cache_path = found + '.tracks.json'
        with open(cache_path, 'w') as f:
            json.dump({
                'frames': full_frames_list,
                'tracks': list(unique_tracks),
                'fps': fps,
                'total_frames': total_frames,
                'width': orig_w,
                'height': orig_h
            }, f)
            
        return {
            'asset_id': req.asset_id, 
            'type': 'video',
            'frames': full_frames_list,
            'tracks': list(unique_tracks),
            'total_frames': total_frames,
            'fps': fps
        }

    else:
        # Image Detection
        # Use same target classes
        target_classes = [0]
        if req.classes:
            target_classes = []
            for c in req.classes:
                cl = c.lower()
                if cl in ['people', 'person', 'face', 'head']: 
                    target_classes.append(0)
                elif cl in ['vehicles', 'vehicle', 'car', 'license plate']:
                    target_classes.extend([1, 2, 3, 5, 7])
                elif cl in ['screens', 'screen', 'monitor']:
                    target_classes.extend([62, 63, 67])
                elif c.isdigit():
                    target_classes.append(int(c))
            target_classes = list(set(target_classes))
        
        if not target_classes: target_classes = [0]

        results = model(found, classes=target_classes, conf=req.conf_threshold) 
        for r in results:
            boxes = r.boxes
            for box in boxes:
                b = box.xyxy[0].tolist()
                detections.append({
                    'x1': b[0], 'y1': b[1], 'x2': b[2], 'y2': b[3],
                    'conf': float(box.conf[0]),
                    'class': int(box.cls[0])
                })

        return {'asset_id': req.asset_id, 'type': 'image', 'detections': detections}

@app.post('/export_image')
async def export_image(req: ExportImageRequest):
    found = None
    for fname in os.listdir(STORAGE_DIR):
        if fname.startswith(req.asset_id) and '_redacted' not in fname:
            found = os.path.join(STORAGE_DIR, fname)
            break
            
    if not found:
        raise HTTPException(status_code=404, detail='Asset not found')
        
    img = Image.open(found).convert('RGB')
    out = img.copy()
    draw = ImageDraw.Draw(out)
    
    for r in req.redactions:
        t = r.get('type', 'box')
        x1, y1, x2, y2 = float(r.get('x1',0)), float(r.get('y1',0)), float(r.get('x2',0)), float(r.get('y2',0))
        # Ensure coords are within bounds
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(img.width, x2), min(img.height, y2)
        
        if x2 <= x1 or y2 <= y1: continue

        if t == 'box':
            draw.rectangle([x1,y1,x2,y2], fill='black')
        elif t == 'blur':
            region = out.crop((x1,y1,x2,y2))
            blurred = region.filter(ImageFilter.GaussianBlur(radius=15))
            out.paste(blurred, (int(x1), int(y1)))
        elif t == 'pixelate':
            region = out.crop((x1,y1,x2,y2))
            w, h = region.size
            if w > 0 and h > 0:
                small = region.resize((max(1, w//15), max(1, h//15)), Image.NEAREST)
                pixel = small.resize((w, h), Image.NEAREST)
                out.paste(pixel, (int(x1), int(y1)))
        elif t == 'ellipse':
             # PIL doesn't support elliptical blur/pixelate easily, just black ellipse
             draw.ellipse([x1,y1,x2,y2], fill='black')
             
             
    out_name = f"{req.asset_id}_redacted.jpg"
    out_path = os.path.join(STORAGE_DIR, out_name)
    out.save(out_path)
    
    return {'asset_id': req.asset_id, 'url': f'/download/{out_name}'}

@app.post('/redact_video')
async def redact_video(req: RedactVideoRequest):
    # Locate file
    found = None
    for fname in os.listdir(STORAGE_DIR):
        if fname.startswith(req.asset_id) and not '_redacted' in fname and not fname.endswith('.json'):
            found = os.path.join(STORAGE_DIR, fname)
            break
    
    if not found:
        raise HTTPException(status_code=404, detail='Asset not found')
        
    # We need to re-run tracking OR rely on frontend sending back the exact frame-by-frame boxes.
    # The prompt says: "backend rendering: For each frame: read frame... for each selected bbox apply..."
    # If we rely on re-running, it might differ slighty or be slow.
    # Ideally, we should have saved the tracks from the 'detect' step.
    # Let's re-run tracking for simplicity in this "stateless" approach, 
    # OR we can cache the detection result in a JSON file side-by-side. 
    # Let's assume we re-run OR simpler: the frontend sends the redaction config (track_id -> style).
    # We run the tracker again frame by frame, and if track_id matches, we redact. This ensures consistency if model determination is deterministic enough.
    # Better yet, let's allow 'detect' to save the tracks to a json file, and we read that here if available.
    
    # Check for cached tracks
    tracks_file = found + '.tracks.json'
    cached_frames = None # frame_idx -> [detections]
    
    if os.path.exists(tracks_file):
        with open(tracks_file, 'r') as f:
            data = json.load(f)
            cached_frames = { d['frame_idx']: d['detections'] for d in data.get('frames', []) }
    
    if not cached_frames:
         raise HTTPException(status_code=400, detail="No tracking data found. Please run detection first.")
    
    cap = cv2.VideoCapture(found)
    fps = cap.get(cv2.CAP_PROP_FPS)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    
    # Output setup
    temp_out_name = f"temp_{req.asset_id}.mp4"
    temp_out_path = os.path.join(STORAGE_DIR, temp_out_name)
    fourcc = cv2.VideoWriter_fourcc(*'mp4v')
    out = cv2.VideoWriter(temp_out_path, fourcc, fps, (width, height))
    
    frame_idx = 0
    
    while True:
        ret, frame = cap.read()
        if not ret:
            break
            
        # Get detections for this frame from cache
        detections = cached_frames.get(frame_idx, [])
             
        for det in detections:
             tid = det['track_id']
             if tid in req.track_styles:
                 style = req.track_styles[tid]
                 x1, y1, x2, y2 = int(det['x1']), int(det['y1']), int(det['x2']), int(det['y2'])
                 
                 # Clamp
                 x1, y1 = max(0, x1), max(0, y1)
                 x2, y2 = min(width, x2), min(height, y2)
                 
                 if style == 'box':
                     cv2.rectangle(frame, (x1, y1), (x2, y2), (0, 0, 0), -1)
                 elif style == 'blur':
                     roi = frame[y1:y2, x1:x2]
                     if roi.size > 0:
                         roi = cv2.GaussianBlur(roi, (51, 51), 0)
                         frame[y1:y2, x1:x2] = roi
                 elif style == 'pixelate':
                     roi = frame[y1:y2, x1:x2]
                     if roi.size > 0:
                         h_roi, w_roi = roi.shape[:2]
                         small = cv2.resize(roi, (max(1, w_roi//10), max(1, h_roi//10)), interpolation=cv2.INTER_NEAREST)
                         pixelated = cv2.resize(small, (w_roi, h_roi), interpolation=cv2.INTER_NEAREST)
                         frame[y1:y2, x1:x2] = pixelated
                             
        out.write(frame)
        frame_idx += 1
        
    cap.release()
    out.release()
    
    # Now merge audio using ffmpeg
    final_out_name = req.asset_id + '_redacted.mp4'
    final_out_path = os.path.join(STORAGE_DIR, final_out_name)
    
    # Use ffmpeg to copy audio from original 'found' and video from 'temp_out_path'
    # command: ffmpeg -i temp_video -i original_video -c:v copy -c:a aac -map 0:v:0 -map 1:a:0 output.mp4
    # Note: original might not have audio.
    
    # Check if original has audio? simpler to just try map.
    
    cmd = [
        'ffmpeg', '-y',
        '-i', temp_out_path,
        '-i', found,
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-map', '0:v:0',
        '-map', '1:a:0?', # ? means optional if stream doesn't exist
        '-shortest',
        final_out_path
    ]
    
    subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    
    # Cleanup temp
    if os.path.exists(temp_out_path):
        os.remove(temp_out_path)
        
    return {'asset_id': req.asset_id, 'url': f'/download/{final_out_name}'}

@app.get('/download/{filename}')
async def download(filename: str):
    p = os.path.join(STORAGE_DIR, filename)
    if not os.path.exists(p):
        raise HTTPException(status_code=404, detail='File not found')
    return FileResponse(p, media_type='application/octet-stream', filename=filename)
