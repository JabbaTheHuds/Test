import { describe, expect, it } from 'vitest';
import { chooseMove, LEVEL_INFO, LEVELS } from '../src/ai/players';
import { hashOf, isMateScore, Searcher } from '../src/ai/search';
import { BLACK, moveTo, Position, WHITE } from '../src/engine/position';
import { outcomeOf } from '../src/engine/rules';
import { mv, place, sq } from './helpers';

const seeded = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

describe('computer players', () => {
  it.each(LEVELS)('%s only ever plays legal moves', (level) => {
    const random = seeded(42);
    const pos = Position.start();
    for (let i = 0; i < 40 && !outcomeOf(pos, 1); i++) {
      const before = pos.key();
      const { move } = chooseMove(pos, level, [], random, 25);
      expect(pos.key()).toBe(before);
      expect(pos.legalMoves()).toContain(move);
      pos.make(move);
    }
  });
  it('easy misses some free pieces but not all of them; hard does not', () => {
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'wR e4 [Z1 W2]', 'wB c2 [Z1 W1]', 'bP* e4 [Z3 W2]', 'bK h8 [Z1 W3]', 'bR h7 [Z1 W3]');
    const random = seeded(3);
    const taken = Array.from({ length: 60 }, () => chooseMove(pos, 'easy', [], random).move === mv('e4 [Z1 W2]', 'e4 [Z3 W2]')).filter(Boolean).length;
    expect(taken).toBeGreaterThan(5);
    expect(taken).toBeLessThan(60);
    expect(chooseMove(pos, 'hard', [], random, 400).move).toBe(mv('e4 [Z1 W2]', 'e4 [Z3 W2]'));
  });
  it('medium and hard deliver a mate in one from another board', () => {
    const pos = place(BLACK, 'wK a1 [Z1 W1]', 'bQ b2 [Z2 W3]', 'bR b8 [Z2 W2]', 'bK h8 [Z3 W3]');
    for (const level of ['medium', 'hard'] as const) {
      const r = chooseMove(pos, level);
      expect(isMateScore(r.score)).toBe(true);
      pos.make(r.move);
      expect(outcomeOf(pos, 1)?.kind).toBe('checkmate');
      pos.unmake();
    }
  });
  it('hard sees a queen attacked from another board and saves her', () => {
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'wQ e4 [Z2 W2]', 'bR e4 [Z2 W3]', 'bB e4 [Z1 W3]', 'bK h8 [Z3 W1]', 'bP h7 [Z3 W1]');
    const r = chooseMove(pos, 'hard', [], Math.random, 800);
    pos.make(r.move);
    const queen = Array.from(pos.board).findIndex((p) => p === 5);
    expect(pos.isAttacked(queen, BLACK) && moveTo(r.move) !== sq('e4 [Z2 W3]')).toBe(false);
  });
  it('avoids repeating when it is winning', () => {
    const pos = place(WHITE, 'wK a1 [Z1 W1]', 'wQ e4 [Z2 W2]', 'bK h8 [Z3 W3]');
    const first = new Searcher(pos, { maxDepth: 2, timeMs: 2000, style: LEVEL_INFO.hard.style }).run();
    pos.make(first.move);
    const seen = [hashOf(pos)];
    pos.unmake();
    const second = new Searcher(pos, { maxDepth: 2, timeMs: 2000, style: LEVEL_INFO.hard.style, seen }).run();
    expect(second.move).not.toBe(first.move);
  });
  it('stays inside its time limit', () => {
    for (const limit of [50, 200]) {
      const t = performance.now();
      chooseMove(Position.start(), 'hard', [], Math.random, limit);
      expect(performance.now() - t).toBeLessThan(limit + 100);
    }
  });
});
