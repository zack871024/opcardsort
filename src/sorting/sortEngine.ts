import type {
  BinDefinition,
  CardLanguage,
  CatalogCard,
  ScannedSessionEntry,
  SortConfig,
  SortDecision,
  VirtualBinState,
} from '../types/domain.ts';
import { getCardUnitPrice } from '../data/catalogRepository.ts';
import { buildBinDefinitions } from './sortPresets.ts';

function parseSetNumber(setCode: string, prefix: string): number | null {
  if (!setCode.startsWith(prefix)) return null;
  const n = Number(setCode.slice(prefix.length));
  return Number.isFinite(n) ? n : null;
}

export function deriveDynamicSetOrder(
  entries: readonly ScannedSessionEntry[],
  extraSet?: string
): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  for (const e of entries) {
    const s = e.card.set;
    if (s && s !== 'DON' && !seen.has(s)) {
      seen.add(s);
      order.push(s);
    }
  }
  if (extraSet && extraSet !== 'DON' && !seen.has(extraSet)) {
    order.push(extraSet);
  }
  return order;
}

function findBinOrFallback(
  bins: readonly BinDefinition[],
  key: string
): BinDefinition {
  return (
    bins.find((b) => b.binKey === key) ??
    bins.find((b) => b.isOverflow) ??
    bins[bins.length - 1]
  );
}

export function evaluateSortDecision(
  card: CatalogCard,
  language: CardLanguage,
  config: SortConfig,
  dynamicSets: readonly string[] = [],
  existingBinCounts: ReadonlyMap<number, number> = new Map()
): SortDecision {
  const effectiveDynamic =
    config.mode === 'set' &&
    config.setPreset === 'dynamic-auto' &&
    card.set !== 'DON' &&
    !dynamicSets.includes(card.set)
      ? [...dynamicSets, card.set]
      : dynamicSets;

  const bins = buildBinDefinitions(config, effectiveDynamic);
  const priceInfo = getCardUnitPrice(card, language);
  const unitPriceUsd = Number(priceInfo.price.toFixed(2));
  const priceExact = priceInfo.exact;

  let chosen: BinDefinition | undefined;
  let reason = '';

  // 1. Global Language Filter Check (EN-only / JP-only quarantine)
  if (config.languageRule === 'en-only' && language === 'JP') {
    chosen = findBinOrFallback(bins, 'lang-quarantine');
    reason = 'Quarantined: session set to English Only';
  } else if (config.languageRule === 'jp-only' && language === 'EN') {
    chosen = findBinOrFallback(bins, 'lang-quarantine');
    reason = 'Quarantined: session set to Japanese Only';
  }

  // 2. Mode-specific Routing
  if (!chosen) {
    if (config.mode === 'rarity') {
      if (card.rarity === 'DON' || card.code === 'DON') {
        chosen = findBinOrFallback(bins, 'rarity-don');
        reason = 'Resource card -> DON!! bin';
      } else if (config.separateParallelsInRarity && card.isParallel) {
        chosen = findBinOrFallback(bins, 'rarity-hits');
        reason = `Parallel / Alt-Art (${card.variantLabel}) routed to High Hits`;
      } else if (card.rarity === 'SEC' || card.rarity === 'SP' || card.rarity === 'TR') {
        chosen = findBinOrFallback(bins, 'rarity-hits');
        reason = `Chase rarity (${card.rarity}) routed to High Hits`;
      } else if (card.rarity === 'SR') {
        chosen = findBinOrFallback(bins, 'rarity-sr');
        reason = 'Base Super Rare';
      } else if (card.rarity === 'R') {
        chosen = findBinOrFallback(bins, 'rarity-rare');
        reason = 'Base Rare';
      } else if (card.rarity === 'L' || card.rarity === 'P') {
        chosen = findBinOrFallback(bins, 'rarity-leader-promo');
        reason = card.rarity === 'L' ? 'Base Leader' : 'Promo card';
      } else {
        chosen = findBinOrFallback(bins, 'rarity-bulk');
        reason = `Bulk rarity (${card.rarity})`;
      }
    } else if (config.mode === 'color') {
      if (
        card.rarity === 'DON' ||
        card.colors.length === 0 ||
        card.colors[0] === 'Colorless'
      ) {
        chosen = findBinOrFallback(bins, 'color-don');
        reason = 'Colorless / DON!!';
      } else if (card.colors.length > 1 && config.multiColorPolicy === 'multi-bin') {
        chosen = findBinOrFallback(bins, 'color-multi');
        reason = `Dual-color (${card.colors.join('/')}) -> Multi-Color bin`;
      } else {
        const primary = card.colors[0].toLowerCase();
        chosen = findBinOrFallback(bins, `color-${primary}`);
        reason =
          card.colors.length > 1
            ? `Primary color ${card.colors[0]} (${card.colors.join('/')})`
            : `${card.colors[0]} card`;
      }
    } else if (config.mode === 'price') {
      const needsQuarantine =
        config.unpricedPolicy === 'quarantine-bin' &&
        (!priceInfo.hasMarketPrice || !priceExact);

      if (needsQuarantine) {
        chosen = findBinOrFallback(bins, 'price-quarantine');
        reason = 'Unverified / estimated market price -> Manual Price Check';
      } else if (config.languageRule === 'split-by-lang') {
        if (language === 'JP') {
          chosen =
            unitPriceUsd < config.priceThresholds.bulkMaxUsd
              ? findBinOrFallback(bins, 'price-jp-bulk')
              : findBinOrFallback(bins, 'price-jp-hits');
          reason = `JP ${unitPriceUsd < config.priceThresholds.bulkMaxUsd ? 'Bulk' : 'Hit'} ($${unitPriceUsd.toFixed(2)})`;
        } else {
          if (unitPriceUsd < config.priceThresholds.bulkMaxUsd) {
            chosen = findBinOrFallback(bins, 'price-en-bulk');
          } else if (unitPriceUsd <= config.priceThresholds.midMaxUsd) {
            chosen = findBinOrFallback(bins, 'price-en-mid');
          } else {
            chosen = findBinOrFallback(bins, 'price-en-case');
          }
          reason = `EN value tier ($${unitPriceUsd.toFixed(2)})`;
        }
      } else {
        if (unitPriceUsd < config.priceThresholds.bulkMaxUsd) {
          chosen = findBinOrFallback(bins, 'price-bulk');
          reason = `Under $${config.priceThresholds.bulkMaxUsd.toFixed(2)} bulk threshold`;
        } else if (unitPriceUsd <= config.priceThresholds.midMaxUsd) {
          chosen = findBinOrFallback(bins, 'price-mid');
          reason = `Mid value tier ($${unitPriceUsd.toFixed(2)})`;
        } else {
          chosen = findBinOrFallback(bins, 'price-case');
          reason = `High-value hit above $${config.priceThresholds.midMaxUsd.toFixed(2)}`;
        }
      }
    } else if (config.mode === 'chaotic') {
      chosen = findBinOrFallback(bins, 'chaotic-active-bag');
      reason = 'Chaotic Sort -> pack sequentially into active numbered bag';
    } else {
      // mode === 'set'
      if (
        config.hitsOverrideInSetMode &&
        (card.isParallel || unitPriceUsd >= config.hitsOverrideMinUsd)
      ) {
        const hitBin = bins.find((b) => b.binKey === 'set-hits-override');
        if (hitBin) {
          chosen = hitBin;
          reason = `High-value / Parallel hit diverted ($${unitPriceUsd.toFixed(2)})`;
        }
      }

      if (!chosen) {
        if (config.setPreset === 'release-era') {
          const opNum = parseSetNumber(card.set, 'OP');
          if (opNum !== null) {
            if (opNum <= 6) chosen = findBinOrFallback(bins, 'era-early');
            else if (opNum <= 12) chosen = findBinOrFallback(bins, 'era-mid');
            else chosen = findBinOrFallback(bins, 'era-current');
            reason = `Main Booster ${card.set}`;
          } else if (card.set.startsWith('EB') || card.set.startsWith('PRB')) {
            chosen = findBinOrFallback(bins, 'era-eb-prb');
            reason = `Special Booster ${card.set}`;
          } else if (card.set.startsWith('ST')) {
            chosen = findBinOrFallback(bins, 'era-st');
            reason = `Starter Deck ${card.set}`;
          } else {
            chosen = findBinOrFallback(bins, 'era-promo-don');
            reason = `${card.set} -> Promos & DON!!`;
          }
        } else {
          const direct = bins.find((b) => b.binKey === `set-${card.set}`);
          if (direct) {
            chosen = direct;
            reason = `Matched set chute ${card.set}`;
          } else {
            chosen = findBinOrFallback(bins, 'set-overflow');
            reason = `Unpinned set ${card.set} -> Overflow`;
          }
        }
      }
    }
  }

  const currentCount = existingBinCounts.get(chosen.binNumber) ?? 0;
  const isBinFull = currentCount >= config.binCapacity;

  return {
    binNumber: chosen.binNumber,
    binKey: chosen.binKey,
    binLabel: chosen.label,
    unitPriceUsd,
    priceExact,
    reason,
    isBinFull,
  };
}

export function computeVirtualBins(
  config: SortConfig,
  entries: readonly ScannedSessionEntry[]
): VirtualBinState[] {
  const dynamicSets = deriveDynamicSetOrder(entries);
  const defs = buildBinDefinitions(config, dynamicSets);

  const states = new Map<number, VirtualBinState>();
  for (const def of defs) {
    states.set(def.binNumber, {
      ...def,
      count: 0,
      capacity: config.binCapacity,
      totalValueUsd: 0,
      topCard: null,
      lastUpdatedTs: null,
    });
  }

  // Entries may be stored newest-first or oldest-first; compute chronologically
  const chronological = [...entries].sort((a, b) => a.scannedAt - b.scannedAt);
  for (const entry of chronological) {
    let binState = states.get(entry.binNumber);
    if (!binState) {
      // Re-evaluate against active mode if user switched sort mode mid-session
      const decision = evaluateSortDecision(
        entry.card,
        entry.language,
        config,
        dynamicSets
      );
      binState = states.get(decision.binNumber) ?? states.get(defs[defs.length - 1].binNumber);
    }
    if (binState) {
      binState.count += entry.quantity;
      binState.totalValueUsd = Number(
        (binState.totalValueUsd + entry.unitPriceUsd * entry.quantity).toFixed(2)
      );
      binState.topCard = entry.card;
      binState.lastUpdatedTs = entry.scannedAt;
    }
  }

  return Array.from(states.values());
}
