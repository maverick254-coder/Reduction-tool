import React from 'react';
import { Settings, Info, X } from 'lucide-react';

export default function SettingsPanel({
    settings,
    setSettings,
    visible,
    onClose
}) {
    if (!visible) return null;

    const handleChange = (key, value) => {
        setSettings(prev => ({ ...prev, [key]: value }));
    };

    return (
        <div style={{
            background: 'var(--bg-panel)',
            border: '1px solid var(--glass-border)',
            borderRadius: 'var(--radius-md)',
            padding: 24,
            marginBottom: 24,
            animation: 'fadeIn 0.2s ease-out'
        }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
                <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Settings size={20} />
                    Detection Settings
                </h3>
                <button className="btn-icon" onClick={onClose}><X size={20} /></button>
            </div>

            <div className="settings-grid">

                <div className="setting-item">
                    <label>YOLO Model Size</label>
                    <select
                        value={settings.model_name}
                        onChange={(e) => handleChange('model_name', e.target.value)}
                        style={{ width: '100%' }}
                    >
                        <option value="yolov8n.pt">Nano (Fastest)</option>
                        <option value="yolov8s.pt">Small (Better)</option>
                        <option value="yolov8m.pt">Medium (Best)</option>
                    </select>
                </div>

                <div className="setting-item" style={{ gridColumn: 'span 2' }}>
                    <label style={{ marginBottom: 8 }}>Target Categories</label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, background: 'var(--bg-surface)', padding: 12, borderRadius: 8 }}>
                        {[
                            { id: 'people', label: 'People / Faces / Heads' },
                            { id: 'vehicles', label: 'Vehicles / License Plates' },
                            { id: 'screens', label: 'Screens / Monitors' },
                            { id: 'logos', label: 'Logos (Signatures)', disabled: true }
                        ].map(opt => {
                            // Map 'people' to 'person' for backend compatibility
                            const backendId = opt.id === 'people' ? 'person' : opt.id;
                            const isChecked = settings.classes.includes(opt.id) || settings.classes.includes(backendId);
                            
                            return (
                                <label key={opt.id} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: opt.disabled ? 'not-allowed' : 'pointer', opacity: opt.disabled ? 0.5 : 1 }}>
                                    <input
                                        type="checkbox"
                                        checked={isChecked}
                                        onChange={(e) => {
                                            let newClasses;
                                            if (e.target.checked) {
                                                // Add the backend-compatible ID, avoid duplicates
                                                newClasses = [...settings.classes];
                                                if (!newClasses.includes(backendId) && !newClasses.includes(opt.id)) {
                                                    newClasses.push(backendId);
                                                }
                                            } else {
                                                // Remove both 'people' and 'person' to ensure it's fully removed
                                                newClasses = settings.classes.filter(c => c !== opt.id && c !== backendId);
                                            }
                                            handleChange('classes', newClasses);
                                        }}
                                        disabled={opt.disabled}
                                    />
                                    <span>{opt.label}</span>
                                </label>
                            );
                        })}
                    </div>
                </div>

                <div className="setting-item">
                    <label>Confidence Threshold ({settings.conf_threshold})</label>
                    <input
                        type="range"
                        min="0.1" max="0.9" step="0.05"
                        value={settings.conf_threshold}
                        onChange={(e) => handleChange('conf_threshold', parseFloat(e.target.value))}
                        style={{ width: '100%' }}
                    />
                </div>

                <div className="setting-item">
                    <label>Frame Processing Step</label>
                    <select
                        value={settings.sample_rate}
                        onChange={(e) => handleChange('sample_rate', parseInt(e.target.value))}
                        style={{ width: '100%' }}
                    >
                        <option value="1">Every Frame (Best Quality)</option>
                        <option value="2">Every 2nd Frame (2x Speed)</option>
                        <option value="5">Every 5th Frame (5x Speed)</option>
                        <option value="10">Every 10th Frame (Fastest)</option>
                    </select>
                    <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                        Skips frames & interpolates tracks.
                    </span>
                </div>

                <div className="setting-item">
                    <label>Processing Resolution</label>
                    <select
                        value={settings.processing_resolution}
                        onChange={(e) => handleChange('processing_resolution', parseInt(e.target.value))}
                        style={{ width: '100%' }}
                    >
                        <option value="640">640px (Standard)</option>
                        <option value="480">480px (Fast)</option>
                        <option value="320">320px (Super Fast)</option>
                        <option value="1280">1280px (High Quality)</option>
                    </select>
                </div>
            </div>

            <div style={{ marginTop: 16, padding: 12, background: 'rgba(6, 182, 212, 0.1)', borderRadius: 8, fontSize: 13, display: 'flex', gap: 8 }}>
                <Info size={16} />
                <p>
                    <strong>Optimization Tip:</strong> For large files, use "Nano" model, "Every 5th Frame", and 480px resolution. This can reduce processing time by 90%.
                </p>
            </div>
        </div>
    );
}
