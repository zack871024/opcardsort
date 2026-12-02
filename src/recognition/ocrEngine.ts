import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreSimdUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import type { ImageBufferLike } from '../types/domain.ts';

let singletonWorkerPromise: Promise<Worker> | null = null;

async function resolveLangPath(): Promise<string> {
  if (typeof window === 'undefined') {
    return 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int';
  }
  try {
    const probe = await fetch('/api/tessdata/eng.traineddata.gz', { method: 'HEAD' });
    if (probe.ok) {
      return `${window.location.origin}/api/tessdata`;
    }
  } catch {
    // Fall back to public CDN if static-hosted without local middleware
  }
  return 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int';
}

export function getSharedOcrWorker(): Promise<Worker> {
  if (!singletonWorkerPromise) {
    singletonWorkerPromise = (async () => {
      const langPath = await resolveLangPath();
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: workerUrl,
        workerBlobURL: false,
        corePath: coreSimdUrl,
        langPath,
      });
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789- +!',
      });
      return worker;
    })().catch((err: unknown) => {
      singletonWorkerPromise = null;
      throw err;
    });
  }
  return singletonWorkerPromise;
}

export function imageBufferToCanvas(buf: ImageBufferLike): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = buf.width;
  canvas.height = buf.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const copy = new Uint8ClampedArray(buf.data.length);
    copy.set(buf.data);
    const imgData = new ImageData(copy, buf.width, buf.height);
    ctx.putImageData(imgData, 0, 0);
  }
  return canvas;
}

export async function recognizeBufferText(
  buf: ImageBufferLike
): Promise<{ text: string; confidence: number; previewDataUrl: string }> {
  const worker = await getSharedOcrWorker();
  const canvas = imageBufferToCanvas(buf);
  const previewDataUrl = canvas.toDataURL('image/jpeg', 0.78);
  const { data } = await worker.recognize(canvas);
  return {
    text: data.text ?? '',
    confidence: Number.isFinite(data.confidence) ? data.confidence : 0,
    previewDataUrl,
  };
}
