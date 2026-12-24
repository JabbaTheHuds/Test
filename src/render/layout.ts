import { Curve, Vector3 } from 'three';
import { boardOf, lineBetween, pathOf, wOf, xOf, yOf, zOf, type Square } from '../engine/geometry';

/** Distance between neighboring board centers, in squares. */
export const PITCH = 12;
/** Half the width of a table including its brass rim. */
export const TABLE_HALF = 4.75;

/**
 * Where squares sit in the 3D scene. Boards never move: Z1 W1 is always the
 * far left table. Flipping turns each table half a circle in place, so Black
 * can play from the near side while the grid of boards stays put.
 */
export class Layout {
  flipped = false;

  boardCenter(board: number, out = new Vector3()): Vector3 {
    return out.set(((board % 3) - 1) * PITCH, 0, (Math.floor(board / 3) - 1) * PITCH);
  }

  square(s: Square, out = new Vector3()): Vector3 {
    const sign = this.flipped ? -1 : 1;
    return out.set((zOf(s) - 1) * PITCH + sign * (xOf(s) - 3.5), 0, (wOf(s) - 1) * PITCH - sign * (yOf(s) - 3.5));
  }

  /** The square under a point on the table plane, or -1 between squares. */
  squareAt(x: number, z: number): Square {
    const col = Math.round(x / PITCH);
    const row = Math.round(z / PITCH);
    if (Math.abs(col) > 1 || Math.abs(row) > 1) return -1;
    const sign = this.flipped ? -1 : 1;
    const file = Math.round(sign * (x - col * PITCH) + 3.5);
    const rank = Math.round(-sign * (z - row * PITCH) + 3.5);
    if (file < 0 || file > 7 || rank < 0 || rank > 7) return -1;
    return file + 8 * rank + 64 * (col + 1) + 192 * (row + 1);
  }

  /** The table under a point, or -1. Includes the rim. */
  boardAt(x: number, z: number): number {
    const col = Math.round(x / PITCH);
    const row = Math.round(z / PITCH);
    if (Math.abs(col) > 1 || Math.abs(row) > 1) return -1;
    if (Math.abs(x - col * PITCH) > TABLE_HALF || Math.abs(z - row * PITCH) > TABLE_HALF) return -1;
    return col + 1 + 3 * (row + 1);
  }
}

/**
 * The route of a move through space. Equal steps in 4D are equal steps on
 * screen, so the route touches down on every intermediate square and arcs
 * between boards. Slides within a board stay low and flat.
 */
export class RouteCurve extends Curve<Vector3> {
  private readonly points: Vector3[];
  private readonly heights: number[];

  constructor(layout: Layout, from: Square, to: Square, private readonly base = 0.12) {
    super();
    const path = pathOf(from, to);
    this.points = path.map((s) => layout.square(s));
    const jump = !lineBetween(from, to);
    this.heights = path.slice(1).map((s, i) => {
      if (jump) return 2;
      return boardOf(s) === boardOf(path[i]!) ? 0.25 : 2.2;
    });
  }

  get steps(): number {
    return this.heights.length;
  }

  override getPoint(t: number, out = new Vector3()): Vector3 {
    const u = Math.min(Math.max(t, 0), 1) * this.heights.length;
    const i = Math.min(Math.floor(u), this.heights.length - 1);
    const f = u - i;
    out.lerpVectors(this.points[i]!, this.points[i + 1]!, f);
    out.y = this.base + this.heights[i]! * 4 * f * (1 - f);
    return out;
  }
}
