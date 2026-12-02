import type { ScannedSessionEntry, SortConfig } from '../types/domain.ts';
import { DEFAULT_SORT_CONFIG } from './sortPresets.ts';

const CONFIG_STORAGE_KEY = 'opcardsort.sortConfig.v2';
const SESSION_STORAGE_KEY = 'opcardsort.sessionEntries.v2';
const SESSION_ID_STORAGE_KEY = 'opcardsort.sessionId.v2';

export function createNewSessionId(): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `SES-${stamp}-${rand}`;
}

export function loadPersistedSessionId(): string {
  if (typeof localStorage === 'undefined') return createNewSessionId();
  try {
    const existing = localStorage.getItem(SESSION_ID_STORAGE_KEY);
    if (existing) return existing;
    const fresh = createNewSessionId();
    localStorage.setItem(SESSION_ID_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return createNewSessionId();
  }
}

export function savePersistedSessionId(sessionId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SESSION_ID_STORAGE_KEY, sessionId);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPersistedSortConfig(): SortConfig {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_SORT_CONFIG };
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SORT_CONFIG };
    const parsed = JSON.parse(raw) as Partial<SortConfig>;
    return {
      ...DEFAULT_SORT_CONFIG,
      ...parsed,
      priceThresholds: {
        ...DEFAULT_SORT_CONFIG.priceThresholds,
        ...(parsed.priceThresholds ?? {}),
      },
    };
  } catch {
    return { ...DEFAULT_SORT_CONFIG };
  }
}

export function savePersistedSortConfig(config: SortConfig): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPersistedEntries(): ScannedSessionEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ScannedSessionEntry[]) : [];
  } catch {
    return [];
  }
}

export function savePersistedEntries(entries: readonly ScannedSessionEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}
