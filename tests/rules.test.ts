import { describe, expect, it } from 'vitest';
import { squareName } from '../src/engine/geometry';
import { BLACK, KING, moveTo, other, Position, WHITE } from '../src/engine/position';
import { describeDelta, describeMove, explainIllegal, outcomeOf } from '../src/engine/rules';
import { mv, place, sq } from './helpers';

// The queen on b2 [Z2 W2] is one step along all four axes from the corner, so
// she attacks all 15 squares around the king. The rook protects her.
const MATE = ['wK a1 [Z1 W1]', 'bQ b2 [Z2 W2]', 'bR b8 [Z2 W2]', 'bK h8 [Z3 W3]'];

describe('starting position', () => {
  const pos = Position.start();
  it('puts 32 pieces on the center board, White to move, nobody in check', () => {
    expect(pos.counts).toEqual([16, 16]);
    expect(pos.board.every((p, s) => !p || squareName(s).endsWith('[Z2 W2]'))).toBe(true);
    expect([pos.turn, pos.inCheck(WHITE), pos.inCheck(BLACK)]).toEqual([WHITE, false, false]);
    expect(pos.problems()).toEqual([]);
  });
  it('mirrors: both sides have the same number of moves', () => {
    expect(Position.fromBoard(pos.board, BLACK).legalMoves().length).toBe(pos.legalMoves().length);
  });
});

describe('attacks agree with move generation', () => {
  it('a square is attacked exactly when an enemy piece could capture on it', () => {
    let r = 11;
    const rnd = (n: number): number => (r = (r * 48271) % 2147483647) % n;
    const pos = Position.start();
    for (let ply = 0; ply < 60; ply++) {
      const moves = pos.legalMoves();
      if (!moves.length) break;
      pos.make(moves[rnd(moves.length)]!);
      const them = other(pos.turn);
      for (let i = 0; i < pos.counts[pos.turn]; i++) {
        const target = pos.lists[pos.turn][i]!;
        if ((pos.board[target]! & 7) === KING) continue;
        const captures: number[] = [];
        for (let j = 0; j < pos.counts[them]; j++) pos.pseudoFrom(pos.lists[them][j]!, captures, true);
        expect(pos.isAttacked(target, them)).toBe(captures.some((m) => moveTo(m) === target));
      }
    }
  });
});

describe('king safety', () => {
  it('a piece pinned from another board cannot leave the line', () => {
    const pos = place(WHITE, 'wK e4 [Z1 W2]', 'wR e4 [Z2 W2]', 'bR e4 [Z3 W2]', 'bK a8 [Z1 W1]');
    const moves = pos.legalFrom(sq('e4 [Z2 W2]'));
    expect(moves).toEqual([mv('e4 [Z2 W2]', 'e4 [Z3 W2]')]); // only capturing the pinner
    expect(explainIllegal(pos, sq('e4 [Z2 W2]'), sq('e5 [Z2 W2]'))).toBe(
      'Moving this rook would expose your king on Z1 W2 to the rook on e4 [Z3 W2].',
    );
  });
  it('a piece pinned along four axes cannot move at all if it cannot follow the line', () => {
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'wN b2 [Z2 W2]', 'bQ c3 [Z3 W3]', 'bK h8 [Z1 W3]');
    expect(pos.legalFrom(sq('b2 [Z2 W2]'))).toEqual([]);
  });
  it('kings may not step into an attack or next to each other', () => {
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'bK a1 [Z3 W1]', 'bR h2 [Z1 W1]');
    const to = pos.legalFrom(sq('a1 [Z1 W1]')).map(moveTo);
    expect(to).not.toContain(sq('a1 [Z2 W1]'));
    expect(to).not.toContain(sq('a2 [Z1 W1]'));
  });
  it('a king is never a capture target', () => {
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'wQ d4 [Z2 W2]', 'bK d8 [Z2 W2]');
    expect(pos.pseudoMoves().map(moveTo)).not.toContain(sq('d8 [Z2 W2]'));
    expect(pos.problems()).toHaveLength(1);
  });
});

describe('game endings', () => {
  it('checkmate across boards', () => {
    const pos = place(WHITE, ...MATE);
    expect(pos.problems()).toEqual([]);
    expect(outcomeOf(pos, 1)).toEqual({ kind: 'checkmate', winner: BLACK });
  });
  it('is not checkmate if the attacker can be captured', () => {
    expect(outcomeOf(place(WHITE, ...MATE, 'wB c3 [Z2 W2]'), 1)).toBeNull();
  });
  it('is not checkmate if the queen is unprotected', () => {
    expect(outcomeOf(place(WHITE, ...MATE.filter((p) => !p.startsWith('bR'))), 1)).toBeNull();
  });
  it('stalemate', () => {
    // Queens cover all 15 neighbors but not the corner itself.
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'bQ a3 [Z2 W2]', 'bQ b1 [Z3 W2]', 'bQ c2 [Z1 W2]', 'bQ b2 [Z2 W3]', 'bQ c2 [Z2 W1]', 'bK h8 [Z3 W3]');
    expect(pos.inCheck()).toBe(false);
    expect(outcomeOf(pos, 1)).toEqual({ kind: 'stalemate' });
  });
  it('bare kings', () => {
    expect(outcomeOf(place(WHITE, 'wK a1 [Z1 W1]', 'bK h8 [Z3 W3]'), 1)).toEqual({ kind: 'bare-kings' });
    expect(outcomeOf(place(WHITE, 'wK a1 [Z1 W1]', 'bK h8 [Z3 W3]', 'bN a8 [Z1 W1]'), 1)).toBeNull();
  });
  it('position identity includes turn and pawn double-step rights', () => {
    const unmoved = place(WHITE, 'wK a1 [Z1 W1]', 'bK h8 [Z3 W3]', 'wP e2 [Z2 W2]');
    const moved = place(WHITE, 'wK a1 [Z1 W1]', 'bK h8 [Z3 W3]', 'wP* e2 [Z2 W2]');
    expect(unmoved.key()).not.toBe(moved.key());
    expect(unmoved.key()).not.toBe(Position.fromBoard(unmoved.board, BLACK).key());
  });
});

describe('explanations', () => {
  const start = Position.start();
  const why = (from: string, to: string, pos = start): string => explainIllegal(pos, sq(from), sq(to));
  it('names the blocker', () => {
    expect(why('d1 [Z2 W2]', 'd5 [Z2 W2]')).toBe('The pawn on d2 [Z2 W2] blocks this queen.');
  });
  it('covers each kind of mistake', () => {
    expect(why('e4 [Z2 W2]', 'e5 [Z2 W2]')).toBe('There is no piece on e4 [Z2 W2].');
    expect(why('e7 [Z2 W2]', 'e5 [Z2 W2]')).toBe('It is White’s turn.');
    expect(why('a1 [Z2 W2]', 'a2 [Z2 W2]')).toBe('Your own pawn is on a2 [Z2 W2].');
    expect(why('a1 [Z2 W2]', 'b1 [Z3 W2]')).toBe('A rook changes exactly one coordinate. This would change file and Z.');
    expect(why('e2 [Z2 W2]', 'e3 [Z3 W2]')).toContain('only when it captures');
    expect(why('e2 [Z2 W2]', 'e1 [Z3 W2]')).toContain('only move forward');
  });
  it('is empty exactly for legal moves, over every from and to square', () => {
    const pos = place(WHITE, 'wK e4 [Z1 W2]', 'wR e4 [Z2 W2]', 'bR e4 [Z3 W2]', 'bK a8 [Z1 W1]', 'wP c2 [Z2 W1]', 'bN c3 [Z2 W2]', 'wB a1 [Z3 W3]', 'wQ h8 [Z1 W3]', 'wN g5 [Z2 W3]');
    const key = pos.key();
    for (let i = 0; i < pos.counts[WHITE]; i++) {
      const from = pos.lists[WHITE].slice().sort((a, b) => b - a)[i]!;
      const legal = new Set(pos.legalFrom(from).map(moveTo));
      for (let to = 0; to < 576; to++) expect(explainIllegal(pos, from, to) === '').toBe(legal.has(to));
    }
    expect(pos.key()).toBe(key);
  });
  it('describes changes and notation in the display format', () => {
    expect(describeDelta(sq('d4 [Z2 W2]'), sq('e5 [Z3 W3]'))).toBe('file +1, rank +1, Z +1, W +1');
    expect(describeMove(start, mv('g1 [Z2 W2]', 'g3 [Z3 W2]')).text).toBe('N g1 [Z2 W2] → g3 [Z3 W2]');
  });
});
