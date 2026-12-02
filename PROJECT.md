# Project: OPCardSort — One Piece TCG Optical Card Scanner & Store Sorter

## Architecture

`opcardsort` is a browser-first, zero-API-key One Piece TCG optical card recognition, multi-mode sorting, virtual chute simulation, DIY microcontroller hardware routing, and store CSV inventory platform built with **Vite 8 + React 19 + TypeScript 7 (`erasableSyntaxOnly: true`, `verbatimModuleSyntax: true`) + Vanilla CSS**.

### Module Boundaries & Data Flow
```text
[Mobile Camera / Photo Upload / 12-Card Sample Deck]
                      │
                      ▼
       ┌──────────────────────────────┐
       │  M2: Recognition Pipeline    │ ◄─── /api/tessdata (Tesseract v7 WASM + local worker)
       │  Stage 1: 4x Dual-Polarity   │ ◄─── /api/card-image (CORS-safe disk-cached artwork proxy)
       │           ROI OCR + Homoglyph│
       │  Stage 2: 256-bit dHash +    │ ◄─── M1: Catalog Repository (5,580 EN/JP variants + DON!!)
       │           Spatial RGB/Border │
       └──────────────┬───────────────┘
                      │ RecognitionResult (matchedCard, ranked variants, EN/JP language, confidence)
                      ▼
       ┌──────────────────────────────┐
       │  M3: Sorting & Session Store │
       │  Modes: SET | RARITY | COLOR │
       │         | PRICE + Lang Rules │
       │  Virtual Bin State Machine   │
       └──────┬───────────────┬───────┘
              │               │
              ▼               ▼
┌─────────────────────┐  ┌───────────────────────────┐
│ M4: Hardware Link   │  │ M4: Store CSV Exporters   │
│ Virtual | WebSocket │  │ 16-col TCGplayer CSV      │
│ HTTP | WebSerial    │  │ 26-col Session Manifest   │
└─────────┬───────────┘  └─────────────┬─────────────┘
          └──────────────┬─────────────┘
                         ▼
       ┌──────────────────────────────┐
       │ M5: Vanilla CSS UI/UX Shell  │
       │ <960px Mobile Scanner + Tabs │
       │ >=960px 3-Col Store Workbench│
       └──────────────────────────────┘
```

### Global Compiler & Engineering Rules
1. **TypeScript 7 Erasable Syntax (`tsconfig.app.json`)**: `erasableSyntaxOnly: true` and `verbatimModuleSyntax: true` are strictly enforced by `npm run build` (`tsc -b && vite build`). **NEVER use `enum`, `namespace`, or constructor parameter properties (`constructor(private x)`)** anywhere in `src/`. Use `as const` objects + union string literal types and `import type { ... }`.
2. **Lint & Build Verification**: Every milestone must pass `npm run lint` (`oxlint`), `npm run build` (`tsc -b && vite build`), and `npm run test:unit` (`node --experimental-strip-types --test ...`).
3. **Vanilla CSS & Aesthetics (`web-app-development` skill)**: Zero Tailwind. Complete removal of Vite starter purple (`#aa3bff` / `#c084fc`). No purple-on-dark, no glowing colored borders, no grid backgrounds, no biscuit pills, no gradient keywords, max 2 card nesting levels, single `<h1>`, semantic HTML5 landmarks, and unique descriptive `id`s on every interactive control.
4. **Disk Hygiene**: NEVER write temporary files, browser profiles, or test artifacts to `/tmp`, and NEVER place code or data in `.agents/teamwork/`.

---

## Feature Inventory

Every Survey and User Request feature is mapped to an explicit Implementation Milestone (none unassigned) and covered by the E2E Testing Track:

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| F1 | Bilingual Card Catalog & Instant Search | Load 5,580 official EN & JP variants across 62 sets (`OP`, `ST`, `EB`, `PRB`, `PROMO`) with TCGplayer prices + synthetic physical `DON!!` support + O(1) code lookup & fuzzy search | M1 | ORIGINAL_REQUEST, survey_1, survey_2, survey_3 |
| F2 | Mobile Camera Optical Viewfinder | Rear phone browser camera (`getUserMedia` `environment`), 63:88 card alignment frame + bottom-right `[OP##-###]` ROI guide, torch control (if supported), auto-scan & manual shutter, secure-context guidance | M5 | ORIGINAL_REQUEST, survey_1, survey_2, survey_3 |
| F3 | Photo Upload & 12-Card Sample Test Deck | Local image file upload/drop AND curated 12-card Sample Test Deck (Base, Alt-Art P1, Manga P2, Starter, Dual-Color, Promo, Quotes/Commas, JP-only, `DON!!`) running through the genuine `<canvas>` recognition pipeline | M1, M2, M5 | survey_1, survey_3 |
| F4 | Stage 1 On-Device OCR & Homoglyph Code Resolver | Zero-API-key `tesseract.js@7.0.0` local worker/WASM + `/api/tessdata` cache proxy, 4× upscaled dual-polarity bottom-right ROI preprocessing, and position-aware homoglyph normalization (`5701-001`→`ST01-001`, `0P0I-OO1`→`OP01-001`, `OP01-12068`→`OP01-120`, `DON!!`) | M1, M2 | ORIGINAL_REQUEST, survey_2, survey_3 |
| F5 | Stage 2 Visual Parallel Matcher & Variant Strip | Canvas perceptual artwork matching (`256-bit dHash` + `4×4` spatial RGB + border/saturation descriptor via `/api/card-image`) disambiguating multi-variant codes (`base`, `p1..p10`, `r1..r3`) + 1-tap UI Parallel Variant Strip & manual omnibox override | M2, M5 | ORIGINAL_REQUEST, survey_1, survey_2, survey_3 |
| F6 | Bilingual Language Detection & Routing Rules | Automatic/assisted `EN` vs `JP` resolution (single-language variant narrowing + text-box edge density + 1-tap `EN \| JP` override) and language routing policies (`BOTH_UNIFIED`, `EN_ONLY`, `JP_ONLY`, `SPLIT_BY_LANG`) | M2, M3, M5 | ORIGINAL_REQUEST, survey_2, survey_3 |
| F7 | Sort by Set / Release Mode | Set sorting across all 62 sets + `DON!!` with finite-chute presets (`PINNED_SETS` + Overflow bin, `RELEASE_ERA` 6-bin product buckets, `DYNAMIC_AUTO` bin assignment) | M3, M5 | ORIGINAL_REQUEST, survey_1, survey_3 |
| F8 | Sort by Rarity / Bulk vs. Hits Mode | Rarity sorting checking `isParallel` FIRST before base `rarity` (`C/UC Bulk`, `Rare`, `SR`, `High Hits: SEC/SP/TR/Alt-Art Parallels`, `Leaders & Promos`, `DON!!`) | M3, M5 | ORIGINAL_REQUEST, survey_1, survey_2, survey_3 |
| F9 | Sort by Color Mode | Color sorting across `Red`, `Green`, `Blue`, `Purple`, `Black`, `Yellow` with configurable dual-color policy (`MULTI_BIN` default vs `PRIMARY_COLOR`) for the 184 multi-color variants + `DON!!` | M3, M5 | ORIGINAL_REQUEST, survey_1, survey_2, survey_3 |
| F10 | Sort by Price / Value Tiers Mode | Configurable USD tiers (default `Bulk < $1.00`, `Mid $1.00–$10.00`, `Case / Binder > $10.00`), language-aware `priceEn`/`priceJp` lookup, `priceExact` (`Market` vs `Est.`) badge, and configurable unpriced/estimate quarantine policy | M3, M5 | ORIGINAL_REQUEST, survey_1, survey_2, survey_3 |
| F11 | Interactive Virtual Bin Simulator & Session State | Animated physical chute diverter carriage (`BIN 1..N`), per-bin counts/capacity meters/USD totals, bin inspection drawer, `localStorage` persistence, Undo Last Scan, Re-route Card to Bin, quantity/condition edit, Clear Bin / Reset Session | M3, M5 | ORIGINAL_REQUEST, survey_1, survey_3 |
| F12 | DIY Hardware Transport Abstraction & Telemetry | Unified 1-based (`bin >= 1`) `HardwareController` supporting `virtual`, `websocket` (`/api/hardware/ws` & `bridge.mjs`), `http` (`POST /api/hardware/route`, `GET /api/hardware/status`), and `webserial` (`115200` baud `PING`/`HOME`/`FEED`/`SORT BIN:<n> ID:<id>`), with `PING`/`HOME`/`FEED` controls & live telemetry | M1, M4, M5 | ORIGINAL_REQUEST, survey_1, survey_2 |
| F13 | Store Inventory & TCGplayer CSV Exports | Dual RFC 4180 + UTF-8 BOM (`\uFEFF`) + OWASP formula-injection-safe CSV downloads: (a) 16-column TCGplayer Seller Portal CSV (aggregated by `(card.id, condition, language)`, `price >= 0.01`) and (b) 26-column Store Session Sort Manifest CSV | M4, M5 | ORIGINAL_REQUEST, survey_1, survey_2 |
| F14 | Mobile-First & Store Workbench Vanilla CSS UI/UX | Responsive dual-posture UI (`< 960px` handheld viewfinder + thumb tabs; `>= 960px` 3-column Quartermaster Store Station), Gunmetal/Warm Brass dark theme + Daylight Counter light theme, semantic HTML (`1× <h1>`, unique control `id`s), zero forbidden design clichés | M5 | ORIGINAL_REQUEST, survey_3 |

---

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Catalog, Core Contracts & Server Proxy Hardening | `src/types/*`, `src/data/*`, `vite.config.ts` (`configurePreviewServer`, `/api/tessdata`, CORS `OPTIONS`, WS `FEED`), `tsconfig.test.json`, `package.json` (`test:unit`), `tests/unit/catalog.test.ts` | none | PLANNED |
| M2 | Hybrid On-Device Recognition Engine | `src/recognition/*` (`codeMatcher.ts`, `visualMatcher.ts`, `ocrEngine.ts`, `recognitionPipeline.ts`) + `tests/unit/recognition.test.ts` | M1 | PLANNED |
| M3 | Multi-Mode Sorting & Virtual Bin Session Engine | `src/sorting/*` (`sortPresets.ts`, `sortEngine.ts`, `sessionStore.ts`) + `tests/unit/sorting.test.ts` | M1 | PLANNED |
| M4 | DIY Hardware Drivers & Store CSV Exporters | `src/hardware/*`, `src/export/*` + `tests/unit/hardware-export.test.ts` | M1 | PLANNED |
| M5 | Mobile-First & Store Workbench Vanilla CSS UI/UX | `index.html`, `src/index.css`, `src/App.css`, `src/App.tsx`, `src/main.tsx`, `src/components/*` + `tests/unit/ui-contracts.test.ts` | M1, M2, M3, M4 | PLANNED |
| M6 | Final Milestone: E2E Pass (Tiers 1–4) & Adversarial Hardening (Tier 5) | Phase 1: Pass 100% of E2E tests in `TEST_READY.md` (sequential Tiers 1 → 2 → 3 → 4 + whole-project audit); Phase 2: Tier 5 White-Box Challenger → Worker → Reviewer hardening | M5 + `TEST_READY.md` | PLANNED |
| E2E | Parallel E2E Testing Track | Requirement-driven opaque-box browser & HTTP/WS/CSV E2E test infra (`TEST_INFRA.md`, `tests/e2e/*`) covering all 14 features across Tiers 1–4; publishes `TEST_READY.md` | Parallel with M1–M5 | PLANNED |

---

## Code Layout & Exclusive Write Ownership

| Module / Milestone | Owned Paths (Exclusive Write Access) |
|--------------------|--------------------------------------|
| **M1** | `src/types/domain.ts`, `src/types/web-serial.d.ts`, `src/data/catalogRepository.ts`, `src/data/sampleDeck.ts`, `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.test.json`, `package.json`, `tests/unit/catalog.test.ts` |
| **M2** | `src/recognition/codeMatcher.ts`, `src/recognition/visualMatcher.ts`, `src/recognition/ocrEngine.ts`, `src/recognition/recognitionPipeline.ts`, `src/recognition/index.ts`, `tests/unit/recognition.test.ts` |
| **M3** | `src/sorting/sortPresets.ts`, `src/sorting/sortEngine.ts`, `src/sorting/sessionStore.ts`, `src/sorting/index.ts`, `tests/unit/sorting.test.ts` |
| **M4** | `src/hardware/virtualTransport.ts`, `src/hardware/websocketTransport.ts`, `src/hardware/httpTransport.ts`, `src/hardware/webserialTransport.ts`, `src/hardware/hardwareController.ts`, `src/hardware/index.ts`, `src/export/csvExporter.ts`, `src/export/index.ts`, `tests/unit/hardware-export.test.ts` |
| **M5** | `index.html`, `src/index.css`, `src/App.css`, `src/App.tsx`, `src/main.tsx`, `src/components/*`, `tests/unit/ui-contracts.test.ts` |
| **E2E Track** | `TEST_INFRA.md`, `TEST_READY.md`, `tests/e2e/*` |
| **M6** | Bug fixes in `src/*` (Phase 1) and adversarial tests in `tests/tier5/*` + fixes in `src/*` (Phase 2), strictly after M5 and E2E Track complete |

*Note: `public/data/catalog.json`, `scripts/sync-cards.mjs`, `server/bridge.mjs`, and `firmware/opcardsort_controller/opcardsort_controller.ino` are authoritative reference assets and should remain intact unless a verified bug fix is explicitly required.*

---

## Interface Contracts

### 1. Shared TypeScript Domain Contracts (`src/types/domain.ts` — Zero `enum`)

```ts
export type CardRarity = 'L' | 'C' | 'UC' | 'R' | 'SR' | 'SEC' | 'SP' | 'TR' | 'P' | 'DON';
export type CardCategory = 'Leader' | 'Character' | 'Event' | 'Stage' | 'DON';
export type CardColor = 'Red' | 'Green' | 'Blue' | 'Purple' | 'Black' | 'Yellow' | 'Colorless';
export type CardLanguage = 'EN' | 'JP';
export type LanguageHint = 'AUTO' | 'EN' | 'JP';

export interface CatalogStats {
  totalVariants: number;
  enCount: number;
  jpCount: number;
  pricedCount: number;
  setsCount: number;
}

export interface CatalogSetSummary {
  code: string;
  title: string;
  count: number;
}

export interface CatalogCard {
  id: string;
  code: string;
  set: string;
  variant: string;
  variantLabel: string;
  isParallel: boolean;
  nameEn: string | null;
  nameJp: string | null;
  setEn: string | null;
  setJp: string | null;
  rarity: CardRarity;
  category: CardCategory;
  colors: CardColor[];
  cost: number | null;
  power: number | null;
  counter: number | null;
  imgEn: string | null;
  imgJp: string | null;
  priceEn: number | null;
  priceJp: number;
  priceExact: boolean;
}

export interface CatalogPayload {
  generatedAt: string;
  stats: CatalogStats;
  sets: CatalogSetSummary[];
  cards: CatalogCard[];
}

export interface SampleDeckItem {
  sampleId: string;
  cardId: string;
  label: string;
  language: CardLanguage;
  highlightNote: string;
}

export interface CatalogIndex {
  readonly payload: CatalogPayload;
  readonly byId: ReadonlyMap<string, CatalogCard>;
  readonly byCode: ReadonlyMap<string, readonly CatalogCard[]>;
  readonly sets: readonly CatalogSetSummary[];
  readonly allCodes: readonly string[];
  getCardById(id: string): CatalogCard | undefined;
  getVariantsByCode(code: string): readonly CatalogCard[];
  search(query: string, limit?: number): CatalogCard[];
}

// --- M2: Recognition Contracts ---
export type RecognitionMethod = 'ocr+visual' | 'ocr-single' | 'don-detect' | 'manual';

export interface ImageBufferLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface VariantCandidateScore {
  card: CatalogCard;
  visualScore: number;      // 0..1 combined similarity
  dHashSimilarity: number;  // 0..1
  colorSimilarity: number;  // 0..1
}

export interface RecognitionResult {
  matchedCard: CatalogCard;
  candidates: VariantCandidateScore[];
  detectedLanguage: CardLanguage;
  rawOcrText: string;
  normalizedCode: string;
  ocrConfidence: number;     // 0..100
  visualConfidence: number;  // 0..1
  combinedConfidence: number;// 0..1
  ambiguousVariant: boolean; // true if >1 variant and top-2 margin < 0.08
  method: RecognitionMethod;
  roiPreviewDataUrl?: string;
  durationMs: number;
}

// --- M3: Sorting & Session Contracts ---
export type SortMode = 'set' | 'rarity' | 'color' | 'price';
export type SetSortPreset = 'pinned-sets' | 'release-era' | 'dynamic-auto';
export type MultiColorPolicy = 'multi-bin' | 'primary-color';
export type LanguageRoutingRule = 'both-unified' | 'en-only' | 'jp-only' | 'split-by-lang';
export type UnpricedPolicy = 'use-estimate' | 'quarantine-bin';
export type CardCondition = 'Near Mint' | 'Lightly Played' | 'Moderately Played' | 'Heavily Played' | 'Damaged';
export type SimulatorPhase = 'IDLE' | 'SCANNING' | 'AWAITING_CONFIRM' | 'ROUTING' | 'ROUTED' | 'BIN_FULL_HOLD';

export interface PriceTierThresholds {
  bulkMaxUsd: number; // default 1.00 (< bulkMaxUsd -> Bulk)
  midMaxUsd: number;  // default 10.00 (bulkMaxUsd..midMaxUsd -> Mid; > midMaxUsd -> Case/Binder)
}

export interface SortConfig {
  mode: SortMode;
  maxBins: number;            // 4..16, default 8 (1-based bins 1..maxBins)
  binCapacity: number;        // default 100 cards per bin
  setPreset: SetSortPreset;
  pinnedSets: string[];       // e.g. ['OP09','OP08','OP07','OP06','OP05','OP01','PRB01']
  separateParallelsInRarity: boolean; // default true (checks isParallel before base rarity)
  hitsOverrideInSetMode: boolean;     // default false
  hitsOverrideMinUsd: number;         // default 10.00
  multiColorPolicy: MultiColorPolicy; // default 'multi-bin'
  priceThresholds: PriceTierThresholds;
  unpricedPolicy: UnpricedPolicy;     // default 'use-estimate'
  languageRule: LanguageRoutingRule;  // default 'both-unified'
}

export interface BinDefinition {
  binNumber: number; // 1-based physical chute index (1..N)
  binKey: string;
  label: string;
  shortTag: string;
  description: string;
  isOverflow?: boolean;
}

export interface VirtualBinState extends BinDefinition {
  count: number;
  capacity: number;
  totalValueUsd: number;
  topCard: CatalogCard | null;
  lastUpdatedTs: number | null;
}

export interface SortDecision {
  binNumber: number; // 1-based integer >= 1
  binKey: string;
  binLabel: string;
  unitPriceUsd: number;
  priceExact: boolean;
  reason: string;
  isBinFull: boolean;
}

export type HardwareRouteStatus =
  | 'ack-virtual'
  | 'ack-websocket'
  | 'ack-http'
  | 'ack-webserial'
  | 'pending'
  | 'error';

export interface ScannedSessionEntry {
  entryId: string;
  scanIndex: number;
  sessionId: string;
  scannedAt: number;
  sortMode: SortMode;
  card: CatalogCard;
  language: CardLanguage;
  condition: CardCondition;
  quantity: number;
  unitPriceUsd: number;
  priceExact: boolean;
  binNumber: number;
  binKey: string;
  binLabel: string;
  confidence: number; // 0..1
  method: RecognitionMethod;
  hardwareStatus: HardwareRouteStatus;
}

// --- M4: Hardware & CSV Export Contracts ---
export type HardwareTransportKind = 'virtual' | 'websocket' | 'http' | 'webserial';
export type HardwareConnectionState = 'disconnected' | 'connecting' | 'connected' | 'busy' | 'error';
export type HardwareCommandType = 'ROUTE' | 'HOME' | 'FEED' | 'PING';

export interface RouteCardCommand {
  bin: number; // Strictly integer >= 1
  binLabel: string;
  cardId: string;
  cardCode?: string;
}

export interface HardwareAck {
  ok: boolean;
  cmd: HardwareCommandType;
  transport: HardwareTransportKind;
  bin?: number;
  cardId?: string;
  latencyMs: number;
  ts: number;
  rawResponse?: string;
  error?: string;
}

export interface HardwareTelemetryEvent {
  id: string;
  type: 'STATE_CHANGE' | 'HELLO' | 'COMMAND_SENT' | 'ACK' | 'ERROR';
  transport: HardwareTransportKind;
  ts: number;
  message: string;
  bin?: number;
  cardId?: string;
  latencyMs?: number;
}

export interface HardwareTransport {
  readonly kind: HardwareTransportKind;
  readonly isSupported: boolean;
  getState(): HardwareConnectionState;
  connect(endpointUrl?: string): Promise<void>;
  disconnect(): Promise<void>;
  routeCard(cmd: RouteCardCommand): Promise<HardwareAck>;
  home(): Promise<HardwareAck>;
  feed(): Promise<HardwareAck>;
  ping(): Promise<HardwareAck>;
  subscribe(listener: (event: HardwareTelemetryEvent) => void): () => void;
}

export interface TcgplayerCsvOptions {
  includeJapanese?: boolean; // default true so mixed sessions export cleanly unless filtered to EN-only
  customSkuMap?: Readonly<Record<string, string>>;
}
```

### 2. Server & Middleware Endpoint Contracts (`vite.config.ts` & `server/bridge.mjs`)
- `GET /data/catalog.json` → Static `CatalogPayload` JSON (`5,580` variants, `62` sets).
- `GET /api/card-image?url=<encodeURIComponent(httpsUrl)>` → Proxies `en.onepiece-cardgame.com`, `www.onepiece-cardgame.com`, `asia-en.onepiece-cardgame.com`, `optcgapi.com` with `Access-Control-Allow-Origin: *` and disk caching in `.cache/card-images/`. Returns `400` on missing `url`, `403` on disallowed host.
- `GET /api/tessdata/eng.traineddata.gz` → Disk-cached proxy in `.cache/tessdata/eng.traineddata.gz` fetching from `https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz` with `Access-Control-Allow-Origin: *`.
- `GET /api/hardware/status` → `200 application/json` `{ ok: true, bridge: string, ... }`.
- `POST /api/hardware/route` → Accepts `{ cmd?: "ROUTE", bin: number, binLabel?: string, cardId: string }` (`bin >= 1` integer), returns `200 { ok: true, type: "ACK", cmd: "ROUTE", bin, binLabel, cardId, ts }`, returns `400 { ok: false, error: string }` on invalid JSON or invalid `bin < 1`.
- `WS /api/hardware/ws` → Emits `HELLO` on connect; responds with `ACK` to `ROUTE` (broadcast), `HOME`, `PING`, and `FEED`; emits `ERROR` on malformed JSON.
- Both `vite dev` (`configureServer`) AND `vite preview` (`configurePreviewServer`) MUST mount all `/api/*` endpoints identically.

### 3. User-Facing UI & Opaque-Box E2E DOM Contract (`M5` ↔ `E2E Track`)
To ensure 100% compatibility between the UI implementation (`M5`) and opaque-box browser E2E tests (`E2E Track`), the web application at `/` MUST expose semantic HTML and these stable interactive element `id`s:

- **Document & Landmarks**:
  - `<title>` containing `"OPCardSort"` and `<meta name="description" ...>`
  - Exactly **one `<h1>`** on the page (`id="app-title"`)
  - `<header>`, `<main>`, `<nav>` landmarks
  - Theme toggle button: `id="btn-theme-toggle"` (toggles `data-theme="dark"` / `data-theme="light"` on `document.documentElement`)
- **Mobile / Responsive View Navigation**:
  - On viewports `< 960px`, bottom/top navigation buttons switch active workspace view (while on `>= 960px`, all 3 workbench columns are simultaneously visible or accessible via the same IDs):
    - `id="nav-tab-scanner"`
    - `id="nav-tab-bins"`
    - `id="nav-tab-rules"`
    - `id="nav-tab-inventory"`
    - `id="nav-tab-hardware"`
- **Scanner & Recognition Controls**:
  - Start/Stop live camera button: `id="btn-toggle-camera"`
  - Capture frame / Scan now button: `id="btn-capture-frame"`
  - File upload `<input type="file" accept="image/*">`: `id="input-upload-card"`
  - Sample Test Deck selector (`<select>`): `id="select-sample-card"` (options include `OP01-001`, `OP01-120`, `OP01-120_p1`, `OP01-120_p2`, `OP05-119_p1`, `ST01-001`, `EB01-001`, `P-001`, `OP01-051`, `EB03-020`, `OP05-119_p3`, `DON`)
  - Scan selected Sample Card button: `id="btn-scan-sample"` (renders real card image onto canvas and runs the real recognition + sorting + hardware route pipeline)
  - Language hint selector (`<select>` or radio group): `id="select-scan-language"` (`AUTO`, `EN`, `JP`)
  - Manual search / quick override input: `id="input-manual-search"` and result trigger `data-card-id="<id>"` buttons (`id="btn-manual-pick-<id>"`)
- **Active Match Banner & Variant Strip**:
  - Match result container: `id="match-result-banner"` (displays matched card code, name, variantLabel, price, target `BIN <n>`, and bin label)
  - Parallel variant switcher buttons (rendered when matched code has >1 variant): `id="btn-variant-<variant>"` (e.g. `id="btn-variant-base"`, `id="btn-variant-p1"`, `id="btn-variant-p2"`) — clicking switches the active/latest scan's variant, recalculates bin & price, and re-routes!
  - Undo last scan button: `id="btn-undo-last-scan"`
  - Re-route last scan bin selector: `id="select-reroute-bin"` + apply button `id="btn-reroute-apply"`
- **Sort Rules Controls**:
  - Sort mode selector (`<select>` or mode buttons): `id="select-sort-mode"` (`value`: `'set' | 'rarity' | 'color' | 'price'`) (or buttons `id="btn-mode-set"`, `id="btn-mode-rarity"`, `id="btn-mode-color"`, `id="btn-mode-price"` — expose `<select id="select-sort-mode">` as canonical control; mode buttons may sync with it)
  - Max physical bins input/select: `id="input-max-bins"` (`4`..`16`)
  - Set preset selector (when mode is `set`): `id="select-set-preset"` (`'pinned-sets' | 'release-era' | 'dynamic-auto'`)
  - Multi-color policy selector (when mode is `color`): `id="select-multicolor-policy"` (`'multi-bin' | 'primary-color'`)
  - Price tier thresholds (when mode is `price`): `id="input-price-bulk-max"` (default `1`) and `id="input-price-mid-max"` (default `10`)
  - Unpriced policy selector: `id="select-unpriced-policy"` (`'use-estimate' | 'quarantine-bin'`)
  - Language routing rule selector: `id="select-language-rule"` (`'both-unified' | 'en-only' | 'jp-only' | 'split-by-lang'`)
- **Virtual Bin Simulator**:
  - Simulator container: `id="virtual-bin-simulator"`
  - Active diverter indicator: `id="bin-diverter-head"` (exposes `data-current-bin="<1..N>"`)
  - Individual bin cards: `id="bin-chute-<binNumber>"` (e.g., `id="bin-chute-1"` .. `id="bin-chute-8"`, exposing `data-bin-number="<n>"` and `data-bin-count="<count>"`)
- **Session Inventory & Store CSV Export**:
  - Session summary stats: `id="session-total-cards"` and `id="session-total-value"`
  - Inventory table / list container: `id="session-inventory-list"`
  - Export TCGplayer 16-column CSV button: `id="btn-export-tcgplayer-csv"` (triggers download of `opcardsort-tcgplayer-*.csv`)
  - Export Store Manifest 26-column CSV button: `id="btn-export-manifest-csv"` (triggers download of `opcardsort-manifest-*.csv`)
  - Clear / Reset session button: `id="btn-reset-session"`
- **DIY Hardware Panel**:
  - Transport selector (`<select>`): `id="select-hardware-transport"` (`'virtual' | 'websocket' | 'http' | 'webserial'`)
  - Endpoint URL input (for WS/HTTP): `id="input-hardware-endpoint"`
  - Connect / Disconnect toggle button: `id="btn-hardware-connect"`
  - Hardware command test buttons: `id="btn-hardware-ping"`, `id="btn-hardware-home"`, `id="btn-hardware-feed"`
  - Telemetry log container: `id="hardware-telemetry-log"`

### 4. CSV Export Column Contracts
- **16-Column TCGplayer CSV (`opcardsort-tcgplayer-*.csv`)**:
  Exact header order:
  `TCGplayer Id,Product Line,Set Name,Product Name,Title,Number,Rarity,Condition,TCG Market Price,TCG Direct Low,TCG Low Price With Shipping,TCG Low Price,Total Quantity,Add to Quantity,TCG Marketplace Price,Photo URL`
- **26-Column Store Session Sort Manifest CSV (`opcardsort-manifest-*.csv`)**:
  Exact header order:
  `Scan Index,Session ID,Timestamp ISO,Bin Number,Bin Label,Sort Mode,Card ID,Card Code,Set Code,Set Name,Card Name (EN),Card Name (JP),Language,Variant Code,Variant Label,Is Parallel,Rarity,Category,Colors,Condition,Confidence,Match Method,Unit Market Price (USD),Price Source,Hardware Route Status,Image URL`
- Both CSV exports MUST start with UTF-8 BOM (`\uFEFF`), use `CRLF` (`\r\n`) row endings, apply strict RFC 4180 quote-doubling (`"Eustass""Captain""Kid"`), and guard user-editable labels against OWASP formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`).
