import {
  AdditiveBlending, BufferGeometry, CircleGeometry, ConeGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, Path, RingGeometry, Shape, ShapeGeometry, SphereGeometry, TubeGeometry, Vector3,
} from 'three';
import { pathOf, SQUARES, type Square } from '../engine/geometry';
import { RouteCurve, type Layout } from './layout';

export const COLORS = {
  legal: '#5ff0dc',
  capture: '#ffb14a',
  danger: '#ff4b4b',
  hint: '#d7b6ff',
  last: '#f0c869',
  cursor: '#ffffff',
} as const;

const frame = (outer: number, inner: number): BufferGeometry => {
  const box = (h: number): [number, number][] => [[-h, -h], [h, -h], [h, h], [-h, h]];
  const s = new Shape();
  box(outer).forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  const hole = new Path();
  box(inner).forEach(([x, y], i) => (i ? hole.lineTo(x, y) : hole.moveTo(x, y)));
  s.holes.push(hole);
  return new ShapeGeometry(s).rotateX(-Math.PI / 2);
};
const flat = (g: BufferGeometry): BufferGeometry => g.rotateX(-Math.PI / 2);

const KINDS = {
  last: { geometry: () => frame(0.5, 0), color: COLORS.last, opacity: 0.38, y: 0.012 },
  selected: { geometry: () => frame(0.5, 0.4), color: COLORS.legal, opacity: 1, y: 0.02 },
  dot: { geometry: () => flat(new CircleGeometry(0.19, 24)), color: COLORS.legal, opacity: 0.95, y: 0.024 },
  ring: { geometry: () => flat(new RingGeometry(0.39, 0.495, 40)), color: COLORS.capture, opacity: 1, y: 0.026 },
  attacker: { geometry: () => frame(0.5, 0.41), color: COLORS.danger, opacity: 1, y: 0.03 },
  threatened: { geometry: () => frame(0.56, 0.38), color: COLORS.danger, opacity: 1, y: 0.034 },
  hint: { geometry: () => frame(0.5, 0.38), color: COLORS.hint, opacity: 1, y: 0.036 },
  cursor: { geometry: () => frame(0.52, 0.45), color: COLORS.cursor, opacity: 1, y: 0.045 },
} as const;
export type MarkerKind = keyof typeof KINDS;

/** Square highlights, one instanced mesh per kind. */
export class Markers {
  readonly group = new Group();
  private readonly meshes = {} as Record<MarkerKind, InstancedMesh>;
  private readonly shown = {} as Record<MarkerKind, Square[]>;

  constructor(private readonly layout: Layout) {
    for (const kind of Object.keys(KINDS) as MarkerKind[]) {
      const k = KINDS[kind];
      const mesh = new InstancedMesh(
        k.geometry(),
        new MeshBasicMaterial({ color: k.color, transparent: true, opacity: k.opacity, depthWrite: false, toneMapped: false }),
        SQUARES,
      );
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = 1;
      mesh.count = 0;
      this.meshes[kind] = mesh;
      this.shown[kind] = [];
      this.group.add(mesh);
    }
  }

  set(kind: MarkerKind, squares: Square[]): void {
    const mesh = this.meshes[kind];
    this.shown[kind] = squares;
    const m = new Matrix4();
    const p = new Vector3();
    squares.forEach((s, i) => {
      this.layout.square(s, p);
      mesh.setMatrixAt(i, m.makeTranslation(p.x, KINDS[kind].y, p.z));
    });
    mesh.count = squares.length;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Re-places everything after the tables turn around. */
  refresh(): void {
    for (const kind of Object.keys(KINDS) as MarkerKind[]) this.set(kind, this.shown[kind]);
  }
}

const TUBE = 90;
const SIDES = 8;

/** A glowing line through every square a move or attack passes. */
export class Route {
  readonly group = new Group();

  constructor(layout: Layout, from: Square, to: Square, color: string) {
    const curve = new RouteCurve(layout, from, to);
    const core = new MeshBasicMaterial({ color, toneMapped: false });
    const halo = new MeshBasicMaterial({ color, transparent: true, opacity: 0.28, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
    this.group.add(new Mesh(new TubeGeometry(curve, TUBE, 0.055, SIDES), core), new Mesh(new TubeGeometry(curve, TUBE, 0.16, SIDES), halo));
    for (const s of pathOf(from, to).slice(1, -1)) {
      const bead = new Mesh(new SphereGeometry(0.17, 16, 12), core);
      layout.square(s, bead.position).y = 0.15;
      this.group.add(bead);
    }
    const tip = new Mesh(new ConeGeometry(0.2, 0.5, 14), core);
    const end = curve.getPoint(1);
    const before = curve.getPoint(1 - 0.12 / curve.steps);
    const dir = end.clone().sub(before).normalize();
    tip.position.copy(end).addScaledVector(dir, -0.2);
    tip.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir);
    this.group.add(tip);
  }

  dispose(): void {
    disposeTree(this.group);
  }
}

/** The short comet tail behind a piece that travels between boards. */
export class Trail {
  readonly mesh: Mesh<TubeGeometry, MeshBasicMaterial>;

  constructor(curve: RouteCurve, color: string) {
    this.mesh = new Mesh(
      new TubeGeometry(curve, TUBE, 0.13, SIDES),
      new MeshBasicMaterial({ color, transparent: true, opacity: 0.8, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    this.show(0);
  }

  /** `t` runs from 0 to about 1.4 so the tail can catch up with the piece. */
  show(t: number): void {
    const head = Math.min(TUBE, Math.round(t * TUBE));
    const tail = Math.min(TUBE, Math.max(0, Math.round((t - 0.4) * TUBE)));
    this.mesh.geometry.setDrawRange(tail * SIDES * 6, (head - tail) * SIDES * 6);
  }

  dispose(): void {
    disposeTree(this.mesh);
  }
}

function disposeTree(root: Group | Mesh): void {
  root.traverse((o) => {
    if (o instanceof Mesh) {
      o.geometry.dispose();
      (o.material as MeshBasicMaterial).dispose();
    }
  });
}
