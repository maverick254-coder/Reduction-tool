FROM python:3.9-slim

# Install system dependencies
# ffmpeg for video, libgl1 for opencv
RUN apt-get update && apt-get install -y \
    ffmpeg \
    libgl1-mesa-glx \
    nodejs \
    npm \
    git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# --- Frontend Build ---
COPY frontend/package.json frontend/package.json
COPY frontend/package-lock.json frontend/package-lock.json
WORKDIR /app/frontend
# Install dependencies
RUN npm install
# Copy source
COPY frontend/ ./
# Build
RUN npm run build

# --- Backend Setup ---
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
# Ensure video/ML specific deps are expected revisions
RUN pip install --no-cache-dir ultralytics ffmpeg-python opencv-python-headless scipy

# Copy backend code
COPY backend/ ./backend/
# Create storage dir
RUN mkdir -p /app/storage

# Move frontend build to a known location for the python script (optional, but good for clarity)
# The script checks `os.getcwd()/frontend/build` or `../frontend/build`. 
# In Docker WORKDIR /app, the script is in /app/backend/app/main.py (likely run from /app/backend or /app).
# We will run from /app.
# So `frontend/build` will be at `/app/frontend/build`. This matches the first check in main.py.

# Expose port (Hugging Face Spaces uses 7860)
EXPOSE 7860

# Run
# We need to run from proper directory so imports work
# We run from /app, python module path `backend.app.main`
# IMPORTANT: Adjust uvicorn to listen on 0.0.0.0 and port 7860
CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "7860"]
