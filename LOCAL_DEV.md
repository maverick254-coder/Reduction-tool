# Local Development Guide

This guide shows how to run the app locally for testing without affecting the Render deployment.

## Prerequisites

- Python 3.9+ installed
- Node.js 16+ installed
- FFmpeg installed and in PATH

## Setup Steps

### 1. Backend Setup

```bash
# Navigate to backend directory
cd backend

# Create virtual environment (optional but recommended)
python -m venv .venv

# Activate virtual environment
# Windows:
.venv\Scripts\activate
# Mac/Linux:
source .venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# Install PyTorch (CPU version for local testing)
pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cpu

# Install additional ML dependencies if needed
pip install ultralytics opencv-python-headless scipy
```

### 2. Frontend Setup

```bash
# Navigate to frontend directory (from project root)
cd frontend

# Install dependencies
npm install
```

### 3. Running Locally

**Terminal 1 - Backend:**
```bash
cd backend
# Make sure virtual environment is activated
uvicorn app.main:app --reload --port 8000
```

The backend will run on `http://localhost:8000`

**Terminal 2 - Frontend:**
```bash
cd frontend
npm start
```

The frontend will run on `http://localhost:3000` and automatically proxy API requests to the backend.

## Important Notes

- **Ports**: 
  - Backend: `8000` (local dev) vs `10000` (Render production)
  - Frontend: `3000` (local dev) vs served by backend (Render production)
  
- **Proxy**: The `proxy` field in `frontend/package.json` only works in development mode (`npm start`). It does NOT affect the production build, so Render deployment is safe.

- **Storage**: Local storage will be in `backend/storage/` directory (automatically detected by the app).

- **Frontend Build**: The production build in `frontend/build/` is only used by Render. Local development uses the React dev server.

## Testing

1. Open `http://localhost:3000` in your browser
2. Upload an image or video
3. Test the detection and redaction features
4. Check backend logs in Terminal 1 for any errors

## Troubleshooting

- **Port 8000 already in use**: Change the port in the uvicorn command: `--port 8001`
- **Port 3000 already in use**: React will automatically ask to use a different port
- **CORS errors**: The backend has CORS enabled for all origins, so this shouldn't happen
- **Module not found**: Make sure all dependencies are installed in both backend and frontend

