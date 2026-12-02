import type {
  BagSearchHit,
  CardCondition,
  CardLanguage,
  CatalogCard,
  ChaoticBag,
  ChaoticBagItem,
  ChaoticBagStoreState,
} from '../types/domain.ts';

const BAG_STORAGE_KEY = 'opcardsort.chaoticBags.v1';

export function formatBagId(prefix: string, sequence: number): string {
  const cleanPrefix = (prefix.trim().toUpperCase() || 'BAG').replace(/\s+/g, '-');
  return `${cleanPrefix}-${String(Math.max(1, sequence)).padStart(4, '0')}`;
}

function makeBagItemId(): string {
  return `BITEM-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createInitialChaoticBagState(
  defaultTargetSize = 15,
  bagPrefix = 'BAG'
): ChaoticBagStoreState {
  const firstId = formatBagId(bagPrefix, 1);
  return {
    bagPrefix,
    nextSequence: 2,
    defaultTargetSize,
    bags: [
      {
        bagId: firstId,
        status: 'open',
        targetSize: defaultTargetSize,
        locationNote: '',
        createdAt: Date.now(),
        sealedAt: null,
        items: [],
      },
    ],
  };
}

export function getOpenChaoticBag(state: ChaoticBagStoreState): ChaoticBag {
  const existing = state.bags.find((b) => b.status === 'open');
  if (existing) return existing;
  const freshId = formatBagId(state.bagPrefix, state.nextSequence);
  return {
    bagId: freshId,
    status: 'open',
    targetSize: state.defaultTargetSize,
    locationNote: '',
    createdAt: Date.now(),
    sealedAt: null,
    items: [],
  };
}

export function ensureOpenChaoticBag(
  state: ChaoticBagStoreState,
  targetSize?: number
): ChaoticBagStoreState {
  const hasOpen = state.bags.some((b) => b.status === 'open');
  if (hasOpen) {
    if (targetSize === undefined) return state;
    return {
      ...state,
      defaultTargetSize: targetSize,
      bags: state.bags.map((b) =>
        b.status === 'open' ? { ...b, targetSize } : b
      ),
    };
  }
  const effectiveTarget = targetSize ?? state.defaultTargetSize;
  const newBag: ChaoticBag = {
    bagId: formatBagId(state.bagPrefix, state.nextSequence),
    status: 'open',
    targetSize: effectiveTarget,
    locationNote: '',
    createdAt: Date.now(),
    sealedAt: null,
    items: [],
  };
  return {
    ...state,
    defaultTargetSize: effectiveTarget,
    nextSequence: state.nextSequence + 1,
    bags: [newBag, ...state.bags],
  };
}

export function getBagCardCount(bag: ChaoticBag): number {
  let total = 0;
  for (const item of bag.items) {
    total += item.quantity;
  }
  return total;
}

export function getBagTotalValueUsd(bag: ChaoticBag): number {
  let total = 0;
  for (const item of bag.items) {
    total += item.unitPriceUsd * item.quantity;
  }
  return Number(total.toFixed(2));
}

export interface AddCardToBagInput {
  card: CatalogCard;
  language: CardLanguage;
  condition: CardCondition;
  unitPriceUsd: number;
  priceExact: boolean;
  quantity?: number;
}

export interface AddCardToBagResult {
  nextState: ChaoticBagStoreState;
  bagId: string;
  itemId: string;
  slotNumber: number;
  bagCardCount: number;
  targetSize: number;
  isTargetReached: boolean;
}

export function addCardToOpenBag(
  rawState: ChaoticBagStoreState,
  input: AddCardToBagInput
): AddCardToBagResult {
  const state = ensureOpenChaoticBag(rawState);
  const openBag = getOpenChaoticBag(state);
  const nextSlot =
    openBag.items.reduce((max, it) => Math.max(max, it.slotNumber), 0) + 1;

  const newItem: ChaoticBagItem = {
    itemId: makeBagItemId(),
    slotNumber: nextSlot,
    card: input.card,
    language: input.language,
    condition: input.condition,
    quantity: input.quantity ?? 1,
    unitPriceUsd: input.unitPriceUsd,
    priceExact: input.priceExact,
    addedAt: Date.now(),
  };

  const updatedBag: ChaoticBag = {
    ...openBag,
    items: [...openBag.items, newItem],
  };

  const bagCardCount = getBagCardCount(updatedBag);

  const nextState: ChaoticBagStoreState = {
    ...state,
    bags: state.bags.map((b) => (b.bagId === openBag.bagId ? updatedBag : b)),
  };

  return {
    nextState,
    bagId: updatedBag.bagId,
    itemId: newItem.itemId,
    slotNumber: nextSlot,
    bagCardCount,
    targetSize: updatedBag.targetSize,
    isTargetReached: bagCardCount >= updatedBag.targetSize,
  };
}

export function updateOpenBagLastItem(
  state: ChaoticBagStoreState,
  bagId: string,
  slotNumber: number,
  patch: Partial<Pick<ChaoticBagItem, 'card' | 'language' | 'condition' | 'unitPriceUsd' | 'priceExact'>>
): ChaoticBagStoreState {
  return {
    ...state,
    bags: state.bags.map((bag) => {
      if (bag.bagId !== bagId) return bag;
      return {
        ...bag,
        items: bag.items.map((it) =>
          it.slotNumber === slotNumber ? { ...it, ...patch } : it
        ),
      };
    }),
  };
}

export function removeBagSlotItem(
  state: ChaoticBagStoreState,
  bagId: string,
  slotNumber: number
): ChaoticBagStoreState {
  return {
    ...state,
    bags: state.bags.map((bag) => {
      if (bag.bagId !== bagId) return bag;
      return {
        ...bag,
        items: bag.items.filter((it) => it.slotNumber !== slotNumber),
      };
    }),
  };
}

export function sealActiveBagAndOpenNext(
  rawState: ChaoticBagStoreState,
  locationNoteOverride?: string
): { nextState: ChaoticBagStoreState; sealedBagId: string; nextOpenBagId: string } {
  const state = ensureOpenChaoticBag(rawState);
  const currentOpen = getOpenChaoticBag(state);

  // Determine a collision-free next bag ID
  let seq = state.nextSequence;
  const existingIds = new Set(state.bags.map((b) => b.bagId.toUpperCase()));
  let nextOpenBagId = formatBagId(state.bagPrefix, seq);
  while (existingIds.has(nextOpenBagId.toUpperCase())) {
    seq += 1;
    nextOpenBagId = formatBagId(state.bagPrefix, seq);
  }

  const sealedBag: ChaoticBag = {
    ...currentOpen,
    status: 'sealed',
    locationNote:
      locationNoteOverride !== undefined
        ? locationNoteOverride.trim()
        : currentOpen.locationNote,
    sealedAt: Date.now(),
  };

  const freshOpenBag: ChaoticBag = {
    bagId: nextOpenBagId,
    status: 'open',
    targetSize: state.defaultTargetSize,
    locationNote: '',
    createdAt: Date.now(),
    sealedAt: null,
    items: [],
  };

  const nextState: ChaoticBagStoreState = {
    ...state,
    nextSequence: seq + 1,
    bags: [
      freshOpenBag,
      ...state.bags.map((b) =>
        b.bagId === currentOpen.bagId ? sealedBag : b
      ),
    ],
  };

  return {
    nextState,
    sealedBagId: sealedBag.bagId,
    nextOpenBagId,
  };
}

export function updateOpenBagMetadata(
  state: ChaoticBagStoreState,
  updates: { bagId?: string; locationNote?: string; targetSize?: number; bagPrefix?: string }
): ChaoticBagStoreState {
  const openBag = getOpenChaoticBag(state);
  const nextBagId = updates.bagId ? updates.bagId.trim().toUpperCase() : openBag.bagId;
  const nextTarget = updates.targetSize ?? openBag.targetSize;
  const nextPrefix = updates.bagPrefix
    ? updates.bagPrefix.trim().toUpperCase()
    : state.bagPrefix;

  return {
    ...state,
    bagPrefix: nextPrefix || state.bagPrefix,
    defaultTargetSize: nextTarget,
    bags: state.bags.map((b) => {
      if (b.bagId !== openBag.bagId) return b;
      return {
        ...b,
        bagId: nextBagId || b.bagId,
        locationNote:
          updates.locationNote !== undefined
            ? updates.locationNote
            : b.locationNote,
        targetSize: nextTarget,
      };
    }),
  };
}

export function pickCardFromBag(
  state: ChaoticBagStoreState,
  bagId: string,
  itemId: string,
  qtyToPick = 1
): ChaoticBagStoreState {
  return {
    ...state,
    bags: state.bags.map((bag) => {
      if (bag.bagId !== bagId) return bag;
      const updatedItems = bag.items
        .map((it) =>
          it.itemId === itemId
            ? { ...it, quantity: it.quantity - qtyToPick }
            : it
        )
        .filter((it) => it.quantity > 0);
      return {
        ...bag,
        items: updatedItems,
      };
    }),
  };
}

export function deleteChaoticBag(
  state: ChaoticBagStoreState,
  bagId: string
): ChaoticBagStoreState {
  const remaining = state.bags.filter((b) => b.bagId !== bagId);
  return ensureOpenChaoticBag({
    ...state,
    bags: remaining,
  });
}

/**
 * Instant Card-to-Bag Finder: searches across all sealed + open bags by card number
 * (e.g. "OP01-120"), exact variant ID ("OP01-120_p1"), set ("OP01"), EN/JP card name,
 * or bag inventory ID ("BAG-0001").
 */
export function searchCardsAcrossBags(
  state: ChaoticBagStoreState,
  rawQuery: string
): BagSearchHit[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];
  const upper = trimmed.toUpperCase();
  const compact = upper.replace(/\s+/g, '');

  const hits: BagSearchHit[] = [];

  for (const bag of state.bags) {
    const bagMatch =
      bag.bagId.toUpperCase().includes(compact) ||
      bag.locationNote.toUpperCase().includes(upper);

    for (const item of bag.items) {
      if (item.quantity <= 0) continue;
      const c = item.card;
      const codeMatch =
        c.code.toUpperCase().includes(compact) ||
        c.id.toUpperCase().includes(compact) ||
        c.set.toUpperCase() === compact;
      const nameMatch =
        (c.nameEn?.toUpperCase().includes(upper) ?? false) ||
        (c.nameJp?.includes(trimmed) ?? false);

      if (bagMatch || codeMatch || nameMatch) {
        hits.push({ bag, item });
      }
    }
  }

  // Sort exact card code matches first, then sealed bags first, then bag ID + slot
  hits.sort((a, b) => {
    const aExact = a.item.card.code === compact || a.item.card.id.toUpperCase() === compact ? 0 : 1;
    const bExact = b.item.card.code === compact || b.item.card.id.toUpperCase() === compact ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    if (a.bag.status !== b.bag.status) return a.bag.status === 'sealed' ? -1 : 1;
    if (a.bag.bagId !== b.bag.bagId) return a.bag.bagId.localeCompare(b.bag.bagId);
    return a.item.slotNumber - b.item.slotNumber;
  });

  return hits;
}

export function loadLocalChaoticBagState(defaultTargetSize = 15): ChaoticBagStoreState {
  if (typeof localStorage === 'undefined') {
    return createInitialChaoticBagState(defaultTargetSize);
  }
  try {
    const raw = localStorage.getItem(BAG_STORAGE_KEY);
    if (!raw) return createInitialChaoticBagState(defaultTargetSize);
    const parsed = JSON.parse(raw) as Partial<ChaoticBagStoreState>;
    if (!parsed || !Array.isArray(parsed.bags)) {
      return createInitialChaoticBagState(defaultTargetSize);
    }
    return ensureOpenChaoticBag({
      bagPrefix: parsed.bagPrefix || 'BAG',
      nextSequence: Number(parsed.nextSequence) || parsed.bags.length + 1,
      defaultTargetSize: Number(parsed.defaultTargetSize) || defaultTargetSize,
      bags: parsed.bags,
    });
  } catch {
    return createInitialChaoticBagState(defaultTargetSize);
  }
}

export function saveLocalChaoticBagState(state: ChaoticBagStoreState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(BAG_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchServerChaoticBagState(): Promise<ChaoticBagStoreState | null> {
  if (typeof fetch === 'undefined') return null;
  try {
    const res = await fetch('/api/bags');
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; state?: ChaoticBagStoreState | null };
    if (data?.ok && data.state && Array.isArray(data.state.bags) && data.state.bags.length > 0) {
      return ensureOpenChaoticBag(data.state);
    }
    return null;
  } catch {
    return null;
  }
}

export async function pushServerChaoticBagState(state: ChaoticBagStoreState): Promise<void> {
  if (typeof fetch === 'undefined') return;
  try {
    await fetch('/api/bags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
  } catch {
    // Offline / static host fallback uses localStorage seamlessly
  }
}
