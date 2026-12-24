import type { Position } from '../engine/position';
import { chooseMove, LEVEL_INFO, type Level } from './players';
import type { SearchResult } from './search';
import type { SearchReply, SearchRequest } from './worker';
import SearchWorker from './worker?worker&inline';

/** Grace beyond a search's own limit before the worker is stopped by force. */
const GRACE_MS = 1500;

/**
 * Runs one search at a time in a Web Worker. Cancelling terminates the worker,
 * so a stale search can never deliver a move into another game.
 */
export class Engine {
  private worker: Worker | null = null;
  private pending: { id: number; settle: (r: SearchResult | null) => void } | null = null;
  private nextId = 1;

  /** Resolves with null if cancelled. */
  search(pos: Position, level: Level, seen: string[], timeMs = LEVEL_INFO[level].timeMs): Promise<SearchResult | null> {
    this.cancel();
    const id = this.nextId++;
    return new Promise((resolve) => {
      const fallback = (): void => {
        this.stop();
        // Something is wrong with the worker. A quick local choice keeps the game going.
        settle(chooseMove(pos, 'easy', seen, Math.random, 60));
      };
      const watchdog = setTimeout(() => this.pending?.id === id && fallback(), timeMs + GRACE_MS);
      const settle = (r: SearchResult | null): void => {
        clearTimeout(watchdog);
        if (this.pending?.id === id) this.pending = null;
        resolve(r);
      };
      this.pending = { id, settle };
      try {
        this.worker ??= new SearchWorker();
        this.worker.onmessage = ({ data }: MessageEvent<SearchReply>) => {
          if (data.id !== id || this.pending?.id !== id) return;
          if ('result' in data) settle(data.result);
          else fallback();
        };
        this.worker.onerror = () => this.pending?.id === id && fallback();
        const request: SearchRequest = { id, board: pos.board.slice(), turn: pos.turn, level, seen, timeMs };
        this.worker.postMessage(request);
      } catch {
        fallback();
      }
    });
  }

  cancel(): void {
    if (!this.pending) return;
    this.stop();
    this.pending.settle(null);
  }

  private stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
