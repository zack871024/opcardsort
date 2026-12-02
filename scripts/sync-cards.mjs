#!/usr/bin/env node
/**
 * Syncs official English & Japanese One Piece TCG card metadata (via punk-records)
 * and live TCGplayer market prices (via optcgapi.com) into public/data/catalog.json.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, '../public/data/catalog.json');

const SOURCES = {
  enPacks: 'https://raw.githubusercontent.com/buhbbl/punk-records/main/english/packs.json',
  enCards: 'https://raw.githubusercontent.com/buhbbl/punk-records/main/english/index/cards_by_id.json',
  jpPacks: 'https://raw.githubusercontent.com/buhbbl/punk-records/main/japanese/packs.json',
  jpCards: 'https://raw.githubusercontent.com/buhbbl/punk-records/main/japanese/index/cards_by_id.json',
  pricesSets: 'https://optcgapi.com/api/allSetCards/',
  pricesSt: 'https://optcgapi.com/api/allSTCards/',
  pricesPromo: 'https://optcgapi.com/api/allPromos/',
};

const RARITY_MAP = {
  Leader: 'L',
  Common: 'C',
  Uncommon: 'UC',
  Rare: 'R',
  SuperRare: 'SR',
  SecretRare: 'SEC',
  Special: 'SP',
  TreasureRare: 'TR',
  Promo: 'P',
  Don: 'DON',
  L: 'L',
  C: 'C',
  UC: 'UC',
  R: 'R',
  SR: 'SR',
  SEC: 'SEC',
  SP: 'SP',
  TR: 'TR',
  P: 'P',
};

const FALLBACK_PRICES = {
  C: 0.12,
  UC: 0.22,
  R: 0.65,
  L: 0.85,
  P: 2.5,
  SR: 3.4,
  TR: 14.0,
  SEC: 16.5,
  SP: 42.0,
  DON: 0.5,
};

async function fetchJson(url, label) {
  console.log(`Fetching ${label}...`);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'OPCardSort-Sync/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Failed ${label} (${res.status}): ${url}`);
  }
  return res.json();
}

function parseCardId(rawId) {
  const idx = rawId.indexOf('_');
  const code = idx === -1 ? rawId : rawId.slice(0, idx);
  const variant = idx === -1 ? 'base' : rawId.slice(idx + 1);
  const dashIdx = code.indexOf('-');
  let set = dashIdx === -1 ? code : code.slice(0, dashIdx);
  if (set === 'P') set = 'PROMO';
  return { code: code.toUpperCase(), variant, set: set.toUpperCase() };
}

function formatVariantLabel(variant, rarity) {
  if (variant === 'base') {
    if (rarity === 'SP') return 'SP Special';
    if (rarity === 'TR') return 'Treasure Rare';
    return 'Base Art';
  }
  const m = variant.match(/^([a-z]+)(\d*)$/i);
  if (!m) return `Variant (${variant})`;
  const prefix = m[1].toLowerCase();
  const num = m[2] || '1';
  if (prefix === 'p') {
    if (num === '1') return 'Alt Art (P1)';
    if (num === '2') return 'Parallel / Special (P2)';
    return `Parallel (P${num})`;
  }
  if (prefix === 'r') {
    return `Reprint Art (R${num})`;
  }
  return `Variant (${variant.toUpperCase()})`;
}

function formatPackLabel(packObj) {
  if (!packObj) return null;
  const parts = packObj.title_parts || {};
  if (parts.label && parts.title) {
    return `${parts.label.replace('-', '')}: ${parts.title}`;
  }
  return packObj.raw_title || null;
}

async function main() {
  const [enPacks, enCards, jpPacks, jpCards] = await Promise.all([
    fetchJson(SOURCES.enPacks, 'English packs'),
    fetchJson(SOURCES.enCards, 'English cards'),
    fetchJson(SOURCES.jpPacks, 'Japanese packs'),
    fetchJson(SOURCES.jpCards, 'Japanese cards'),
  ]);

  let priceEntries = [];
  try {
    const [pSets, pSt, pPromo] = await Promise.all([
      fetchJson(SOURCES.pricesSets, 'TCGplayer Set prices'),
      fetchJson(SOURCES.pricesSt, 'TCGplayer Starter prices'),
      fetchJson(SOURCES.pricesPromo, 'TCGplayer Promo prices'),
    ]);
    priceEntries = [...pSets, ...pSt, ...pPromo];
  } catch (err) {
    console.warn('Warning: Live price fetch partially unavailable, using fallback estimates:', err.message);
  }

  // Map exact variant image ID (e.g. OP01-120_p1) -> market price
  const priceMap = new Map();
  const basePriceMap = new Map();
  for (const item of priceEntries) {
    const imgId = (item.card_image_id || item.card_set_id || '').trim();
    const mp = Number(item.market_price ?? item.inventory_price ?? 0);
    if (!imgId || !Number.isFinite(mp) || mp <= 0) continue;
    priceMap.set(imgId, mp);
    if (!imgId.includes('_') && !basePriceMap.has(imgId)) {
      basePriceMap.set(imgId, mp);
    }
  }
  console.log(`Indexed ${priceMap.size} live TCGplayer market prices.`);

  const merged = new Map();

  for (const [id, c] of Object.entries(enCards)) {
    const { code, variant, set } = parseCardId(id);
    const rarity = RARITY_MAP[c.rarity] || 'C';
    const isParallel = variant !== 'base' || rarity === 'SP' || rarity === 'TR';
    merged.set(id, {
      id,
      code,
      set,
      variant,
      variantLabel: formatVariantLabel(variant, rarity),
      isParallel,
      nameEn: c.name || code,
      nameJp: null,
      setEn: formatPackLabel(enPacks[c.pack_id]) || set,
      setJp: null,
      rarity,
      category: c.category || 'Character',
      colors: Array.isArray(c.colors) && c.colors.length ? c.colors : ['Colorless'],
      cost: c.cost ?? null,
      power: c.power ?? null,
      counter: c.counter ?? null,
      imgEn: c.img_url || null,
      imgJp: null,
      priceEn: null,
      priceJp: null,
      priceExact: false,
    });
  }

  for (const [id, c] of Object.entries(jpCards)) {
    const existing = merged.get(id);
    if (existing) {
      existing.nameJp = c.name || null;
      existing.setJp = formatPackLabel(jpPacks[c.pack_id]) || existing.set;
      existing.imgJp = c.img_url || null;
    } else {
      const { code, variant, set } = parseCardId(id);
      const rarity = RARITY_MAP[c.rarity] || 'C';
      const isParallel = variant !== 'base' || rarity === 'SP' || rarity === 'TR';
      merged.set(id, {
        id,
        code,
        set,
        variant,
        variantLabel: formatVariantLabel(variant, rarity),
        isParallel,
        nameEn: null,
        nameJp: c.name || code,
        setEn: null,
        setJp: formatPackLabel(jpPacks[c.pack_id]) || set,
        rarity,
        category: c.category || 'Character',
        colors: Array.isArray(c.colors) && c.colors.length ? c.colors : ['Colorless'],
        cost: c.cost ?? null,
        power: c.power ?? null,
        counter: c.counter ?? null,
        imgEn: null,
        imgJp: c.img_url || null,
        priceEn: null,
        priceJp: null,
        priceExact: false,
      });
    }
  }

  // Attach market prices
  for (const card of merged.values()) {
    const exact = priceMap.get(card.id);
    if (exact !== undefined) {
      card.priceEn = Number(exact.toFixed(2));
      card.priceJp = Number(Math.max(0.1, exact * 0.68).toFixed(2));
      card.priceExact = true;
    } else {
      const baseFallback = basePriceMap.get(card.code) ?? FALLBACK_PRICES[card.rarity] ?? 0.25;
      const mult = card.variant === 'base' ? 1 : card.variant.includes('2') ? 14 : 6.5;
      const est = Number((baseFallback * mult).toFixed(2));
      card.priceEn = card.nameEn ? est : null;
      card.priceJp = Number(Math.max(0.1, est * 0.68).toFixed(2));
      card.priceExact = false;
    }
  }

  // Sort cards cleanly by code then variant
  const cardsList = Array.from(merged.values()).sort((a, b) => {
    if (a.code !== b.code) return a.code.localeCompare(b.code, undefined, { numeric: true });
    if (a.variant === 'base') return -1;
    if (b.variant === 'base') return 1;
    return a.variant.localeCompare(b.variant, undefined, { numeric: true });
  });

  // Collect distinct sets summary
  const setsMap = new Map();
  for (const c of cardsList) {
    if (!setsMap.has(c.set)) {
      setsMap.set(c.set, {
        code: c.set,
        title: c.setEn || c.setJp || c.set,
        count: 0,
      });
    }
    setsMap.get(c.set).count += 1;
  }

  const setsList = Array.from(setsMap.values()).sort((a, b) =>
    a.code.localeCompare(b.code, undefined, { numeric: true })
  );

  const payload = {
    generatedAt: new Date().toISOString(),
    stats: {
      totalVariants: cardsList.length,
      enCount: Object.keys(enCards).length,
      jpCount: Object.keys(jpCards).length,
      pricedCount: priceMap.size,
      setsCount: setsList.length,
    },
    sets: setsList,
    cards: cardsList,
  };

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(payload));
  const stat = await fs.stat(OUT_FILE);
  console.log(
    `Saved ${cardsList.length} card variants across ${setsList.length} sets to ${OUT_FILE} (${(
      stat.size /
      1024 /
      1024
    ).toFixed(2)} MB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
