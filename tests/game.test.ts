import { describe, expect, it } from 'vitest';
import { PUZZLES, puzzlePosition } from '../src/game/puzzles';
import { Match, type MatchSetup } from '../src/game/match';
import { DEFAULT_SETTINGS, Library, MAX_SAVED, type Store } from '../src/game/storage';
import { explainHint } from '../src/game/hint';
import { squareName } from '../src/engine/geometry';
import { BLACK, moveFrom, moveTo, WHITE, type Move } from '../src/engine/position';
import { mv, place } from './helpers';

const LOCAL: MatchSetup = { mode: 'local', human: WHITE, level: 'easy', practice: true };
const SHUFFLE: Move[] = [
  mv('b1 [Z2 W2]', 'c3 [Z2 W2]'), mv('b8 [Z2 W2]', 'c6 [Z2 W2]'),
  mv('c3 [Z2 W2]', 'b1 [Z2 W2]'), mv('c6 [Z2 W2]', 'b8 [Z2 W2]'),
];
const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

describe('matches', () => {
  it('declare a draw on the third occurrence, not the second', () => {
    const m = new Match(LOCAL);
    for (const x of SHUFFLE) m.play(x);
    expect([m.repeats(), m.outcome]).toEqual([2, null]);
    for (const x of SHUFFLE) m.play(x);
    expect(m.outcome).toEqual({ kind: 'repetition' });
    expect(() => m.play(SHUFFLE[0]!)).toThrow();
  });
  it('do not count a position whose pawn rights differ', () => {
    const m = new Match(LOCAL);
    m.play(mv('e2 [Z2 W2]', 'e3 [Z2 W2]'));
    m.play(SHUFFLE[1]!);
    expect(m.repeats()).toBe(1);
  });
  it('reject illegal moves', () => expect(() => new Match(LOCAL).play(mv('a1 [Z2 W2]', 'a5 [Z2 W2]'))).toThrow());
  it('undo one ply locally, and back to the person’s turn against the computer', () => {
    const local = new Match(LOCAL);
    local.play(SHUFFLE[0]!);
    expect(local.undo()).toBe(true);
    expect(local.plies).toHaveLength(0);
    const cpu = new Match({ ...LOCAL, mode: 'computer' });
    cpu.play(SHUFFLE[0]!);
    cpu.play(SHUFFLE[1]!);
    cpu.undo();
    expect(cpu.plies).toHaveLength(0);
    cpu.play(SHUFFLE[0]!); // computer is thinking
    cpu.undo();
    expect([cpu.plies.length, cpu.current.turn]).toEqual([0, WHITE]);
    const asBlack = new Match({ ...LOCAL, mode: 'computer', human: BLACK });
    asBlack.play(SHUFFLE[0]!);
    expect(asBlack.canUndo).toBe(false); // only the computer has moved
  });
  it('undo is off outside practice, and lifts a finished result inside it', () => {
    const strict = new Match({ ...LOCAL, practice: false });
    strict.play(SHUFFLE[0]!);
    expect(strict.undo()).toBe(false);
    const m = new Match(LOCAL);
    for (const x of [...SHUFFLE, ...SHUFFLE]) m.play(x);
    m.undo();
    expect(m.outcome).toBeNull();
  });
});

describe('saving', () => {
  it('restores moves, turn, setup and special endings', () => {
    const lib = new Library(memory());
    const m = new Match({ ...LOCAL, mode: 'computer', human: BLACK, level: 'hard' });
    m.play(SHUFFLE[0]!);
    m.play(SHUFFLE[1]!);
    m.resign(BLACK);
    lib.save(m.toRecord());
    const back = Match.fromRecord(lib.current());
    expect(back.current.key()).toBe(m.current.key());
    expect(back.setup).toEqual(m.setup);
    expect(back.outcome).toEqual({ kind: 'resignation', winner: WHITE });
  });
  it('survives corrupted, tampered or missing storage', () => {
    const store = memory();
    store.setItem('fourth-rank.matches', '{oops');
    expect(new Library(store).matches()).toEqual([]);
    expect(new Library(null).current()).toBeNull();
    expect(new Library(null).settings()).toEqual(DEFAULT_SETTINGS);
    expect(() => Match.fromRecord({ ...new Match(LOCAL).toRecord(), moves: [12345] })).toThrow();
  });
  it('keeps the newest matches and supports deletion', () => {
    const lib = new Library(memory());
    for (let i = 0; i < MAX_SAVED + 5; i++) lib.save({ ...new Match(LOCAL, `m${i}`).toRecord(), moves: [SHUFFLE[0]!], updatedAt: i + 1 });
    expect(lib.matches()).toHaveLength(MAX_SAVED);
    expect(lib.matches()[0]!.id).toBe('m24');
    lib.remove('m24');
    expect(lib.matches()[0]!.id).toBe('m23');
  });
});

describe('tutorial puzzles', () => {
  const solutions = PUZZLES.map((p) => {
    const pos = puzzlePosition(p);
    return pos.legalMoves().filter((m) => p.judge(pos, m) === null).map((m) => `${squareName(moveFrom(m))} > ${squareName(moveTo(m))}`);
  });
  it('are valid positions', () => PUZZLES.forEach((p) => expect(puzzlePosition(p).problems()).toEqual([])));
  it('1: rook to the next board', () => expect(solutions[0]).toEqual(['e4 [Z2 W2] > e4 [Z3 W2]']));
  it('2: bishop through the middle board', () => expect(solutions[1]).toEqual(['c3 [Z1 W2] > e3 [Z3 W2]']));
  it('3: every legal move is a block, there are two, and both are accepted', () => {
    const pos = puzzlePosition(PUZZLES[2]!);
    expect(pos.inCheck()).toBe(true);
    expect(solutions[2]!.sort()).toEqual(['b7 [Z2 W2] > b2 [Z2 W2]', 'd2 [Z3 W2] > b2 [Z2 W2]']);
    expect(pos.legalMoves()).toHaveLength(2);
  });
});

describe('hints', () => {
  const hint = (pos: ReturnType<typeof place>, m: Move, score = 0): string => explainHint(pos, { move: m, score });
  it('recognize mate, free captures, forks and blocks', () => {
    const mate = place(BLACK, 'wK a1 [Z1 W1]', 'bQ b2 [Z2 W3]', 'bR b8 [Z2 W2]', 'bK h8 [Z3 W3]');
    expect(hint(mate, mv('b2 [Z2 W3]', 'b2 [Z2 W2]'))).toContain('checkmate');
    const free = place(WHITE, 'wK a1 [Z1 W1]', 'wR e4 [Z1 W2]', 'bN e4 [Z3 W2]', 'bK h8 [Z1 W3]');
    expect(hint(free, mv('e4 [Z1 W2]', 'e4 [Z3 W2]'))).toContain('for free');
    const fork = place(WHITE, 'wK a1 [Z1 W1]', 'wN d4 [Z1 W1]', 'bR f5 [Z2 W1]', 'bR d3 [Z2 W1]', 'bK h8 [Z1 W3]');
    expect(hint(fork, mv('d4 [Z1 W1]', 'd5 [Z3 W1]'))).toContain('fork');
    const p3 = PUZZLES[2]!;
    expect(hint(puzzlePosition(p3), mv('b7 [Z2 W2]', 'b2 [Z2 W2]'))).toContain('blocks the queen on c3 [Z3 W3]');
  });
});
