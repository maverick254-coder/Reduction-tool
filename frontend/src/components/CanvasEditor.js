import React, { useRef, useEffect, useState } from 'react';

export default function CanvasEditor({
    image,
    tool,
    redactions,
    setRedactions,
    redactionVisible,
    detections,
    showDetections
}) {
    const canvasRef = useRef(null);
    const [drawing, setDrawing] = useState(false);
    const [start, setStart] = useState(null);
    const [currentRect, setCurrentRect] = useState(null);
    const [freehandPath, setFreehandPath] = useState([]);

    // Draw function
    const drawFn = (ctx, width, height) => {
        // Clear
        ctx.clearRect(0, 0, width, height);

        // Draw Image
        const imgStr = image; // URL
        const imgObj = new Image();
        imgObj.src = imgStr;
        // We assume image is loaded in parent or we handle it here. 
        // Actually, synchronously drawing in rAF or similar is better, but here we use a pattern where we redraw on updates.
        // For React, let's just draw the image if loaded.
        // Note: creating new Image() on every render is bad. 
        // We'll rely on the useEffect below which is better.
    };

    useEffect(() => {
        if (!image) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');

        const img = new Image();
        img.src = image;

        img.onload = () => {
            // Set canvas size to match image (or scaled)
            // For now, match image 1:1 for simplicity of coords, but style it to fit.
            canvas.width = img.width;
            canvas.height = img.height;

            ctx.drawImage(img, 0, 0);

            if (redactionVisible) {
                // Draw enacted redactions
                redactions.forEach(r => {
                    ctx.save();
                    if (r.type === 'box') {
                        ctx.fillStyle = 'rgba(0,0,0,1)';
                        ctx.fillRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
                    } else if (r.type === 'blur') {
                        // Apply blur
                        try {
                            // Clipping path for blur
                            ctx.beginPath();
                            ctx.rect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
                            ctx.clip();
                            ctx.filter = 'blur(10px)';
                            ctx.drawImage(img, 0, 0);
                            ctx.filter = 'none';
                        } catch (e) { }
                    } else if (r.type === 'pixelate') {
                        // Pixelate simulation
                        const w = r.x2 - r.x1;
                        const h = r.y2 - r.y1;
                        if (w > 0 && h > 0) {
                            const sampleSize = Math.max(5, Math.min(w, h) / 10);
                            for (let y = r.y1; y < r.y2; y += sampleSize) {
                                for (let x = r.x1; x < r.x2; x += sampleSize) {
                                    const p = ctx.getImageData(x, y, 1, 1).data;
                                    ctx.fillStyle = `rgb(${p[0]},${p[1]},${p[2]})`;
                                    ctx.fillRect(x, y, sampleSize, sampleSize);
                                }
                            }
                        }
                    } else if (r.type === 'ellipse') {
                        ctx.beginPath();
                        ctx.ellipse(
                            (r.x1 + r.x2) / 2,
                            (r.y1 + r.y2) / 2,
                            Math.abs(r.x2 - r.x1) / 2,
                            Math.abs(r.y2 - r.y1) / 2,
                            0, 0, 2 * Math.PI
                        );
                        ctx.fillStyle = 'black';
                        ctx.fill();
                    } else if (r.type === 'freehand' && r.path) {
                        ctx.beginPath();
                        r.path.forEach((pt, i) => {
                            if (i === 0) ctx.moveTo(pt.x, pt.y);
                            else ctx.lineTo(pt.x, pt.y);
                        });
                        ctx.lineJoin = 'round';
                        ctx.lineCap = 'round';
                        ctx.strokeStyle = 'black';
                        ctx.lineWidth = 15;
                        ctx.stroke();
                    }
                    ctx.restore();
                });
            }

            // Draw current interaction
            if (currentRect) {
                ctx.save();
                ctx.strokeStyle = '#8b5cf6'; // Accent color
                ctx.lineWidth = 2;
                ctx.setLineDash([4, 4]);
                ctx.strokeRect(currentRect.x1, currentRect.y1, currentRect.x2 - currentRect.x1, currentRect.y2 - currentRect.y1);
                ctx.restore();
            }

            if (drawing && tool === 'freehand' && freehandPath.length > 0) {
                ctx.save();
                ctx.beginPath();
                freehandPath.forEach((pt, i) => {
                    if (i === 0) ctx.moveTo(pt.x, pt.y);
                    else ctx.lineTo(pt.x, pt.y);
                });
                ctx.strokeStyle = '#8b5cf6';
                ctx.lineWidth = 2;
                ctx.stroke();
                ctx.restore();
            }

            // Draw detections
            if (showDetections && detections) {
                detections.forEach(d => {
                    ctx.save();
                    ctx.strokeStyle = '#ef4444'; // Danger color for attention
                    ctx.lineWidth = 2;
                    ctx.strokeRect(d.x1, d.y1, d.x2 - d.x1, d.y2 - d.y1);

                    // Label
                    ctx.fillStyle = '#ef4444';
                    ctx.fillRect(d.x1, d.y1 - 20, 60, 20);
                    ctx.fillStyle = 'white';
                    ctx.font = '12px sans-serif';
                    ctx.fillText('Person', d.x1 + 4, d.y1 - 6);
                    ctx.restore();
                });
            }
        };
    }, [image, redactions, currentRect, drawing, freehandPath, redactionVisible, detections, showDetections, tool]);

    const getCoords = (e) => {
        const rect = canvasRef.current.getBoundingClientRect();
        const scaleX = canvasRef.current.width / rect.width;
        const scaleY = canvasRef.current.height / rect.height;
        return {
            x: (e.clientX - rect.left) * scaleX,
            y: (e.clientY - rect.top) * scaleY
        };
    };

    const onMouseDown = (e) => {
        if (!image) return;
        setDrawing(true);
        const pt = getCoords(e);
        setStart(pt);
        if (tool === 'freehand') setFreehandPath([pt]);
    };

    const onMouseMove = (e) => {
        if (!drawing || !start) return;
        const pt = getCoords(e);
        if (tool === 'freehand') {
            setFreehandPath(prev => [...prev, pt]);
        } else {
            setCurrentRect({
                x1: Math.min(start.x, pt.x),
                y1: Math.min(start.y, pt.y),
                x2: Math.max(start.x, pt.x),
                y2: Math.max(start.y, pt.y)
            });
        }
    };

    const onMouseUp = (e) => {
        if (!drawing || !start) return;
        const pt = getCoords(e);

        let newRedaction = null;
        if (tool === 'freehand') {
            if (freehandPath.length > 2) {
                newRedaction = { type: 'freehand', path: freehandPath };
            }
        } else {
            // Box, Blur, Pixelate, Ellipse use rect
            newRedaction = {
                type: tool,
                x1: Math.min(start.x, pt.x),
                y1: Math.min(start.y, pt.y),
                x2: Math.max(start.x, pt.x),
                y2: Math.max(start.y, pt.y)
            };
        }

        if (newRedaction) {
            setRedactions(prev => [...prev, newRedaction]);
        }

        setDrawing(false);
        setStart(null);
        setCurrentRect(null);
        setFreehandPath([]);
    };

    if (!image) return (
        <div style={{
            height: 400,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--text-secondary)',
            border: '2px dashed var(--glass-border)',
            borderRadius: 12
        }}>
            Select an image to start editing
        </div>
    );

    return (
        <div style={{ position: 'relative', width: 'fit-content', margin: '0 auto' }}>
            <canvas
                ref={canvasRef}
                onMouseDown={onMouseDown}
                onMouseMove={onMouseMove}
                onMouseUp={onMouseUp}
                onMouseLeave={onMouseUp}
                style={{
                    maxWidth: '100%',
                    maxHeight: '70vh',
                    borderRadius: 8,
                    boxShadow: 'var(--shadow-lg)',
                    cursor: 'crosshair'
                }}
            />
        </div>
    );
}
