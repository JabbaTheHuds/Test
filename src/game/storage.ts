import type { MatchRecord } from './match';

/** The part of localStorage we use, so tests can pass a stand-in. */
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const MATCHES = 'fourth-rank.matches';
const CURRENT = 'fourth-rank.current';
const SETTINGS = 'fourth-rank.settings';
export const MAX_SAVED = 20;

export interface Settings {
  /** null follows the device's preference. */
  reducedMotion: boolean | null;
  /** 0 (soft) to 100 (strong). */
  contrast: number;
  tutorialSeen: boolean;
}
export const DEFAULT_SETTINGS: Settings = { reducedMotion: null, contrast: 35, tutorialSeen: false };

/** Local persistence. Every call tolerates blocked, full or corrupted storage. */
export class Library {
  constructor(private readonly store: Store | null) {}

  private read(key: string): unknown {
    try {
      return JSON.parse(this.store?.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  }

  private write(key: string, value: unknown): boolean {
    try {
      if (!this.store) return false;
      this.store.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  /** Newest first. */
  matches(): MatchRecord[] {
    const list = this.read(MATCHES);
    if (!Array.isArray(list)) return [];
    return (list as MatchRecord[]).filter((r) => r && typeof r.id === 'string').sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Saves a match and makes it the one restored after a refresh. */
  save(record: MatchRecord): boolean {
    const rest = this.matches().filter((r) => r.id !== record.id && r.moves?.length > 0); // drop untouched games
    return this.write(MATCHES, [record, ...rest].slice(0, MAX_SAVED)) && this.write(CURRENT, record.id);
  }

  remove(id: string): void {
    this.write(MATCHES, this.matches().filter((r) => r.id !== id));
  }

  current(): MatchRecord | null {
    const id = this.read(CURRENT);
    return this.matches().find((r) => r.id === id) ?? null;
  }

  settings(): Settings {
    const s = this.read(SETTINGS) as Partial<Settings> | null;
    const contrast = Number(s?.contrast ?? DEFAULT_SETTINGS.contrast);
    return {
      reducedMotion: typeof s?.reducedMotion === 'boolean' ? s.reducedMotion : null,
      contrast: Number.isFinite(contrast) ? Math.min(100, Math.max(0, contrast)) : DEFAULT_SETTINGS.contrast,
      tutorialSeen: s?.tutorialSeen === true,
    };
  }

  saveSettings(s: Settings): void {
    this.write(SETTINGS, s);
  }
}
