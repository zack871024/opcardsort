# OPCardSort — One Piece TCG Optical Card Scanner & Store Sorter

Browser-first, zero-API-key **One Piece TCG** optical card recognizer, multi-mode bin sorter, virtual chute simulator, DIY microcontroller hardware controller, and TCGplayer / Store CSV inventory exporter.

## Key Features

- **Hybrid On-Device Recognition (Zero API Keys)**:
  - **Stage 1 (OCR + Homoglyph Code Resolver)**: Local `tesseract.js` v7 WASM worker with 4× upscaled dual-polarity bottom-right ROI preprocessing and position-aware homoglyph normalization (`5701-001` → `ST01-001`, `OP01-12068` → `OP01-120`, `P-001`, `DON!!`).
  - **Stage 2 (Visual Parallel Art Matcher)**: 256-bit `16×16` artwork gradient `dHash` + `4×4` spatial RGB cosine similarity + outer-border profile disambiguating Base vs. Alternate Art (`_p1`), Manga Rare (`_p2`), SP, and Reprint variants (`_r1`), paired with a 1-tap Parallel Variant Strip.
- **Bilingual Card Catalog & Market Pricing**:
  - **5,580** official English (`EN`) and Japanese (`JP`) card variants across **62 sets** (`OP`, `ST`, `EB`, `PRB`, `PROMO`, plus synthetic `DON!!`) paired with **4,893** TCGplayer USD market prices.
- **4 Store Sorting Modes + Language Policies**:
  - **Rarity / Bulk vs. Hits** (checks `isParallel` first so Alternate Arts never fall into bulk)
  - **Set / Release** (`Pinned Sets + Overflow`, `Release Era`, or `Dynamic Auto-Assign`, plus optional High-Hit divert)
  - **Color** (`Red`, `Green`, `Blue`, `Purple`, `Black`, `Yellow`, with `Multi-Color Bin` or `Primary Color` routing)
  - **Price / Value Tiers** (configurable `Bulk`, `Mid`, and `Case / Binder` USD ceilings + unpriced quarantine option)
- **DIY Sorter Hardware Ready**:
  - `virtual` in-browser chute simulator with animated diverter carriage & bin capacity meters
  - `websocket` (`/api/hardware/ws` & `server/prod-server.mjs` / `server/bridge.mjs`)
  - `http` (`POST /api/hardware/route`, `GET /api/hardware/status`)
  - `webserial` (`115200` baud direct USB serial to ESP32 / Arduino / RP2040 running `firmware/opcardsort_controller/opcardsort_controller.ino`)
- **Store & TCGplayer CSV Exports**:
  - **16-Column TCGplayer Seller Portal CSV** (aggregated by variant, condition, and language)
  - **26-Column Store Session Sort Manifest CSV** (full scan log with bin routing, confidence, and hardware ACK status)

---

## Run with Docker (Recommended for Home / Store Server)

```bash
git clone https://github.com/zack871024/opcardsort.git
cd opcardsort
PUBLIC_HOST=<YOUR_SERVER_LAN_IP> docker compose up -d --build
```

### Connecting from Your Phone Browser
Mobile browsers (iOS Safari & Android Chrome) require an **HTTPS** secure context to enable live rear-camera streaming (`getUserMedia`):

1. **Direct LAN Wi-Fi (No Reverse Proxy Needed)**:
   - Open `https://<YOUR_SERVER_LAN_IP>:8443` on your phone (accept the self-signed certificate warning once).
2. **Behind Reverse Proxy / Tunnel (Nginx Proxy Manager, Caddy, Traefik, Cloudflare Tunnel, Tailscale)**:
   - Point your HTTPS proxy/tunnel to `http://<container_or_host>:8080`.

### Attaching DIY Microcontroller Sorter Over USB
When you connect an ESP32 / Arduino sorter directly to the Docker server via USB, uncomment `devices: ["/dev/ttyUSB0:/dev/ttyUSB0"]` and set `SERIAL_DEV=/dev/ttyUSB0` in `docker-compose.yml` — every scanned card routed via WebSocket or HTTP will automatically emit `SORT BIN:<n> ID:<card_id>\n` at `115200` baud.

---

## Local Development

```bash
npm install
npm run dev
```

### Refresh Card Catalog & Market Prices

```bash
npm run sync-cards
```

### Lint, Unit Tests & Production Build

```bash
npm run lint
npm run test:unit
npm run build
npm start
```
