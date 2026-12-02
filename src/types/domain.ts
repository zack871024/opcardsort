export type CardRarity = 'L' | 'C' | 'UC' | 'R' | 'SR' | 'SEC' | 'SP' | 'TR' | 'P' | 'DON';
export type CardCategory = 'Leader' | 'Character' | 'Event' | 'Stage' | 'DON' | 'Don';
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
  priceJp: number | null;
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
  visualScore: number;
  dHashSimilarity: number;
  colorSimilarity: number;
}

export interface RecognitionResult {
  matchedCard: CatalogCard;
  candidates: VariantCandidateScore[];
  detectedLanguage: CardLanguage;
  rawOcrText: string;
  normalizedCode: string;
  ocrConfidence: number;
  visualConfidence: number;
  combinedConfidence: number;
  ambiguousVariant: boolean;
  method: RecognitionMethod;
  roiPreviewDataUrl?: string;
  durationMs: number;
}

// --- M3: Sorting, Chaotic Bags & Session Contracts ---
export type SortMode = 'set' | 'rarity' | 'color' | 'price' | 'chaotic';
export type SetSortPreset = 'pinned-sets' | 'release-era' | 'dynamic-auto';
export type MultiColorPolicy = 'multi-bin' | 'primary-color';
export type LanguageRoutingRule = 'both-unified' | 'en-only' | 'jp-only' | 'split-by-lang';
export type UnpricedPolicy = 'use-estimate' | 'quarantine-bin';
export type CardCondition =
  | 'Near Mint'
  | 'Lightly Played'
  | 'Moderately Played'
  | 'Heavily Played'
  | 'Damaged';
export type SimulatorPhase =
  | 'IDLE'
  | 'SCANNING'
  | 'AWAITING_CONFIRM'
  | 'ROUTING'
  | 'ROUTED'
  | 'BIN_FULL_HOLD';

export interface PriceTierThresholds {
  bulkMaxUsd: number;
  midMaxUsd: number;
}

export interface SortConfig {
  mode: SortMode;
  maxBins: number;
  binCapacity: number;
  setPreset: SetSortPreset;
  pinnedSets: string[];
  separateParallelsInRarity: boolean;
  hitsOverrideInSetMode: boolean;
  hitsOverrideMinUsd: number;
  multiColorPolicy: MultiColorPolicy;
  priceThresholds: PriceTierThresholds;
  unpricedPolicy: UnpricedPolicy;
  languageRule: LanguageRoutingRule;
  chaoticTargetBagSize: number;
}

export interface ChaoticBagItem {
  itemId: string;
  slotNumber: number;
  card: CatalogCard;
  language: CardLanguage;
  condition: CardCondition;
  quantity: number;
  unitPriceUsd: number;
  priceExact: boolean;
  addedAt: number;
}

export interface ChaoticBag {
  bagId: string;
  status: 'open' | 'sealed';
  targetSize: number;
  locationNote: string;
  createdAt: number;
  sealedAt: number | null;
  items: ChaoticBagItem[];
}

export interface ChaoticBagStoreState {
  bagPrefix: string;
  nextSequence: number;
  defaultTargetSize: number;
  bags: ChaoticBag[];
}

export interface BagSearchHit {
  bag: ChaoticBag;
  item: ChaoticBagItem;
}

export interface BinDefinition {
  binNumber: number;
  binKey: string;
  label: string;
  shortTag: string;
  description: string;
  accentToken?: string;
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
  binNumber: number;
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
  bagId?: string;
  bagSlot?: number;
  confidence: number;
  method: RecognitionMethod;
  hardwareStatus: HardwareRouteStatus;
}

// --- M4: Hardware & CSV Export Contracts ---
export type HardwareTransportKind = 'virtual' | 'websocket' | 'http' | 'webserial';
export type HardwareConnectionState = 'disconnected' | 'connecting' | 'connected' | 'busy' | 'error';
export type HardwareCommandType = 'ROUTE' | 'HOME' | 'FEED' | 'PING';

export interface RouteCardCommand {
  bin: number;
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
  includeJapanese?: boolean;
  customSkuMap?: Readonly<Record<string, string>>;
}
