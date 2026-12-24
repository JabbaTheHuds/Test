import { describe, expect, it } from 'vitest';
import { coordsOf, deltaOf, makeSquare, parseSquare, pathOf, SQUARES, squareName, zOf } from '../src/engine/geometry';
import { BLACK, KNIGHT, movePromotion, moveTo, PAWN, Position, PROMOTIONS, UNMOVED, WHITE, type Move } from '../src/engine/position';
import { mv, place, reach, sq } from './helpers';

/** The rules restated as plainly as possible, to check the fast generator against. */
function allowed(type: string, d: readonly number[]): boolean {
  const n = d.map(Math.abs).filter(Boolean);
  const equal = n.every((v) => v === n[0]);
  if (type === 'R') return n.length === 1;
  if (type === 'B') return n.length === 2 && equal;
  if (type === 'Q') return n.length >= 1 && equal;
  if (type === 'K') return n.length >= 1 && n.every((v) => v === 1);
  return n.length === 2 && Math.max(...n) === 2 && Math.min(...n) === 1; // knight
}

describe('coordinates', () => {
  it('has 576 distinct squares that round-trip through their names', () => {
    const names = Array.from({ length: SQUARES }, (_, s) => squareName(s));
    expect(new Set(names).size).toBe(576);
    names.forEach((n, s) => expect(parseSquare(n)).toBe(s));
  });
  it('names squares as e4 [Z2 W2]', () => expect(squareName(makeSquare(4, 3, 1, 1))).toBe('e4 [Z2 W2]'));
  it('lists intermediate squares across boards', () =>
    expect(pathOf(sq('c3 [Z1 W2]'), sq('e3 [Z3 W2]')).map(squareName)).toEqual(['c3 [Z1 W2]', 'd3 [Z2 W2]', 'e3 [Z3 W2]']));
});

describe('movement on an empty field', () => {
  for (const type of ['R', 'B', 'Q', 'K', 'N'])
    it(`${type} matches its definition from all 576 squares, without wrapping`, () => {
      for (let s = 0; s < SQUARES; s++) {
        const got = reach(place(WHITE, `w${type} ${squareName(s)}`), squareName(s));
        for (let t = 0; t < SQUARES; t++) if (got.has(t) !== allowed(type, deltaOf(s, t))) throw new Error(`${type} ${squareName(s)} ${squareName(t)}`);
      }
    });

  it('a queen on d4 [Z2 W2] reaches e5 [Z3 W3]', () => {
    expect(reach(place(WHITE, 'wQ d4 [Z2 W2]'), 'd4 [Z2 W2]')).toContain(sq('e5 [Z3 W3]'));
    // The same move is legal in a real position with kings.
    const pos = place(WHITE, 'wQ d4 [Z2 W2]', 'wK a1 [Z1 W1]', 'bK h8 [Z1 W3]');
    expect(pos.legalFrom(sq('d4 [Z2 W2]'))).toContain(mv('d4 [Z2 W2]', 'e5 [Z3 W3]'));
  });
  it('edges stop pieces instead of wrapping them', () => {
    const got = reach(place(WHITE, 'wR h4 [Z3 W2]'), 'h4 [Z3 W2]');
    expect(got).not.toContain(sq('a5 [Z3 W2]'));
    expect(got).not.toContain(sq('h4 [Z1 W3]'));
    expect([...got].every((t) => coordsOf(t).filter((v, i) => v !== coordsOf(sq('h4 [Z3 W2]'))[i]).length === 1)).toBe(true);
  });
});

describe('blocked paths', () => {
  it('a piece on an intermediate board blocks a slide', () => {
    const got = reach(place(WHITE, 'wR e4 [Z1 W2]', 'bP e4 [Z2 W2]'), 'e4 [Z1 W2]');
    expect(got).toContain(sq('e4 [Z2 W2]'));
    expect(got).not.toContain(sq('e4 [Z3 W2]'));
  });
  it('friendly pieces block their own square and beyond', () => {
    const got = reach(place(WHITE, 'wB c3 [Z1 W2]', 'wP d3 [Z2 W2]'), 'c3 [Z1 W2]');
    expect(got).not.toContain(sq('d3 [Z2 W2]'));
    expect(got).not.toContain(sq('e3 [Z3 W2]'));
  });
  it('a queen’s four-axis line is blocked in the middle', () => {
    const got = reach(place(WHITE, 'wQ a1 [Z1 W1]', 'bN b2 [Z2 W2]'), 'a1 [Z1 W1]');
    expect(got).toContain(sq('b2 [Z2 W2]'));
    expect(got).not.toContain(sq('c3 [Z3 W3]'));
  });
});

describe('knights', () => {
  it('jump over a full neighborhood, including to other boards', () => {
    const pos = Position.start();
    const got = reach(pos, 'b1 [Z2 W2]');
    expect(got).toContain(sq('c3 [Z2 W2]'));
    expect(got).toContain(sq('d1 [Z3 W2]')); // two files, one board
    expect(got).toContain(sq('b3 [Z2 W1]')); // two ranks, one board
  });
  it('can jump two boards along Z or W', () => {
    const got = reach(place(WHITE, 'wN d4 [Z1 W1]', 'bP d4 [Z2 W1]'), 'd4 [Z1 W1]');
    expect(got).toContain(sq('e4 [Z3 W1]'));
    expect(got).toContain(sq('d4 [Z2 W3]'));
    expect([...got].some((t) => zOf(t) === 2)).toBe(true);
  });
});

describe('pawns', () => {
  it('advance one or two, only forward', () => {
    expect(reach(Position.start(), 'e2 [Z2 W2]')).toEqual(new Set([sq('e3 [Z2 W2]'), sq('e4 [Z2 W2]')]));
    expect(reach(Position.start(), 'e7 [Z2 W2]')).toEqual(new Set([sq('e6 [Z2 W2]'), sq('e5 [Z2 W2]')]));
  });
  it('lose the double step once moved, or if either square is occupied', () => {
    expect(reach(place(WHITE, 'wP* e2 [Z2 W2]'), 'e2 [Z2 W2]').size).toBe(1);
    expect(reach(place(WHITE, 'wP e2 [Z2 W2]', 'bN e4 [Z2 W2]'), 'e2 [Z2 W2]')).toEqual(new Set([sq('e3 [Z2 W2]')]));
    expect(reach(place(WHITE, 'wP e2 [Z2 W2]', 'bN e3 [Z2 W2]'), 'e2 [Z2 W2]').size).toBe(0);
  });
  it('capture one rank forward plus one step in exactly one of x, z or w', () => {
    const good = ['d5 [Z2 W2]', 'f5 [Z2 W2]', 'e5 [Z1 W2]', 'e5 [Z3 W2]', 'e5 [Z2 W1]', 'e5 [Z2 W3]'];
    const bad = ['f5 [Z3 W2]', 'e5 [Z3 W3]', 'e4 [Z3 W2]', 'e3 [Z3 W2]', 'e5 [Z2 W2]'];
    const pos = place(WHITE, 'wP* e4 [Z2 W2]', ...[...good, ...bad].map((s) => `bN ${s}`));
    expect(reach(pos, 'e4 [Z2 W2]')).toEqual(new Set(good.map(sq)));
  });
  it('Black captures toward rank 1', () => {
    const pos = place(BLACK, 'bP* e4 [Z2 W2]', 'wN e3 [Z2 W1]', 'wN e5 [Z2 W1]');
    expect(reach(pos, 'e4 [Z2 W2]')).toEqual(new Set([sq('e3 [Z2 W2]'), sq('e3 [Z2 W1]')]));
  });
  it('promote to four choices on any board, by advance or capture', () => {
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'bK h1 [Z1 W3]', 'wP* c7 [Z3 W1]', 'bR c8 [Z3 W2]');
    const moves = pos.legalFrom(sq('c7 [Z3 W1]'));
    const to = (s: string): Move[] => moves.filter((m) => moveTo(m) === sq(s));
    expect(to('c8 [Z3 W1]').map(movePromotion)).toEqual([...PROMOTIONS]);
    expect(to('c8 [Z3 W2]').map(movePromotion)).toEqual([...PROMOTIONS]);
    pos.make(mv('c7 [Z3 W1]', 'c8 [Z3 W2]', KNIGHT));
    expect(pos.board[sq('c8 [Z3 W2]')]).toBe(KNIGHT);
  });
  it('make and unmake restore the double-step right', () => {
    const pos = Position.start();
    const key = pos.key();
    pos.make(mv('e2 [Z2 W2]', 'e4 [Z2 W2]'));
    expect(pos.board[sq('e4 [Z2 W2]')]).toBe(PAWN);
    pos.unmake();
    expect(pos.board[sq('e2 [Z2 W2]')]).toBe(PAWN | UNMOVED);
    expect(pos.key()).toBe(key);
  });
});

describe('make and unmake', () => {
  it('leave board, turn, kings and hash untouched over random games', () => {
    let r = 7;
    const rnd = (n: number): number => (r = (r * 48271) % 2147483647) % n;
    const pos = Position.start();
    for (let ply = 0; ply < 150; ply++) {
      const moves = pos.legalMoves();
      if (!moves.length) break;
      const before = [pos.key(), pos.lo, pos.hi, ...pos.kings, ...pos.counts].join();
      for (const m of moves) {
        pos.make(m);
        pos.unmake();
      }
      expect([pos.key(), pos.lo, pos.hi, ...pos.kings, ...pos.counts].join()).toBe(before);
      pos.make(moves[rnd(moves.length)]!);
      const fresh = Position.fromBoard(pos.board, pos.turn);
      expect([pos.lo, pos.hi, ...pos.kings]).toEqual([fresh.lo, fresh.hi, ...fresh.kings]);
    }
  });
});
