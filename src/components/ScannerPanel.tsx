import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Flashlight,
  PackageCheck,
  Play,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Timer,
  Undo2,
  Upload,
} from 'lucide-react';
import type {
  CardLanguage,
  CatalogCard,
  CatalogIndex,
  ChaoticBag,
  LanguageHint,
  RecognitionResult,
  ScannedSessionEntry,
  SortMode,
  VirtualBinState,
} from '../types/domain.ts';
import {
  formatUsd,
  getCardDisplayName,
  getCardSetDisplayName,
  getProxiedCardImageUrl,
} from '../data/catalogRepository.ts';
import { SAMPLE_DECK, renderSyntheticDonCanvas } from '../data/sampleDeck.ts';
import {
  createManualRecognitionResult,
  normalizeSourceToCardCanvas,
  normalizeUploadedImageToCardCanvas,
  recognizeCardCanvas,
} from '../recognition/index.ts';
import { getBagCardCount } from '../sorting/index.ts';

const SCAN_DELAY_STORAGE_KEY = 'opcardsort.scanDelayMs.v1';

export interface ScannerPanelProps {
  catalog: CatalogIndex | null;
  ocrReady: boolean;
  sortMode: SortMode;
  openChaoticBag: ChaoticBag;
  languageHint: LanguageHint;
  onLanguageHintChange: (hint: LanguageHint) => void;
  activeRecognition: RecognitionResult | null;
  latestEntry: ScannedSessionEntry | null;
  bins: readonly VirtualBinState[];
  onRecognitionComplete: (result: RecognitionResult) => Promise<void>;
  onSelectVariantOverride: (variantCard: CatalogCard) => Promise<void>;
  onSwitchEntryLanguage: (lang: CardLanguage) => Promise<void>;
  onUndoLastScan: () => void;
  onRerouteLastScan: (targetBinNumber: number) => Promise<void>;
  onSealCurrentBag: () => void;
}

const SIG_W = 36;
const SIG_H = 50;

/**
 * Downsamples a card canvas into a tiny 36x50 luminance array to measure
 * frame-to-frame hand/card motion and detect physical card swaps.
 */
function computeFrameSignature(cardCanvas: HTMLCanvasElement): Uint8Array {
  const tiny = document.createElement('canvas');
  tiny.width = SIG_W;
  tiny.height = SIG_H;
  const ctx = tiny.getContext('2d', { willReadFrequently: true });
  const sig = new Uint8Array(SIG_W * SIG_H);
  if (!ctx) return sig;
  ctx.drawImage(cardCanvas, 0, 0, SIG_W, SIG_H);
  const data = ctx.getImageData(0, 0, SIG_W, SIG_H).data;
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    sig[j] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  }
  return sig;
}

function computeSignatureDelta(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length || a.length === 0) return 255;
  let diffSum = 0;
  for (let i = 0; i < a.length; i++) {
    diffSum += Math.abs(a[i] - b[i]);
  }
  return diffSum / a.length;
}

export function ScannerPanel(props: ScannerPanelProps) {
  const {
    catalog,
    ocrReady,
    sortMode,
    openChaoticBag,
    languageHint,
    activeRecognition,
    latestEntry,
    bins,
  } = props;

  const [cameraActive, setCameraActive] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanDelayMs, setScanDelayMs] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SCAN_DELAY_STORAGE_KEY));
      return Number.isFinite(saved) && saved >= 0 ? saved : 2500;
    } catch {
      return 2500;
    }
  });
  const [twoFrameConsensus, setTwoFrameConsensus] = useState(true);
  const [settleProgressPct, setSettleProgressPct] = useState(0);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState(
    'Ready — start phone camera, upload a card photo, or run the 12-card Sample Deck'
  );
  const [selectedSampleId, setSelectedSampleId] = useState<string>(
    SAMPLE_DECK[1].sampleId
  );
  const [manualQuery, setManualQuery] = useState('');
  const [rerouteSelection, setRerouteSelection] = useState<{
    entryId: string;
    bin: number;
  } | null>(null);
  const [showRoiDebug, setShowRoiDebug] = useState(false);

  const effectiveRerouteBin =
    latestEntry && rerouteSelection?.entryId === latestEntry.entryId
      ? rerouteSelection.bin
      : (latestEntry?.binNumber ?? 1);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const reticleRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lockedCardSignatureRef = useRef<Uint8Array | null>(null);
  const cooldownUntilRef = useRef<number>(0);

  useEffect(() => {
    try {
      localStorage.setItem(SCAN_DELAY_STORAGE_KEY, String(scanDelayMs));
    } catch {
      // Ignore storage errors
    }
  }, [scanDelayMs]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const manualResults = useMemo(() => {
    if (!catalog || manualQuery.trim().length < 2) return [];
    return catalog.search(manualQuery, 10);
  }, [catalog, manualQuery]);

  const drawPreviewSnapshot = (sourceCanvas: HTMLCanvasElement) => {
    const target = previewCanvasRef.current;
    if (!target) return;
    target.width = sourceCanvas.width;
    target.height = sourceCanvas.height;
    const ctx = target.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.drawImage(sourceCanvas, 0, 0);
    }
  };

  const toggleCamera = async () => {
    if (cameraActive) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setCameraActive(false);
      setTorchOn(false);
      setTorchSupported(false);
      setSettleProgressPct(0);
      setStatusMessage('Camera stopped');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusMessage(
        window.isSecureContext
          ? 'Browser camera API not supported — use Upload Photo or Sample Deck'
          : 'Live camera requires HTTPS (port :8443) — use Upload Photo on plain HTTP'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const track = stream.getVideoTracks()[0];
      if (track && 'getCapabilities' in track) {
        const caps = track.getCapabilities() as Record<string, unknown>;
        setTorchSupported(Boolean(caps.torch));
      }
      lockedCardSignatureRef.current = null;
      cooldownUntilRef.current = 0;
      setCameraActive(true);
      setStatusMessage(
        scanDelayMs === 0
          ? 'Manual mode — align card and tap Scan Card'
          : `Hold card steady for ${(scanDelayMs / 1000).toFixed(1)}s to lock focus & scan`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Camera unavailable (${msg}) — use Upload Photo or Sample Deck`);
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const captureLiveVideoToCanvas = (): HTMLCanvasElement | null => {
    const video = videoRef.current;
    const reticle = reticleRef.current;
    if (!video || !reticle || !video.videoWidth || !video.videoHeight) return null;

    const vRect = video.getBoundingClientRect();
    const rRect = reticle.getBoundingClientRect();
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(vRect.width / vw, vRect.height / vh);
    const offsetX = (vRect.width - vw * scale) / 2;
    const offsetY = (vRect.height - vh * scale) / 2;

    const sx = Math.max(0, (rRect.left - vRect.left - offsetX) / scale);
    const sy = Math.max(0, (rRect.top - vRect.top - offsetY) / scale);
    const sw = Math.min(vw - sx, rRect.width / scale);
    const sh = Math.min(vh - sy, rRect.height / scale);

    return normalizeSourceToCardCanvas(video, sx, sy, sw, sh);
  };

  const runCanvasRecognition = async (
    cardCanvas: HTMLCanvasElement,
    isLiveAuto = false,
    overrideHint?: LanguageHint
  ) => {
    if (!catalog || busy) return;
    setBusy(true);
    if (!isLiveAuto) {
      drawPreviewSnapshot(cardCanvas);
      setStatusMessage('Running on-device OCR + parallel artwork matcher…');
    } else {
      setStatusMessage('Card steady — verifying card code…');
    }

    try {
      const firstPass = await recognizeCardCanvas(
        cardCanvas,
        catalog,
        overrideHint ?? languageHint
      );

      if (!firstPass) {
        if (!isLiveAuto) {
          setStatusMessage(
            'Card code not detected — align bottom-right code or pick manually below'
          );
        } else {
          setStatusMessage('Code unclear — hold card flat & avoid sleeve glare…');
        }
        return;
      }

      let finalResult = firstPass;

      // Two-frame consensus check on live camera auto-scans for high accuracy
      if (isLiveAuto && twoFrameConsensus && cameraActive) {
        await new Promise<void>((r) => window.setTimeout(r, 240));
        const confirmFrame = captureLiveVideoToCanvas();
        if (confirmFrame) {
          const secondPass = await recognizeCardCanvas(
            confirmFrame,
            catalog,
            overrideHint ?? languageHint
          );
          if (!secondPass || secondPass.normalizedCode !== firstPass.normalizedCode) {
            setStatusMessage(
              'Focus shifting (frames disagreed) — holding for clean read…'
            );
            return;
          }
          if (secondPass.combinedConfidence >= firstPass.combinedConfidence) {
            finalResult = secondPass;
          }
        }
      }

      lockedCardSignatureRef.current = computeFrameSignature(cardCanvas);
      const postCooldown = Math.max(2200, scanDelayMs);
      cooldownUntilRef.current = Date.now() + postCooldown;
      setSettleProgressPct(0);

      await props.onRecognitionComplete(finalResult);
      setStatusMessage(
        `Locked ${finalResult.matchedCard.id} (${Math.round(
          finalResult.combinedConfidence * 100
        )}% conf) — swap next card`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Recognition error: ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  // Motion-stabilized + delayed Auto-Scan state machine
  useEffect(() => {
    if (!cameraActive || scanDelayMs === 0 || !catalog || !ocrReady) {
      return;
    }

    let cancelled = false;
    let timerId: number | undefined;
    let prevSig: Uint8Array | null = null;
    let steadySince: number | null = null;
    let cardSwappedSinceLastLock = lockedCardSignatureRef.current === null;

    const tickIntervalMs = 220;

    const poll = async () => {
      if (cancelled) return;
      const now = Date.now();

      // 1. Respect post-scan cooldown so user has plenty of time to pull card out
      if (now < cooldownUntilRef.current) {
        const remainSec = ((cooldownUntilRef.current - now) / 1000).toFixed(1);
        setSettleProgressPct(0);
        setStatusMessage(`Sorted! Swap next card (${remainSec}s cooldown)…`);
        timerId = window.setTimeout(() => void poll(), tickIntervalMs);
        return;
      }

      const frame = captureLiveVideoToCanvas();
      if (!frame || busy) {
        timerId = window.setTimeout(() => void poll(), tickIntervalMs);
        return;
      }

      const sig = computeFrameSignature(frame);

      // 2. Require visible change from the previously scanned card so we never double-scan
      if (!cardSwappedSinceLastLock && lockedCardSignatureRef.current) {
        const swapDelta = computeSignatureDelta(sig, lockedCardSignatureRef.current);
        if (swapDelta > 13) {
          cardSwappedSinceLastLock = true;
          steadySince = null;
        } else {
          setSettleProgressPct(0);
          setStatusMessage('Same card in frame — place next card to continue');
          prevSig = sig;
          timerId = window.setTimeout(() => void poll(), tickIntervalMs);
          return;
        }
      }

      // 3. Check motion stability against previous 220ms sample
      const motionDelta = prevSig ? computeSignatureDelta(sig, prevSig) : 0;
      prevSig = sig;

      if (motionDelta > 11) {
        // Hand or card is still moving — reset settle timer
        steadySince = null;
        setSettleProgressPct(0);
        setStatusMessage('Motion detected — hold card steady to focus…');
        timerId = window.setTimeout(() => void poll(), tickIntervalMs);
        return;
      }

      if (steadySince === null) {
        steadySince = now;
      }

      const elapsedSteady = now - steadySince;
      const pct = Math.min(100, Math.round((elapsedSteady / scanDelayMs) * 100));
      setSettleProgressPct(pct);

      if (elapsedSteady < scanDelayMs) {
        const leftSec = Math.max(0.1, (scanDelayMs - elapsedSteady) / 1000).toFixed(1);
        setStatusMessage(`Focusing steady card… scanning in ${leftSec}s`);
        timerId = window.setTimeout(() => void poll(), tickIntervalMs);
        return;
      }

      // 4. Card has been completely steady for scanDelayMs — run recognition!
      steadySince = null;
      setSettleProgressPct(100);
      await runCanvasRecognition(frame, true);
      cardSwappedSinceLastLock = lockedCardSignatureRef.current === null;

      if (!cancelled) {
        timerId = window.setTimeout(() => void poll(), tickIntervalMs);
      }
    };

    timerId = window.setTimeout(() => void poll(), 350);
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraActive, scanDelayMs, twoFrameConsensus, catalog, ocrReady, languageHint, busy]);

  const handleFileUpload = async (file: File | undefined) => {
    if (!file || !catalog) return;
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not decode uploaded image'));
        img.src = objectUrl;
      });
      const cardCanvas = normalizeUploadedImageToCardCanvas(img);
      lockedCardSignatureRef.current = null;
      await runCanvasRecognition(cardCanvas, false);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Upload scan failed');
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const handleScanSampleCard = async () => {
    if (!catalog || busy) return;
    const sample =
      SAMPLE_DECK.find((s) => s.sampleId === selectedSampleId) ?? SAMPLE_DECK[0];

    if (sample.cardId === 'DON') {
      const donCanvas = renderSyntheticDonCanvas();
      lockedCardSignatureRef.current = null;
      await runCanvasRecognition(donCanvas, false, sample.language);
      return;
    }

    const card = catalog.getCardById(sample.cardId);
    if (!card) return;

    const proxiedUrl = getProxiedCardImageUrl(card, sample.language);
    if (!proxiedUrl) {
      const fallback = createManualRecognitionResult(card, catalog, sample.language);
      await props.onRecognitionComplete(fallback);
      return;
    }

    setBusy(true);
    setStatusMessage(`Loading ${sample.cardId} artwork into optical pipeline…`);
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Sample card image fetch failed'));
        img.src = proxiedUrl;
      });
      const cardCanvas = normalizeUploadedImageToCardCanvas(img);
      setBusy(false);
      lockedCardSignatureRef.current = null;
      const effectiveHint: LanguageHint =
        languageHint === 'AUTO' ? sample.language : languageHint;
      await runCanvasRecognition(cardCanvas, false, effectiveHint);
    } catch {
      setBusy(false);
      const fallback = createManualRecognitionResult(card, catalog, sample.language);
      await props.onRecognitionComplete(fallback);
    }
  };

  const handleManualPick = async (card: CatalogCard) => {
    if (!catalog) return;
    setManualQuery('');
    const result = createManualRecognitionResult(card, catalog, languageHint);
    await props.onRecognitionComplete(result);
    setStatusMessage(`Manually routed ${card.id}`);
  };

  const matchedCard = latestEntry?.card ?? activeRecognition?.matchedCard ?? null;
  const activeLang = latestEntry?.language ?? activeRecognition?.detectedLanguage ?? 'EN';
  const matchedArtUrl = matchedCard
    ? getProxiedCardImageUrl(matchedCard, activeLang)
    : null;
  const candidateScores = activeRecognition?.candidates ?? [];
  const openBagCount = getBagCardCount(openChaoticBag);
  const openBagReachedTarget = openBagCount >= openChaoticBag.targetSize;

  return (
    <div className="workbench-col">
      <section className="station-panel" aria-label="Optical Card Scanner">
        <div className="panel-header">
          <div className="panel-title-group">
            <h2>Optical Scanner</h2>
            <p>Motion-stabilized focus delay · 2-frame OCR verification</p>
          </div>
          <select
            id="select-scan-language"
            aria-label="Scan language hint"
            className="select-control"
            style={{ width: 'auto' }}
            value={languageHint}
            onChange={(e) =>
              props.onLanguageHintChange(e.target.value as LanguageHint)
            }
          >
            <option value="AUTO">Lang: Auto</option>
            <option value="EN">Lang: EN</option>
            <option value="JP">Lang: JP</option>
          </select>
        </div>

        <div
          className={`viewfinder-stage${cameraActive ? ' is-camera-live' : ''}`}
        >
          <canvas
            ref={previewCanvasRef}
            className="preview-canvas"
            aria-hidden="true"
          />
          <video ref={videoRef} playsInline muted aria-label="Live camera feed" />

          {!cameraActive && !activeRecognition && (
            <div className="viewfinder-placeholder">
              <ScanLine size={32} />
              <strong>Point phone camera or test a sample card</strong>
              <span style={{ fontSize: 12 }}>
                Waits for card to hold steady before reading printed code &amp;
                matching Base / Alt-Art / Manga artwork.
              </span>
            </div>
          )}

          <div
            ref={reticleRef}
            className={`card-reticle${
              busy || settleProgressPct > 0
                ? ' is-scanning'
                : latestEntry
                  ? ' is-matched'
                  : ''
            }`}
            aria-hidden="true"
          >
            <div className="reticle-roi-box">OP##-###</div>
          </div>

          {/* Visual Settle Delay Progress Bar */}
          {cameraActive && settleProgressPct > 0 && (
            <div
              style={{
                position: 'absolute',
                left: 10,
                right: 10,
                top: 10,
                height: 6,
                borderRadius: 99,
                background: 'hsl(220 25% 10% / 0.75)',
                overflow: 'hidden',
                zIndex: 4,
              }}
            >
              <div
                style={{
                  width: `${settleProgressPct}%`,
                  height: '100%',
                  background: 'var(--brass)',
                  transition: 'width 0.18s linear',
                }}
              />
            </div>
          )}

          <div className="viewfinder-hud" role="status" aria-live="polite">
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {!catalog
                ? 'Loading 5,580 EN/JP card variants…'
                : !ocrReady
                  ? 'Initializing local WASM OCR…'
                  : statusMessage}
            </span>
            {activeRecognition && (
              <span className="mono" style={{ flex: 'none' }}>
                {activeRecognition.durationMs}ms
              </span>
            )}
          </div>
        </div>

        {/* Camera & Scan Pace Controls */}
        <div className="scanner-toolbar">
          <button
            id="btn-toggle-camera"
            type="button"
            className={`btn ${cameraActive ? '' : 'btn-brass'}`}
            onClick={() => void toggleCamera()}
          >
            {cameraActive ? <CameraOff size={15} /> : <Camera size={15} />}
            {cameraActive ? 'Stop Cam' : 'Phone Camera'}
          </button>

          <button
            id="btn-capture-frame"
            type="button"
            className="btn btn-brass btn-grow"
            disabled={!cameraActive || busy || !ocrReady}
            onClick={() => {
              lockedCardSignatureRef.current = null;
              cooldownUntilRef.current = 0;
              const frame = captureLiveVideoToCanvas();
              if (frame) void runCanvasRecognition(frame, false);
            }}
          >
            <ScanLine size={15} />
            Scan Now
          </button>

          {cameraActive && torchSupported && (
            <button
              id="btn-toggle-torch"
              type="button"
              className="btn"
              onClick={() => void toggleTorch()}
              aria-pressed={torchOn}
              title="Toggle flashlight"
            >
              <Flashlight size={15} />
            </button>
          )}

          <label
            className="btn"
            htmlFor="input-upload-card"
            style={{ cursor: 'pointer' }}
          >
            <Upload size={15} />
            Photo
          </label>
          <input
            id="input-upload-card"
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => {
              void handleFileUpload(e.target.files?.[0]);
              e.currentTarget.value = '';
            }}
          />
        </div>

        {/* Scan Hold Delay & 2-Frame Accuracy Controls */}
        <div className="rules-grid">
          <div className="form-field">
            <label htmlFor="select-scan-delay">
              <Timer size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Auto-Scan Steady Delay
            </label>
            <select
              id="select-scan-delay"
              className="select-control"
              value={scanDelayMs}
              onChange={(e) => {
                setSettleProgressPct(0);
                setScanDelayMs(Number(e.target.value));
              }}
            >
              <option value={1200}>Fast (1.2s steady)</option>
              <option value={2000}>Balanced (2.0s steady)</option>
              <option value={2500}>Recommended (2.5s steady)</option>
              <option value={3500}>Relaxed (3.5s steady)</option>
              <option value={5000}>Slow / Careful (5.0s steady)</option>
              <option value={0}>Manual Tap Only (Auto Off)</option>
            </select>
          </div>

          <div className="form-field" style={{ justifyContent: 'flex-end' }}>
            <label className="checkbox-row" htmlFor="chk-two-frame-consensus">
              <span>
                <ShieldCheck
                  size={13}
                  style={{ verticalAlign: 'text-bottom', marginRight: 4 }}
                />
                2-Frame Verify (Accuracy)
              </span>
              <input
                id="chk-two-frame-consensus"
                type="checkbox"
                checked={twoFrameConsensus}
                onChange={(e) => setTwoFrameConsensus(e.target.checked)}
              />
            </label>
          </div>
        </div>

        {/* 12-Card Sample Test Deck */}
        <div className="form-field">
          <label htmlFor="select-sample-card">
            Built-in 12-Card Optical Test Deck (real canvas OCR + visual hash)
          </label>
          <div className="sample-deck-bar">
            <select
              id="select-sample-card"
              className="select-control"
              value={selectedSampleId}
              onChange={(e) => setSelectedSampleId(e.target.value)}
            >
              {SAMPLE_DECK.map((item) => (
                <option key={item.sampleId} value={item.sampleId}>
                  {item.label}
                </option>
              ))}
            </select>
            <button
              id="btn-scan-sample"
              type="button"
              className="btn btn-brass"
              disabled={!catalog || !ocrReady || busy}
              onClick={() => void handleScanSampleCard()}
            >
              <Play size={14} />
              Test Scan
            </button>
          </div>
        </div>

        {/* Quick Manual Search / Foil-Glare Override */}
        <div className="manual-omnibox-wrap">
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <Search
              size={14}
              style={{ position: 'absolute', left: 10, color: 'var(--text-muted)' }}
            />
            <input
              id="input-manual-search"
              type="search"
              className="input-control"
              style={{ paddingLeft: 30 }}
              placeholder="Quick add / override (e.g. OP01-120, Shanks, DON)"
              value={manualQuery}
              onChange={(e) => setManualQuery(e.target.value)}
            />
          </div>

          {manualResults.length > 0 && (
            <div className="omnibox-dropdown" role="listbox">
              {manualResults.map((c) => (
                <button
                  key={c.id}
                  id={`btn-manual-pick-${c.id}`}
                  data-card-id={c.id}
                  type="button"
                  className="omnibox-item"
                  onClick={() => void handleManualPick(c)}
                >
                  <span>
                    <strong className="mono">{c.id}</strong> ·{' '}
                    {getCardDisplayName(c, languageHint === 'JP' ? 'JP' : 'EN')}{' '}
                    <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                      ({c.variantLabel})
                    </span>
                  </span>
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {formatUsd(c.priceEn ?? c.priceJp)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Active Match & Bin / Chaotic Bag Callout Banner */}
      {matchedCard && latestEntry && (
        <section
          id="match-result-banner"
          className="match-banner"
          aria-label="Sorted card result"
        >
          {sortMode === 'chaotic' && latestEntry.bagId ? (
            <div
              className={`bin-callout-ribbon${openBagReachedTarget ? ' is-full' : ''}`}
            >
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.08em' }}>
                  {openBagReachedTarget
                    ? 'BAG TARGET REACHED — READY TO SEAL!'
                    : 'CHAOTIC SORT — PACK INTO BAG'}
                </div>
                <div className="bin-callout-number">{latestEntry.bagId}</div>
              </div>
              <div className="bin-callout-label">
                <div>Slot #{latestEntry.bagSlot ?? openBagCount}</div>
                <div style={{ fontSize: 11.5, opacity: 0.9 }}>
                  {openBagCount} / {openChaoticBag.targetSize} cards
                </div>
              </div>
            </div>
          ) : (
            <div
              className={`bin-callout-ribbon${
                bins.find(
                  (b) => b.binNumber === latestEntry.binNumber && b.count >= b.capacity
                )
                  ? ' is-full'
                  : ''
              }`}
            >
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.08em' }}>
                  PLACE CARD IN CHUTE
                </div>
                <div className="bin-callout-number">BIN {latestEntry.binNumber}</div>
              </div>
              <div className="bin-callout-label">{latestEntry.binLabel}</div>
            </div>
          )}

          {sortMode === 'chaotic' && openBagCount > 0 && (
            <button
              id="btn-scanner-seal-bag"
              type="button"
              className="btn btn-brass"
              onClick={props.onSealCurrentBag}
            >
              <PackageCheck size={15} />
              Seal {openChaoticBag.bagId} ({openBagCount} cards) &amp; Start Next Bag
            </button>
          )}

          <div className="match-card-summary">
            <div className="card-art-frame">
              {matchedArtUrl ? (
                <img
                  src={matchedArtUrl}
                  alt={getCardDisplayName(matchedCard, activeLang)}
                />
              ) : (
                <span>{matchedCard.code}</span>
              )}
            </div>

            <div className="match-meta-stack">
              <h3>{getCardDisplayName(matchedCard, activeLang)}</h3>
              <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {matchedCard.id} · {matchedCard.variantLabel}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                {getCardSetDisplayName(matchedCard, activeLang)}
              </div>

              <div className="badge-row">
                <span className={`meta-tag${matchedCard.isParallel ? ' is-hit' : ''}`}>
                  {matchedCard.rarity}
                  {matchedCard.isParallel ? ' ★' : ''}
                </span>
                {matchedCard.colors.map((col) => (
                  <span key={col} className="meta-tag">
                    <span className={`color-pip c-${col.toLowerCase()}`} />
                    {col}
                  </span>
                ))}
                <span className={`meta-tag${latestEntry.priceExact ? ' is-exact' : ''}`}>
                  {formatUsd(latestEntry.unitPriceUsd)}{' '}
                  {latestEntry.priceExact ? 'Market' : 'Est.'}
                </span>
              </div>

              <div className="badge-row" style={{ marginTop: 2 }}>
                <button
                  id="btn-entry-lang-en"
                  type="button"
                  className={`btn btn-sm${activeLang === 'EN' ? ' btn-brass' : ''}`}
                  onClick={() => void props.onSwitchEntryLanguage('EN')}
                >
                  EN
                </button>
                <button
                  id="btn-entry-lang-jp"
                  type="button"
                  className={`btn btn-sm${activeLang === 'JP' ? ' btn-brass' : ''}`}
                  onClick={() => void props.onSwitchEntryLanguage('JP')}
                >
                  JP
                </button>
                {activeRecognition?.roiPreviewDataUrl && (
                  <button
                    id="btn-toggle-roi-debug"
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowRoiDebug((v) => !v)}
                  >
                    ROI OCR
                  </button>
                )}
              </div>
            </div>
          </div>

          {showRoiDebug && activeRecognition?.roiPreviewDataUrl && (
            <div
              style={{
                padding: 8,
                borderRadius: 8,
                background: 'var(--bg-recessed)',
                fontSize: 11,
              }}
            >
              <img
                src={activeRecognition.roiPreviewDataUrl}
                alt="Preprocessed bottom-right card code ROI"
                style={{ width: '100%', borderRadius: 4, background: '#fff' }}
              />
              <div className="mono" style={{ marginTop: 4 }}>
                OCR Raw: &quot;{activeRecognition.rawOcrText}&quot; →{' '}
                {activeRecognition.normalizedCode}
              </div>
            </div>
          )}

          {/* 1-Tap Parallel Variant Switcher Strip */}
          {candidateScores.length > 1 && (
            <div className="variant-strip-wrap">
              <div className="variant-strip-header">
                <span>
                  <Sparkles size={12} style={{ verticalAlign: 'middle' }} />{' '}
                  {candidateScores.length} printings share {matchedCard.code} (tap to
                  switch)
                </span>
                {activeRecognition?.ambiguousVariant && (
                  <span style={{ color: 'var(--brass)', fontWeight: 700 }}>
                    Verify Parallel
                  </span>
                )}
              </div>
              <div className="variant-pills">
                {candidateScores.map((cand) => {
                  const thumb = getProxiedCardImageUrl(cand.card, activeLang);
                  const isSelected = cand.card.id === matchedCard.id;
                  return (
                    <button
                      key={cand.card.id}
                      id={`btn-variant-${cand.card.variant}`}
                      type="button"
                      className={`variant-pill-btn${isSelected ? ' is-selected' : ''}`}
                      onClick={() => void props.onSelectVariantOverride(cand.card)}
                    >
                      {thumb ? (
                        <img src={thumb} alt={cand.card.variantLabel} loading="lazy" />
                      ) : (
                        <span className="mono">{cand.card.variant}</span>
                      )}
                      <span>{cand.card.variant.toUpperCase()}</span>
                      <span className="mono" style={{ color: 'var(--text-muted)' }}>
                        {Math.round(cand.visualScore * 100)}%
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Undo & Manual Bin Re-route */}
          <div className="match-footer-actions">
            <button
              id="btn-undo-last-scan"
              type="button"
              className="btn btn-sm"
              onClick={() => {
                lockedCardSignatureRef.current = null;
                props.onUndoLastScan();
              }}
            >
              <Undo2 size={14} />
              Undo Scan
            </button>

            {sortMode !== 'chaotic' && (
              <div className="reroute-inline">
                <select
                  id="select-reroute-bin"
                  aria-label="Re-route target bin"
                  className="select-control"
                  style={{ height: 32, fontSize: 12, width: 'auto' }}
                  value={effectiveRerouteBin}
                  onChange={(e) =>
                    setRerouteSelection({
                      entryId: latestEntry.entryId,
                      bin: Number(e.target.value),
                    })
                  }
                >
                  {bins.map((b) => (
                    <option key={b.binNumber} value={b.binNumber}>
                      Bin {b.binNumber}: {b.shortTag}
                    </option>
                  ))}
                </select>
                <button
                  id="btn-reroute-apply"
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void props.onRerouteLastScan(effectiveRerouteBin)}
                >
                  Re-route
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
