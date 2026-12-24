import { DIR_AXES, DIR_COUNT, DIR_STEP, DIRS_FROM, KNIGHT_TARGETS, RAY_LEN, SQUARES } from '../engine/geometry';
import {
  BISHOP, KNIGHT, movePromotion, moveFrom, moveTo, other, PAWN, QUEEN, ROOK, type Move, type Position,
} from '../engine/position';
import { evaluate, VALUE, type Style } from './evaluate';

export const MATE = 100_000;
export const isMateScore = (s: number): boolean => Math.abs(s) > MATE - 200;

export interface SearchOptions {
  maxDepth: number;
  timeMs: number;
  style: Style;
  /** Hashes ("lo:hi") of earlier positions in the game, for repetition. */
  seen?: Iterable<string>;
  /** Added to each first move's score, to make a player imprecise. */
  jitter?: () => number;
}

export interface SearchResult {
  move: Move;
  score: number;
  depth: number;
  nodes: number;
  /** Expected continuation, best move first. */
  line: Move[];
  timeMs: number;
}

export const hashOf = (pos: Position): string => `${pos.lo}:${pos.hi}`;

class OutOfTime extends Error {}

const TT_SIZE = 1 << 18;
const EXACT = 1;
const LOWER = 2;
const UPPER = 3;

/**
 * Iterative-deepening alpha-beta with a transposition table, null-move pruning,
 * late-move reductions, check extensions and a capture-only quiescence search.
 * Forcing moves (captures, promotions, checks) are always tried first, which is
 * what lets it notice threats arriving from other boards.
 */
export class Searcher {
  private readonly ttLo = new Int32Array(TT_SIZE);
  private readonly ttHi = new Int32Array(TT_SIZE);
  private readonly ttMove = new Int32Array(TT_SIZE);
  private readonly ttScore = new Int32Array(TT_SIZE);
  private readonly ttInfo = new Uint8Array(TT_SIZE); // depth * 4 + bound
  private readonly history = new Int32Array(SQUARES * 32);
  private readonly killers: [Move, Move][] = Array.from({ length: 128 }, () => [0, 0]);
  /** Squares from which a line piece would give check: axes count, tagged per node. */
  private readonly checkLine = new Uint32Array(SQUARES);
  private readonly checkJump = new Uint32Array(SQUARES);
  private checkStamp = 1;
  private nodes = 0;
  private deadline = 0;
  private rootDepth = 0;
  private readonly seen = new Set<string>();
  private readonly pathLo: number[] = [];
  private readonly pathHi: number[] = [];

  private readonly pos: Position;

  /** One searcher runs one search. */
  constructor(position: Position, private readonly options: SearchOptions) {
    this.pos = position.clone();
    for (const h of options.seen ?? []) this.seen.add(h);
  }

  run(): SearchResult {
    const started = performance.now();
    this.deadline = started + this.options.timeMs;
    const { pos } = this;
    const root = pos.legalMoves();
    if (!root.length) throw new Error('No legal moves to search');
    let best: SearchResult = { move: root[0]!, score: 0, depth: 0, nodes: 0, line: [root[0]!], timeMs: 0 };
    this.sort(root, 0, 0, true);
    best.move = root[0]!;
    best.line = [root[0]!];

    for (let depth = 1; depth <= this.options.maxDepth; depth++) {
      this.rootDepth = depth;
      let alpha = -MATE * 2;
      let bestMove = 0;
      try {
        for (let i = 0; i < root.length; i++) {
          const m = root[i]!;
          this.push(m);
          let score: number;
          if (this.options.jitter) score = -this.search(depth - 1, -MATE * 2, MATE * 2, 1, true) + this.options.jitter();
          else if (i === 0) score = -this.search(depth - 1, -MATE * 2, -alpha, 1, true);
          else {
            score = -this.search(depth - 1, -alpha - 1, -alpha, 1, true);
            if (score > alpha) score = -this.search(depth - 1, -MATE * 2, -alpha, 1, true);
          }
          this.pop();
          if (score > alpha) {
            alpha = score;
            bestMove = m;
            // A finished better move is trustworthy even if time runs out later.
            best = { ...best, move: m, score, depth, line: [m, ...this.lineAfter(m, depth)] };
          }
        }
      } catch (e) {
        if (!(e instanceof OutOfTime)) throw e;
        break; // The position is left mid-line, which is why it is our own copy.
      }
      root.splice(root.indexOf(bestMove), 1);
      root.unshift(bestMove);
      if (isMateScore(alpha) || root.length === 1) break;
    }
    return { ...best, nodes: this.nodes, timeMs: performance.now() - started };
  }

  private push(m: Move): void {
    this.pathLo.push(this.pos.lo);
    this.pathHi.push(this.pos.hi);
    this.pos.make(m);
  }

  private pop(): void {
    this.pos.unmake();
    this.pathLo.pop();
    this.pathHi.pop();
  }

  private isRepeat(): boolean {
    const { lo, hi } = this.pos;
    for (let i = this.pathLo.length - 2; i >= 0; i -= 2) if (this.pathLo[i] === lo && this.pathHi[i] === hi) return true;
    return this.seen.size > 0 && this.seen.has(`${lo}:${hi}`);
  }

  private tick(): void {
    if ((++this.nodes & 127) === 0 && performance.now() > this.deadline) throw new OutOfTime();
  }

  private search(depth: number, alpha: number, beta: number, ply: number, allowNull: boolean): number {
    const { pos } = this;
    if (pos.counts[0] === 1 && pos.counts[1] === 1) return 0;
    if (this.isRepeat()) return 0;
    const inCheck = pos.inCheck();
    if (inCheck && ply < this.rootDepth * 2) depth++;
    if (depth <= 0 || ply > 100) return this.quiesce(alpha, beta, ply, 0);
    this.tick();

    const slot = (pos.lo ^ (pos.hi << 3)) & (TT_SIZE - 1);
    let ttMove = 0;
    if (this.ttInfo[slot] && this.ttLo[slot] === pos.lo && this.ttHi[slot] === pos.hi) {
      ttMove = this.ttMove[slot]!;
      const info = this.ttInfo[slot]!;
      if (info >> 2 >= depth) {
        let s = this.ttScore[slot]!;
        if (isMateScore(s)) s += s > 0 ? -ply : ply;
        const bound = info & 3;
        if (bound === EXACT || (bound === LOWER && s >= beta) || (bound === UPPER && s <= alpha)) return s;
      }
    }

    // Null move: if passing is still good enough, the position is too good to dig into.
    if (allowNull && !inCheck && depth >= 3 && beta < MATE - 200 && pos.counts[pos.turn] > 3) {
      this.pathLo.push(pos.lo);
      this.pathHi.push(pos.hi);
      pos.passTurn();
      const s = -this.search(depth - 3, -beta, -beta + 1, ply + 1, false);
      pos.passTurn();
      this.pathLo.pop();
      this.pathHi.pop();
      if (s >= beta) return beta;
    }

    const us = pos.turn;
    const moves = pos.pseudoMoves();
    this.sort(moves, ttMove, ply, depth >= 2);
    const alphaIn = alpha;
    let best = -MATE * 2;
    let bestMove = 0;
    let legal = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]!;
      const quiet = !pos.board[moveTo(m)] && !movePromotion(m);
      this.push(m);
      if (pos.inCheck(us)) {
        this.pop();
        continue;
      }
      legal++;
      let score: number;
      if (legal === 1) score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      else {
        // With 150+ moves per turn, late quiet moves must be searched shallowly.
        const reduce = quiet && !inCheck && depth >= 2 && legal > 6 ? (legal > 30 ? 2 : 1) : 0;
        score = -this.search(depth - 1 - reduce, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && reduce) score = -this.search(depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && score < beta) score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      }
      this.pop();
      if (score > best) {
        best = score;
        bestMove = m;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (quiet) {
          const k = this.killers[ply]!;
          if (k[0] !== m) {
            k[1] = k[0];
            k[0] = m;
          }
          this.history[moveTo(m) * 32 + (pos.board[moveFrom(m)]! & 15)]! += depth * depth;
        }
        break;
      }
    }
    if (!legal) return inCheck ? -MATE + ply : 0;

    this.ttLo[slot] = pos.lo;
    this.ttHi[slot] = pos.hi;
    this.ttMove[slot] = bestMove;
    this.ttScore[slot] = isMateScore(best) ? best + (best > 0 ? ply : -ply) : best;
    this.ttInfo[slot] = Math.min(depth, 60) * 4 + (best >= beta ? LOWER : best > alphaIn ? EXACT : UPPER);
    return best;
  }

  private quiesce(alpha: number, beta: number, ply: number, q: number): number {
    this.tick();
    const { pos } = this;
    const inCheck = q < 4 && pos.inCheck();
    let best = -MATE + ply;
    let stand = 0;
    if (!inCheck) {
      stand = best = evaluate(pos, this.options.style);
      if (best >= beta || q > 12) return best;
      if (best > alpha) alpha = best;
    }
    const us = pos.turn;
    const moves = pos.pseudoMoves(!inCheck);
    this.sort(moves, 0, 127, false);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]!;
      if (!inCheck && stand + VALUE[pos.board[moveTo(m)]! & 7]! + (movePromotion(m) ? 1050 : 0) + 150 < alpha) continue;
      pos.make(m);
      if (pos.inCheck(us)) {
        pos.unmake();
        continue;
      }
      const score = -this.quiesce(-beta, -alpha, ply + 1, q + 1);
      pos.unmake();
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  /** Best first: table move, captures by victim, promotions, checks, killers, history. */
  private sort(moves: Move[], ttMove: Move, ply: number, findChecks: boolean): void {
    const { board } = this.pos;
    if (findChecks) this.markChecks();
    const line = this.checkStamp * 8;
    const killers = this.killers[ply]!;
    const scored = new Float64Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i]!;
      const to = moveTo(m);
      const piece = board[moveFrom(m)]! & 7;
      const victim = board[to]! & 7;
      const promo = movePromotion(m);
      let s: number;
      if (m === ttMove) s = 4_000_000;
      else if (victim || promo) s = 2_000_000 + VALUE[victim]! * 16 + (promo === QUEEN ? 16_000 : -promo) - VALUE[piece]!;
      else {
        s = this.history[to * 32 + (board[moveFrom(m)]! & 15)]!;
        if (s > 900_000) s = 900_000;
        if (m === killers[0]) s = 1_000_001;
        else if (m === killers[1]) s = 1_000_000;
        if (findChecks) {
          const axes = this.checkLine[to]! - line;
          const checks =
            piece === KNIGHT
              ? this.checkJump[to] === this.checkStamp
              : axes > 0 && axes < 5 && (piece === QUEEN || (piece === ROOK && axes === 1) || (piece === BISHOP && axes === 2));
          if (checks && piece !== PAWN) s = 1_500_000 - VALUE[piece]!;
        }
      }
      // Pack score and index so one numeric sort orders both.
      scored[i] = -s * 4096 + i;
    }
    scored.sort();
    const copy = moves.slice();
    for (let i = 0; i < copy.length; i++) moves[i] = copy[((scored[i]! % 4096) + 4096) % 4096]!;
  }

  private markChecks(): void {
    const { pos } = this;
    const king = pos.kings[other(pos.turn)];
    const tag = ++this.checkStamp * 8;
    const dirs = DIRS_FROM[king]!;
    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i]!;
      const step = DIR_STEP[d]!;
      const len = RAY_LEN[king * DIR_COUNT + d]!;
      for (let n = 1, t = king + step; n <= len && !pos.board[t]; n++, t += step) this.checkLine[t] = tag + DIR_AXES[d]!;
    }
    const jumps = KNIGHT_TARGETS[king]!;
    for (let i = 0; i < jumps.length; i++) this.checkJump[jumps[i]!] = this.checkStamp;
  }

  /** Reads the expected replies back out of the table. */
  private lineAfter(first: Move, depth: number): Move[] {
    const { pos } = this;
    const line: Move[] = [];
    pos.make(first);
    while (line.length < depth - 1) {
      const slot = (pos.lo ^ (pos.hi << 3)) & (TT_SIZE - 1);
      const m = this.ttMove[slot]!;
      if (!m || this.ttLo[slot] !== pos.lo || this.ttHi[slot] !== pos.hi || !pos.legalMoves().includes(m)) break;
      line.push(m);
      pos.make(m);
    }
    for (let i = 0; i <= line.length; i++) pos.unmake();
    return line;
  }
}
