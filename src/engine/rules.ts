import { AXIS_NAMES, boardName, boardOf, cellName, deltaOf, lineBetween, squareName, yOf, type Square } from './geometry';
import {
  COLOR_NAMES, colorOf, KING, KNIGHT, BISHOP, moveFrom, movePromotion, moveTo, other, PAWN, PIECE_LETTERS, PIECE_NAMES,
  Position, QUEEN, ROOK, typeOf, UNMOVED, WHITE, type Color, type Move,
} from './position';

export type Outcome =
  | { kind: 'checkmate' | 'resignation'; winner: Color }
  | { kind: 'stalemate' | 'bare-kings' | 'repetition' | 'agreement' };

/** `repeats` is how many times the current position has occurred, this one included. */
export function outcomeOf(pos: Position, repeats: number): Outcome | null {
  if (!pos.hasLegalMove()) return pos.inCheck() ? { kind: 'checkmate', winner: other(pos.turn) } : { kind: 'stalemate' };
  if (pos.counts[0] === 1 && pos.counts[1] === 1) return { kind: 'bare-kings' };
  if (repeats >= 3) return { kind: 'repetition' };
  return null;
}

export function describeOutcome(o: Outcome): { title: string; detail: string } {
  switch (o.kind) {
    case 'checkmate':
      return { title: `${COLOR_NAMES[o.winner]} wins by checkmate`, detail: 'The king is attacked and no move on any board can save it.' };
    case 'resignation':
      return { title: `${COLOR_NAMES[o.winner]} wins`, detail: `${COLOR_NAMES[other(o.winner)]} resigned.` };
    case 'stalemate':
      return { title: 'Draw by stalemate', detail: 'The player to move is not in check but has no legal move.' };
    case 'bare-kings':
      return { title: 'Draw, only kings remain', detail: 'Two kings alone can never deliver checkmate.' };
    case 'repetition':
      return { title: 'Draw by repetition', detail: 'The same position has now occurred three times.' };
    case 'agreement':
      return { title: 'Draw agreed', detail: 'Both players accepted a draw.' };
  }
}

const listWords = (words: string[]): string =>
  words.length < 2 ? (words[0] ?? 'nothing') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;

/** "file +1, Z +1" for the coordinates that change between two squares. */
export function describeDelta(from: Square, to: Square): string {
  return deltaOf(from, to)
    .map((n, i) => (n ? `${AXIS_NAMES[i]} ${n > 0 ? '+' : '−'}${Math.abs(n)}` : ''))
    .filter(Boolean)
    .join(', ');
}

/** Says briefly why from → to is not allowed. Empty string if it is legal. */
export function explainIllegal(pos: Position, from: Square, to: Square): string {
  const piece = pos.board[from]!;
  if (!piece) return `There is no piece on ${squareName(from)}.`;
  const color = colorOf(piece);
  if (color !== pos.turn) return `It is ${COLOR_NAMES[pos.turn]}’s turn.`;
  if (from === to) return 'A move has to end on a different square.';
  const type = typeOf(piece);
  const name = PIECE_NAMES[type];
  const target = pos.board[to]!;
  if (target && colorOf(target) === color) return `Your own ${PIECE_NAMES[typeOf(target)]} is on ${squareName(to)}.`;

  const d = deltaOf(from, to);
  const changed = d.map((n, i) => (n ? AXIS_NAMES[i]! : '')).filter(Boolean);
  const line = lineBetween(from, to);
  const pseudo: Move[] = [];
  pos.pseudoFrom(from, pseudo);
  const move = pseudo.find((m) => moveTo(m) === to);

  if (move === undefined) {
    if (type === ROOK && changed.length !== 1) return `A rook changes exactly one coordinate. This would change ${listWords(changed)}.`;
    if (type === BISHOP && (changed.length !== 2 || !line)) return 'A bishop moves the same distance along exactly two axes.';
    if (type === QUEEN && !line) return 'A queen moves the same distance along every axis she changes.';
    if (type === KNIGHT) return 'A knight jumps two steps along one axis and one step along another.';
    if (type === KING) return 'A king moves only one step along each axis.';
    if (type === PAWN) return explainPawn(pos, from, to, d);
    const blocker = pos.blockerBetween(from, to);
    if (blocker >= 0) return `The ${PIECE_NAMES[typeOf(pos.board[blocker]!)]} on ${squareName(blocker)} blocks this ${name}.`;
    return `This ${name} cannot reach ${squareName(to)}.`;
  }

  if (pos.isSafe(move)) return '';
  const wasInCheck = pos.inCheck();
  pos.make(move);
  const attacker = pos.attackersOf(pos.kings[color], other(color))[0]!;
  pos.unmake();
  const by = `${PIECE_NAMES[typeOf(attacker.piece)]} on ${squareName(attacker.square)}`;
  if (type === KING) return `Your king would be attacked by the ${by}.`;
  const kingBoard = boardName(boardOf(pos.kings[color]));
  if (wasInCheck) return `Your king on ${kingBoard} would still be in check from the ${by}.`;
  return `Moving this ${name} would expose your king on ${kingBoard} to the ${by}.`;
}

function explainPawn(pos: Position, from: Square, to: Square, d: readonly number[]): string {
  const piece = pos.board[from]!;
  const fwd = colorOf(piece) === WHITE ? 1 : -1;
  const dy = d[1]! * fwd;
  const sideways = [d[0]!, d[2]!, d[3]!].filter((n) => n !== 0);
  if (dy <= 0) return `Pawns only move forward. ${COLOR_NAMES[colorOf(piece)]}’s advance toward rank ${fwd > 0 ? 8 : 1}.`;
  if (!sideways.length) {
    if (dy > 2) return 'A pawn advances one square, or two on its first move.';
    if (pos.board[to]) return 'Pawns cannot capture straight ahead.';
    if (dy === 2) {
      if (!(piece & UNMOVED) || yOf(from) !== (fwd > 0 ? 1 : 6)) return 'Only a pawn that has never moved can advance two squares.';
      return `The piece on ${squareName(from + 8 * fwd)} blocks this pawn.`;
    }
  }
  if (dy === 1 && sideways.length === 1 && Math.abs(sideways[0]!) === 1)
    return 'A pawn changes file or board only when it captures, and that square is empty.';
  return 'A pawn captures one rank forward and one step along exactly one of file, Z or W.';
}

export interface MoveText {
  text: string;
  capture: boolean;
  check: boolean;
  mate: boolean;
}

/** Notation for the history list. `pos` is the position before the move. */
export function describeMove(pos: Position, m: Move): MoveText {
  const from = moveFrom(m);
  const to = moveTo(m);
  const piece = pos.board[from]!;
  const capture = pos.board[to] !== 0;
  const next = pos.clone();
  next.make(m);
  const check = next.inCheck();
  const mate = check && !next.hasLegalMove();
  const promo = movePromotion(m) ? ` = ${PIECE_LETTERS[movePromotion(m)]}` : '';
  const letter = PIECE_LETTERS[typeOf(piece)];
  return {
    text: `${letter ? `${letter} ` : ''}${squareName(from)} ${capture ? '×' : '→'} ${squareName(to)}${promo}${mate ? ' #' : check ? ' +' : ''}`,
    capture,
    check,
    mate,
  };
}

export { cellName };
