import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Layers,
  ListChecks,
  Moon,
  Package,
  ScanLine,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CardCondition,
  CardLanguage,
  CatalogCard,
  CatalogIndex,
  ChaoticBagStoreState,
  HardwareConnectionState,
  HardwareTelemetryEvent,
  HardwareTransportKind,
  LanguageHint,
  RecognitionResult,
  ScannedSessionEntry,
  SortConfig,
} from './types/domain.ts';
import { loadCatalogIndex } from './data/catalogRepository.ts';
import { getSharedOcrWorker } from './recognition/index.ts';
import {
  addCardToOpenBag,
  computeVirtualBins,
  createNewSessionId,
  deleteChaoticBag,
  deriveDynamicSetOrder,
  evaluateSortDecision,
  fetchServerChaoticBagState,
  getBagCardCount,
  getOpenChaoticBag,
  loadLocalChaoticBagState,
  loadPersistedEntries,
  loadPersistedSessionId,
  loadPersistedSortConfig,
  pickCardFromBag,
  pushServerChaoticBagState,
  removeBagSlotItem,
  saveLocalChaoticBagState,
  savePersistedEntries,
  savePersistedSessionId,
  savePersistedSortConfig,
  sealActiveBagAndOpenNext,
  updateOpenBagLastItem,
  updateOpenBagMetadata,
} from './sorting/index.ts';
import {
  HardwareController,
  getDefaultHardwareEndpoint,
  transportToRouteStatus,
} from './hardware/index.ts';
import {
  buildChaoticBagsCsv,
  buildStoreManifestCsv,
  buildTcgplayerCsv,
  triggerCsvDownload,
} from './export/index.ts';
import { ScannerPanel } from './components/ScannerPanel.tsx';
import { SimulatorAndRulesPanel } from './components/SimulatorAndRulesPanel.tsx';
import { ChaoticBagsPanel } from './components/ChaoticBagsPanel.tsx';
import { InventoryAndHardwarePanel } from './components/InventoryAndHardwarePanel.tsx';

type MobileWorkspaceTab =
  | 'scanner'
  | 'bags'
  | 'bins'
  | 'rules'
  | 'inventory'
  | 'hardware';

let sharedAudioCtx: AudioContext | null = null;
function playSortTone(isHighValueHit: boolean): void {
  try {
    navigator.vibrate?.(isHighValueHit ? [35, 30, 55] : 25);
    sharedAudioCtx ??= new AudioContext();
    const now = sharedAudioCtx.currentTime;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = isHighValueHit ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isHighValueHit ? 660 : 520, now);
    if (isHighValueHit) {
      osc.frequency.setValueAtTime(990, now + 0.07);
    }
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain).connect(sharedAudioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

function makeEntryId(): string {
  return `ENT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [mobileTab, setMobileTab] = useState<MobileWorkspaceTab>('scanner');
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : true
  );

  const [catalog, setCatalog] = useState<CatalogIndex | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [ocrReady, setOcrReady] = useState(false);

  const [languageHint, setLanguageHint] = useState<LanguageHint>('AUTO');
  const [sortConfig, setSortConfig] = useState<SortConfig>(() =>
    loadPersistedSortConfig()
  );
  const [bagStore, setBagStore] = useState<ChaoticBagStoreState>(() =>
    loadLocalChaoticBagState(15)
  );
  const [sessionId, setSessionId] = useState<string>(() =>
    loadPersistedSessionId()
  );
  const [entries, setEntries] = useState<ScannedSessionEntry[]>(() =>
    loadPersistedEntries()
  );
  const [activeRecognition, setActiveRecognition] =
    useState<RecognitionResult | null>(null);
  const [currentDiverterBin, setCurrentDiverterBin] = useState<number>(1);

  const [hardwareKind, setHardwareKind] =
    useState<HardwareTransportKind>('virtual');
  const [hardwareState, setHardwareState] =
    useState<HardwareConnectionState>('connected');
  const [hardwareEndpoint, setHardwareEndpoint] = useState<string>(() =>
    getDefaultHardwareEndpoint('websocket')
  );
  const [telemetry, setTelemetry] = useState<HardwareTelemetryEvent[]>([]);

  const hwControllerRef = useRef<HardwareController | null>(null);
  const serverHydratedRef = useRef(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const onResize = () => setIsDesktop(window.innerWidth >= 960);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    loadCatalogIndex()
      .then((idx) => setCatalog(idx))
      .catch((err: unknown) =>
        setCatalogError(err instanceof Error ? err.message : String(err))
      );

    getSharedOcrWorker()
      .then(() => setOcrReady(true))
      .catch(() => {
        setOcrReady(true);
      });

    // Hydrate Chaotic Bags from Docker/Vite server so phone + desktop share bag inventory
    fetchServerChaoticBagState()
      .then((remoteState) => {
        if (remoteState) {
          setBagStore(remoteState);
          saveLocalChaoticBagState(remoteState);
        }
        serverHydratedRef.current = true;
      })
      .catch(() => {
        serverHydratedRef.current = true;
      });

    const controller = new HardwareController();
    hwControllerRef.current = controller;
    const unsub = controller.subscribe((evt) => {
      setTelemetry((prev) => [evt, ...prev].slice(0, 60));
      setHardwareState(controller.getState());
    });
    void controller.connect();

    return () => {
      unsub();
      void controller.disconnect();
    };
  }, []);

  const commitBagStore = useCallback(
    (updater: (prev: ChaoticBagStoreState) => ChaoticBagStoreState) => {
      setBagStore((prev) => {
        const next = updater(prev);
        saveLocalChaoticBagState(next);
        if (serverHydratedRef.current) {
          void pushServerChaoticBagState(next);
        }
        return next;
      });
    },
    []
  );

  useEffect(() => {
    savePersistedSortConfig(sortConfig);
  }, [sortConfig]);

  useEffect(() => {
    savePersistedEntries(entries);
  }, [entries]);

  useEffect(() => {
    savePersistedSessionId(sessionId);
  }, [sessionId]);

  const openChaoticBag = useMemo(
    () => getOpenChaoticBag(bagStore),
    [bagStore]
  );

  const virtualBins = useMemo(
    () => computeVirtualBins(sortConfig, entries),
    [sortConfig, entries]
  );

  const latestEntry = useMemo(() => {
    if (entries.length === 0) return null;
    let latest = entries[0];
    for (const e of entries) {
      if (e.scanIndex > latest.scanIndex) latest = e;
    }
    return latest;
  }, [entries]);

  const handleUpdateSortConfig = useCallback((patch: Partial<SortConfig>) => {
    setSortConfig((prev) => {
      const next: SortConfig = {
        ...prev,
        ...patch,
        priceThresholds: {
          ...prev.priceThresholds,
          ...(patch.priceThresholds ?? {}),
        },
      };

      setEntries((prevEntries) => {
        const dynSets = deriveDynamicSetOrder(prevEntries);
        return prevEntries.map((entry) => {
          const decision = evaluateSortDecision(
            entry.card,
            entry.language,
            next,
            dynSets
          );
          return {
            ...entry,
            sortMode: next.mode,
            binNumber: decision.binNumber,
            binKey: decision.binKey,
            binLabel:
              next.mode === 'chaotic' && entry.bagId
                ? `${entry.bagId} · Slot #${entry.bagSlot ?? 1}`
                : decision.binLabel,
            unitPriceUsd: decision.unitPriceUsd,
            priceExact: decision.priceExact,
          };
        });
      });

      return next;
    });
  }, []);

  const routeAndRecordCard = useCallback(
    async (result: RecognitionResult) => {
      setActiveRecognition(result);

      const dynSets = deriveDynamicSetOrder(entries, result.matchedCard.set);
      const binCounts = new Map<number, number>();
      for (const b of virtualBins) {
        binCounts.set(b.binNumber, b.count);
      }

      const decision = evaluateSortDecision(
        result.matchedCard,
        result.detectedLanguage,
        sortConfig,
        dynSets,
        binCounts
      );

      setCurrentDiverterBin(decision.binNumber);

      let assignedBagId: string | undefined;
      let assignedBagSlot: number | undefined;
      let effectiveBinLabel = decision.binLabel;

      if (sortConfig.mode === 'chaotic' && decision.binKey !== 'lang-quarantine') {
        const bagAdd = addCardToOpenBag(bagStore, {
          card: result.matchedCard,
          language: result.detectedLanguage,
          condition: 'Near Mint',
          unitPriceUsd: decision.unitPriceUsd,
          priceExact: decision.priceExact,
        });
        assignedBagId = bagAdd.bagId;
        assignedBagSlot = bagAdd.slotNumber;
        effectiveBinLabel = `${bagAdd.bagId} · Slot #${bagAdd.slotNumber}`;
        saveLocalChaoticBagState(bagAdd.nextState);
        void pushServerChaoticBagState(bagAdd.nextState);
        setBagStore(bagAdd.nextState);
      }

      let hwStatus = transportToRouteStatus(hardwareKind, true);
      if (hwControllerRef.current) {
        const ack = await hwControllerRef.current.routeCard({
          bin: decision.binNumber,
          binLabel: effectiveBinLabel,
          cardId: result.matchedCard.id,
          cardCode: result.matchedCard.code,
        });
        hwStatus = transportToRouteStatus(ack.transport, ack.ok);
      }

      const nextScanIndex =
        entries.reduce((max, e) => Math.max(max, e.scanIndex), 0) + 1;

      const newEntry: ScannedSessionEntry = {
        entryId: makeEntryId(),
        scanIndex: nextScanIndex,
        sessionId,
        scannedAt: Date.now(),
        sortMode: sortConfig.mode,
        card: result.matchedCard,
        language: result.detectedLanguage,
        condition: 'Near Mint',
        quantity: 1,
        unitPriceUsd: decision.unitPriceUsd,
        priceExact: decision.priceExact,
        binNumber: decision.binNumber,
        binKey: decision.binKey,
        binLabel: effectiveBinLabel,
        bagId: assignedBagId,
        bagSlot: assignedBagSlot,
        confidence: result.combinedConfidence,
        method: result.method,
        hardwareStatus: hwStatus,
      };

      setEntries((prev) => [...prev, newEntry]);

      if (soundEnabled) {
        playSortTone(
          result.matchedCard.isParallel || decision.unitPriceUsd >= 10
        );
      }
    },
    [
      entries,
      virtualBins,
      sortConfig,
      bagStore,
      hardwareKind,
      sessionId,
      soundEnabled,
    ]
  );

  const handleSelectVariantOverride = useCallback(
    async (variantCard: CatalogCard) => {
      if (!latestEntry) return;
      const resolvedLang: CardLanguage =
        !variantCard.nameEn && variantCard.nameJp
          ? 'JP'
          : variantCard.nameEn && !variantCard.nameJp
            ? 'EN'
            : latestEntry.language;

      const dynSets = deriveDynamicSetOrder(entries, variantCard.set);
      const decision = evaluateSortDecision(
        variantCard,
        resolvedLang,
        sortConfig,
        dynSets
      );

      setCurrentDiverterBin(decision.binNumber);

      if (latestEntry.bagId && latestEntry.bagSlot !== undefined) {
        const bagId = latestEntry.bagId;
        const bagSlot = latestEntry.bagSlot;
        commitBagStore((prev) =>
          updateOpenBagLastItem(prev, bagId, bagSlot, {
            card: variantCard,
            language: resolvedLang,
            unitPriceUsd: decision.unitPriceUsd,
            priceExact: decision.priceExact,
          })
        );
      }

      const effectiveLabel =
        latestEntry.bagId && latestEntry.bagSlot !== undefined
          ? `${latestEntry.bagId} · Slot #${latestEntry.bagSlot}`
          : decision.binLabel;

      let hwStatus = latestEntry.hardwareStatus;
      if (hwControllerRef.current) {
        const ack = await hwControllerRef.current.routeCard({
          bin: decision.binNumber,
          binLabel: effectiveLabel,
          cardId: variantCard.id,
          cardCode: variantCard.code,
        });
        hwStatus = transportToRouteStatus(ack.transport, ack.ok);
      }

      setEntries((prev) =>
        prev.map((e) =>
          e.entryId === latestEntry.entryId
            ? {
                ...e,
                card: variantCard,
                language: resolvedLang,
                unitPriceUsd: decision.unitPriceUsd,
                priceExact: decision.priceExact,
                binNumber: decision.binNumber,
                binKey: decision.binKey,
                binLabel: effectiveLabel,
                hardwareStatus: hwStatus,
              }
            : e
        )
      );

      setActiveRecognition((prev) =>
        prev
          ? {
              ...prev,
              matchedCard: variantCard,
              detectedLanguage: resolvedLang,
              ambiguousVariant: false,
            }
          : null
      );
    },
    [latestEntry, entries, sortConfig, commitBagStore]
  );

  const handleSwitchEntryLanguage = useCallback(
    async (lang: CardLanguage) => {
      if (!latestEntry) return;
      const dynSets = deriveDynamicSetOrder(entries, latestEntry.card.set);
      const decision = evaluateSortDecision(
        latestEntry.card,
        lang,
        sortConfig,
        dynSets
      );
      setCurrentDiverterBin(decision.binNumber);

      if (latestEntry.bagId && latestEntry.bagSlot !== undefined) {
        const bagId = latestEntry.bagId;
        const bagSlot = latestEntry.bagSlot;
        commitBagStore((prev) =>
          updateOpenBagLastItem(prev, bagId, bagSlot, {
            language: lang,
            unitPriceUsd: decision.unitPriceUsd,
            priceExact: decision.priceExact,
          })
        );
      }

      if (hwControllerRef.current && decision.binNumber !== latestEntry.binNumber) {
        await hwControllerRef.current.routeCard({
          bin: decision.binNumber,
          binLabel: decision.binLabel,
          cardId: latestEntry.card.id,
          cardCode: latestEntry.card.code,
        });
      }

      setEntries((prev) =>
        prev.map((e) =>
          e.entryId === latestEntry.entryId
            ? {
                ...e,
                language: lang,
                unitPriceUsd: decision.unitPriceUsd,
                priceExact: decision.priceExact,
                binNumber: decision.binNumber,
                binKey: decision.binKey,
                binLabel:
                  e.bagId && e.bagSlot !== undefined
                    ? `${e.bagId} · Slot #${e.bagSlot}`
                    : decision.binLabel,
              }
            : e
        )
      );
    },
    [latestEntry, entries, sortConfig, commitBagStore]
  );

  const handleUndoLastScan = useCallback(() => {
    if (!latestEntry) return;
    if (latestEntry.bagId && latestEntry.bagSlot !== undefined) {
      const bagId = latestEntry.bagId;
      const bagSlot = latestEntry.bagSlot;
      commitBagStore((prev) => removeBagSlotItem(prev, bagId, bagSlot));
    }
    setEntries((prev) => prev.filter((e) => e.entryId !== latestEntry.entryId));
    setActiveRecognition(null);
  }, [latestEntry, commitBagStore]);

  const handleSealActiveBag = useCallback(() => {
    commitBagStore((prev) => sealActiveBagAndOpenNext(prev).nextState);
    if (soundEnabled) {
      playSortTone(true);
    }
  }, [commitBagStore, soundEnabled]);

  const handleUpdateOpenBagMeta = useCallback(
    (updates: {
      bagId?: string;
      locationNote?: string;
      targetSize?: number;
      bagPrefix?: string;
    }) => {
      if (updates.targetSize !== undefined) {
        setSortConfig((prev) => ({
          ...prev,
          chaoticTargetBagSize: updates.targetSize ?? prev.chaoticTargetBagSize,
        }));
      }
      commitBagStore((prev) => updateOpenBagMetadata(prev, updates));
    },
    [commitBagStore]
  );

  const handlePickCardFromBag = useCallback(
    (bagId: string, itemId: string) => {
      commitBagStore((prev) => pickCardFromBag(prev, bagId, itemId, 1));
    },
    [commitBagStore]
  );

  const handleDeleteBag = useCallback(
    (bagId: string) => {
      commitBagStore((prev) => deleteChaoticBag(prev, bagId));
    },
    [commitBagStore]
  );

  const handleExportBagsCsv = useCallback(() => {
    const csv = buildChaoticBagsCsv(bagStore.bags);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerCsvDownload(csv, `opcardsort-chaotic-bags-${stamp}.csv`);
  }, [bagStore.bags]);

  const handleRerouteLastScan = useCallback(
    async (targetBinNumber: number) => {
      if (!latestEntry) return;
      const targetBinDef = virtualBins.find(
        (b) => b.binNumber === targetBinNumber
      );
      if (!targetBinDef) return;

      setCurrentDiverterBin(targetBinNumber);
      let hwStatus = latestEntry.hardwareStatus;
      if (hwControllerRef.current) {
        const ack = await hwControllerRef.current.routeCard({
          bin: targetBinNumber,
          binLabel: targetBinDef.label,
          cardId: latestEntry.card.id,
          cardCode: latestEntry.card.code,
        });
        hwStatus = transportToRouteStatus(ack.transport, ack.ok);
      }

      setEntries((prev) =>
        prev.map((e) =>
          e.entryId === latestEntry.entryId
            ? {
                ...e,
                binNumber: targetBinDef.binNumber,
                binKey: targetBinDef.binKey,
                binLabel: targetBinDef.label,
                hardwareStatus: hwStatus,
              }
            : e
        )
      );
    },
    [latestEntry, virtualBins]
  );

  const handleAdjustQuantity = useCallback((entryId: string, delta: number) => {
    setEntries((prev) =>
      prev
        .map((e) =>
          e.entryId === entryId ? { ...e, quantity: e.quantity + delta } : e
        )
        .filter((e) => e.quantity > 0)
    );
  }, []);

  const handleChangeCondition = useCallback(
    (entryId: string, condition: CardCondition) => {
      setEntries((prev) =>
        prev.map((e) => (e.entryId === entryId ? { ...e, condition } : e))
      );
    },
    []
  );

  const handleClearBin = useCallback((binNumber: number) => {
    setEntries((prev) => prev.filter((e) => e.binNumber !== binNumber));
  }, []);

  const handleResetSession = useCallback(() => {
    setEntries([]);
    setActiveRecognition(null);
    setCurrentDiverterBin(1);
    setSessionId(createNewSessionId());
  }, []);

  const handleExportTcgplayerCsv = useCallback(() => {
    const csv = buildTcgplayerCsv(entries);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerCsvDownload(csv, `opcardsort-tcgplayer-${stamp}.csv`);
  }, [entries]);

  const handleExportManifestCsv = useCallback(() => {
    const csv = buildStoreManifestCsv(entries);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerCsvDownload(csv, `opcardsort-manifest-${stamp}.csv`);
  }, [entries]);

  const handleSelectHardwareKind = useCallback(
    (kind: HardwareTransportKind) => {
      setHardwareKind(kind);
      const defaultUrl = getDefaultHardwareEndpoint(kind);
      if (defaultUrl) {
        setHardwareEndpoint(defaultUrl);
      }
      if (hwControllerRef.current) {
        void hwControllerRef.current
          .setTransport(kind, undefined)
          .then(() => {
            if (hwControllerRef.current) {
              setHardwareState(hwControllerRef.current.getState());
            }
          })
          .catch(() => {});
      }
    },
    []
  );

  const handleToggleHardwareConnect = useCallback(async () => {
    const ctrl = hwControllerRef.current;
    if (!ctrl) return;
    if (hardwareState === 'connected' && hardwareKind !== 'virtual') {
      await ctrl.disconnect();
      setHardwareState(ctrl.getState());
      return;
    }
    try {
      await ctrl.setTransport(hardwareKind, hardwareEndpoint);
      if (hardwareKind !== 'virtual' && ctrl.getState() !== 'connected') {
        await ctrl.connect(hardwareEndpoint);
      }
    } catch {
      // Error already logged to telemetry
    } finally {
      setHardwareState(ctrl.getState());
    }
  }, [hardwareState, hardwareKind, hardwareEndpoint]);

  const totalBaggedCards = useMemo(
    () => bagStore.bags.reduce((sum, b) => sum + getBagCardCount(b), 0),
    [bagStore.bags]
  );

  if (catalogError) {
    return (
      <main style={{ padding: 32, textAlign: 'center' }}>
        <h1 id="app-title">OPCardSort</h1>
        <p style={{ marginTop: 8, color: 'var(--coral)' }}>
          Catalog failed to load: {catalogError}
        </p>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-lockup">
          <div className="brand-reticle" aria-hidden="true">
            <ScanLine size={18} />
          </div>
          <div className="brand-titles">
            <h1 id="app-title">OPCardSort</h1>
            <p className="brand-subtitle">
              One Piece TCG Optical Scanner, Chaotic Bag Indexer &amp; Store Sorter
            </p>
          </div>
        </div>

        <div className="header-actions">
          <span className="status-pill hide-xs">
            <span
              className={`status-dot ${
                catalog && ocrReady ? 'is-ready' : 'is-busy'
              }`}
            />
            {catalog
              ? `${catalog.payload.stats.totalVariants.toLocaleString()} EN/JP Variants`
              : 'Loading Catalog…'}
          </span>

          <button
            id="btn-sound-toggle"
            type="button"
            className="btn btn-sm"
            aria-label="Toggle audio feedback"
            onClick={() => setSoundEnabled((s) => !s)}
          >
            {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>

          <button
            id="btn-theme-toggle"
            type="button"
            className="btn btn-sm"
            aria-label="Toggle color theme"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            <span className="hide-xs">
              {theme === 'dark' ? 'Daylight' : 'Dark'}
            </span>
          </button>
        </div>
      </header>

      <main className="workbench-main">
        {/* Column 1: Optical Scanner */}
        {(isDesktop || mobileTab === 'scanner') && (
          <ScannerPanel
            catalog={catalog}
            ocrReady={ocrReady}
            sortMode={sortConfig.mode}
            openChaoticBag={openChaoticBag}
            languageHint={languageHint}
            onLanguageHintChange={setLanguageHint}
            activeRecognition={activeRecognition}
            latestEntry={latestEntry}
            bins={virtualBins}
            onRecognitionComplete={routeAndRecordCard}
            onSelectVariantOverride={handleSelectVariantOverride}
            onSwitchEntryLanguage={handleSwitchEntryLanguage}
            onUndoLastScan={handleUndoLastScan}
            onRerouteLastScan={handleRerouteLastScan}
            onSealCurrentBag={handleSealActiveBag}
          />
        )}

        {/* Column 2: Chaotic Bags + Virtual Chute Simulator + Sort Rules */}
        {(isDesktop ||
          mobileTab === 'bags' ||
          mobileTab === 'bins' ||
          mobileTab === 'rules') && (
          <div className="workbench-col">
            {(isDesktop || mobileTab === 'bags') && (
              <ChaoticBagsPanel
                bagStore={bagStore}
                isChaoticModeActive={sortConfig.mode === 'chaotic'}
                onActivateChaoticMode={() =>
                  handleUpdateSortConfig({ mode: 'chaotic' })
                }
                onUpdateOpenBagMeta={handleUpdateOpenBagMeta}
                onSealActiveBag={handleSealActiveBag}
                onPickCardFromBag={handlePickCardFromBag}
                onDeleteBag={handleDeleteBag}
                onExportBagsCsv={handleExportBagsCsv}
              />
            )}

            {(isDesktop || mobileTab === 'bins' || mobileTab === 'rules') && (
              <SimulatorAndRulesPanel
                sortConfig={sortConfig}
                bins={virtualBins}
                entries={entries}
                currentDiverterBin={currentDiverterBin}
                showBinsSection={isDesktop || mobileTab === 'bins'}
                showRulesSection={isDesktop || mobileTab === 'rules'}
                onUpdateSortConfig={handleUpdateSortConfig}
                onClearBin={handleClearBin}
              />
            )}
          </div>
        )}

        {/* Column 3: Session Inventory, CSV Export & DIY Hardware */}
        {(isDesktop || mobileTab === 'inventory' || mobileTab === 'hardware') && (
          <InventoryAndHardwarePanel
            sessionId={sessionId}
            entries={entries}
            showInventorySection={isDesktop || mobileTab === 'inventory'}
            showHardwareSection={isDesktop || mobileTab === 'hardware'}
            hardwareKind={hardwareKind}
            hardwareState={hardwareState}
            hardwareEndpoint={hardwareEndpoint}
            telemetry={telemetry}
            onAdjustQuantity={handleAdjustQuantity}
            onChangeCondition={handleChangeCondition}
            onExportTcgplayerCsv={handleExportTcgplayerCsv}
            onExportManifestCsv={handleExportManifestCsv}
            onResetSession={handleResetSession}
            onSelectHardwareKind={handleSelectHardwareKind}
            onChangeHardwareEndpoint={setHardwareEndpoint}
            onToggleHardwareConnect={handleToggleHardwareConnect}
            onHardwarePing={async () => {
              await hwControllerRef.current?.ping();
            }}
            onHardwareHome={async () => {
              await hwControllerRef.current?.home();
              setCurrentDiverterBin(1);
            }}
            onHardwareFeed={async () => {
              await hwControllerRef.current?.feed();
            }}
          />
        )}
      </main>

      {/* Thumb-friendly Mobile Navigation (< 960px) */}
      <nav className="mobile-tabbar" aria-label="Workspace navigation">
        <button
          id="nav-tab-scanner"
          type="button"
          className={mobileTab === 'scanner' ? 'is-active' : ''}
          onClick={() => setMobileTab('scanner')}
        >
          <ScanLine size={17} />
          <span>Scanner</span>
        </button>
        <button
          id="nav-tab-bags"
          type="button"
          className={mobileTab === 'bags' ? 'is-active' : ''}
          onClick={() => setMobileTab('bags')}
        >
          <Package size={17} />
          <span>Bags ({totalBaggedCards})</span>
        </button>
        <button
          id="nav-tab-bins"
          type="button"
          className={mobileTab === 'bins' ? 'is-active' : ''}
          onClick={() => setMobileTab('bins')}
        >
          <Layers size={17} />
          <span>Bins</span>
        </button>
        <button
          id="nav-tab-rules"
          type="button"
          className={mobileTab === 'rules' ? 'is-active' : ''}
          onClick={() => setMobileTab('rules')}
        >
          <SlidersHorizontal size={17} />
          <span>Rules</span>
        </button>
        <button
          id="nav-tab-inventory"
          type="button"
          className={mobileTab === 'inventory' ? 'is-active' : ''}
          onClick={() => setMobileTab('inventory')}
        >
          <ListChecks size={17} />
          <span>List ({entries.reduce((s, e) => s + e.quantity, 0)})</span>
        </button>
        <button
          id="nav-tab-hardware"
          type="button"
          className={mobileTab === 'hardware' ? 'is-active' : ''}
          onClick={() => setMobileTab('hardware')}
        >
          <Cpu size={17} />
          <span>HW</span>
        </button>
      </nav>
    </div>
  );
}
