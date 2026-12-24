import { parseSquare } from '../src/engine/geometry';
import {
  BISHOP, BLACK, KING, KNIGHT, makeMove, moveTo, PAWN, Position, QUEEN, ROOK, WHITE, type Color, type Move, type PieceType,
} from '../src/engine/position';

const TYPES: Record<string, PieceType> = { P: PAWN, N: KNIGHT, B: BISHOP, R: ROOK, Q: QUEEN, K: KING };

/** place('wK e1 [Z2 W2]', 'bq ...'): "w"/"b", a piece letter, then a square. "*" marks a pawn that has moved. */
export function place(turn: Color, ...items: string[]): Position {
  return Position.from(
    items.map((t) => {
      const [, c, p, star, at] = /^([wb])([PNBRQK])(\*?) (.+)$/.exec(t)!;
      return { color: c === 'w' ? WHITE : BLACK, type: TYPES[p!]!, at: at!, ...(star ? { moved: true } : {}) };
    }),
    turn,
  );
}

export const mv = (from: string, to: string, promo = 0): Move => makeMove(parseSquare(from), parseSquare(to), promo);

/** Pseudo-legal destinations, for movement tests on fields without kings. */
export function reach(pos: Position, from: string): Set<number> {
  const out: Move[] = [];
  pos.pseudoFrom(parseSquare(from), out);
  return new Set(out.map(moveTo));
}
export const sq = parseSquare;
