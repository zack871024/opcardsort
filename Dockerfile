# Stage 1: Build Frontend SPA & Fetch Offline OCR Model
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# Bundle Tesseract English LSTM language data (~2.8 MB) from npm package so OCR works 100% offline
RUN cp node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz server/eng.traineddata.gz

# Stage 2: Minimal Production Runtime
FROM node:22-alpine AS runtime

# openssl supports optional automatic LAN self-signed TLS (for mobile camera getUserMedia without a reverse proxy)
RUN apk add --no-cache openssl

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080
ENV HTTPS_PORT=8443
ENV DATA_DIR=/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server ./server
COPY scripts ./scripts

RUN mkdir -p /data && chown node:node /data

USER node

EXPOSE 8080 8443

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["node", "server/prod-server.mjs"]
