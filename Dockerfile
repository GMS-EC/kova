# Stage 1: Build React/Vite frontend
FROM node:22-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Production Python/FastAPI runtime
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8909 \
    ROOT_DIR=/data \
    DATA_DIR=/app/data

RUN apt-get update && apt-get install -y --no-install-recommends \
    libjpeg62-turbo \
    zlib1g \
    curl \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY CHANGELOG.md ./CHANGELOG.md
COPY --from=frontend-builder /src/frontend/dist /app/static

ARG PUID=1000
ARG PGID=1000

RUN groupadd -g ${PGID} kova && useradd -u ${PUID} -g ${PGID} -m -s /usr/sbin/nologin kova \
    && mkdir -p /app/data /data \
    && chown -R ${PUID}:${PGID} /app/data /data

# Por defecto ejecuta como root para soportar /:/host y chown en servidores Linux.
# Para despliegues restringidos sin root, activa `user: "${PUID:-1000}:${PGID:-1000}"` en docker-compose.yml.

EXPOSE 8909

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${PORT}/api/health || exit 1

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips \"${FORWARDED_ALLOW_IPS:-127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16}\""]
