/**
 * Four-dimensional board geometry.
 *
 * A square is one integer, 0..575, packed from zero-based coordinates:
 *   x (file a-h), y (rank 1-8), z (board column 1-3), w (board row 1-3).
 * Because the packing is linear, moving along a direction is adding a constant.
 * RAY_LEN says how many steps fit before a boundary, so nothing can wrap.
 */
export const FILES = 8;
export const RANKS = 8;
export const BOARD_COLS = 3;
export const BOARD_ROWS = 3;
export const SQUARES = 576;
export const BOARDS = 9;

export type Square = number;
export type Vec4 = readonly [number, number, number, number];
export const AXIS_NAMES = ['file', 'rank', 'Z', 'W'] as const;

export const makeSquare = (x: number, y: number, z: number, w: number): Square =>
  x + 8 * y + 64 * z + 192 * w;

export const inBounds = (x: number, y: number, z: number, w: number): boolean =>
  x >= 0 && x < FILES && y >= 0 && y < RANKS && z >= 0 && z < BOARD_COLS && w >= 0 && w < BOARD_ROWS;

export const xOf = (s: Square): number => s & 7;
export const yOf = (s: Square): number => (s >> 3) & 7;
export const boardOf = (s: Square): number => s >> 6;
export const zOf = (s: Square): number => (s >> 6) % 3;
export const wOf = (s: Square): number => Math.floor(s / 192);
export const coordsOf = (s: Square): Vec4 => [xOf(s), yOf(s), zOf(s), wOf(s)];

export const boardName = (board: number): string => `Z${(board % 3) + 1} W${Math.floor(board / 3) + 1}`;
export const cellName = (s: Square): string => 'abcdefgh'[xOf(s)] + (yOf(s) + 1);
/** The one display format used everywhere, e.g. "e4 [Z2 W2]". */
export const squareName = (s: Square): string => `${cellName(s)} [${boardName(boardOf(s))}]`;

export function parseSquare(text: string): Square {
  const m = /^([a-h])([1-8])\s*\[Z([1-3]) W([1-3])\]$/.exec(text.trim());
  if (!m) throw new Error(`Not a square: ${text}`);
  return makeSquare('abcdefgh'.indexOf(m[1]!), Number(m[2]) - 1, Number(m[3]) - 1, Number(m[4]) - 1);
}

export const deltaOf = (from: Square, to: Square): Vec4 => {
  const a = coordsOf(from);
  const b = coordsOf(to);
  return [b[0] - a[0], b[1] - a[1], b[2] - a[2], b[3] - a[3]];
};

/** The 80 unit directions: every nonzero vector whose entries are -1, 0 or 1. */
export const DIRS: Vec4[] = [];
for (let dw = -1; dw <= 1; dw++)
  for (let dz = -1; dz <= 1; dz++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) if (dx || dy || dz || dw) DIRS.push([dx, dy, dz, dw]);

export const DIR_COUNT = DIRS.length;
export const DIR_AXES = Uint8Array.from(DIRS, (d) => d.filter((n) => n !== 0).length);
export const DIR_STEP = Int16Array.from(DIRS, (d) => makeSquare(d[0], d[1], d[2], d[3]));
export const DIR_DY = Int8Array.from(DIRS, (d) => d[1]);

/** Steps available from a square in a direction: RAY_LEN[square * 80 + dir]. */
export const RAY_LEN = new Uint8Array(SQUARES * DIR_COUNT);
/** Directions with at least one step available, per square. */
export const DIRS_FROM: Uint8Array[] = [];
export const KNIGHT_TARGETS: Int16Array[] = [];

for (let s = 0; s < SQUARES; s++) {
  const c = coordsOf(s);
  const usable: number[] = [];
  for (let d = 0; d < DIR_COUNT; d++) {
    const v = DIRS[d]!;
    let n = 0;
    while (inBounds(c[0] + v[0] * (n + 1), c[1] + v[1] * (n + 1), c[2] + v[2] * (n + 1), c[3] + v[3] * (n + 1))) n++;
    RAY_LEN[s * DIR_COUNT + d] = n;
    if (n) usable.push(d);
  }
  DIRS_FROM.push(Uint8Array.from(usable));

  const jumps: number[] = [];
  for (let long = 0; long < 4; long++)
    for (let short = 0; short < 4; short++) {
      if (long === short) continue;
      for (const a of [-2, 2])
        for (const b of [-1, 1]) {
          const t = [...c] as [number, number, number, number];
          t[long]! += a;
          t[short]! += b;
          if (inBounds(...t)) jumps.push(makeSquare(...t));
        }
    }
  KNIGHT_TARGETS.push(Int16Array.from(jumps));
}

/** The straight line from one square to another, or null if there is none. */
export function lineBetween(from: Square, to: Square): { dir: number; steps: number } | null {
  const d = deltaOf(from, to);
  const steps = Math.max(...d.map(Math.abs));
  if (!steps || d.some((n) => n !== 0 && Math.abs(n) !== steps)) return null;
  const dir = DIRS.findIndex((v) => v.every((n, i) => n * steps === d[i]));
  return { dir, steps };
}

/** Every square a piece visits, ends included. A knight's jump has no middle. */
export function pathOf(from: Square, to: Square): Square[] {
  const line = lineBetween(from, to);
  if (!line) return [from, to];
  return Array.from({ length: line.steps + 1 }, (_, i) => from + DIR_STEP[line.dir]! * i);
}
