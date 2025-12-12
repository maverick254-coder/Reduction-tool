import React from 'react';
import { X, HelpCircle, AlertCircle, Zap, Video, MousePointer } from 'lucide-react';

export default function InstructionsUI({ visible, onClose }) {
    if (!visible) return null;

    return (
        <div style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0,0,0,0.8)',
            backdropFilter: 'blur(4px)',
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20
        }}>
            <div className="glass-panel" style={{
                width: '100%', maxWidth: 600, maxHeight: '80vh', overflowY: 'auto',
                background: '#1e293b', padding: 0
            }}>

                {/* Header */}
                <div style={{
                    padding: 20, borderBottom: '1px solid var(--glass-border)',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center'
                }}>
                    <h2 style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <HelpCircle size={24} color="var(--accent-secondary)" />
                        How to Use RedactStudio
                    </h2>
                    <button className="btn-icon" onClick={onClose}><X size={20} /></button>
                </div>

                {/* Content */}
                <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 24 }}>

                    <section>
                        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                            <Video size={18} color="var(--accent-primary)" />
                            1. Auto-Tracking (Recommended)
                        </h3>
                        <div style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                            <ol style={{ paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                                <li>Upload your video or image.</li>
                                <li>Go to <strong>Settings</strong> to configure precision (e.g. choose specific classes like People or Cars).</li>
                                <li>Click <strong>Auto-Detect</strong>. The AI will scan the entire video.</li>
                                <li>Review the detected tracks in the list.</li>
                                <li>Select a redaction style (Blur, Pixelate, Black Box) for the tracks you want to hide.</li>
                                <li>Click <strong>Render & Download</strong>.</li>
                            </ol>
                        </div>
                    </section>

                    <section>
                        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                            <Zap size={18} color="var(--accent-success)" />
                            Performance Tips
                        </h3>
                        <div style={{ background: 'rgba(34, 197, 94, 0.1)', padding: 12, borderRadius: 8, fontSize: 13 }}>
                            Is processing too slow? Try these settings:
                            <ul style={{ paddingLeft: 20, marginTop: 8 }}>
                                <li>Set <strong>Model Size</strong> to "Nano".</li>
                                <li>Set <strong>Frame Step</strong> to "Every 5th Frame" (5x speedup).</li>
                                <li>Reduce <strong>Resolution</strong> to 480px.</li>
                            </ul>
                        </div>
                    </section>

                    <section>
                        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                            <MousePointer size={18} />
                            Manual Editing
                        </h3>
                        <p style={{ fontSize: 14, color: 'var(--text-secondary)' }}>
                            For images, you can use the toolbar on the left to manually draw boxes, ellipses, or freehand redactions.
                            <br /><br />
                            <em>Note: Manual region tracking for video is coming soon.</em>
                        </p>
                    </section>

                </div>
            </div>
        </div>
    );
}
