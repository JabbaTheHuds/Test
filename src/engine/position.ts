import {
  boardName, boardOf, DIR_AXES, DIR_COUNT, DIR_DY, DIR_STEP, DIRS_FROM, KNIGHT_TARGETS, lineBetween,
  makeSquare, parseSquare, RAY_LEN, SQUARES, yOf, type Square,
} from './geometry';

export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;
export type PieceType = 1 | 2 | 3 | 4 | 5 | 6;
export type Color = 0 | 1;
export const WHITE: Color = 0;
export const BLACK: Color = 1;

/** Piece codes: bits 0-2 type, bit 3 color, bit 4 "pawn that has never moved". */
export const COLOR_BIT = 8;
export const UNMOVED = 16;
export type Piece = number;

export const typeOf = (p: Piece): PieceType => (p & 7) as PieceType;
export const colorOf = (p: Piece): Color => ((p >> 3) & 1) as Color;
export const other = (c: Color): Color => (c ^ 1) as Color;
export const PIECE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'] as const;
export const PIECE_LETTERS = ['', '', 'N', 'B', 'R', 'Q', 'K'] as const;
export const COLOR_NAMES = ['White', 'Black'] as const;

/** Moves pack into one integer: from (10 bits), to (10 bits), promotion type. */
export type Move = number;
export const makeMove = (from: Square, to: Square, promotion = 0): Move => from | (to << 10) | (promotion << 20);
export const moveFrom = (m: Move): Square => m & 1023;
export const moveTo = (m: Move): Square => (m >> 10) & 1023;
export const movePromotion = (m: Move): number => m >> 20;
export const PROMOTIONS = [QUEEN, ROOK, BISHOP, KNIGHT] as const;

const lastRank = (c: Color): number => (c === WHITE ? 7 : 0);
const forward = (c: Color): number => (c === WHITE ? 1 : -1);

// Deterministic Zobrist keys, two 32-bit halves, used by the search only.
// Threefold repetition is decided with exact keys (see Position.key).
let seed = 0x9e3779b9;
const rand32 = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) | 0;
};
const Z_LO = Int32Array.from({ length: SQUARES * 32 }, rand32);
const Z_HI = Int32Array.from({ length: SQUARES * 32 }, rand32);
const Z_TURN_LO = rand32();
const Z_TURN_HI = rand32();

export interface Placement {
  color: Color;
  type: PieceType;
  at: string | Square;
  /** Pawns only. Defaults to true away from the starting rank. */
  moved?: boolean;
}

export interface Attacker {
  square: Square;
  piece: Piece;
}

export class Position {
  readonly board = new Uint8Array(SQUARES);
  turn: Color = WHITE;
  /** Occupied squares by color; `slot` maps a square back to its list index. */
  readonly lists = [new Int16Array(64), new Int16Array(64)] as const;
  readonly counts: [number, number] = [0, 0];
  readonly kings: [Square, Square] = [-1, -1];
  lo = 0;
  hi = 0;
  private readonly slot = new Int16Array(SQUARES);
  private readonly undoStack: number[] = [];

  static from(placements: Placement[], turn: Color = WHITE): Position {
    const p = new Position();
    for (const { color, type, at, moved } of placements) {
      const s = typeof at === 'string' ? parseSquare(at) : at;
      let code = type | (color ? COLOR_BIT : 0);
      if (type === PAWN && !(moved ?? yOf(s) !== (color === WHITE ? 1 : 6))) code |= UNMOVED;
      if (p.board[s]) throw new Error(`Two pieces on square ${s}`);
      p.put(s, code);
    }
    p.setTurn(turn);
    return p;
  }

  static start(): Position {
    const back: PieceType[] = [ROOK, KNIGHT, BISHOP, QUEEN, KING, BISHOP, KNIGHT, ROOK];
    const placements: Placement[] = [];
    for (let x = 0; x < 8; x++) {
      placements.push({ color: WHITE, type: back[x]!, at: makeSquare(x, 0, 1, 1) });
      placements.push({ color: WHITE, type: PAWN, at: makeSquare(x, 1, 1, 1) });
      placements.push({ color: BLACK, type: PAWN, at: makeSquare(x, 6, 1, 1) });
      placements.push({ color: BLACK, type: back[x]!, at: makeSquare(x, 7, 1, 1) });
    }
    return Position.from(placements);
  }

  static fromBoard(board: ArrayLike<number>, turn: Color): Position {
    const p = new Position();
    for (let s = 0; s < SQUARES; s++) if (board[s]) p.put(s, board[s]!);
    p.setTurn(turn);
    return p;
  }

  clone(): Position {
    return Position.fromBoard(this.board, this.turn);
  }

  private setTurn(turn: Color): void {
    if (turn === this.turn) return;
    this.turn = turn;
    this.lo ^= Z_TURN_LO;
    this.hi ^= Z_TURN_HI;
  }

  private put(s: Square, p: Piece): void {
    const c = colorOf(p);
    this.board[s] = p;
    this.slot[s] = this.counts[c];
    this.lists[c][this.counts[c]++] = s;
    if (typeOf(p) === KING) this.kings[c] = s;
    this.lo ^= Z_LO[s * 32 + p]!;
    this.hi ^= Z_HI[s * 32 + p]!;
  }

  private take(s: Square): void {
    const p = this.board[s]!;
    const c = colorOf(p);
    const last = this.lists[c][--this.counts[c]]!;
    this.lists[c][this.slot[s]!] = last;
    this.slot[last] = this.slot[s]!;
    this.board[s] = 0;
    this.lo ^= Z_LO[s * 32 + p]!;
    this.hi ^= Z_HI[s * 32 + p]!;
  }

  /** Plays a pseudo-legal move without checking it. */
  make(m: Move): void {
    const from = moveFrom(m);
    const to = moveTo(m);
    const piece = this.board[from]!;
    const captured = this.board[to]!;
    const promo = movePromotion(m);
    this.undoStack.push(m, piece, captured);
    if (captured) this.take(to);
    this.take(from);
    this.put(to, promo ? promo | (piece & COLOR_BIT) : piece & ~UNMOVED);
    this.setTurn(other(this.turn));
  }

  unmake(): void {
    const captured = this.undoStack.pop()!;
    const piece = this.undoStack.pop()!;
    const m = this.undoStack.pop()!;
    this.setTurn(other(this.turn));
    this.take(moveTo(m));
    this.put(moveFrom(m), piece);
    if (captured) this.put(moveTo(m), captured);
  }

  /** Search only: hands the turn over without moving. Call twice to undo. */
  passTurn(): void {
    this.setTurn(other(this.turn));
  }

  /** Identity for repetition: placement, side to move and pawn double-step rights. */
  key(): string {
    let k = this.turn ? 'b' : 'w';
    for (let s = 0; s < SQUARES; s++) if (this.board[s]) k += String.fromCharCode(48 + s, 48 + this.board[s]!);
    return k;
  }

  isAttacked(s: Square, by: Color): boolean {
    return this.scanAttackers(s, by, null);
  }

  attackersOf(s: Square, by: Color): Attacker[] {
    const found: Attacker[] = [];
    this.scanAttackers(s, by, found);
    return found;
  }

  /** Walks outward from `s`. With no list, stops at the first attacker. */
  private scanAttackers(s: Square, by: Color, found: Attacker[] | null): boolean {
    const { board } = this;
    const dirs = DIRS_FROM[s]!;
    const pawnDy = -forward(by);
    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i]!;
      const step = DIR_STEP[d]!;
      const len = RAY_LEN[s * DIR_COUNT + d]!;
      let t = s;
      for (let n = 1; n <= len; n++) {
        t += step;
        const p = board[t]!;
        if (!p) continue;
        if (colorOf(p) === by) {
          const axes = DIR_AXES[d]!;
          const type = p & 7;
          if (
            type === QUEEN ||
            (type === ROOK && axes === 1) ||
            (type === BISHOP && axes === 2) ||
            (n === 1 && (type === KING || (type === PAWN && axes === 2 && DIR_DY[d] === pawnDy)))
          ) {
            if (!found) return true;
            found.push({ square: t, piece: p });
          }
        }
        break;
      }
    }
    const jumps = KNIGHT_TARGETS[s]!;
    const knight = KNIGHT | (by ? COLOR_BIT : 0);
    for (let i = 0; i < jumps.length; i++)
      if (board[jumps[i]!] === knight) {
        if (!found) return true;
        found.push({ square: jumps[i]!, piece: knight });
      }
    return found !== null && found.length > 0;
  }

  inCheck(color: Color = this.turn): boolean {
    return this.kings[color] >= 0 && this.isAttacked(this.kings[color], other(color));
  }

  /** Appends pseudo-legal moves for one square to `out`. Kings are never targets. */
  pseudoFrom(from: Square, out: Move[], capturesOnly = false): void {
    const { board } = this;
    const piece = board[from]!;
    const type = piece & 7;
    const color = colorOf(piece);

    if (type === KNIGHT) {
      const jumps = KNIGHT_TARGETS[from]!;
      for (let i = 0; i < jumps.length; i++) {
        const q = board[jumps[i]!]!;
        if (q ? colorOf(q) !== color && (q & 7) !== KING : !capturesOnly) out.push(makeMove(from, jumps[i]!));
      }
      return;
    }

    const dirs = DIRS_FROM[from]!;
    if (type === PAWN) {
      const fwd = forward(color);
      const y = yOf(from) + fwd;
      if (y < 0 || y > 7) return;
      const promotes = y === lastRank(color);
      const add = (to: Square): void => {
        if (promotes) for (const p of PROMOTIONS) out.push(makeMove(from, to, p));
        else out.push(makeMove(from, to));
      };
      const one = from + 8 * fwd;
      if (!board[one] && (!capturesOnly || promotes)) {
        add(one);
        const onStart = yOf(from) === (color === WHITE ? 1 : 6);
        if (!capturesOnly && piece & UNMOVED && onStart && !board[one + 8 * fwd]) out.push(makeMove(from, one + 8 * fwd));
      }
      for (let i = 0; i < dirs.length; i++) {
        const d = dirs[i]!;
        if (DIR_AXES[d] !== 2 || DIR_DY[d] !== fwd) continue;
        const q = board[from + DIR_STEP[d]!]!;
        if (q && colorOf(q) !== color && (q & 7) !== KING) add(from + DIR_STEP[d]!);
      }
      return;
    }

    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i]!;
      const axes = DIR_AXES[d]!;
      if ((type === ROOK && axes !== 1) || (type === BISHOP && axes !== 2)) continue;
      const step = DIR_STEP[d]!;
      const len = type === KING ? 1 : RAY_LEN[from * DIR_COUNT + d]!;
      let t = from;
      for (let n = 0; n < len; n++) {
        t += step;
        const q = board[t]!;
        if (q) {
          if (colorOf(q) !== color && (q & 7) !== KING) out.push(makeMove(from, t));
          break;
        }
        if (!capturesOnly) out.push(makeMove(from, t));
      }
    }
  }

  pseudoMoves(capturesOnly = false): Move[] {
    const out: Move[] = [];
    const list = this.lists[this.turn];
    for (let i = 0; i < this.counts[this.turn]; i++) this.pseudoFrom(list[i]!, out, capturesOnly);
    return out;
  }

  /** True if the mover's own king is safe after the pseudo-legal move `m`. */
  isSafe(m: Move): boolean {
    const us = this.turn;
    this.make(m);
    const safe = !this.inCheck(us);
    this.unmake();
    return safe;
  }

  legalMoves(): Move[] {
    return this.pseudoMoves().filter((m) => this.isSafe(m));
  }

  legalFrom(from: Square): Move[] {
    const p = this.board[from]!;
    if (!p || colorOf(p) !== this.turn) return [];
    const out: Move[] = [];
    this.pseudoFrom(from, out);
    return out.filter((m) => this.isSafe(m));
  }

  hasLegalMove(): boolean {
    const out: Move[] = [];
    // Copied because isSafe reorders the live piece list.
    for (const from of this.lists[this.turn].slice(0, this.counts[this.turn])) {
      out.length = 0;
      this.pseudoFrom(from, out);
      if (out.some((m) => this.isSafe(m))) return true;
    }
    return false;
  }

  /** Reasons a hand-built position could never be a real one. */
  problems(): string[] {
    const issues: string[] = [];
    for (const c of [WHITE, BLACK]) {
      const kings = this.board.filter((p) => p === (KING | (c ? COLOR_BIT : 0))).length;
      if (kings !== 1) issues.push(`${COLOR_NAMES[c]} has ${kings} kings`);
    }
    if (!issues.length && this.inCheck(other(this.turn)))
      issues.push(`${COLOR_NAMES[other(this.turn)]} is in check but it is not their turn`);
    this.board.forEach((p, s) => {
      if (typeOf(p) === PAWN && (yOf(s) === 0 || yOf(s) === 7)) issues.push(`Pawn on a final rank, ${boardName(boardOf(s))}`);
    });
    return issues;
  }

  /** First occupied square strictly between two aligned squares, or -1. */
  blockerBetween(from: Square, to: Square): Square {
    const line = lineBetween(from, to);
    if (!line) return -1;
    for (let i = 1; i < line.steps; i++) {
      const s = from + DIR_STEP[line.dir]! * i;
      if (this.board[s]) return s;
    }
    return -1;
  }
}
