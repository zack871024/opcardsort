import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Flashlight,
  Play,
  ScanLine,
  Search,
  Sparkles,
  Undo2,
  Upload,
} from 'lucide-react';
import type {
  CardLanguage,
  CatalogCard,
  CatalogIndex,
  LanguageHint,
  RecognitionResult,
  ScannedSessionEntry,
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

export interface ScannerPanelProps {
  catalog: CatalogIndex | null;
  ocrReady: boolean;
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
}

export function ScannerPanel(props: ScannerPanelProps) {
  const {
    catalog,
    ocrReady,
    languageHint,
    activeRecognition,
    latestEntry,
    bins,
  } = props;

  const [cameraActive, setCameraActive] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [autoScan, setAutoScan] = useState(true);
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
  const lastScannedCodeRef = useRef<string | null>(null);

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
      setStatusMessage('Camera stopped');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusMessage(
        window.isSecureContext
          ? 'Browser camera API not supported — use Upload Photo or Sample Deck'
          : 'Live camera requires HTTPS or localhost — use Upload Photo on LAN HTTP'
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
      setCameraActive(true);
      setStatusMessage('Align One Piece card inside frame — code bottom-right');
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
    isAutoLoop = false,
    overrideHint?: LanguageHint
  ) => {
    if (!catalog || busy) return;
    setBusy(true);
    if (!isAutoLoop) {
      drawPreviewSnapshot(cardCanvas);
      setStatusMessage('Running on-device OCR + parallel artwork matcher…');
    }
    try {
      const res = await recognizeCardCanvas(
        cardCanvas,
        catalog,
        overrideHint ?? languageHint
      );
      if (!res) {
        if (!isAutoLoop) {
          setStatusMessage(
            'Card code not detected — align bottom-right code or pick manually below'
          );
        }
        lastScannedCodeRef.current = null;
        return;
      }
      if (isAutoLoop && lastScannedCodeRef.current === res.matchedCard.id) {
        return;
      }
      lastScannedCodeRef.current = res.matchedCard.id;
      await props.onRecognitionComplete(res);
      setStatusMessage(
        `Matched ${res.matchedCard.id} (${res.durationMs}ms · ${Math.round(
          res.combinedConfidence * 100
        )}% conf)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Recognition error: ${msg}`);
    } finally {
      setBusy(false);
    }
  };

  // Auto-scan background cadence while live camera is open
  useEffect(() => {
    if (!cameraActive || !autoScan || !catalog || !ocrReady) return;
    let cancelled = false;
    let timerId: number | undefined;

    const step = async () => {
      if (cancelled) return;
      const frame = captureLiveVideoToCanvas();
      if (frame) {
        await runCanvasRecognition(frame, true);
      }
      if (!cancelled) {
        timerId = window.setTimeout(() => void step(), 700);
      }
    };

    timerId = window.setTimeout(() => void step(), 750);
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraActive, autoScan, catalog, ocrReady, languageHint]);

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
      lastScannedCodeRef.current = null;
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
      lastScannedCodeRef.current = null;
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
      lastScannedCodeRef.current = null;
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

  return (
    <div className="workbench-col">
      <section className="station-panel" aria-label="Optical Card Scanner">
        <div className="panel-header">
          <div className="panel-title-group">
            <h2>Optical Scanner</h2>
            <p>63×88mm alignment · On-device OCR + Parallel Art Hash</p>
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
                Reads printed code (e.g. OP01-120) &amp; compares artwork on-device
                to distinguish Base, Alt-Art &amp; Manga Parallels.
              </span>
            </div>
          )}

          <div
            ref={reticleRef}
            className={`card-reticle${
              busy ? ' is-scanning' : latestEntry ? ' is-matched' : ''
            }`}
            aria-hidden="true"
          >
            <div className="reticle-roi-box">OP##-###</div>
          </div>

          <div className="viewfinder-hud" role="status" aria-live="polite">
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
              lastScannedCodeRef.current = null;
              const frame = captureLiveVideoToCanvas();
              if (frame) void runCanvasRecognition(frame, false);
            }}
          >
            <ScanLine size={15} />
            Scan Card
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

          {cameraActive && (
            <button
              id="btn-toggle-autoscan"
              type="button"
              className="btn btn-sm"
              aria-pressed={autoScan}
              onClick={() => setAutoScan((v) => !v)}
            >
              Auto: {autoScan ? 'ON' : 'OFF'}
            </button>
          )}

          <label className="btn" htmlFor="input-upload-card" style={{ cursor: 'pointer' }}>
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
              placeholder="Quick lookup / override (e.g. OP01-120, Shanks, DON)"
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

      {/* Active Match & Bin Callout Banner */}
      {matchedCard && latestEntry && (
        <section
          id="match-result-banner"
          className="match-banner"
          aria-label="Sorted card result"
        >
          <div
            className={`bin-callout-ribbon${
              bins.find((b) => b.binNumber === latestEntry.binNumber && b.count >= b.capacity)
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
              onClick={props.onUndoLastScan}
            >
              <Undo2 size={14} />
              Undo Scan
            </button>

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
          </div>
        </section>
      )}
    </div>
  );
}
