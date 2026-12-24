import { moveTo, type Move, type Position } from '../engine/position';
import { evaluate, type Style } from './evaluate';
import { Searcher, type SearchResult } from './search';

export type Level = 'easy' | 'medium' | 'hard';
export const LEVELS: Level[] = ['easy', 'medium', 'hard'];

export interface LevelInfo {
  name: string;
  blurb: string;
  /** Hard ceiling on one search. */
  timeMs: number;
  maxDepth: number;
  style: Style;
}

export const LEVEL_INFO: Record<Level, LevelInfo> = {
  easy: {
    name: 'Easy',
    blurb: 'A wanderer. Loves visiting new boards and often overlooks tactics.',
    timeMs: 400,
    maxDepth: 1,
    style: { mobility: 1, attack: 0, safety: 0, wander: 22 },
  },
  medium: {
    name: 'Medium',
    blurb: 'A steady hand. Weighs material, mobility and king safety.',
    timeMs: 1500,
    maxDepth: 2,
    style: { mobility: 2.5, attack: 2, safety: 5, wander: 0 },
  },
  hard: {
    name: 'Hard',
    blurb: 'A hunter. Searches deeper and goes after your king across boards.',
    timeMs: 4500,
    maxDepth: 24,
    style: { mobility: 2, attack: 4, safety: 5, wander: 0 },
  },
};

export function chooseMove(
  pos: Position,
  level: Level,
  seen: Iterable<string> = [],
  random: () => number = Math.random,
  timeMs = LEVEL_INFO[level].timeMs,
): SearchResult {
  const { style, maxDepth } = LEVEL_INFO[level];
  if (level !== 'easy') {
    // A slightly different taste each move keeps games from repeating themselves.
    const mobility = style.mobility * (0.85 + random() * 0.3);
    return new Searcher(pos, { maxDepth, timeMs, style: { ...style, mobility }, seen }).run();
  }

  // Easy judges the board one move ahead with a wobbly eye. About half the
  // time it also notices captures its opponent could answer with.
  const started = performance.now();
  const wobble = (): number => Math.round((random() - 0.5) * 160);
  if (random() < 0.5) return new Searcher(pos, { maxDepth, timeMs, style, seen, jitter: wobble }).run();
  const p = pos.clone();
  let best: Move = 0;
  let bestScore = -Infinity;
  const moves = p.legalMoves();
  for (const m of moves) {
    if (best && p.board[moveTo(m)] && random() < 0.4) continue; // "didn't see that one"
    p.make(m);
    const score = -evaluate(p, style) + wobble();
    p.unmake();
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  if (!best) throw new Error('No legal moves to search');
  return { move: best, score: Math.round(bestScore), depth: 1, nodes: moves.length, line: [best], timeMs: performance.now() - started };
}
