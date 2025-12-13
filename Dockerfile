# --- Stage 1: Build Frontend ---
FROM node:18-alpine as builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

# --- Stage 2: Python Runtime ---
FROM python:3.9-slim
WORKDIR /app

# Install runtime dependencies (ffmpeg, opencv libs)
# We use --no-install-recommends to keep image small and avoid apt issues
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libgl1-mesa-glx \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
RUN pip install --no-cache-dir ultralytics ffmpeg-python opencv-python-headless scipy

# Copy backend code
COPY backend/ ./backend/
RUN mkdir -p /app/storage

# Copy built frontend from Stage 1
COPY --from=builder /app/frontend/build /app/frontend/build

# Expose port (Render uses 10000 by default or $PORT)
EXPOSE 10000

# Run
CMD ["sh", "-c", "uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-10000}"]
