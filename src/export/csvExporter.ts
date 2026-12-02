import type {
  ChaoticBag,
  ScannedSessionEntry,
  TcgplayerCsvOptions,
} from '../types/domain.ts';
import { getCardDisplayName, getCardSetDisplayName } from '../data/catalogRepository.ts';

export const TCGPLAYER_CSV_HEADERS = [
  'TCGplayer Id',
  'Product Line',
  'Set Name',
  'Product Name',
  'Title',
  'Number',
  'Rarity',
  'Condition',
  'TCG Market Price',
  'TCG Direct Low',
  'TCG Low Price With Shipping',
  'TCG Low Price',
  'Total Quantity',
  'Add to Quantity',
  'TCG Marketplace Price',
  'Photo URL',
] as const;

export const STORE_MANIFEST_CSV_HEADERS = [
  'Scan Index',
  'Session ID',
  'Timestamp ISO',
  'Bin Number',
  'Bin Label',
  'Sort Mode',
  'Card ID',
  'Card Code',
  'Set Code',
  'Set Name',
  'Card Name (EN)',
  'Card Name (JP)',
  'Language',
  'Variant Code',
  'Variant Label',
  'Is Parallel',
  'Rarity',
  'Category',
  'Colors',
  'Condition',
  'Confidence',
  'Match Method',
  'Unit Market Price (USD)',
  'Price Source',
  'Hardware Route Status',
  'Image URL',
] as const;

const FORMULA_DANGEROUS_PREFIX = /^[=+\-@\t\r]/;

export function formatCsvCell(
  raw: string | number | boolean | null | undefined,
  sanitizeFormula = true
): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  if (
    sanitizeFormula &&
    typeof raw === 'string' &&
    FORMULA_DANGEROUS_PREFIX.test(str)
  ) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates the 16-column TCGplayer Seller Portal CSV with UTF-8 BOM and CRLF line endings.
 * Aggregates duplicate rows by (card.id, condition, language) and enforces price >= $0.01.
 */
export function buildTcgplayerCsv(
  entries: readonly ScannedSessionEntry[],
  options: TcgplayerCsvOptions = {}
): string {
  const includeJp = options.includeJapanese ?? true;
  const skuMap = options.customSkuMap ?? {};

  interface AggRow {
    sample: ScannedSessionEntry;
    totalQty: number;
  }

  const grouped = new Map<string, AggRow>();
  const chronological = [...entries].sort((a, b) => a.scanIndex - b.scanIndex);

  for (const entry of chronological) {
    if (!includeJp && entry.language === 'JP') continue;
    if (entry.quantity <= 0) continue;
    const key = `${entry.card.id}|${entry.condition}|${entry.language}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.totalQty += entry.quantity;
    } else {
      grouped.set(key, { sample: entry, totalQty: entry.quantity });
    }
  }

  const lines: string[] = [TCGPLAYER_CSV_HEADERS.join(',')];

  for (const { sample, totalQty } of grouped.values()) {
    const c = sample.card;
    const baseName = getCardDisplayName(c, sample.language);
    const productName =
      c.variant === 'base' ? baseName : `${baseName} (${c.variantLabel})`;
    const title = sample.language === 'JP' ? `${productName} [JP]` : productName;
    const setName = getCardSetDisplayName(c, sample.language);
    const marketPrice = Math.max(0.01, Number(sample.unitPriceUsd || 0.01)).toFixed(2);
    const photoUrl =
      sample.language === 'JP'
        ? (c.imgJp ?? c.imgEn ?? '')
        : (c.imgEn ?? c.imgJp ?? '');
    const tcgId = skuMap[`${c.id}|${sample.condition}`] ?? skuMap[c.id] ?? '';

    const cells = [
      formatCsvCell(tcgId),
      formatCsvCell('One Piece Card Game'),
      formatCsvCell(setName),
      formatCsvCell(productName),
      formatCsvCell(title),
      formatCsvCell(c.code),
      formatCsvCell(c.rarity),
      formatCsvCell(sample.condition),
      formatCsvCell(marketPrice, false),
      '',
      '',
      '',
      formatCsvCell(totalQty, false),
      formatCsvCell(totalQty, false),
      formatCsvCell(marketPrice, false),
      formatCsvCell(photoUrl),
    ];

    lines.push(cells.join(','));
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * Generates the 26-column Store Session Sort Manifest CSV recording every scan,
 * bin assignment, confidence score, and hardware routing acknowledgement.
 */
export function buildStoreManifestCsv(
  entries: readonly ScannedSessionEntry[]
): string {
  const lines: string[] = [STORE_MANIFEST_CSV_HEADERS.join(',')];
  const chronological = [...entries].sort((a, b) => a.scanIndex - b.scanIndex);

  for (const e of chronological) {
    const c = e.card;
    const setName = getCardSetDisplayName(c, e.language);
    const imgUrl =
      e.language === 'JP'
        ? (c.imgJp ?? c.imgEn ?? '')
        : (c.imgEn ?? c.imgJp ?? '');

    const row = [
      formatCsvCell(e.scanIndex, false),
      formatCsvCell(e.sessionId),
      formatCsvCell(new Date(e.scannedAt).toISOString(), false),
      formatCsvCell(e.binNumber, false),
      formatCsvCell(e.binLabel),
      formatCsvCell(e.sortMode),
      formatCsvCell(c.id),
      formatCsvCell(c.code),
      formatCsvCell(c.set),
      formatCsvCell(setName),
      formatCsvCell(c.nameEn ?? ''),
      formatCsvCell(c.nameJp ?? ''),
      formatCsvCell(e.language),
      formatCsvCell(c.variant),
      formatCsvCell(c.variantLabel),
      formatCsvCell(c.isParallel ? 'TRUE' : 'FALSE', false),
      formatCsvCell(c.rarity),
      formatCsvCell(c.category),
      formatCsvCell(c.colors.join('/')),
      formatCsvCell(e.condition),
      formatCsvCell(e.confidence.toFixed(3), false),
      formatCsvCell(e.method),
      formatCsvCell(e.unitPriceUsd.toFixed(2), false),
      formatCsvCell(e.priceExact ? 'TCGplayer Market' : 'Estimated'),
      formatCsvCell(e.hardwareStatus),
      formatCsvCell(imgUrl),
    ];

    lines.push(row.join(','));
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export const CHAOTIC_BAGS_CSV_HEADERS = [
  'Bag ID',
  'Bag Status',
  'Storage Location',
  'Slot Number',
  'Quantity',
  'Card Code',
  'Variant ID',
  'Variant Label',
  'Card Name (EN)',
  'Card Name (JP)',
  'Set Code',
  'Rarity',
  'Colors',
  'Language',
  'Condition',
  'Unit Market Price (USD)',
  'Total Value (USD)',
  'Added Timestamp ISO',
] as const;

export function buildChaoticBagsCsv(bags: readonly ChaoticBag[]): string {
  const lines: string[] = [CHAOTIC_BAGS_CSV_HEADERS.join(',')];

  for (const bag of bags) {
    for (const item of bag.items) {
      if (item.quantity <= 0) continue;
      const c = item.card;
      const totalVal = (item.unitPriceUsd * item.quantity).toFixed(2);
      const row = [
        formatCsvCell(bag.bagId),
        formatCsvCell(bag.status.toUpperCase()),
        formatCsvCell(bag.locationNote),
        formatCsvCell(item.slotNumber, false),
        formatCsvCell(item.quantity, false),
        formatCsvCell(c.code),
        formatCsvCell(c.id),
        formatCsvCell(c.variantLabel),
        formatCsvCell(c.nameEn ?? ''),
        formatCsvCell(c.nameJp ?? ''),
        formatCsvCell(c.set),
        formatCsvCell(c.rarity),
        formatCsvCell(c.colors.join('/')),
        formatCsvCell(item.language),
        formatCsvCell(item.condition),
        formatCsvCell(item.unitPriceUsd.toFixed(2), false),
        formatCsvCell(totalVal, false),
        formatCsvCell(new Date(item.addedAt).toISOString(), false),
      ];
      lines.push(row.join(','));
    }
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function triggerCsvDownload(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
