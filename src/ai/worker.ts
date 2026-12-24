import { Position, type Color } from '../engine/position';
import { chooseMove, type Level } from './players';
import type { SearchResult } from './search';

export interface SearchRequest {
  id: number;
  board: Uint8Array;
  turn: Color;
  level: Level;
  seen: string[];
  timeMs: number;
}
export type SearchReply = { id: number; result: SearchResult } | { id: number; error: string };

const scope = self as unknown as { onmessage: ((e: MessageEvent<SearchRequest>) => void) | null; postMessage(r: SearchReply): void };

scope.onmessage = ({ data }) => {
  try {
    const pos = Position.fromBoard(data.board, data.turn);
    scope.postMessage({ id: data.id, result: chooseMove(pos, data.level, data.seen, Math.random, data.timeMs) });
  } catch (e) {
    scope.postMessage({ id: data.id, error: String(e) });
  }
};
