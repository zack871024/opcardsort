import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type {
  CatalogPayload,
  ImageBufferLike,
  ScannedSessionEntry,
  SortConfig,
} from '../../src/types/domain.ts';
import {
  SYNTHETIC_DON_CARD,
  createCatalogIndex,
} from '../../src/data/catalogRepository.ts';
import { SAMPLE_DECK } from '../../src/data/sampleDeck.ts';
import {
  extractPreprocessedRoiBuffer,
  resolveCardCodeFromText,
} from '../../src/recognition/codeMatcher.ts';
import {
  compareVisualDescriptors,
  computeVisualDescriptor,
} from '../../src/recognition/visualMatcher.ts';
import {
  DEFAULT_SORT_CONFIG,
  computeVirtualBins,
  evaluateSortDecision,
} from '../../src/sorting/index.ts';
import { HardwareController } from '../../src/hardware/index.ts';
import {
  STORE_MANIFEST_CSV_HEADERS,
  TCGPLAYER_CSV_HEADERS,
  buildStoreManifestCsv,
  buildTcgplayerCsv,
  formatCsvCell,
} from '../../src/export/index.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const rawCatalog = JSON.parse(
  fs.readFileSync(path.join(ROOT_DIR, 'public/data/catalog.json'), 'utf8')
) as CatalogPayload;
const catalog = createCatalogIndex(rawCatalog);
const validCodes = new Set(catalog.allCodes);

describe('M1: Catalog Repository & Sample Deck', () => {
  it('indexes all 5,580 official EN/JP variants plus synthetic DON!!', () => {
    assert.equal(catalog.payload.stats.totalVariants, 5580);
    assert.equal(catalog.byId.size, 5581);
    assert.ok(catalog.getCardById('DON'));

    const shanksVariants = catalog.getVariantsByCode('OP01-120');
    assert.equal(shanksVariants.length, 7);
    assert.equal(catalog.getCardById('OP01-120')?.priceEn, 5.26);
    assert.equal(catalog.getCardById('OP01-120_p1')?.priceEn, 71.73);
    assert.equal(catalog.getCardById('OP01-120_p2')?.priceEn, 1532.8);
  });

  it('validates all 12 curated Sample Deck items exist in catalog', () => {
    assert.equal(SAMPLE_DECK.length, 12);
    for (const sample of SAMPLE_DECK) {
      const card = catalog.getCardById(sample.cardId);
      assert.ok(card, `Sample card ${sample.cardId} missing from catalog`);
    }
  });
});

describe('M2: Homoglyph Code Resolver & Visual Parallel Descriptor', () => {
  it('normalizes real-world OCR homoglyphs and trailing block-icon digits', () => {
    assert.equal(
      resolveCardCodeFromText('EW 5701-001', validCodes).matchedCode,
      'ST01-001'
    );
    assert.equal(
      resolveCardCodeFromText('3701-00I', validCodes).matchedCode,
      'ST01-001'
    );
    assert.equal(
      resolveCardCodeFromText('C\nOP01-12068', validCodes).matchedCode,
      'OP01-120'
    );
    assert.equal(
      resolveCardCodeFromText('SEC 0P05-II9', validCodes).matchedCode,
      'OP05-119'
    );
    assert.equal(
      resolveCardCodeFromText('E802-0l0 R', validCodes).matchedCode,
      'EB02-010'
    );
    assert.equal(
      resolveCardCodeFromText('PR801-001', validCodes).matchedCode,
      'PRB01-001'
    );
    assert.equal(
      resolveCardCodeFromText('SW P-001 A', validCodes).matchedCode,
      'P-001'
    );
    assert.equal(
      resolveCardCodeFromText('YOUR TURN +1000 DON', validCodes).matchedCode,
      'DON'
    );
  });

  it('upscales ROI 4x with quiet-zone border and separates distinct artwork buffers', () => {
    const imgA: ImageBufferLike = {
      width: 100,
      height: 140,
      data: new Uint8ClampedArray(100 * 140 * 4),
    };
    const imgB: ImageBufferLike = {
      width: 100,
      height: 140,
      data: new Uint8ClampedArray(100 * 140 * 4),
    };

    for (let y = 0; y < 140; y++) {
      for (let x = 0; x < 100; x++) {
        const i = (y * 100 + x) * 4;
        // Image A: horizontal red-to-dark gradient
        imgA.data[i] = Math.round((x / 100) * 240);
        imgA.data[i + 1] = 20;
        imgA.data[i + 2] = 30;
        imgA.data[i + 3] = 255;

        // Image B: inverse vertical monochrome pattern (like Manga rare)
        const v = (x + y) % 2 === 0 ? 245 : 30;
        imgB.data[i] = imgB.data[i + 1] = imgB.data[i + 2] = v;
        imgB.data[i + 3] = 255;
      }
    }

    const roi = extractPreprocessedRoiBuffer(imgA, {
      rx: 0.65,
      ry: 0.9,
      rw: 0.3,
      rh: 0.06,
      scale: 4,
      padPx: 20,
    });
    assert.equal(roi.width, 30 * 4 + 40);

    const descA = computeVisualDescriptor(imgA);
    const descB = computeVisualDescriptor(imgB);
    const selfSim = compareVisualDescriptors(descA, descA);
    const crossSim = compareVisualDescriptors(descA, descB);
    assert.ok(selfSim.combined > 0.99);
    assert.ok(crossSim.combined < 0.75);
  });
});

describe('M3: Multi-Mode Sorting & Virtual Chute Engine', () => {
  it('checks isParallel BEFORE base rarity so Alt-Art Leaders/Commons land in High Hits', () => {
    const zoroBase = catalog.getCardById('OP01-001')!;
    const zoroAlt = catalog.getCardById('OP01-001_p1')!;
    const cfg: SortConfig = { ...DEFAULT_SORT_CONFIG, mode: 'rarity' };

    const decBase = evaluateSortDecision(zoroBase, 'EN', cfg);
    const decAlt = evaluateSortDecision(zoroAlt, 'EN', cfg);

    assert.equal(decBase.binKey, 'rarity-leader-promo');
    assert.equal(decAlt.binKey, 'rarity-hits');
  });

  it('routes dual-color cards according to multiColorPolicy', () => {
    const oden = catalog.getCardById('EB01-001')!; // Red / Green
    const multiCfg: SortConfig = {
      ...DEFAULT_SORT_CONFIG,
      mode: 'color',
      multiColorPolicy: 'multi-bin',
    };
    const primaryCfg: SortConfig = {
      ...DEFAULT_SORT_CONFIG,
      mode: 'color',
      multiColorPolicy: 'primary-color',
    };

    assert.equal(evaluateSortDecision(oden, 'EN', multiCfg).binKey, 'color-multi');
    assert.equal(evaluateSortDecision(oden, 'EN', primaryCfg).binKey, 'color-red');
  });

  it('applies configurable price tiers and language quarantine rules', () => {
    const shanksBase = catalog.getCardById('OP01-120')!; // $5.26
    const shanksAlt = catalog.getCardById('OP01-120_p1')!; // $71.73
    const priceCfg: SortConfig = {
      ...DEFAULT_SORT_CONFIG,
      mode: 'price',
      priceThresholds: { bulkMaxUsd: 1, midMaxUsd: 10 },
    };

    assert.equal(
      evaluateSortDecision(SYNTHETIC_DON_CARD, 'EN', priceCfg).binKey,
      'price-bulk'
    );
    assert.equal(
      evaluateSortDecision(shanksBase, 'EN', priceCfg).binKey,
      'price-mid'
    );
    assert.equal(
      evaluateSortDecision(shanksAlt, 'EN', priceCfg).binKey,
      'price-case'
    );

    const enOnlyCfg: SortConfig = { ...priceCfg, languageRule: 'en-only' };
    assert.equal(
      evaluateSortDecision(shanksBase, 'JP', enOnlyCfg).binKey,
      'lang-quarantine'
    );
  });
});

describe('M4: Hardware Controller & Dual Store CSV Exporters', () => {
  it('enforces 1-based integer bin numbers and records virtual ACK telemetry', async () => {
    const ctrl = new HardwareController();
    const events: string[] = [];
    ctrl.subscribe((e) => events.push(e.type));

    const badAck = await ctrl.routeCard({
      bin: 0,
      binLabel: 'Invalid',
      cardId: 'OP01-001',
    });
    assert.equal(badAck.ok, false);

    const goodAck = await ctrl.routeCard({
      bin: 4,
      binLabel: 'High Hits',
      cardId: 'OP01-120_p1',
    });
    assert.equal(goodAck.ok, true);
    assert.equal(goodAck.bin, 4);
    assert.ok(events.includes('ACK'));
  });

  it('generates RFC 4180 + BOM + formula-safe 16-col TCGplayer and 26-col Store Manifest CSVs', () => {
    const kidCard = catalog.getCardById('OP01-051')!; // Eustass"Captain"Kid
    const entries: ScannedSessionEntry[] = [
      {
        entryId: 'e1',
        scanIndex: 1,
        sessionId: 'SES-TEST',
        scannedAt: 1764620000000,
        sortMode: 'rarity',
        card: kidCard,
        language: 'EN',
        condition: 'Near Mint',
        quantity: 2,
        unitPriceUsd: 0.45,
        priceExact: true,
        binNumber: 2,
        binKey: 'rarity-rare',
        binLabel: '=SUM(A1:A2)',
        confidence: 0.94,
        method: 'ocr-single',
        hardwareStatus: 'ack-virtual',
      },
      {
        entryId: 'e2',
        scanIndex: 2,
        sessionId: 'SES-TEST',
        scannedAt: 1764620005000,
        sortMode: 'rarity',
        card: kidCard,
        language: 'EN',
        condition: 'Near Mint',
        quantity: 1,
        unitPriceUsd: 0.45,
        priceExact: true,
        binNumber: 2,
        binKey: 'rarity-rare',
        binLabel: '=SUM(A1:A2)',
        confidence: 0.96,
        method: 'ocr-single',
        hardwareStatus: 'ack-virtual',
      },
    ];

    const bins = computeVirtualBins(DEFAULT_SORT_CONFIG, entries);
    assert.equal(bins.find((b) => b.binNumber === 2)?.count, 3);

    const tcgCsv = buildTcgplayerCsv(entries);
    assert.ok(tcgCsv.startsWith('\uFEFF'));
    const tcgLines = tcgCsv.slice(1).trim().split('\r\n');
    assert.equal(tcgLines.length, 2); // Header + 1 aggregated row (qty 3)
    assert.equal(tcgLines[0].split(',').length, TCGPLAYER_CSV_HEADERS.length);
    assert.ok(tcgLines[1].includes('"Eustass""Captain""Kid"'));
    assert.ok(tcgLines[1].includes(',3,3,0.45,'));

    const manifestCsv = buildStoreManifestCsv(entries);
    const manLines = manifestCsv.slice(1).trim().split('\r\n');
    assert.equal(manLines.length, 3); // Header + 2 individual scan rows
    assert.equal(
      manLines[0].split(',').length,
      STORE_MANIFEST_CSV_HEADERS.length
    );
    // Formula injection prefix '=' neutralized with leading apostrophe
    assert.equal(formatCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
    assert.ok(manLines[1].includes("'=SUM(A1:A2)"));
  });
});

describe('M5: UI/UX Source Contracts & Anti-Cliché Guardrails', () => {
  it('exposes all required interactive element IDs and removes Vite purple accents', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT_DIR, 'src/index.css'), 'utf8');
    const appSrc =
      fs.readFileSync(path.join(ROOT_DIR, 'src/App.tsx'), 'utf8') +
      fs.readFileSync(
        path.join(ROOT_DIR, 'src/components/ScannerPanel.tsx'),
        'utf8'
      ) +
      fs.readFileSync(
        path.join(ROOT_DIR, 'src/components/SimulatorAndRulesPanel.tsx'),
        'utf8'
      ) +
      fs.readFileSync(
        path.join(ROOT_DIR, 'src/components/InventoryAndHardwarePanel.tsx'),
        'utf8'
      );

    assert.ok(html.includes('name="description"'));
    assert.ok(!css.toLowerCase().includes('#aa3bff'));
    assert.ok(!css.toLowerCase().includes('#c084fc'));

    const requiredIds = [
      'app-title',
      'btn-theme-toggle',
      'nav-tab-scanner',
      'nav-tab-bins',
      'nav-tab-rules',
      'nav-tab-inventory',
      'nav-tab-hardware',
      'btn-toggle-camera',
      'btn-capture-frame',
      'input-upload-card',
      'select-sample-card',
      'btn-scan-sample',
      'select-scan-language',
      'input-manual-search',
      'match-result-banner',
      'btn-undo-last-scan',
      'select-reroute-bin',
      'btn-reroute-apply',
      'select-sort-mode',
      'input-max-bins',
      'virtual-bin-simulator',
      'bin-diverter-head',
      'session-total-cards',
      'session-total-value',
      'session-inventory-list',
      'btn-export-tcgplayer-csv',
      'btn-export-manifest-csv',
      'btn-reset-session',
      'select-hardware-transport',
      'btn-hardware-connect',
      'btn-hardware-ping',
      'btn-hardware-home',
      'btn-hardware-feed',
      'hardware-telemetry-log',
    ];

    for (const id of requiredIds) {
      assert.ok(
        appSrc.includes(`id="${id}"`),
        `Expected stable DOM id="${id}" in UI components`
      );
    }
  });
});
