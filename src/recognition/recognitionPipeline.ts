import type {
  CardLanguage,
  CatalogCard,
  CatalogIndex,
  ImageBufferLike,
  LanguageHint,
  RecognitionResult,
  VariantCandidateScore,
} from '../types/domain.ts';
import { SYNTHETIC_DON_CARD } from '../data/catalogRepository.ts';
import { extractPreprocessedRoiBuffer, resolveCardCodeFromText } from './codeMatcher.ts';
import { recognizeBufferText } from './ocrEngine.ts';
import {
  detectCardLanguageFromPixels,
  rankCandidateVariants,
} from './visualMatcher.ts';

export const STANDARD_CARD_WIDTH = 600;
export const STANDARD_CARD_HEIGHT = 838;
export const STANDARD_CARD_ASPECT = 63 / 88;

export function normalizeSourceToCardCanvas(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = STANDARD_CARD_WIDTH;
  canvas.height = STANDARD_CARD_HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, STANDARD_CARD_WIDTH, STANDARD_CARD_HEIGHT);
  }
  return canvas;
}

export function normalizeUploadedImageToCardCanvas(
  img: HTMLImageElement | HTMLCanvasElement
): HTMLCanvasElement {
  const w = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width;
  const h = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height;
  const ratio = w / Math.max(1, h);

  if (ratio >= 0.62 && ratio <= 0.82) {
    return normalizeSourceToCardCanvas(img, 0, 0, w, h);
  }

  let cropH = h * 0.9;
  let cropW = cropH * STANDARD_CARD_ASPECT;
  if (cropW > w * 0.94) {
    cropW = w * 0.94;
    cropH = cropW / STANDARD_CARD_ASPECT;
  }
  return normalizeSourceToCardCanvas(
    img,
    (w - cropW) / 2,
    (h - cropH) / 2,
    cropW,
    cropH
  );
}

export function getCanvasImageBuffer(canvas: HTMLCanvasElement): ImageBufferLike {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('2D context unavailable');
  }
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    data: imgData.data,
    width: imgData.width,
    height: imgData.height,
  };
}

export async function recognizeCardCanvas(
  cardCanvas: HTMLCanvasElement,
  catalog: CatalogIndex,
  languageHint: LanguageHint = 'AUTO'
): Promise<RecognitionResult | null> {
  const t0 = performance.now();
  const cardBuffer = getCanvasImageBuffer(cardCanvas);
  const validCodeSet = new Set(catalog.allCodes);

  // Calibrated multi-pass ROIs on 600x838 One Piece cards
  const roiPasses = [
    { rx: 0.66, ry: 0.918, rw: 0.28, rh: 0.054, scale: 4, invert: false },
    { rx: 0.66, ry: 0.918, rw: 0.28, rh: 0.054, scale: 4, invert: true },
    { rx: 0.56, ry: 0.895, rw: 0.41, rh: 0.082, scale: 3.5, invert: false },
    { rx: 0.56, ry: 0.895, rw: 0.41, rh: 0.082, scale: 3.5, invert: true },
  ];

  let matchedCode: string | null = null;
  let isDon = false;
  let bestOcrConf = 0;
  let combinedRawText = '';
  let roiPreviewDataUrl: string | undefined;
  let suffixHint: string | null = null;

  for (const pass of roiPasses) {
    const roiBuf = extractPreprocessedRoiBuffer(cardBuffer, pass);
    const ocr = await recognizeBufferText(roiBuf);
    if (!roiPreviewDataUrl) {
      roiPreviewDataUrl = ocr.previewDataUrl;
    }
    combinedRawText += `${ocr.text.trim()} `;
    const outcome = resolveCardCodeFromText(ocr.text, validCodeSet);
    if (outcome.suffixHint && !suffixHint) {
      suffixHint = outcome.suffixHint;
    }
    if (outcome.matchedCode) {
      matchedCode = outcome.matchedCode;
      isDon = outcome.isDon;
      bestOcrConf = Math.max(ocr.confidence, 65);
      break;
    }
  }

  // Fallback: if only 3-digit suffix (e.g. "-120" on dark/foil SEC border) was read,
  // compare visual descriptors across base cards sharing that suffix (~15-20 cards max)!
  if (!matchedCode && suffixHint) {
    const suffixTarget = `-${suffixHint}`;
    const candidateBaseCards: CatalogCard[] = [];
    for (const code of catalog.allCodes) {
      if (code.endsWith(suffixTarget)) {
        const vars = catalog.getVariantsByCode(code);
        if (vars.length > 0) candidateBaseCards.push(vars[0]);
      }
    }
    if (candidateBaseCards.length > 0 && candidateBaseCards.length <= 45) {
      const preferred: CardLanguage = languageHint === 'JP' ? 'JP' : 'EN';
      const rankedBases = await rankCandidateVariants(cardBuffer, candidateBaseCards, preferred);
      if (rankedBases.length > 0 && rankedBases[0].visualScore >= 0.68) {
        matchedCode = rankedBases[0].card.code;
        bestOcrConf = 58;
      }
    }
  }

  if (!matchedCode) {
    return null;
  }

  if (isDon || matchedCode === 'DON') {
    const donCard = catalog.getCardById('DON') ?? SYNTHETIC_DON_CARD;
    const detectedLanguage: CardLanguage = languageHint === 'JP' ? 'JP' : 'EN';
    return {
      matchedCard: donCard,
      candidates: [
        {
          card: donCard,
          visualScore: 1,
          dHashSimilarity: 1,
          colorSimilarity: 1,
        },
      ],
      detectedLanguage,
      rawOcrText: combinedRawText.trim(),
      normalizedCode: 'DON',
      ocrConfidence: bestOcrConf,
      visualConfidence: 1,
      combinedConfidence: 0.92,
      ambiguousVariant: false,
      method: 'don-detect',
      roiPreviewDataUrl,
      durationMs: Math.round(performance.now() - t0),
    };
  }

  const variants = catalog.getVariantsByCode(matchedCode);
  if (variants.length === 0) return null;

  const preferredLangForRef: CardLanguage = languageHint === 'JP' ? 'JP' : 'EN';
  const candidates: VariantCandidateScore[] = await rankCandidateVariants(
    cardBuffer,
    variants,
    preferredLangForRef
  );

  const top = candidates[0];
  const second = candidates[1];
  const margin = second ? top.visualScore - second.visualScore : 1;
  const ambiguousVariant = variants.length > 1 && margin < 0.08;

  const detectedLanguage = detectCardLanguageFromPixels(
    cardBuffer,
    top.card,
    languageHint
  );

  const visualConfidence = top.visualScore;
  const combinedConfidence = Number(
    (0.55 * (bestOcrConf / 100) + 0.45 * visualConfidence).toFixed(3)
  );

  return {
    matchedCard: top.card,
    candidates,
    detectedLanguage,
    rawOcrText: combinedRawText.trim(),
    normalizedCode: matchedCode,
    ocrConfidence: Math.round(bestOcrConf),
    visualConfidence,
    combinedConfidence,
    ambiguousVariant,
    method: variants.length > 1 ? 'ocr+visual' : 'ocr-single',
    roiPreviewDataUrl,
    durationMs: Math.round(performance.now() - t0),
  };
}

export function createManualRecognitionResult(
  card: CatalogCard,
  catalog: CatalogIndex,
  languageHint: LanguageHint = 'AUTO'
): RecognitionResult {
  const variants = catalog.getVariantsByCode(card.code);
  const candidates: VariantCandidateScore[] = (
    variants.length > 0 ? variants : [card]
  ).map((v) => ({
    card: v,
    visualScore: v.id === card.id ? 1 : 0.5,
    dHashSimilarity: v.id === card.id ? 1 : 0.5,
    colorSimilarity: v.id === card.id ? 1 : 0.5,
  }));
  candidates.sort((a, b) => b.visualScore - a.visualScore);

  let detectedLanguage: CardLanguage = 'EN';
  if (languageHint === 'JP') detectedLanguage = 'JP';
  else if (languageHint === 'EN') detectedLanguage = 'EN';
  else if (!card.nameEn && card.nameJp) detectedLanguage = 'JP';

  return {
    matchedCard: card,
    candidates,
    detectedLanguage,
    rawOcrText: card.code,
    normalizedCode: card.code,
    ocrConfidence: 100,
    visualConfidence: 1,
    combinedConfidence: 1,
    ambiguousVariant: false,
    method: 'manual',
    durationMs: 1,
  };
}
