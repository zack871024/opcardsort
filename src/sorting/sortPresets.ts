import type { BinDefinition, SortConfig } from '../types/domain.ts';

export const DEFAULT_SORT_CONFIG: SortConfig = {
  mode: 'rarity',
  maxBins: 8,
  binCapacity: 100,
  setPreset: 'pinned-sets',
  pinnedSets: ['OP09', 'OP08', 'OP07', 'OP06', 'OP05', 'OP01', 'PRB01'],
  separateParallelsInRarity: true,
  hitsOverrideInSetMode: false,
  hitsOverrideMinUsd: 10,
  multiColorPolicy: 'multi-bin',
  priceThresholds: {
    bulkMaxUsd: 1.0,
    midMaxUsd: 10.0,
  },
  unpricedPolicy: 'use-estimate',
  languageRule: 'both-unified',
  chaoticTargetBagSize: 15,
};

export const CARD_CONDITIONS = [
  'Near Mint',
  'Lightly Played',
  'Moderately Played',
  'Heavily Played',
  'Damaged',
] as const;

export function buildBinDefinitions(
  config: SortConfig,
  dynamicSets: readonly string[] = []
): BinDefinition[] {
  const maxBins = Math.max(4, Math.min(16, Math.round(config.maxBins || 8)));
  const needLangQuarantine =
    config.languageRule === 'en-only' || config.languageRule === 'jp-only';

  let baseBins: Array<Omit<BinDefinition, 'binNumber'>> = [];

  if (config.mode === 'rarity') {
    baseBins = [
      {
        binKey: 'rarity-bulk',
        label: 'Bulk (C / UC)',
        shortTag: 'C · UC',
        description: 'Base Common & Uncommon cards',
      },
      {
        binKey: 'rarity-rare',
        label: 'Rares (R)',
        shortTag: 'R',
        description: 'Base Rare cards',
      },
      {
        binKey: 'rarity-sr',
        label: 'Super Rares (SR)',
        shortTag: 'SR',
        description: 'Base Super Rare playables',
      },
      {
        binKey: 'rarity-hits',
        label: 'High Hits & Parallels',
        shortTag: 'SEC · SP · ALT',
        description: 'Secret Rares, SP, TR & all Alternate Art Parallels',
        accentToken: 'gold',
      },
      {
        binKey: 'rarity-leader-promo',
        label: 'Leaders & Promos',
        shortTag: 'L · P',
        description: 'Base Leaders & Promotional printings',
      },
      {
        binKey: 'rarity-don',
        label: 'DON!! & Misc',
        shortTag: 'DON!!',
        description: 'DON!! resource cards & unclassified',
        isOverflow: true,
      },
    ];
  } else if (config.mode === 'color') {
    baseBins = [
      {
        binKey: 'color-red',
        label: 'Red',
        shortTag: 'RED',
        description: 'Red deck cards',
        accentToken: 'red',
      },
      {
        binKey: 'color-green',
        label: 'Green',
        shortTag: 'GRN',
        description: 'Green deck cards',
        accentToken: 'green',
      },
      {
        binKey: 'color-blue',
        label: 'Blue',
        shortTag: 'BLU',
        description: 'Blue deck cards',
        accentToken: 'blue',
      },
      {
        binKey: 'color-purple',
        label: 'Purple',
        shortTag: 'PRP',
        description: 'Purple deck cards',
        accentToken: 'plum',
      },
      {
        binKey: 'color-black',
        label: 'Black',
        shortTag: 'BLK',
        description: 'Black deck cards',
        accentToken: 'charcoal',
      },
      {
        binKey: 'color-yellow',
        label: 'Yellow',
        shortTag: 'YLW',
        description: 'Yellow deck cards',
        accentToken: 'amber',
      },
    ];
    if (config.multiColorPolicy === 'multi-bin') {
      baseBins.push({
        binKey: 'color-multi',
        label: 'Multi-Color',
        shortTag: 'DUAL',
        description: 'Dual-color Leaders & Characters',
        accentToken: 'gold',
      });
    }
    baseBins.push({
      binKey: 'color-don',
      label: 'DON!! / Colorless',
      shortTag: 'DON!!',
      description: 'Colorless DON!! resource cards',
      isOverflow: true,
    });
  } else if (config.mode === 'price') {
    const bulkStr = `$${config.priceThresholds.bulkMaxUsd.toFixed(2)}`;
    const midStr = `$${config.priceThresholds.midMaxUsd.toFixed(2)}`;

    if (config.languageRule === 'split-by-lang') {
      baseBins = [
        {
          binKey: 'price-en-bulk',
          label: `EN Bulk (< ${bulkStr})`,
          shortTag: 'EN BULK',
          description: `English cards under ${bulkStr}`,
        },
        {
          binKey: 'price-en-mid',
          label: `EN Mid (${bulkStr}–${midStr})`,
          shortTag: 'EN MID',
          description: `English playables ${bulkStr} to ${midStr}`,
        },
        {
          binKey: 'price-en-case',
          label: `EN Case (> ${midStr})`,
          shortTag: 'EN HIT',
          description: `English showcase hits above ${midStr}`,
          accentToken: 'gold',
        },
        {
          binKey: 'price-jp-bulk',
          label: `JP Bulk (< ${bulkStr})`,
          shortTag: 'JP BULK',
          description: `Japanese cards under ${bulkStr}`,
        },
        {
          binKey: 'price-jp-hits',
          label: `JP Mid & Hits (≥ ${bulkStr})`,
          shortTag: 'JP HIT',
          description: `Japanese cards ${bulkStr} and above`,
          accentToken: 'gold',
        },
      ];
    } else {
      baseBins = [
        {
          binKey: 'price-bulk',
          label: `Bulk (< ${bulkStr})`,
          shortTag: `< ${bulkStr}`,
          description: `Cards valued below ${bulkStr}`,
        },
        {
          binKey: 'price-mid',
          label: `Mid Tier (${bulkStr}–${midStr})`,
          shortTag: `${bulkStr}–${midStr}`,
          description: `Playable staples ${bulkStr} to ${midStr}`,
        },
        {
          binKey: 'price-case',
          label: `Case / Binder (> ${midStr})`,
          shortTag: `> ${midStr}`,
          description: `High-value binder & showcase singles`,
          accentToken: 'gold',
        },
      ];
    }

    if (config.unpricedPolicy === 'quarantine-bin') {
      baseBins.push({
        binKey: 'price-quarantine',
        label: 'Manual Price Check',
        shortTag: 'REVIEW',
        description: 'Unpriced or heuristic-estimated printings',
        isOverflow: true,
      });
    }
  } else if (config.mode === 'chaotic') {
    const target = Math.max(5, Math.min(100, config.chaoticTargetBagSize || 15));
    baseBins = [
      {
        binKey: 'chaotic-active-bag',
        label: `Chaotic Pack Bag (~${target} cards)`,
        shortTag: 'BAG PACK',
        description: `Scan ${target} cards in any order, pack into a numbered bag, and find later by card code`,
        accentToken: 'gold',
      },
    ];
  } else {
    // mode === 'set'
    const reservedTail =
      1 +
      (config.hitsOverrideInSetMode ? 1 : 0) +
      (needLangQuarantine ? 1 : 0);
    const availableSetSlots = Math.max(1, maxBins - reservedTail);

    if (config.setPreset === 'release-era') {
      baseBins = [
        {
          binKey: 'era-early',
          label: 'Early Boosters (OP01–OP06)',
          shortTag: 'OP01–06',
          description: 'Romance Dawn through Wings of the Captain',
        },
        {
          binKey: 'era-mid',
          label: 'Mid Boosters (OP07–OP12)',
          shortTag: 'OP07–12',
          description: '500 Years in the Future through OP12',
        },
        {
          binKey: 'era-current',
          label: 'Current Boosters (OP13+)',
          shortTag: 'OP13+',
          description: 'Recent main booster releases',
        },
        {
          binKey: 'era-eb-prb',
          label: 'Extra & Premium (EB / PRB)',
          shortTag: 'EB · PRB',
          description: 'Memorial, Anime & THE BEST sets',
        },
        {
          binKey: 'era-st',
          label: 'Starter Decks (ST01+)',
          shortTag: 'ST DECKS',
          description: 'All Starter & Ultra Deck printings',
        },
        {
          binKey: 'era-promo-don',
          label: 'Promos & DON!!',
          shortTag: 'P · DON',
          description: 'Promotional cards & DON!! resources',
          isOverflow: true,
        },
      ];
    } else {
      const sourceSets =
        config.setPreset === 'dynamic-auto' ? dynamicSets : config.pinnedSets;
      const chosenSets = sourceSets.slice(0, availableSetSlots);

      for (const setCode of chosenSets) {
        baseBins.push({
          binKey: `set-${setCode}`,
          label: `Set ${setCode}`,
          shortTag: setCode,
          description: `Dedicated chute for ${setCode}`,
        });
      }

      if (config.hitsOverrideInSetMode) {
        baseBins.push({
          binKey: 'set-hits-override',
          label: `Hits Override (≥ $${config.hitsOverrideMinUsd.toFixed(0)})`,
          shortTag: 'HITS',
          description: 'High-value pulls diverted before set bulk',
          accentToken: 'gold',
        });
      }

      baseBins.push({
        binKey: 'set-overflow',
        label: 'Overflow / Other Sets',
        shortTag: 'OVERFLOW',
        description: 'Unpinned sets, Promos & DON!!',
        isOverflow: true,
      });
    }
  }

  if (needLangQuarantine) {
    const blockedLang = config.languageRule === 'en-only' ? 'JP' : 'EN';
    baseBins.push({
      binKey: 'lang-quarantine',
      label: `${blockedLang} Quarantine`,
      shortTag: `${blockedLang} HOLD`,
      description: `Filtered ${blockedLang} printings`,
      isOverflow: true,
    });
  }

  // Trim or cap strictly to maxBins while preserving overflow/quarantine at the end
  if (baseBins.length > maxBins) {
    const headCount = maxBins - 1;
    const tailBin = baseBins[baseBins.length - 1];
    baseBins = [...baseBins.slice(0, headCount), tailBin];
  }

  return baseBins.map((b, idx) => ({
    ...b,
    binNumber: idx + 1,
  }));
}
