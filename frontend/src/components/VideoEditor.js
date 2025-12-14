import React, { useRef, useState, useEffect } from 'react';
import { Play, Pause, Scissors, Download, Eye, EyeOff } from 'lucide-react';

export default function VideoEditor({ videoUrl, assetId, videoData }) {
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [trackStyles, setTrackStyles] = useState({}); // track_id -> style
    const [isRendering, setIsRendering] = useState(false);
    const [selectedTrackId, setSelectedTrackId] = useState(null);

    // Analyze tracks to find start/end times and BEST frame (largest size) for seeking
    const trackMap = React.useMemo(() => {
        if (!videoData || !videoData.frames || !Array.isArray(videoData.frames)) return {};
        const map = {};

        // Helper to calc area
        const getArea = (d) => (d.x2 - d.x1) * (d.y2 - d.y1);

        videoData.frames.forEach(f => {
            if (!f || !f.detections || !Array.isArray(f.detections)) return;
            f.detections.forEach(d => {
                if (!d || d.track_id === undefined) return;
                const tid = d.track_id;
                const area = getArea(d);

                if (!map[tid]) {
                    map[tid] = {
                        start: f.frame_idx,
                        end: f.frame_idx,
                        bestFrame: f.frame_idx,
                        maxArea: area
                    };
                } else {
                    // Update bounds
                    map[tid].end = f.frame_idx;
                    // Update best frame
                    if (area > map[tid].maxArea) {
                        map[tid].maxArea = area;
                        map[tid].bestFrame = f.frame_idx;
                    }
                }
            });
        });
        return map;
    }, [videoData]);

    // Sync canvas with video
    useEffect(() => {
        let textAnimationId;

        const render = () => {
            const video = videoRef.current;
            const canvas = canvasRef.current;
            if (!video || !canvas || !videoData) {
                textAnimationId = requestAnimationFrame(render);
                return;
            }

            const ctx = canvas.getContext('2d');

            // Match size
            if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
            }

            // Clear
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            // Determine Frame
            const fps = videoData.fps || 30;
            const frameIdx = Math.floor(video.currentTime * fps);

            // Find detections for this frame
            // We optimized backend to return frames list. 
            // We can optimize lookup by converting list to map if needed, but for now linear search or direct index if dense.
            // Backend returns: frames: [ {frame_idx: 0, detections: [...]}, ... ]
            // Assuming sorted.

            // Allow sparse frames:
            const frameData = videoData.frames && Array.isArray(videoData.frames) 
                ? videoData.frames.find(f => f && f.frame_idx === frameIdx)
                : null;

            if (frameData && frameData.detections) {
                frameData.detections.forEach(d => {
                    // Ensure track_id is consistent (convert to string for state key lookup)
                    const trackIdKey = String(d.track_id || '');
                    const style = trackStyles[trackIdKey];

                    const x = d.x1;
                    const y = d.y1;
                    const w = d.x2 - d.x1;
                    const h = d.y2 - d.y1;

                    ctx.save();
                    if (style && style !== 'none') {
                        // Show preview of redaction

                        if (style === 'box') {
                            ctx.fillStyle = 'black';
                            ctx.fillRect(x, y, w, h);
                        } else if (style === 'blur') {
                            ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'; // approximate blur preview
                            ctx.fillRect(x, y, w, h);
                            ctx.filter = 'blur(4px)';
                            // In real app, we'd copy video frame region and blur, but here we are on top
                        } else if (style === 'pixelate') {
                            ctx.fillStyle = 'rgba(100, 100, 100, 0.5)';
                            ctx.fillRect(x, y, w, h);
                            // Simulating pixelate on canvas is hard without access to video pixel data easily efficiently
                        }
                    } else {
                        // Just a bounding box
                        const trackIdNum = typeof d.track_id === 'string' ? parseInt(d.track_id, 10) : d.track_id;
                        const isSelected = selectedTrackId === trackIdNum;
                        ctx.strokeStyle = isSelected ? 'cyan' : '#00ff00';
                        ctx.lineWidth = isSelected ? 4 : 2;
                        if (isSelected) ctx.setLineDash([5, 5]);
                        else ctx.setLineDash([]);

                        ctx.strokeRect(x, y, w, h);
                        ctx.setLineDash([]);

                        // Label
                        ctx.fillStyle = isSelected ? 'cyan' : '#00ff00';
                        ctx.fillRect(x, y - 20, isSelected ? 60 : 40, 20);
                        ctx.fillStyle = 'black';
                        ctx.font = isSelected ? 'bold 12px sans-serif' : '10px sans-serif';
                        ctx.fillText(`ID: ${trackIdNum}`, x + 4, y - 6);
                    }
                    ctx.restore();
                });
            }

            textAnimationId = requestAnimationFrame(render);
        };

        textAnimationId = requestAnimationFrame(render);
        return () => cancelAnimationFrame(textAnimationId);
    }, [videoData, trackStyles, selectedTrackId]);

    const handlePlayPause = () => {
        if (!videoRef.current) return;
        if (videoRef.current.paused) {
            videoRef.current.play();
            setPlaying(true);
        } else {
            videoRef.current.pause();
            setPlaying(false);
        }
    };

    const handleRedactVideo = async () => {
        if (!assetId) return;
        setIsRendering(true);

        // Filter out 'none' styles and convert string keys to integers for backend
        const payload = {};
        for (const [tid, style] of Object.entries(trackStyles)) {
            if (style && style !== 'none') {
                // Convert string track ID to integer for backend
                const trackIdInt = typeof tid === 'string' ? parseInt(tid, 10) : tid;
                if (!isNaN(trackIdInt)) {
                    payload[trackIdInt] = style;
                }
            }
        }

        if (Object.keys(payload).length === 0) {
            alert("No tracks selected for redaction.");
            setIsRendering(false);
            return;
        }

        try {
            const res = await fetch('/redact_video', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    asset_id: assetId,
                    track_styles: payload
                })
            });
            
            if (!res.ok) {
                const errorText = await res.text();
                throw new Error(`Rendering failed: ${res.status} ${res.statusText}. ${errorText}`);
            }
            
            const data = await res.json();
            
            if (!data.url) {
                throw new Error('No download URL returned from server');
            }
            
            // Fetch the file as blob and download
            const fileUrl = data.url.startsWith('http') ? data.url : data.url;
            const fileRes = await fetch(fileUrl);
            if (!fileRes.ok) {
                throw new Error(`Failed to download file: ${fileRes.status} ${fileRes.statusText}`);
            }
            
            const blob = await fileRes.blob();
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = data.url.split('/').pop() || 'redacted.mp4';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.URL.revokeObjectURL(url);
        } catch (e) {
            console.error("Rendering failed", e);
            alert(`Rendering failed: ${e.message || 'Unknown error'}`);
        } finally {
            setIsRendering(false);
        }
    };

    const jumpToTrack = (trackId) => {
        if (!trackMap[trackId] || !videoRef.current) return;

        // Jump to best frame (largest visibility)
        const info = trackMap[trackId];
        const targetFrame = info.bestFrame || info.start;
        const fps = videoData.fps || 30;

        videoRef.current.currentTime = targetFrame / fps;
        setSelectedTrackId(trackId);
        setPlaying(false); // Pause so they can see it
    };

    return (
        <div className="glass-panel" style={{ padding: 20, display: 'flex', gap: 24, flexWrap: 'wrap' }}>

            {/* Video Area */}
            <div style={{ flex: 2, minWidth: 400, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ position: 'relative', background: 'black', borderRadius: 12, overflow: 'hidden', aspectRatio: '16/9' }}>
                    <video
                        ref={videoRef}
                        src={videoUrl}
                        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                        onEnded={() => setPlaying(false)}
                        onTimeUpdate={(e) => setCurrentTime(e.target.currentTime)}
                        onLoadedMetadata={(e) => {
                            e.target.currentTime = 0;
                        }}
                    />
                    <canvas
                        ref={canvasRef}
                        style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
                    />
                </div>

                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <button className="btn-icon" onClick={handlePlayPause}>
                        {playing ? <Pause size={20} /> : <Play size={20} />}
                    </button>
                    <input
                        type="range"
                        min="0"
                        max={videoRef.current ? videoRef.current.duration : 100}
                        value={currentTime}
                        step="0.1"
                        onChange={(e) => {
                            videoRef.current.currentTime = parseFloat(e.target.value);
                            setCurrentTime(parseFloat(e.target.value));
                        }}
                        style={{ flex: 1 }}
                    />
                    <span style={{ fontSize: 12, width: 40 }}>{currentTime.toFixed(1)}s</span>
                </div>
            </div>

            {/* Controls / Timeline */}
            <div style={{ flex: 1, minWidth: 300, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3>Detected Tracks</h3>
                    <div style={{ fontSize: 12, opacity: 0.7 }}>
                        {videoData && videoData.tracks ? `${videoData.tracks.length} tracks found` : 'No detection data'}
                    </div>
                </div>

                <div style={{
                    flex: 1,
                    background: 'rgba(0,0,0,0.2)',
                    borderRadius: 8,
                    padding: 12,
                    overflowY: 'auto',
                    maxHeight: 400,
                    display: 'flex', flexDirection: 'column', gap: 8
                }}>
                    {!videoData && <div style={{ padding: 20, textAlign: 'center', opacity: 0.5 }}>Run Auto-Detect to see tracks</div>}
                    {videoData && (!videoData.tracks || videoData.tracks.length === 0) && (
                        <div style={{ padding: 20, textAlign: 'center', opacity: 0.5 }}>
                            No tracks found. Try adjusting detection settings.
                        </div>
                    )}

                    {videoData && videoData.tracks && videoData.tracks.length > 0 && videoData.tracks.map(trackId => {
                        // Ensure trackId is consistent (convert to number for comparison)
                        const trackIdNum = typeof trackId === 'string' ? parseInt(trackId, 10) : trackId;
                        const trackIdKey = String(trackId); // Use string as key for state
                        return (
                            <div key={trackIdKey} style={{
                                padding: 10, background: 'var(--bg-surface)', borderRadius: 6,
                                display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                            }}>
                                <div
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}
                                    onClick={() => jumpToTrack(trackIdNum)}
                                >
                                    <div style={{
                                        width: 10, height: 10, borderRadius: '50%',
                                        background: selectedTrackId === trackIdNum ? 'cyan' : '#00ff00',
                                        boxShadow: selectedTrackId === trackIdNum ? '0 0 8px cyan' : 'none'
                                    }}></div>
                                    <span style={{ fontWeight: 500, color: selectedTrackId === trackIdNum ? 'cyan' : 'inherit' }}>
                                        Track {trackIdNum}
                                    </span>
                                    <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                                        (Click to view)
                                    </span>
                                </div>

                                <select
                                    value={trackStyles[trackIdKey] || 'none'}
                                    onChange={e => setTrackStyles(s => ({ ...s, [trackIdKey]: e.target.value }))}
                                    style={{
                                        background: 'var(--glass-bg)',
                                        border: '1px solid var(--glass-border)',
                                        padding: '4px 8px',
                                        borderRadius: 4,
                                        color: 'white'
                                    }}
                                >
                                    <option value="none">Ignore</option>
                                    <option value="box">Black Box</option>
                                    <option value="blur">Blur</option>
                                    <option value="pixelate">Pixelate</option>
                                </select>
                            </div>
                        );
                    })}
                </div>

                <button
                    className="btn-primary"
                    onClick={handleRedactVideo}
                    disabled={isRendering || !videoData}
                >
                    {isRendering ? 'Rendering...' : 'Render & Download Video'}
                    <Download size={18} />
                </button>
            </div>

        </div>
    );
}
