import { parseSquare, pathOf, squareName, type Square } from '../engine/geometry';
import {
  BISHOP, BLACK, KING, KNIGHT, moveFrom, moveTo, PAWN, Position, QUEEN, ROOK, WHITE, type Move, type Placement,
} from '../engine/position';

export interface Puzzle {
  title: string;
  /** The task, in one or two sentences. */
  goal: string;
  /** What the player should take away, shown on success. */
  lesson: string;
  /** Extra help on request. */
  help: string;
  pieces: Placement[];
  /** Route drawn on the boards before the player moves. */
  demo?: [Square, Square];
  /** Null if the legal move solves the puzzle, otherwise a gentle correction. */
  judge(pos: Position, move: Move): string | null;
}

const at = parseSquare;
const E4 = at('e4 [Z2 W2]');
const E4_RIGHT = at('e4 [Z3 W2]');
const C3 = at('c3 [Z1 W2]');
const D3 = at('d3 [Z2 W2]');
const E3 = at('e3 [Z3 W2]');
const CORNER = at('a1 [Z1 W1]');
const FAR_QUEEN = at('c3 [Z3 W3]');

export const PUZZLES: Puzzle[] = [
  {
    title: 'Step to another board',
    goal: 'Your rook stands on e4 [Z2 W2]. Move it to e4 [Z3 W2], the same square on the board to its right.',
    lesson: 'File, rank and W stayed the same and only Z changed, so this was a straight rook move. Boards are just two more directions.',
    help: 'Select the rook, then choose the marked e4 on the board labeled Z3 W2.',
    pieces: [
      { color: WHITE, type: KING, at: 'e1 [Z2 W2]' },
      { color: WHITE, type: ROOK, at: E4 },
      { color: WHITE, type: PAWN, at: 'f2 [Z2 W2]' },
      { color: BLACK, type: KING, at: 'g8 [Z2 W2]' },
      { color: BLACK, type: PAWN, at: 'g7 [Z2 W2]' },
    ],
    judge(_pos, move) {
      if (moveFrom(move) !== E4) return 'That is a legal move, but this lesson is about the rook on e4 [Z2 W2].';
      if (moveTo(move) !== E4_RIGHT) return `The rook can go to ${squareName(moveTo(move))}, but look one board to the right: e4 [Z3 W2].`;
      return null;
    },
  },
  {
    title: 'Slide through a board',
    goal: 'Watch the marked route, then send your bishop from c3 [Z1 W2] to e3 [Z3 W2]. It passes through d3 [Z2 W2] on the way.',
    lesson: 'File and Z both changed by two, so this was a diagonal. The bishop needed d3 [Z2 W2] to be empty, just as it would on a flat board.',
    help: 'Select the bishop on the board labeled Z1 W2. Each step moves it one file right and one board right.',
    demo: [C3, E3],
    pieces: [
      { color: WHITE, type: KING, at: 'g1 [Z2 W2]' },
      { color: WHITE, type: BISHOP, at: C3 },
      { color: WHITE, type: PAWN, at: 'e4 [Z2 W2]', moved: true },
      { color: BLACK, type: KING, at: 'g8 [Z2 W2]' },
      { color: BLACK, type: PAWN, at: 'd6 [Z2 W2]', moved: true },
    ],
    judge(_pos, move) {
      if (moveFrom(move) !== C3) return 'That is a legal move, but this lesson is about the bishop on c3 [Z1 W2].';
      if (moveTo(move) === D3) return 'That is exactly halfway. A bishop can keep sliding, so carry on to e3 [Z3 W2] in one move.';
      if (moveTo(move) !== E3) return `The bishop can go to ${squareName(moveTo(move))}, but the goal is e3 [Z3 W2].`;
      return null;
    },
  },
  {
    title: 'Block an attack between boards',
    goal: 'The queen on c3 [Z3 W3] attacks your king on a1 [Z1 W1] along all four axes at once. Your king has nowhere to run. Block the attack.',
    lesson: 'The attack had to pass through b2 [Z2 W2], so any piece landing there stops it. Every long attack between boards has a middle you can use.',
    help: 'The attack crosses exactly one square between the queen and your king: b2 on the center board. Two of your pieces can reach it.',
    pieces: [
      { color: WHITE, type: KING, at: CORNER },
      { color: WHITE, type: ROOK, at: 'b7 [Z2 W2]' },
      { color: WHITE, type: KNIGHT, at: 'd2 [Z3 W2]' },
      { color: WHITE, type: PAWN, at: 'e5 [Z3 W3]', moved: true },
      { color: BLACK, type: KING, at: 'c1 [Z2 W2]' },
      { color: BLACK, type: QUEEN, at: FAR_QUEEN },
      { color: BLACK, type: QUEEN, at: 'a2 [Z1 W3]' },
      { color: BLACK, type: ROOK, at: 'a7 [Z2 W1]' },
    ],
    judge(_pos, move) {
      // Any legal reply to check is by definition a way out; this one asks for a block.
      const between = pathOf(FAR_QUEEN, CORNER).slice(1, -1);
      return between.includes(moveTo(move)) ? null : 'That escapes, but this puzzle asks for a block between the two boards.';
    },
  },
];

export const puzzlePosition = (p: Puzzle): Position => Position.from(p.pieces, WHITE);
