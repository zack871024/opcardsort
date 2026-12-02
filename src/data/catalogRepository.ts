import type {
  CardLanguage,
  CatalogCard,
  CatalogIndex,
  CatalogPayload,
  CatalogSetSummary,
} from '../types/domain.ts';

export const SYNTHETIC_DON_CARD: CatalogCard = {
  id: 'DON',
  code: 'DON',
  set: 'DON',
  variant: 'base',
  variantLabel: 'Standard DON!!',
  isParallel: false,
  nameEn: 'DON!! Card',
  nameJp: 'ドン!!カード',
  setEn: 'DON!! Resource Card',
  setJp: 'ドン!!カード',
  rarity: 'DON',
  category: 'DON',
  colors: ['Colorless'],
  cost: null,
  power: null,
  counter: null,
  imgEn: null,
  imgJp: null,
  priceEn: 0.25,
  priceJp: 0.15,
  priceExact: false,
};

export function createCatalogIndex(payload: CatalogPayload): CatalogIndex {
  const byId = new Map<string, CatalogCard>();
  const byCodeMutable = new Map<string, CatalogCard[]>();

  for (const card of payload.cards) {
    byId.set(card.id, card);
    const list = byCodeMutable.get(card.code);
    if (list) {
      list.push(card);
    } else {
      byCodeMutable.set(card.code, [card]);
    }
  }

  if (!byId.has(SYNTHETIC_DON_CARD.id)) {
    byId.set(SYNTHETIC_DON_CARD.id, SYNTHETIC_DON_CARD);
    byCodeMutable.set(SYNTHETIC_DON_CARD.code, [SYNTHETIC_DON_CARD]);
  }

  const byCode = new Map<string, readonly CatalogCard[]>();
  for (const [code, variants] of byCodeMutable.entries()) {
    byCode.set(code, variants);
  }

  const sets: CatalogSetSummary[] = [...payload.sets];
  if (!sets.some((s) => s.code === 'DON')) {
    sets.push({ code: 'DON', title: 'DON!! Resource Cards', count: 1 });
  }

  const allCodes = Array.from(byCode.keys());

  return {
    payload,
    byId,
    byCode,
    sets,
    allCodes,
    getCardById(id: string): CatalogCard | undefined {
      return byId.get(id) ?? byId.get(id.toUpperCase());
    },
    getVariantsByCode(code: string): readonly CatalogCard[] {
      const clean = code.trim().toUpperCase();
      return byCode.get(clean) ?? [];
    },
    search(query: string, limit = 24): CatalogCard[] {
      const trimmed = query.trim();
      if (!trimmed) return [];
      const upper = trimmed.toUpperCase();
      const compact = upper.replace(/\s+/g, '');

      if (compact === 'DON' || compact === 'DON!!') {
        return [SYNTHETIC_DON_CARD];
      }

      const exactById = byId.get(trimmed) ?? byId.get(compact);
      const exactCodeVariants = byCode.get(compact);
      const results: CatalogCard[] = [];
      const seen = new Set<string>();

      const add = (c: CatalogCard) => {
        if (!seen.has(c.id) && results.length < limit) {
          seen.add(c.id);
          results.push(c);
        }
      };

      if (exactById) add(exactById);
      if (exactCodeVariants) {
        for (const v of exactCodeVariants) add(v);
      }

      for (const card of byId.values()) {
        if (results.length >= limit) break;
        if (
          card.id.toUpperCase().startsWith(compact) ||
          card.code.startsWith(compact)
        ) {
          add(card);
        }
      }

      for (const card of byId.values()) {
        if (results.length >= limit) break;
        const matchEn = card.nameEn?.toUpperCase().includes(upper) ?? false;
        const matchJp = card.nameJp?.includes(trimmed) ?? false;
        const matchCode = card.code.includes(compact);
        const matchSet = card.set.includes(compact);
        if (matchEn || matchJp || matchCode || matchSet) {
          add(card);
        }
      }

      return results;
    },
  };
}

let cachedCatalogPromise: Promise<CatalogIndex> | null = null;

export function loadCatalogIndex(url = '/data/catalog.json'): Promise<CatalogIndex> {
  if (!cachedCatalogPromise) {
    cachedCatalogPromise = fetch(url)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Failed to load card catalog (${res.status})`);
        }
        return res.json() as Promise<CatalogPayload>;
      })
      .then((payload) => createCatalogIndex(payload))
      .catch((err: unknown) => {
        cachedCatalogPromise = null;
        throw err;
      });
  }
  return cachedCatalogPromise;
}

export function getCardDisplayName(card: CatalogCard, lang: CardLanguage = 'EN'): string {
  if (lang === 'JP') {
    return card.nameJp ?? card.nameEn ?? card.code;
  }
  return card.nameEn ?? card.nameJp ?? card.code;
}

export function getCardSetDisplayName(card: CatalogCard, lang: CardLanguage = 'EN'): string {
  if (lang === 'JP') {
    return card.setJp ?? card.setEn ?? card.set;
  }
  return card.setEn ?? card.setJp ?? card.set;
}

export function getCardUnitPrice(
  card: CatalogCard,
  lang: CardLanguage = 'EN'
): { price: number; exact: boolean; hasMarketPrice: boolean } {
  if (lang === 'JP') {
    const p = card.priceJp ?? card.priceEn;
    return {
      price: p ?? 0,
      exact: false,
      hasMarketPrice: p !== null && p > 0,
    };
  }
  if (card.priceEn !== null) {
    return {
      price: card.priceEn,
      exact: card.priceExact,
      hasMarketPrice: card.priceExact,
    };
  }
  const fallback = card.priceJp ?? 0;
  return {
    price: fallback,
    exact: false,
    hasMarketPrice: false,
  };
}

export function getProxiedCardImageUrl(
  card: CatalogCard,
  preferredLang: CardLanguage = 'EN'
): string | null {
  const raw =
    preferredLang === 'JP'
      ? (card.imgJp ?? card.imgEn)
      : (card.imgEn ?? card.imgJp);
  if (!raw) return null;
  return `/api/card-image?url=${encodeURIComponent(raw)}`;
}

export function formatUsd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return '—';
  }
  if (amount >= 1000) {
    return `$${amount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `$${amount.toFixed(2)}`;
}
