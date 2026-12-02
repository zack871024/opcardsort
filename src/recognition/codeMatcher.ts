import type { ImageBufferLike } from '../types/domain.ts';

const DIGIT_HOMOGLYPHS: Readonly<Record<string, string>> = {
  O: '0',
  Q: '0',
  D: '0',
  U: '0',
  C: '0',
  I: '1',
  L: '1',
  J: '1',
  '|': '1',
  Z: '2',
  S: '5',
  G: '6',
  T: '7',
  B: '8',
};

function normalizeDigits(raw: string): string {
  let out = '';
  for (const ch of raw) {
    out += DIGIT_HOMOGLYPHS[ch] ?? ch;
  }
  return out;
}

function normalizeSetPrefix(rawPrefix: string): string[] {
  const p = rawPrefix.toUpperCase();
  const candidates = new Set<string>();

  if (p.length === 1) {
    if (p === 'P' || p === 'F' || p === 'R') {
      candidates.add('P');
    }
    return Array.from(candidates);
  }

  // Handle 2-letter prefixes (OP, ST, EB)
  if (p.length >= 2) {
    const tail2 = p.slice(-2);
    const c0 = tail2[0];
    const c1 = tail2[1];

    // OP: 0P, QP, DP, OR, OF
    if (
      ('O0QD'.includes(c0) && 'PFRB'.includes(c1)) ||
      tail2 === 'OP'
    ) {
      candidates.add('OP');
    }
    // ST: 5T, 57, 37, S7, 8T, 87
    if (
      ('S538'.includes(c0) && 'T71I'.includes(c1)) ||
      tail2 === 'ST'
    ) {
      candidates.add('ST');
    }
    // EB: E8, 3B, 38, FB
    if (
      ('EF3'.includes(c0) && 'B8'.includes(c1)) ||
      tail2 === 'EB'
    ) {
      candidates.add('EB');
    }
  }

  // Handle 3-letter prefix PRB
  if (p.length >= 3) {
    const tail3 = p.slice(-3);
    if (
      'PFR'.includes(tail3[0]) &&
      'R'.includes(tail3[1]) &&
      'B8'.includes(tail3[2])
    ) {
      candidates.add('PRB');
    }
  }

  return Array.from(candidates);
}

export interface CodeMatchOutcome {
  matchedCode: string | null;
  candidates: string[];
  isDon: boolean;
  suffixHint: string | null;
}

/**
 * Resolves noisy OCR output from the bottom-right card stamp into a validated
 * One Piece TCG catalog code (e.g. "5701-001" -> "ST01-001", "OP01-12068" -> "OP01-120").
 */
export function resolveCardCodeFromText(
  rawOcrText: string,
  validCodes: ReadonlySet<string>
): CodeMatchOutcome {
  const cleaned = rawOcrText
    .toUpperCase()
    .replace(/[\u2010-\u2015_~=—–•·]/g, '-')
    .replace(/[^A-Z0-9\-+\s!]/g, ' ');

  const candidates: string[] = [];
  const addCandidate = (code: string) => {
    if (validCodes.has(code) && !candidates.includes(code)) {
      candidates.push(code);
    }
  };

  // Pass 1: Hyphenated or space-separated tokens like "OP01-120", "5701-001", "OP01-12068", "P-001"
  const variantsToScan = [cleaned, cleaned.replace(/\s*-\s*/g, '-')];
  for (const text of variantsToScan) {
    // 1a. Standard 2/3-letter set + 2 digits + 3+ digits (with or without hyphen)
    const setTokenRegex = /([A-Z0-9]{2,5})\s*-?\s*([A-Z0-9]{3,5})\b/g;
    let m: RegExpExecArray | null;
    while ((m = setTokenRegex.exec(text)) !== null) {
      const left = m[1];
      // Truncate trailing 4th/5th block-icon digits (e.g. "12068" -> "120")
      const right3 = normalizeDigits(m[2].slice(0, 3));
      if (!/^\d{3}$/.test(right3)) continue;

      if (left.length >= 4) {
        const setDigits = normalizeDigits(left.slice(-2));
        const rawPrefix = left.slice(0, -2);
        if (/^\d{2}$/.test(setDigits)) {
          for (const prefix of normalizeSetPrefix(rawPrefix)) {
            if (prefix !== 'P') {
              addCandidate(`${prefix}${setDigits}-${right3}`);
            }
          }
        }
      }
    }

    // 1b. Promo codes P-001 .. P-999
    const promoRegex = /(?:^|\s|[^A-Z0-9])([PFR])\s*-\s*([A-Z0-9]{3,5})\b/g;
    while ((m = promoRegex.exec(text)) !== null) {
      const right3 = normalizeDigits(m[2].slice(0, 3));
      if (/^\d{3}$/.test(right3)) {
        addCandidate(`P-${right3}`);
      }
    }
  }

  // Pass 2: Contiguous 7-8 char alphanumeric strings without hyphen (e.g. "0P01001", "5701001")
  if (candidates.length === 0) {
    const compactTokens = cleaned.split(/\s+/).filter((t) => t.length >= 7 && t.length <= 10);
    for (const tok of compactTokens) {
      const alnum = tok.replace(/-/g, '');
      for (const prefixLen of [2, 3]) {
        if (alnum.length < prefixLen + 5) continue;
        const rawPref = alnum.slice(0, prefixLen);
        const setDigits = normalizeDigits(alnum.slice(prefixLen, prefixLen + 2));
        const cardDigits = normalizeDigits(alnum.slice(prefixLen + 2, prefixLen + 5));
        if (/^\d{2}$/.test(setDigits) && /^\d{3}$/.test(cardDigits)) {
          for (const prefix of normalizeSetPrefix(rawPref)) {
            if (prefix !== 'P') {
              addCandidate(`${prefix}${setDigits}-${cardDigits}`);
            }
          }
        }
      }
    }
  }

  if (candidates.length > 0) {
    return {
      matchedCode: candidates[0],
      candidates,
      isDon: false,
      suffixHint: null,
    };
  }

  // Pass 3: Check for DON!! resource card indicators
  const isDon =
    /\bDON\b/.test(cleaned) ||
    cleaned.includes('DON!!') ||
    (cleaned.includes('1000') && cleaned.includes('DON')) ||
    cleaned.includes('+1000');

  if (isDon && validCodes.has('DON')) {
    return {
      matchedCode: 'DON',
      candidates: ['DON'],
      isDon: true,
      suffixHint: null,
    };
  }

  // Pass 4: Extract a clean 3-digit suffix hint (e.g. "-120" or " 120") for visual fallback
  let suffixHint: string | null = null;
  const suffixMatch = cleaned.match(/-\s*([0-9OQDILZSB]{3})\b/) ?? cleaned.match(/\b(\d{3})\b/);
  if (suffixMatch) {
    const norm3 = normalizeDigits(suffixMatch[1]);
    if (/^\d{3}$/.test(norm3) && norm3 !== '000') {
      suffixHint = norm3;
    }
  }

  return {
    matchedCode: null,
    candidates: [],
    isDon: false,
    suffixHint,
  };
}

export interface RoiCropOptions {
  rx: number;
  ry: number;
  rw: number;
  rh: number;
  scale?: number;
  padPx?: number;
  invert?: boolean;
}

/**
 * Pure RGBA buffer ROI preprocessor: crops normalized [rx, ry, rw, rh],
 * upscales bilinearly (default 4x), adds a white quiet-zone border (default 20px),
 * normalizes min-max luminance, and applies S-curve contrast.
 */
export function extractPreprocessedRoiBuffer(
  source: ImageBufferLike,
  opts: RoiCropOptions
): ImageBufferLike {
  const scale = opts.scale ?? 4;
  const pad = opts.padPx ?? 20;
  const invert = opts.invert ?? false;

  const sx0 = Math.max(0, Math.min(source.width - 1, source.width * opts.rx));
  const sy0 = Math.max(0, Math.min(source.height - 1, source.height * opts.ry));
  const sw = Math.max(1, Math.min(source.width - sx0, source.width * opts.rw));
  const sh = Math.max(1, Math.min(source.height - sy0, source.height * opts.rh));

  const innerW = Math.max(1, Math.round(sw * scale));
  const innerH = Math.max(1, Math.round(sh * scale));
  const outW = innerW + pad * 2;
  const outH = innerH + pad * 2;

  const gray = new Float32Array(innerW * innerH);
  let minLum = 255;
  let maxLum = 0;

  for (let y = 0; y < innerH; y++) {
    const srcY = sy0 + ((y + 0.5) / innerH) * sh - 0.5;
    const y0 = Math.max(0, Math.min(source.height - 1, Math.floor(srcY)));
    const y1 = Math.max(0, Math.min(source.height - 1, y0 + 1));
    const fy = Math.max(0, srcY - y0);

    for (let x = 0; x < innerW; x++) {
      const srcX = sx0 + ((x + 0.5) / innerW) * sw - 0.5;
      const x0 = Math.max(0, Math.min(source.width - 1, Math.floor(srcX)));
      const x1 = Math.max(0, Math.min(source.width - 1, x0 + 1));
      const fx = Math.max(0, srcX - x0);

      const idx00 = (y0 * source.width + x0) * 4;
      const idx10 = (y0 * source.width + x1) * 4;
      const idx01 = (y1 * source.width + x0) * 4;
      const idx11 = (y1 * source.width + x1) * 4;

      const lum00 =
        0.299 * source.data[idx00] +
        0.587 * source.data[idx00 + 1] +
        0.114 * source.data[idx00 + 2];
      const lum10 =
        0.299 * source.data[idx10] +
        0.587 * source.data[idx10 + 1] +
        0.114 * source.data[idx10 + 2];
      const lum01 =
        0.299 * source.data[idx01] +
        0.587 * source.data[idx01 + 1] +
        0.114 * source.data[idx01 + 2];
      const lum11 =
        0.299 * source.data[idx11] +
        0.587 * source.data[idx11 + 1] +
        0.114 * source.data[idx11 + 2];

      const top = lum00 * (1 - fx) + lum10 * fx;
      const bot = lum01 * (1 - fx) + lum11 * fx;
      const lum = top * (1 - fy) + bot * fy;

      gray[y * innerW + x] = lum;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }
  }

  const outData = new Uint8ClampedArray(outW * outH * 4);
  // Fill quiet-zone border with white (255) so Tesseract segmentation stays clean
  outData.fill(255);

  const range = Math.max(1, maxLum - minLum);
  for (let y = 0; y < innerH; y++) {
    for (let x = 0; x < innerW; x++) {
      let norm = (gray[y * innerW + x] - minLum) / range;
      if (invert) norm = 1 - norm;
      // Smooth S-curve contrast stretch
      const curved =
        norm < 0.5
          ? 0.5 * Math.pow(2 * norm, 2.2)
          : 1 - 0.5 * Math.pow(2 * (1 - norm), 2.2);
      const byteVal = Math.round(Math.max(0, Math.min(255, curved * 255)));
      const dstIdx = ((y + pad) * outW + (x + pad)) * 4;
      outData[dstIdx] = byteVal;
      outData[dstIdx + 1] = byteVal;
      outData[dstIdx + 2] = byteVal;
      outData[dstIdx + 3] = 255;
    }
  }

  return {
    data: outData,
    width: outW,
    height: outH,
  };
}
