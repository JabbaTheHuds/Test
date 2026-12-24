import { VALUE } from '../ai/evaluate';
import { isMateScore, MATE, type SearchResult } from '../ai/search';
import { boardName, boardOf, pathOf, squareName, type Square } from '../engine/geometry';
import {
  colorOf, KING, movePromotion, moveFrom, moveTo, other, PAWN, PIECE_NAMES, typeOf, type Move, type Position,
} from '../engine/position';

const nameAt = (pos: Position, s: Square): string => PIECE_NAMES[typeOf(pos.board[s]!)];

/** Enemy pieces the piece on `s` could capture, kings excluded. */
function targetsOf(pos: Position, s: Square): Square[] {
  const out: Move[] = [];
  pos.pseudoFrom(s, out, true);
  return [...new Set(out.map(moveTo).filter((t) => pos.board[t]))];
}

/** Worth attacking: it is undefended, or worth clearly more than the attacker. */
function isTarget(pos: Position, attacker: Square, target: Square): boolean {
  const gain = VALUE[typeOf(pos.board[target]!)]! - VALUE[typeOf(pos.board[attacker]!)]!;
  return gain > 100 || !pos.isAttacked(target, colorOf(pos.board[target]!));
}

const reach = (pos: Position, s: Square): Square[] => {
  const out: Move[] = [];
  pos.pseudoFrom(s, out);
  return out.map(moveTo);
};

/** Puts the reason behind a suggested move into one or two sentences. */
export function explainHint(pos: Position, result: Pick<SearchResult, 'move' | 'score'>): string {
  const { move, score } = result;
  const from = moveFrom(move);
  const to = moveTo(move);
  const us = pos.turn;
  const them = other(us);
  const piece = PIECE_NAMES[typeOf(pos.board[from]!)];
  const captured = pos.board[to]!;
  const wasInCheck = pos.inCheck();
  const next = pos.clone();
  next.make(move);
  const check = next.inCheck();
  const reasons: string[] = [];

  if (check && !next.hasLegalMove()) return `This is checkmate. The king on ${boardName(boardOf(next.kings[them]))} has no safe square on any board.`;
  if (isMateScore(score) && score > 0) reasons.push(`It forces checkmate within ${Math.ceil((MATE - score) / 2)} moves.`);

  if (wasInCheck) {
    const checker = pos.attackersOf(pos.kings[us], them)[0]!;
    const who = `${nameAt(pos, checker.square)} on ${squareName(checker.square)}`;
    if (typeOf(pos.board[from]!) === KING) reasons.push(`Your king steps out of the attack from the ${who}.`);
    else if (to === checker.square) reasons.push(`It captures the ${who} that is giving check.`);
    else reasons.push(`It blocks the ${who} on ${squareName(to)}, in the middle of its attack.`);
  }

  const recapturable = next.isAttacked(to, them);
  if (captured) {
    const victim = PIECE_NAMES[typeOf(captured)];
    const gain = VALUE[typeOf(captured)]! - VALUE[typeOf(pos.board[from]!)]!;
    if (!recapturable) reasons.push(`It wins the ${victim} on ${squareName(to)} for free, because nothing can recapture.`);
    else if (gain > 60) reasons.push(`It gives up a ${piece} for a more valuable ${victim}.`);
    else reasons.push(`It trades on ${squareName(to)}, removing the ${victim}.`);
  }
  if (movePromotion(move)) reasons.push(`The pawn becomes a ${PIECE_NAMES[movePromotion(move)]}.`);

  const targets = targetsOf(next, to)
    .filter((t) => isTarget(next, to, t))
    .sort((a, b) => VALUE[typeOf(next.board[b]!)]! - VALUE[typeOf(next.board[a]!)]!);
  const named = (t: Square): string => `the ${nameAt(next, t)} on ${squareName(t)}`;
  if (check) {
    const [attacker] = next.attackersOf(next.kings[them], us);
    const boards = [...new Set(pathOf(attacker!.square, next.kings[them]).map(boardOf))];
    const across = boards.length > 1 ? ` across ${boards.length} boards` : '';
    if (targets.length) reasons.push(`It gives check${across} and attacks ${named(targets[0]!)} at the same time.`);
    else if (attacker!.square !== to) reasons.push(`It uncovers check from the ${nameAt(next, attacker!.square)} on ${squareName(attacker!.square)}.`);
    else reasons.push(`It gives check${across}, so your opponent has to respond.`);
  } else if (targets.length > 1 && !recapturable) {
    reasons.push(`It is a fork: ${named(targets[0]!)} and ${named(targets[1]!)} are both attacked.`);
  } else if (targets.length && !recapturable) {
    reasons.push(`It threatens ${named(targets[0]!)}.`);
  }

  if (!captured && !wasInCheck && typeOf(pos.board[from]!) !== KING) {
    const [threat] = pos.attackersOf(from, them);
    if (threat && isTarget(pos, threat.square, from) && !recapturable)
      reasons.push(`It also rescues your ${piece} from the ${nameAt(pos, threat.square)} on ${squareName(threat.square)}.`);
  }

  if (!reasons.length) {
    if (typeOf(pos.board[from]!) === PAWN) {
      const freed = next.lists[us].slice(0, next.counts[us]).reduce((n, s) => n + reach(next, s).length, 0);
      const before = pos.lists[us].slice(0, pos.counts[us]).reduce((n, s) => n + reach(pos, s).length, 0);
      reasons.push(
        freed > before
          ? `Advancing opens lines for the pieces behind it, giving you ${freed - before} more moves to choose from.`
          : 'It gains space and brings this pawn closer to promotion.',
      );
    } else {
      const now = reach(next, to);
      const was = reach(pos, from);
      const boards = new Set(now.map(boardOf)).size;
      reasons.push(
        now.length > was.length
          ? `The ${piece} becomes more active: it reaches ${now.length} squares over ${boards} boards, up from ${was.length}.`
          : `It keeps the ${piece} safe while covering ${now.length} squares over ${boards} boards.`,
      );
    }
  }
  return reasons.slice(0, 2).join(' ');
}
