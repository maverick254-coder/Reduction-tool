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

# Ensure YOLO config directory exists and is writable
yolo_config_dir = os.environ.get('YOLO_CONFIG_DIR', '/tmp/Ultralytics')
os.makedirs(yolo_config_dir, exist_ok=True)
# Try to make it writable (may fail on some systems, but that's okay)
try:
    os.chmod(yolo_config_dir, 0o777)
except (OSError, PermissionError):
    pass  # Ignore if we can't change permissions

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

# Job tracking for async detection
JOB_STORE = {}  # job_id -> {status, result, progress, settings, error}

def create_job(asset_id: str, settings: dict):
    job_id = str(uuid.uuid4())
    JOB_STORE[job_id] = {
        'status': 'pending',
        'asset_id': asset_id,
        'settings': settings,
        'progress': {'current': 0, 'total': 0},
        'result': None,
        'error': None
    }
    return job_id

def update_job_progress(job_id: str, current: int, total: int):
    if job_id in JOB_STORE:
        JOB_STORE[job_id]['progress'] = {'current': current, 'total': total}

def complete_job(job_id: str, result: dict):
    if job_id in JOB_STORE:
        JOB_STORE[job_id]['status'] = 'done'
        JOB_STORE[job_id]['result'] = result

def fail_job(job_id: str, error: str):
    if job_id in JOB_STORE:
        JOB_STORE[job_id]['status'] = 'error'
        JOB_STORE[job_id]['error'] = error

def run_detection_worker(job_id: str, asset_path: str, req_dict: dict):
    """Background worker for detection - runs in thread pool"""
    try:
        JOB_STORE[job_id]['status'] = 'processing'
        
        # Reconstruct request object
        model_name = req_dict.get('model_name', 'yolov8n.pt')
        classes = req_dict.get('classes')
        conf_threshold = req_dict.get('conf_threshold', 0.25)
        sample_rate = req_dict.get('sample_rate', 1)
        processing_resolution = req_dict.get('processing_resolution', 640)
        asset_id = req_dict.get('asset_id')
        
        # Load model
        model = get_model(model_name)
        if not model:
            fail_job(job_id, 'YOLO not installed')
            return
        
        ext = os.path.splitext(asset_path)[1].lower()
        
        if ext in ['.mp4', '.webm', '.mov', '.avi']:
            # Video detection logic (extracted from original detect function)
            result = process_video_detection(
                job_id, asset_path, model, asset_id,
                classes, conf_threshold, sample_rate, processing_resolution
            )
        else:
            # Image detection logic
            result = process_image_detection(
                asset_path, model, asset_id,
                classes, conf_threshold
            )
        
        complete_job(job_id, result)
        
    except Exception as e:
        import traceback
        error_msg = f"{str(e)}\n{traceback.format_exc()}"
        fail_job(job_id, error_msg)

def process_video_detection(job_id, found, model, asset_id, classes, conf_threshold, sample_rate, processing_resolution):
    """Process video detection with progress updates"""
    # Get video metadata
    cap = cv2.VideoCapture(found)
    fps = cap.get(cv2.CAP_PROP_FPS)
    orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    cap.release()
    
    # Map classes
    target_classes = [0]
    if classes:
        target_classes = []
        for c in classes:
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
    
    # Run tracking
    try:
        results = model.track(
            source=found, 
            stream=True, 
            persist=True, 
            classes=target_classes, 
            tracker="bytetrack.yaml", 
            conf=conf_threshold,
            imgsz=processing_resolution,
            vid_stride=sample_rate,
            verbose=False
        )
    except Exception as e:
        return {'asset_id': asset_id, 'type': 'video', 'frames': [], 'tracks': [], 'error': str(e)}
    
    video_detections = []
    unique_tracks = set()
    raw_frames_map = {}
    curr_frame = 0
    
    for r in results:
        actual_f_idx = curr_frame * sample_rate
        
        # Update progress
        update_job_progress(job_id, actual_f_idx, total_frames)
        
        frame_dets = []
        if r.boxes and r.boxes.id is not None:
            boxes = r.boxes.xyxy.cpu().numpy()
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
    
    # Build final frames list
    for f_idx in sorted(raw_frames_map.keys()):
        video_detections.append({
            'frame_idx': f_idx,
            'detections': raw_frames_map[f_idx]
        })
    
    # Save tracks to file
    tracks_file = found + '.tracks.json'
    # Ensure tracks are integers for JSON serialization
    tracks_list = [int(t) for t in unique_tracks]
    with open(tracks_file, 'w') as tf:
        json.dump({'frames': video_detections, 'tracks': tracks_list}, tf)
    
    # Ensure tracks are integers
    tracks_list = [int(t) for t in unique_tracks]
    
    return {
        'asset_id': asset_id,
        'type': 'video',
        'fps': fps,
        'width': orig_w,
        'height': orig_h,
        'total_frames': total_frames,
        'frames': video_detections,
        'tracks': tracks_list
    }

def process_image_detection(found, model, asset_id, classes, conf_threshold):
    """Process image detection"""
    detections = []
    
    # Map classes
    target_classes = [0]
    if classes:
        target_classes = []
        for c in classes:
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

    results = model(found, classes=target_classes, conf=conf_threshold) 
    for r in results:
        boxes = r.boxes
        for box in boxes:
            b = box.xyxy[0].tolist()
            detections.append({
                'x1': b[0], 'y1': b[1], 'x2': b[2], 'y2': b[3],
                'conf': float(box.conf[0]),
                'class': int(box.cls[0])
            })

    return {'asset_id': asset_id, 'type': 'image', 'detections': detections}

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

@app.get('/status/{job_id}')
async def get_status(job_id: str):
    try:
        if job_id not in JOB_STORE:
            raise HTTPException(status_code=404, detail='Job not found')
        
        job = JOB_STORE[job_id]
        
        # Safely get job data with defaults
        status = job.get('status', 'unknown')
        progress = job.get('progress', {'current': 0, 'total': 0})
        error = job.get('error')
        result = job.get('result')
        
        # For large results (like video detections), only include summary until job is done
        # This prevents huge JSON responses during polling
        result_data = None
        if result and status == 'done':
            # Only return full result when job is complete
            if isinstance(result, dict) and result.get('type') == 'video':
                # For video, return the complete result with all tracks and frames
                # This ensures tracks are always included when available
                tracks = result.get('tracks', [])
                frames = result.get('frames', [])
                # Ensure tracks and frames are lists
                if not isinstance(tracks, list):
                    tracks = []
                if not isinstance(frames, list):
                    frames = []
                    
                result_data = {
                    'type': result.get('type'),
                    'asset_id': result.get('asset_id'),
                    'fps': result.get('fps'),
                    'width': result.get('width'),
                    'height': result.get('height'),
                    'total_frames': result.get('total_frames'),
                    'tracks': tracks,
                    'frames': frames,
                    'frames_count': len(frames)
                }
                # Debug logging
                print(f"Status endpoint returning video result: tracks={len(tracks)}, frames={len(frames)}")
            else:
                result_data = result
        elif result and status != 'done':
            # For in-progress jobs, just indicate result exists but don't send it
            result_data = {'ready': False}
        
        response = {
            'job_id': job_id,
            'status': status,
            'progress': progress,
            'settings': job.get('settings', {}),
            'result': result_data,
            'error': error
        }
        
        return response
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        error_trace = traceback.format_exc()
        print(f"Error in get_status for job {job_id}: {str(e)}")
        print(error_trace)
        # Return a safe error response instead of crashing
        return {
            'job_id': job_id,
            'status': 'error',
            'progress': {'current': 0, 'total': 0},
            'settings': {},
            'result': None,
            'error': f'Error retrieving status: {str(e)}'
        }

@app.post('/detect')
async def detect(req: DetectRequest, background_tasks: BackgroundTasks):
    # Validate asset exists
    found = None
    for fname in os.listdir(STORAGE_DIR):
        if fname.startswith(req.asset_id):
            found = os.path.join(STORAGE_DIR, fname)
            break
    
    if not found:
        raise HTTPException(status_code=404, detail='Asset not found')
    
    # Create job
    settings = {
        'model_name': req.model_name,
        'classes': req.classes,
        'conf_threshold': req.conf_threshold,
        'sample_rate': req.sample_rate,
        'processing_resolution': req.processing_resolution,
        'asset_id': req.asset_id
    }
    
    job_id = create_job(req.asset_id, settings)
    
    # Schedule background task
    background_tasks.add_task(run_detection_worker, job_id, found, settings)
    
    # Return immediately with job_id
    return {
        'job_id': job_id,
        'status': 'pending',
        'message': 'Detection started. Poll /status/{job_id} for progress.'
    }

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
             tid = det.get('track_id')
             if tid is None:
                 continue
             # Handle both string and int keys from frontend
             tid_int = int(tid) if isinstance(tid, (str, float)) else tid
             if tid_int in req.track_styles:
                 style = req.track_styles[tid_int]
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
    
    try:
        result = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300)
        if result.returncode != 0:
            # If ffmpeg fails, just use the video without audio
            print(f"FFmpeg audio merge failed: {result.stderr.decode()}, using video without audio")
            shutil.copy2(temp_out_path, final_out_path)
    except subprocess.TimeoutExpired:
        print("FFmpeg timed out, using video without audio")
        shutil.copy2(temp_out_path, final_out_path)
    except FileNotFoundError:
        print("FFmpeg not found, using video without audio")
        shutil.copy2(temp_out_path, final_out_path)
    except Exception as e:
        print(f"FFmpeg error: {str(e)}, using video without audio")
        shutil.copy2(temp_out_path, final_out_path)
    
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

# Catch-all for React Router - MUST be last route so API routes are matched first
if fe_dir:
    @app.get("/{full_path:path}")
    async def serve_react(full_path: str):
        # Explicitly exclude API routes - these should never reach here
        api_paths = ['upload', 'detect', 'export_image', 'redact_video', 'download', 'status', 'docs', 'openapi.json', 'api']
        if any(full_path.startswith(api_path) for api_path in api_paths):
            raise HTTPException(status_code=404, detail='API route not found')
        
        # Check if file exists in root of build (e.g. favicon.ico)
        requested_file = os.path.join(fe_dir, full_path)
        if os.path.exists(requested_file) and os.path.isfile(requested_file):
            return FileResponse(requested_file)
            
        # Default to index.html for client-side routing
        return FileResponse(os.path.join(fe_dir, "index.html"))
