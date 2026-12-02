import type { SampleDeckItem } from '../types/domain.ts';

export const SAMPLE_DECK: readonly SampleDeckItem[] = [
  {
    sampleId: 'OP01-001',
    cardId: 'OP01-001',
    label: 'OP01-001 · Roronoa Zoro (Leader)',
    language: 'EN',
    highlightNote: 'Red Leader · Romance Dawn',
  },
  {
    sampleId: 'OP01-120',
    cardId: 'OP01-120',
    label: 'OP01-120 · Shanks (Base SEC · $5.26)',
    language: 'EN',
    highlightNote: '7-variant parallel group — Base SEC',
  },
  {
    sampleId: 'OP01-120_p1',
    cardId: 'OP01-120_p1',
    label: 'OP01-120_p1 · Shanks (Alt Art P1 · $71.73)',
    language: 'EN',
    highlightNote: '7-variant parallel group — Alt Art P1',
  },
  {
    sampleId: 'OP01-120_p2',
    cardId: 'OP01-120_p2',
    label: 'OP01-120_p2 · Shanks (Manga Parallel P2 · $1,532.80)',
    language: 'EN',
    highlightNote: '7-variant parallel group — Manga Rare Grail',
  },
  {
    sampleId: 'OP05-119_p1',
    cardId: 'OP05-119_p1',
    label: 'OP05-119_p1 · Monkey.D.Luffy (Gear 5 Alt Art)',
    language: 'EN',
    highlightNote: '11-variant Purple SEC Alt Art',
  },
  {
    sampleId: 'ST01-001',
    cardId: 'ST01-001',
    label: 'ST01-001 · Monkey.D.Luffy (Starter Deck)',
    language: 'EN',
    highlightNote: 'Starter Deck prefix OCR homoglyph test',
  },
  {
    sampleId: 'EB01-001',
    cardId: 'EB01-001',
    label: 'EB01-001 · Kouzuki Oden (Red/Green Multi-Color)',
    language: 'EN',
    highlightNote: 'Dual-color Leader routing test',
  },
  {
    sampleId: 'P-001',
    cardId: 'P-001',
    label: 'P-001 · Monkey.D.Luffy (Promo)',
    language: 'EN',
    highlightNote: 'Single-letter Promo prefix P-###',
  },
  {
    sampleId: 'OP01-051',
    cardId: 'OP01-051',
    label: 'OP01-051 · Eustass"Captain"Kid (Green C/R)',
    language: 'EN',
    highlightNote: 'Embedded quotes RFC 4180 CSV test',
  },
  {
    sampleId: 'EB03-020',
    cardId: 'EB03-020',
    label: 'EB03-020 · Extra Booster Character',
    language: 'EN',
    highlightNote: 'Extra Booster set routing',
  },
  {
    sampleId: 'OP05-119_p3',
    cardId: 'OP05-119_p3',
    label: 'OP05-119_p3 · モンキー・D・ルフィ (JP Exclusive)',
    language: 'JP',
    highlightNote: 'Japanese-only printing & language rule test',
  },
  {
    sampleId: 'DON',
    cardId: 'DON',
    label: 'DON!! · Standard Resource Card',
    language: 'EN',
    highlightNote: 'Synthetic DON!! detection & bulk bin routing',
  },
];

/**
 * Renders a crisp synthetic 600x838 DON!! card onto a canvas so testing DON!!
 * runs through the genuine canvas + OCR recognition pipeline.
 */
export function renderSyntheticDonCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 838;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#f6f3eb';
  ctx.fillRect(0, 0, 600, 838);

  ctx.strokeStyle = '#1b2028';
  ctx.lineWidth = 18;
  ctx.strokeRect(20, 20, 560, 798);

  ctx.fillStyle = '#c93b2b';
  ctx.fillRect(48, 220, 504, 240);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 116px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DON!!', 300, 380);

  ctx.fillStyle = '#141820';
  ctx.font = 'bold 46px monospace';
  ctx.fillText('YOUR TURN +1000', 300, 560);

  // Bottom-right stamp so ROI OCR also sees DON +1000 clearly
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(390, 765, 175, 48);
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 28px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('DON 1000', 477, 798);

  return canvas;
}
