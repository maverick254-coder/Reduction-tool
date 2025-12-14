import React, { useState } from 'react';
import Header from './components/Header';
import Toolbar from './components/Toolbar';
import CanvasEditor from './components/CanvasEditor';
import VideoEditor from './components/VideoEditor';
import { Upload, Download, Wand2, CheckSquare, Settings } from 'lucide-react';
import SettingsPanel from './components/SettingsPanel';
import InstructionsUI from './components/InstructionsUI';

function App() {
  const [asset, setAsset] = useState({ url: null, type: null, id: null });
  const [redactions, setRedactions] = useState([]);
  const [tool, setTool] = useState('box');
  const [redactionVisible, setRedactionVisible] = useState(true);
  const [detections, setDetections] = useState([]);
  const [showDetections, setShowDetections] = useState(false);
  const [consent, setConsent] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [videoData, setVideoData] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showInstructions, setShowInstructions] = useState(false);

  const [detectionSettings, setDetectionSettings] = useState({
    model_name: 'yolov8n.pt',
    classes: ['person'],
    conf_threshold: 0.15,
    sample_rate: 1,
    processing_resolution: 640
  });

  const [detectionProgress, setDetectionProgress] = useState({ current: 0, total: 0 });

  // Upload
  const handleUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // Determine type
    const isVideo = file.type.startsWith('video');

    const form = new FormData();
    form.append('file', file);

    try {
      const res = await fetch('/upload', {
        method: 'POST',
        body: form,
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Upload failed: ${res.status} ${res.statusText}. ${errorText}`);
      }
      
      const data = await res.json();
      const url = URL.createObjectURL(file);

      setAsset({
        url,
        type: isVideo ? 'video' : 'image',
        id: data.asset_id
      });
      setRedactions([]);
      setDetections([]);
    } catch (err) {
      console.error("Upload failed", err);
      alert(`Upload failed: ${err.message || 'Unknown error'}`);
    }
  };

  // Detection with async job polling
  const handleDetect = async () => {
    if (!asset.id || !consent) return;
    setIsProcessing(true);
    setDetectionProgress({ current: 0, total: 0 });

    try {
      // Start detection job
      const res = await fetch('/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asset_id: asset.id,
          ...detectionSettings
        })
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Detection start failed: ${res.status} ${res.statusText}. ${errorText}`);
      }
      
      const data = await res.json();

      if (!data.job_id) {
        throw new Error('No job_id returned from server');
      }

      // Poll for status
      const pollInterval = setInterval(async () => {
        try {
          const statusRes = await fetch(`/status/${data.job_id}`);
          
          // Check if response is OK
          if (!statusRes.ok) {
            throw new Error(`HTTP ${statusRes.status}: ${statusRes.statusText}`);
          }
          
          // Check content type
          const contentType = statusRes.headers.get('content-type');
          if (!contentType || !contentType.includes('application/json')) {
            const text = await statusRes.text();
            throw new Error(`Expected JSON but got ${contentType}. Response: ${text.substring(0, 100)}`);
          }
          
          const status = await statusRes.json();

          // Update progress
          if (status.progress) {
            setDetectionProgress(status.progress);
          }

          if (status.status === 'done' && status.result) {
            clearInterval(pollInterval);
            setIsProcessing(false);
            setDetectionProgress({ current: 0, total: 0 });

            // Handle result
            if (asset.type === 'video') {
              const result = status.result;
              
              // Validate result structure
              if (!result || typeof result !== 'object') {
                throw new Error('Invalid result format received from server');
              }
              
              // Debug: log the result to see what we're getting
              console.log('Detection result:', {
                hasResult: !!result,
                hasTracks: !!(result?.tracks),
                tracksLength: result?.tracks?.length,
                hasFrames: !!(result?.frames),
                framesLength: result?.frames?.length,
                resultKeys: result ? Object.keys(result) : []
              });
              
              // Ensure tracks and frames are arrays
              const tracks = Array.isArray(result.tracks) ? result.tracks : [];
              const frames = Array.isArray(result.frames) ? result.frames : [];
              
              const hasTracks = tracks.length > 0;
              const hasFrames = frames.length > 0;
              const totalDetections = hasFrames ? frames.reduce((sum, f) => sum + (Array.isArray(f.detections) ? f.detections.length : 0), 0) : 0;
              
              if (!hasTracks) {
                // Only show warning if there are truly no detections at all
                // If there are detections but no tracks, that's a tracking issue, not a detection issue
                if (totalDetections === 0) {
                  let message = "No objects detected with current settings.\n\n";
                  message += "Current: Confidence=" + detectionSettings.conf_threshold + ", Categories=" + detectionSettings.classes.join(', ') + "\n\n";
                  message += "Suggestions:\n";
                  message += "- Lower Confidence threshold to 0.1 or below\n";
                  message += "- Add more Categories (People, Vehicles, etc.)\n";
                  message += "- Try a larger model (Small or Medium)";
                  
                  const openSettings = window.confirm(message + "\n\nOpen Settings to adjust?");
                  if (openSettings) {
                    setShowSettings(true);
                  }
                  // Don't set videoData if there are no detections - prevents rendering issues
                  return; // Exit early to prevent setting invalid videoData
                } else {
                  // There are detections but no tracks - this is unusual, just log it
                  console.warn(`Found ${totalDetections} detections but no tracks were created. This may indicate a tracking issue.`);
                  // Still set videoData but with empty tracks - VideoEditor should handle this
                }
              }
              // Only set videoData if we have valid data
              if (result && (hasTracks || hasFrames)) {
                // Ensure tracks is always an array
                const normalizedResult = {
                  ...result,
                  tracks: tracks,
                  frames: frames
                };
                setVideoData(normalizedResult);
                setShowDetections(true);
              }
            } else {
              // Image detection
              const dets = Array.isArray(status.result?.detections) ? status.result.detections : [];
              if (dets.length === 0) {
                const message = `No objects found with current settings:\n- Confidence: ${detectionSettings.conf_threshold}\n- Categories: ${detectionSettings.classes.join(', ')}\n\nTry:\n- Lowering Confidence to 0.1 or below\n- Adding more Categories\n- Using a larger model`;
                const openSettings = window.confirm(message + "\n\nOpen Settings to adjust?");
                if (openSettings) {
                  setShowSettings(true);
                }
              }
              setDetections(dets);
              setShowDetections(true);
            }
          } else if (status.status === 'error') {
            clearInterval(pollInterval);
            setIsProcessing(false);
            setDetectionProgress({ current: 0, total: 0 });
            alert(`Detection failed: ${status.error || 'Unknown error'}`);
          }
          // If status is 'pending' or 'processing', keep polling
        } catch (pollErr) {
          console.error('Polling error:', pollErr);
          clearInterval(pollInterval);
          setIsProcessing(false);
          setDetectionProgress({ current: 0, total: 0 });
          alert(`Failed to check detection status: ${pollErr.message}`);
        }
      }, 1000); // Poll every second

    } catch (err) {
      console.error('Detection start failed:', err);
      alert("Detection failed to start");
      setIsProcessing(false);
      setDetectionProgress({ current: 0, total: 0 });
    }
  };

  // Apply Detections
  const handleApplyDetections = () => {
    const newRedactions = detections.map(d => ({
      type: tool === 'freehand' ? 'box' : tool, // default to current tool or box
      x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2
    }));
    setRedactions([...redactions, ...newRedactions]);
    setShowDetections(false);
    setDetections([]);
  };

  // Export
  const handleExport = async () => {
    if (!asset.id) return;
    setIsProcessing(true);
    try {
      const res = await fetch('/export_image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_id: asset.id, redactions })
      });
      
      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`Export failed: ${res.status} ${res.statusText}. ${errorText}`);
      }
      
      const data = await res.json();
      
      if (!data.url) {
        throw new Error('No download URL returned from server');
      }
      
      // Fetch the file as blob and download
      const fileUrl = data.url.startsWith('http') ? data.url : data.url;
      const fileRes = await fetch(fileUrl);
      if (!fileRes.ok) {
        throw new Error(`Failed to download file: ${fileRes.statusText}`);
      }
      
      const blob = await fileRes.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = data.url.split('/').pop() || 'redacted.jpg';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Export failed", err);
      alert(`Export failed: ${err.message || 'Unknown error'}`);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* ... header ... */}
      <Header />

      <main style={{ flex: 1, padding: 24, display: 'flex', flexDirection: 'column', gap: 24 }}>

        <InstructionsUI visible={showInstructions} onClose={() => setShowInstructions(false)} />

        <SettingsPanel
          settings={detectionSettings}
          setSettings={setDetectionSettings}
          visible={showSettings}
          onClose={() => setShowSettings(false)}
        />

        {/* ... controls ... */}
        <div className="glass-panel" style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          {/* ... buttons ... */}
          {/* Copy logic from original but ensuring videoData is handled if needed elsewhere */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <label className="btn-secondary">
              <Upload size={18} />
              Upload File
              <input type="file" onChange={handleUpload} style={{ display: 'none' }} accept="image/*,video/*" />
            </label>

            <div style={{ width: 1, height: 24, background: 'var(--glass-border)' }} />

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
              <span style={{ fontSize: 14 }}>Consent to AI Analysis</span>
            </label>

            <button
              className="btn-primary"
              onClick={handleDetect}
              disabled={!consent || !asset.id || isProcessing}
            >
              <Wand2 size={18} />
              {isProcessing
                ? (detectionProgress.total > 0
                  ? `Processing... ${Math.round((detectionProgress.current / detectionProgress.total) * 100)}%`
                  : 'Processing...')
                : 'Auto-Detect'}
            </button>

            <button className="btn-secondary" onClick={() => setShowSettings(!showSettings)}>
              <Settings size={18} />
              Settings
            </button>

            <button className="btn-secondary" onClick={() => setShowInstructions(!showInstructions)}>
              Help
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              className="btn-primary"
              onClick={handleExport}
              disabled={!asset.id || isProcessing || asset.type === 'video'}
            >
              <Download size={18} />
              Export Image
            </button>
          </div>
        </div>

        {/* content Area */}
        <div style={{ flex: 1, position: 'relative' }}>
          {!asset.url && (
            <div style={{
              height: '100%', minHeight: 400,
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              border: '2px dashed var(--glass-border)', borderRadius: 18, color: 'var(--text-secondary)'
            }}>
              <Upload size={48} style={{ marginBottom: 16, opacity: 0.5 }} />
              <p>Upload an image or video to begin</p>
            </div>
          )}

          {asset.type === 'image' && (
            <>
              <Toolbar
                tool={tool}
                setTool={setTool}
                onUndo={() => setRedactions(r => r.slice(0, -1))}
                onReset={() => setRedactions([])}
                canUndo={redactions.length > 0}
                redactionVisible={redactionVisible}
                setRedactionVisible={setRedactionVisible}
              />
              <CanvasEditor
                image={asset.url}
                tool={tool}
                redactions={redactions}
                setRedactions={setRedactions}
                redactionVisible={redactionVisible}
                detections={detections}
                showDetections={showDetections}
              />
            </>
          )}

          {asset.type === 'video' && (
            <VideoEditor videoUrl={asset.url} assetId={asset.id} videoData={videoData} />
          )}
        </div>

      </main>
    </div>
  );
}

export default App;
