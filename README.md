---
title: RedactStudio
emoji: 🎥
colorFrom: gray
colorTo: blue
sdk: docker
pinned: false
app_port: 7860
---

# RedactStudio

A professional, privacy-focused web application for high-performance AI-assisted redaction of images and videos. Built with React, FastAPI, and YOLOv8.

## 🚀 Key Features

### 🎥 Video Redaction (Optimized)
- **High-Performance AI**: Detects objects in videos with customizable precision.
- **Efficient Processing**: 
  - Supports **Frame Skipping** (e.g., process every 5th frame) for 5x-10x speedups.
  - **Resolution Scaling**: Process at lower resolutions (480p/360p) for maximum speed.
  - **Model Selection**: Choose between Nano (Fastest), Small, or Medium YOLO models.
- **Track & Select**: 
  - **Interact with Tracks**: Click any detected object in the list to instantly jump to its clearest frame.
  - **Selective Redaction**: Choose specific styles (Blur, Pixelate, Black Box) for each individual person or object.
  - **Smart Interpolation**: Smooth tracking even when skipping frames.

### 🖼️ Image Redaction
- **Unified Detection**: Uses the same powerful AI engine as video.
- **Manual Tools**: Precision control with Box, Ellipse, Freehand, Blur, and Pixelate tools.
- **Export**: Download high-quality redacted images.

### ⚙️ Advanced Control
- **Target Categories**: Select exactly what to detect:
  - People / Faces
  - Vehicles / License Plates
  - Screens / Monitors
- **Sensitivity Control**: Adjustable confidence thresholds (default optimized for recall).

## 🛠️ Technology Stack

- **Frontend**: React.js, Lucide Icons, Custom Glassmorphism CSS.
- **Backend**: FastAPI, Ultralytics YOLOv8 (Tracking & Detection), OpenCV, FFmpeg.
- **State Management**: React Hooks & Context.

## 📦 Installation & Setup

### Prerequisites
- Python 3.8+
- Node.js 16+
- FFmpeg (installed and added to system PATH)

### 1. Backend Setup
```bash
cd backend
# Create virtual environment (optional but recommended)
python -m venv .venv
# Activate: .venv\Scripts\activate (cmd) or .\.venv\Scripts\Activate.ps1 (powershell)   or source .venv/bin/activate (Mac/Linux)

# Install dependencies
pip install -r requirements.txt
# Ensure video processing libs are installed
pip install ultralytics ffmpeg-python opencv-python-headless scipy
```

Run the server:
```bash
uvicorn app.main:app --reload --port 8000
```

### 2. Frontend Setup
```bash
cd frontend
npm install
npm install lucide-react
```

Run the web app:
```bash
npm start
```
The app will open at `http://localhost:3000`.

## 📖 Usage Guide

1. **Upload**: Drag & drop or select an image/video.
2. **Configure (Optional)**: Click **Settings** to choose target categories (People, Cars, etc.) or optimize for speed (Nano model, skip frames).
3. **Detect**: Click **Auto-Detect**.
4. **Review**:
   - **Videos**: Click track IDs on the right to jump to the object. Select "Blur" or "Pixelate" for the ones you want to hide.
   - **Images**: Confirm detections or use manual tools to refine.
5. **Render/Export**: Click "Render & Download" (Video) or "Export Image".

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.
