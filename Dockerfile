# --- Stage 1: Build Frontend ---
FROM node:18-alpine as builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

# --- Stage 2: Python Runtime ---
# --- Stage 2: Python Runtime ---
FROM python:3.9-bullseye
WORKDIR /app

# Install runtime dependencies
# Using full image solves many missing logic/library issues
RUN apt-get update && apt-get install -y \
    ffmpeg \
    libgl1 \
    && rm -rf /var/lib/apt/lists/*

# Set environment variables to fix warnings and configure runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_ROOT_USER_ACTION=ignore \
    YOLO_CONFIG_DIR=/app/settings

# Install Python dependencies
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    # Install CPU-only PyTorch to save space and memory (Render free tier has no GPU)
    pip install --no-cache-dir torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r backend/requirements.txt

# Copy backend code
COPY backend/ ./backend/
RUN mkdir -p /app/storage && \
    mkdir -p /app/settings && \
    chmod 777 /app/settings

# Copy built frontend from Stage 1
COPY --from=builder /app/frontend/build /app/frontend/build

# Expose port (Render uses 10000 by default or $PORT)
EXPOSE 10000

# Run
CMD ["sh", "-c", "uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-10000}"]
