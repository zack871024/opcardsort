import type {
  CardLanguage,
  CatalogCard,
  ImageBufferLike,
  LanguageHint,
  VariantCandidateScore,
} from '../types/domain.ts';
import { getProxiedCardImageUrl } from '../data/catalogRepository.ts';

export interface VisualDescriptor {
  dHash256: Uint8Array; // 256 bits (0 | 1) over 17x16 artwork window
  spatialRgb48: Float32Array; // 4x4x3 normalized RGB vector
  borderProfile: Float32Array; // [outerBorderSat, outerBorderStd, artSatMean, artLumStd]
}

function sampleRegionAverage(
  img: ImageBufferLike,
  rx0: number,
  ry0: number,
  rx1: number,
  ry1: number
): [number, number, number] {
  const x0 = Math.max(0, Math.floor(img.width * rx0));
  const y0 = Math.max(0, Math.floor(img.height * ry0));
  const x1 = Math.min(img.width, Math.max(x0 + 1, Math.ceil(img.width * rx1)));
  const y1 = Math.min(img.height, Math.max(y0 + 1, Math.ceil(img.height * ry1)));

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      rSum += img.data[i];
      gSum += img.data[i + 1];
      bSum += img.data[i + 2];
      count++;
    }
  }

  if (count === 0) return [0, 0, 0];
  return [rSum / count, gSum / count, bSum / count];
}

/**
 * Extracts a compact, lighting-resilient visual descriptor from a normalized card image:
 *  - 256-bit horizontal dHash over upper artwork (x=0.08..0.92, y=0.10..0.62)
 *  - 4x4 spatial RGB vector (48 floats, mean-centered & unit-normalized)
 *  - 4-element border & saturation profile (separating full-bleed Alt Art & B&W Manga from Base)
 */
export function computeVisualDescriptor(img: ImageBufferLike): VisualDescriptor {
  const artX0 = 0.08;
  const artX1 = 0.92;
  const artY0 = 0.1;
  const artY1 = 0.62;

  // 1. 17x16 luminance grid -> 16x16 horizontal gradient dHash (256 bits)
  const lumGrid = new Float32Array(17 * 16);
  let artSatSum = 0;
  let artLumSum = 0;
  const cellLums = new Float32Array(17 * 16);

  for (let gy = 0; gy < 16; gy++) {
    const ry0 = artY0 + (gy / 16) * (artY1 - artY0);
    const ry1 = artY0 + ((gy + 1) / 16) * (artY1 - artY0);
    for (let gx = 0; gx < 17; gx++) {
      const rx0 = artX0 + (gx / 17) * (artX1 - artX0);
      const rx1 = artX0 + ((gx + 1) / 17) * (artX1 - artX0);
      const [r, g, b] = sampleRegionAverage(img, rx0, ry0, rx1, ry1);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

      const idx = gy * 17 + gx;
      lumGrid[idx] = lum;
      cellLums[idx] = lum / 255;
      artSatSum += sat;
      artLumSum += lum / 255;
    }
  }

  const dHash256 = new Uint8Array(256);
  for (let gy = 0; gy < 16; gy++) {
    for (let gx = 0; gx < 16; gx++) {
      dHash256[gy * 16 + gx] =
        lumGrid[gy * 17 + gx] > lumGrid[gy * 17 + gx + 1] ? 1 : 0;
    }
  }

  const totalCells = 17 * 16;
  const artSatMean = artSatSum / totalCells;
  const artLumMean = artLumSum / totalCells;
  let artLumVar = 0;
  for (let i = 0; i < totalCells; i++) {
    artLumVar += (cellLums[i] - artLumMean) ** 2;
  }
  const artLumStd = Math.sqrt(artLumVar / totalCells);

  // 2. 4x4 spatial RGB descriptor (48 floats)
  const spatialRgb48 = new Float32Array(48);
  let meanVal = 0;
  for (let gy = 0; gy < 4; gy++) {
    const ry0 = artY0 + (gy / 4) * (artY1 - artY0);
    const ry1 = artY0 + ((gy + 1) / 4) * (artY1 - artY0);
    for (let gx = 0; gx < 4; gx++) {
      const rx0 = artX0 + (gx / 4) * (artX1 - artX0);
      const rx1 = artX0 + ((gx + 1) / 4) * (artX1 - artX0);
      const [r, g, b] = sampleRegionAverage(img, rx0, ry0, rx1, ry1);
      const base = (gy * 4 + gx) * 3;
      spatialRgb48[base] = r / 255;
      spatialRgb48[base + 1] = g / 255;
      spatialRgb48[base + 2] = b / 255;
      meanVal += spatialRgb48[base] + spatialRgb48[base + 1] + spatialRgb48[base + 2];
    }
  }
  meanVal /= 48;
  let normSq = 0;
  for (let i = 0; i < 48; i++) {
    spatialRgb48[i] -= meanVal;
    normSq += spatialRgb48[i] * spatialRgb48[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < 48; i++) {
    spatialRgb48[i] /= norm;
  }

  // 3. Outer border ring statistics (standard frames have uniform border; Alt Arts bleed art to edge)
  const borderStrips: Array<[number, number, number]> = [
    sampleRegionAverage(img, 0.015, 0.08, 0.045, 0.45),
    sampleRegionAverage(img, 0.015, 0.45, 0.045, 0.85),
    sampleRegionAverage(img, 0.955, 0.08, 0.985, 0.45),
    sampleRegionAverage(img, 0.955, 0.45, 0.985, 0.85),
  ];
  let bSatSum = 0;
  const bLums: number[] = [];
  for (const [r, g, b] of borderStrips) {
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    bSatSum += mx > 0 ? (mx - mn) / mx : 0;
    bLums.push((0.299 * r + 0.587 * g + 0.114 * b) / 255);
  }
  const bLumMean = bLums.reduce((s, v) => s + v, 0) / bLums.length;
  const bLumStd = Math.sqrt(
    bLums.reduce((s, v) => s + (v - bLumMean) ** 2, 0) / bLums.length
  );

  const borderProfile = new Float32Array([
    bSatSum / borderStrips.length,
    bLumStd,
    artSatMean,
    artLumStd,
  ]);

  return { dHash256, spatialRgb48, borderProfile };
}

export function compareVisualDescriptors(
  probe: VisualDescriptor,
  ref: VisualDescriptor
): { combined: number; dHashSimilarity: number; colorSimilarity: number } {
  let hamming = 0;
  for (let i = 0; i < 256; i++) {
    if (probe.dHash256[i] !== ref.dHash256[i]) hamming++;
  }
  const dHashSimilarity = 1 - hamming / 256;

  let dot = 0;
  for (let i = 0; i < 48; i++) {
    dot += probe.spatialRgb48[i] * ref.spatialRgb48[i];
  }
  // Map cosine [-1..1] cleanly into [0..1]
  const colorSimilarity = Math.max(0, Math.min(1, (dot + 1) * 0.5));

  let borderDiff = 0;
  for (let i = 0; i < 4; i++) {
    borderDiff += Math.abs(probe.borderProfile[i] - ref.borderProfile[i]);
  }
  const borderSimilarity = Math.max(0, 1 - borderDiff / 1.6);

  const combined =
    0.6 * dHashSimilarity + 0.25 * colorSimilarity + 0.15 * borderSimilarity;

  return {
    combined: Number(combined.toFixed(4)),
    dHashSimilarity: Number(dHashSimilarity.toFixed(4)),
    colorSimilarity: Number(colorSimilarity.toFixed(4)),
  };
}

/**
 * Resolves card language ('EN' | 'JP') combining explicit user hint,
 * catalog variant availability, and horizontal stroke density in the card effect box.
 */
export function detectCardLanguageFromPixels(
  img: ImageBufferLike,
  card: CatalogCard,
  hint: LanguageHint
): CardLanguage {
  if (hint === 'EN') return card.nameEn ? 'EN' : 'JP';
  if (hint === 'JP') return card.nameJp ? 'JP' : 'EN';

  if (!card.nameEn && card.nameJp) return 'JP';
  if (card.nameEn && !card.nameJp) return 'EN';

  // Compare high-frequency horizontal stroke transitions in the effect text box
  const x0 = Math.floor(img.width * 0.14);
  const x1 = Math.floor(img.width * 0.86);
  const y0 = Math.floor(img.height * 0.73);
  const y1 = Math.floor(img.height * 0.84);

  let transitions = 0;
  let samples = 0;
  const stepY = Math.max(1, Math.floor((y1 - y0) / 16));

  for (let y = y0; y < y1; y += stepY) {
    let prevLum =
      0.299 * img.data[(y * img.width + x0) * 4] +
      0.587 * img.data[(y * img.width + x0) * 4 + 1] +
      0.114 * img.data[(y * img.width + x0) * 4 + 2];
    for (let x = x0 + 2; x < x1; x += 2) {
      const idx = (y * img.width + x) * 4;
      const lum =
        0.299 * img.data[idx] +
        0.587 * img.data[idx + 1] +
        0.114 * img.data[idx + 2];
      if (Math.abs(lum - prevLum) > 38) {
        transitions++;
      }
      prevLum = lum;
      samples++;
    }
  }

  const density = samples > 0 ? transitions / samples : 0;
  // Dense CJK glyphs produce higher horizontal stroke oscillation than Latin text
  return density > 0.34 ? 'JP' : 'EN';
}

const descriptorCache = new Map<string, Promise<VisualDescriptor | null>>();

function loadDescriptorFromUrl(url: string): Promise<VisualDescriptor | null> {
  const cached = descriptorCache.get(url);
  if (cached) return cached;

  const promise = new Promise<VisualDescriptor | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 5000);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 136;
        canvas.height = 190;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        resolve(computeVisualDescriptor(data));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });

  descriptorCache.set(url, promise);
  return promise;
}

export async function rankCandidateVariants(
  probeBuffer: ImageBufferLike,
  variants: readonly CatalogCard[],
  preferredLang: CardLanguage = 'EN'
): Promise<VariantCandidateScore[]> {
  if (variants.length === 0) return [];
  if (variants.length === 1) {
    return [
      {
        card: variants[0],
        visualScore: 1,
        dHashSimilarity: 1,
        colorSimilarity: 1,
      },
    ];
  }

  const probeDesc = computeVisualDescriptor(probeBuffer);
  const descriptors = await Promise.all(
    variants.map((card) => {
      const url = getProxiedCardImageUrl(card, preferredLang);
      return url ? loadDescriptorFromUrl(url) : Promise.resolve(null);
    })
  );

  const scored: VariantCandidateScore[] = variants.map((card, i) => {
    const refDesc = descriptors[i];
    if (!refDesc) {
      return {
        card,
        visualScore: card.variant === 'base' ? 0.5 : 0.45,
        dHashSimilarity: 0.5,
        colorSimilarity: 0.5,
      };
    }
    const cmp = compareVisualDescriptors(probeDesc, refDesc);
    return {
      card,
      visualScore: cmp.combined,
      dHashSimilarity: cmp.dHashSimilarity,
      colorSimilarity: cmp.colorSimilarity,
    };
  });

  scored.sort((a, b) => b.visualScore - a.visualScore);
  return scored;
}
