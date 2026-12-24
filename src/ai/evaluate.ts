import { boardOf, DIR_AXES, DIR_COUNT, DIR_STEP, DIRS_FROM, KNIGHT_TARGETS, RAY_LEN, SQUARES, wOf, xOf, yOf, zOf } from '../engine/geometry';
import { BISHOP, colorOf, KING, KNIGHT, other, PAWN, QUEEN, ROOK, WHITE, type Color, type Position } from '../engine/position';

/**
 * Values reflect average reach on an empty 4D field: a rook has 18 moves, a
 * knight 20, a bishop 24 and a queen 67. Bishops really are worth more than
 * rooks here, because six pairs of axes give them more lines than four axes do.
 */
export const VALUE = [0, 100, 330, 420, 370, 1150, 0] as const;

export interface Style {
  mobility: number;
  /** Weight for attacking squares next to the enemy king. */
  attack: number;
  /** Weight for the same pressure against our own king. */
  safety: number;
  /** Bonus for each piece away from the crowded center board. */
  wander: number;
}

/** Adjacent-square count is a good measure of how central a square is in 4D. */
const CENTRALITY = Int16Array.from({ length: SQUARES }, (_, s) => DIRS_FROM[s]!.length);

const zone = new Uint32Array(SQUARES);
let stamp = 0;

/** Marks the squares around both kings, using two consecutive stamps. */
function markZones(pos: Position): void {
  stamp += 2;
  if (stamp > 0xfffffff0) {
    zone.fill(0);
    stamp = 2;
  }
  for (const c of [0, 1] as const) {
    const k = pos.kings[c];
    const dirs = DIRS_FROM[k]!;
    // A square next to both kings counts for the second one only; a fair trade for speed.
    for (let i = 0; i < dirs.length; i++) zone[k + DIR_STEP[dirs[i]!]!] = stamp + c;
  }
}

/** Static score in centipawns from the side to move's point of view. */
export function evaluate(pos: Position, style: Style): number {
  markZones(pos);
  const { board } = pos;
  const material = [0, 0];
  const total = [0, 0];
  const pressure = [0, 0];

  for (const c of [0, 1] as const) {
    const enemyZone = stamp + (c ^ 1);
    const list = pos.lists[c];
    for (let i = 0; i < pos.counts[c]; i++) {
      const s = list[i]!;
      const type = board[s]! & 7;
      material[c]! += VALUE[type]!;
      let hits = 0;
      let reach = 0;

      if (type === PAWN) {
        const rank = c === WHITE ? yOf(s) : 7 - yOf(s);
        const step = c === WHITE ? 8 : -8;
        let clear = true;
        for (let t = s + step, n = rank + 1; n <= 7; n++, t += step)
          if (board[t]) {
            clear = false;
            break;
          }
        total[c]! += rank * 5 + (clear ? rank * rank * 5 : 0);
        continue;
      }
      if (type === KNIGHT) {
        const jumps = KNIGHT_TARGETS[s]!;
        for (let j = 0; j < jumps.length; j++) {
          const q = board[jumps[j]!]!;
          if (!q || colorOf(q) !== c) reach++;
          if (zone[jumps[j]!] === enemyZone) hits++;
        }
      } else if (type === KING) {
        continue;
      } else {
        const dirs = DIRS_FROM[s]!;
        for (let j = 0; j < dirs.length; j++) {
          const d = dirs[j]!;
          if ((type === ROOK && DIR_AXES[d] !== 1) || (type === BISHOP && DIR_AXES[d] !== 2)) continue;
          const step = DIR_STEP[d]!;
          const len = RAY_LEN[s * DIR_COUNT + d]!;
          for (let n = 1, t = s + step; n <= len; n++, t += step) {
            if (zone[t] === enemyZone) hits++;
            const q = board[t]!;
            if (q) {
              if (colorOf(q) !== c) reach++;
              break;
            }
            reach++;
          }
        }
      }
      // Queens see so much that raw mobility would drag them out too early.
      total[c]! += (type === QUEEN ? reach * 0.35 : reach) * style.mobility;
      if (style.wander && boardOf(s) !== 4) total[c]! += style.wander;
      if (hits) pressure[c]! += hits + 2;
    }
  }

  const us = pos.turn;
  const them = other(us);
  let score = material[us]! + total[us]! - material[them]! - total[them]!;
  score += Math.min(pressure[us]! * style.attack, 400);
  score -= Math.min(pressure[them]! * style.safety, 400);

  // With little enemy force left, drive the bare king into a corner and follow it.
  for (const c of [us, them]) {
    const foe = other(c);
    if (material[foe]! > 450 || material[c]! < material[foe]! + 600) continue;
    const bonus = (80 - CENTRALITY[pos.kings[foe]]!) * 4 - kingDistance(pos, c) * 12;
    score += c === us ? bonus : -bonus;
  }
  return Math.round(score);
}

function kingDistance(pos: Position, c: Color): number {
  const a = pos.kings[c];
  const b = pos.kings[other(c)];
  return Math.max(Math.abs(xOf(a) - xOf(b)), Math.abs(yOf(a) - yOf(b)), Math.abs(zOf(a) - zOf(b)), Math.abs(wOf(a) - wOf(b)));
}
