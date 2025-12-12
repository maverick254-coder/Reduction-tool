import React from 'react';
import { Square, Type, Brush, Circle, Eye, EyeOff, RotateCcw, X, Activity } from 'lucide-react';

export default function Toolbar({
    tool,
    setTool,
    onUndo,
    onReset,
    redactionVisible,
    setRedactionVisible,
    canUndo
}) {
    const tools = [
        { id: 'box', icon: Square, label: 'Black Box' },
        { id: 'blur', icon: Activity, label: 'Blur' }, // Approx icon for blur
        { id: 'pixelate', icon: Type, label: 'Pixelate' }, // Approx icon
        { id: 'ellipse', icon: Circle, label: 'Ellipse' },
        { id: 'freehand', icon: Brush, label: 'Freehand' },
    ];

    return (
        <div className="glass-panel" style={{
            padding: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            position: 'absolute',
            left: 24,
            top: 88,
            zIndex: 5
        }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {tools.map(t => (
                    <button
                        key={t.id}
                        className={`btn-icon ${tool === t.id ? 'active' : ''}`}
                        onClick={() => setTool(t.id)}
                        title={t.label}
                    >
                        <t.icon size={20} />
                    </button>
                ))}
            </div>

            <div style={{ height: 1, background: 'var(--glass-border)', margin: '4px 0' }} />

            <button
                className="btn-icon"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo"
            >
                <RotateCcw size={20} />
            </button>

            <button
                className="btn-icon"
                onClick={onReset}
                disabled={!canUndo}
                title="Reset All"
            >
                <X size={20} />
            </button>

            <button
                className="btn-icon"
                onClick={() => setRedactionVisible(!redactionVisible)}
                title={redactionVisible ? "Hide Redactions" : "Show Redactions"}
            >
                {redactionVisible ? <Eye size={20} /> : <EyeOff size={20} />}
            </button>
        </div>
    );
}
