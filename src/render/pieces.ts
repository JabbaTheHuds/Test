import {
  BackSide, BoxGeometry, BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Shape, SphereGeometry, TorusGeometry, Vector2,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BISHOP, colorOf, KING, KNIGHT, PAWN, QUEEN, ROOK, typeOf, type Piece, type PieceType } from '../engine/position';

type Profile = [radius: number, height: number][];

const lathe = (profile: Profile, segments = 36): BufferGeometry =>
  new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), segments);
const ring = (radius: number, y: number, tube = 0.028): BufferGeometry =>
  new TorusGeometry(radius, tube, 10, 36).rotateX(Math.PI / 2).translate(0, y, 0);
const ball = (radius: number, x: number, y: number, z: number): BufferGeometry =>
  new SphereGeometry(radius, 18, 14).translate(x, y, z);

const FOOT: Profile = [[0, 0], [0.37, 0], [0.38, 0.05], [0.36, 0.11], [0.3, 0.15]];

function knightHead(): BufferGeometry {
  const s = new Shape();
  s.moveTo(-0.23, 0.2);
  s.bezierCurveTo(-0.36, 0.5, -0.33, 0.9, -0.12, 1.12);
  s.lineTo(-0.09, 1.3); // ear
  s.lineTo(0.03, 1.17);
  s.bezierCurveTo(0.16, 1.12, 0.28, 0.98, 0.42, 0.84);
  s.bezierCurveTo(0.47, 0.76, 0.42, 0.66, 0.33, 0.67); // muzzle
  s.bezierCurveTo(0.24, 0.7, 0.18, 0.75, 0.08, 0.73);
  s.bezierCurveTo(0.1, 0.6, 0.25, 0.48, 0.24, 0.2); // throat and chest
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.05, bevelSegments: 4, curveSegments: 14 });
  g.translate(0, 0, -0.1);
  // Thick neck, slim muzzle.
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const slim = Math.max(0, p.getX(i)) * 0.9 + Math.max(0, p.getY(i) - 0.5) * 0.35;
    p.setZ(i, p.getZ(i) * (1.25 - slim));
  }
  g.computeVertexNormals();
  return g;
}

/** Each entry: body parts, then brass parts. */
const PARTS: Record<PieceType, () => [BufferGeometry[], BufferGeometry[]]> = {
  [PAWN]: () => [
    [lathe([...FOOT, [0.17, 0.24], [0.11, 0.46], [0.13, 0.55], [0, 0.58]]), ball(0.2, 0, 0.7, 0)],
    [ring(0.15, 0.54)],
  ],
  [ROOK]: () => {
    const teeth = Array.from({ length: 6 }, (_, i) => {
      const a = (i / 6) * Math.PI * 2;
      return new BoxGeometry(0.1, 0.16, 0.17).translate(0.25, 1.08, 0).rotateY(a);
    });
    return [
      [lathe([...FOOT, [0.25, 0.22], [0.21, 0.5], [0.21, 0.74], [0.31, 0.86], [0.31, 1.02], [0.2, 1.02], [0.2, 0.92], [0, 0.92]]), ...teeth],
      [ring(0.235, 0.78)],
    ];
  },
  [KNIGHT]: () => [
    [lathe([...FOOT, [0.3, 0.22], [0, 0.24]]), knightHead()],
    [ring(0.3, 0.2), ball(0.04, 0.12, 0.98, 0.115), ball(0.04, 0.12, 0.98, -0.115)],
  ],
  [BISHOP]: () => [
    [
      lathe([...FOOT, [0.18, 0.26], [0.115, 0.55], [0.12, 0.72], [0.22, 0.78], [0.12, 0.82], [0.2, 0.94], [0.215, 1.03], [0.17, 1.18], [0.06, 1.33], [0, 1.36]]),
    ],
    // A brass band set at an angle reads as the miter's slit.
    [ring(0.15, 0.75), ball(0.06, 0, 1.4, 0), new TorusGeometry(0.2, 0.022, 8, 32).rotateX(Math.PI / 2 - 0.7).translate(0, 1.07, 0)],
  ],
  [QUEEN]: () => [
    [lathe([...FOOT, [0.2, 0.28], [0.12, 0.68], [0.13, 0.9], [0.24, 0.97], [0.14, 1.02], [0.17, 1.15], [0.29, 1.4], [0.24, 1.4], [0.17, 1.33], [0, 1.4]])],
    [
      ring(0.17, 0.94),
      ball(0.075, 0, 1.46, 0),
      ...Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return ball(0.05, Math.cos(a) * 0.275, 1.43, Math.sin(a) * 0.275);
      }),
    ],
  ],
  [KING]: () => [
    [lathe([...FOOT, [0.22, 0.28], [0.14, 0.72], [0.15, 0.98], [0.26, 1.05], [0.16, 1.1], [0.18, 1.2], [0.26, 1.42], [0.2, 1.5], [0, 1.54]])],
    [
      ring(0.19, 1.02),
      ring(0.255, 1.42),
      new BoxGeometry(0.075, 0.34, 0.075).translate(0, 1.7, 0),
      new BoxGeometry(0.25, 0.075, 0.075).translate(0, 1.74, 0),
    ],
  ],
};

export const PIECE_HEIGHT: Record<PieceType, number> = {
  [PAWN]: 0.9, [ROOK]: 1.16, [KNIGHT]: 1.35, [BISHOP]: 1.46, [QUEEN]: 1.53, [KING]: 1.87,
};

function assemble(type: PieceType): BufferGeometry {
  const [body, brass] = PARTS[type]().map((parts) =>
    mergeGeometries(
      parts.map((g) => {
        const flat = g.index ? g.toNonIndexed() : g;
        flat.deleteAttribute('uv');
        return flat;
      }),
    ),
  );
  return mergeGeometries([body!, brass!], true);
}

const IVORY = new Color('#f1e4c8');
const MIDNIGHT = new Color('#142052');

/** Builds piece models. Geometry and materials are shared by all pieces of a kind. */
export class PieceFactory {
  private readonly geometry = new Map<PieceType, BufferGeometry>();
  private readonly proxies = new Map<PieceType, BufferGeometry>();
  private readonly bodies: [MeshStandardMaterial, MeshStandardMaterial];
  private readonly outlines: [MeshBasicMaterial, MeshBasicMaterial];
  private readonly outlineWidth = { value: 0 };
  private readonly unseen = new MeshBasicMaterial({ visible: false });

  constructor(private readonly brass: Material, fancy: boolean) {
    const make = (color: Color, roughness: number): MeshStandardMaterial =>
      fancy
        ? new MeshPhysicalMaterial({ color, roughness, clearcoat: 0.7, clearcoatRoughness: 0.18, envMapIntensity: 0.9 })
        : new MeshStandardMaterial({ color, roughness: roughness * 0.8, envMapIntensity: 0.9 });
    this.bodies = [make(IVORY, 0.42), make(MIDNIGHT, 0.34)];
    const outline = (color: string): MeshBasicMaterial => {
      const m = new MeshBasicMaterial({ color, side: BackSide });
      m.onBeforeCompile = (shader) => {
        shader.uniforms.outlineWidth = this.outlineWidth;
        shader.vertexShader = `uniform float outlineWidth;\n${shader.vertexShader}`.replace(
          '#include <begin_vertex>',
          'vec3 transformed = position + normal * outlineWidth;',
        );
      };
      return m;
    };
    this.outlines = [outline('#10131f'), outline('#dfe7ff')];
  }

  /** 0 to 1. The upper half adds an outline in the opposite tone to every piece. */
  setContrast(c: number): void {
    this.bodies[0].color.copy(IVORY).lerp(new Color('#ffffff'), c);
    this.bodies[1].color.copy(MIDNIGHT).lerp(new Color('#0a1240'), c);
    this.outlineWidth.value = c > 0.5 ? 0.015 + (c - 0.5) * 0.05 : 0;
    for (const o of this.outlines) o.visible = c > 0.5;
  }

  create(piece: Piece): Group {
    const type = typeOf(piece);
    const color = colorOf(piece);
    let g = this.geometry.get(type);
    if (!g) this.geometry.set(type, (g = assemble(type)));
    let proxy = this.proxies.get(type);
    if (!proxy) {
      const h = PIECE_HEIGHT[type];
      this.proxies.set(type, (proxy = new CylinderGeometry(0.24, 0.36, h, 8).translate(0, h / 2, 0)));
    }
    const group = new Group();
    const body = new Mesh(g, [this.bodies[color], this.brass]);
    body.castShadow = body.receiveShadow = true;
    const outline = new Mesh(g, [this.outlines[color], this.outlines[color]]);
    const hit = new Mesh(proxy, this.unseen);
    hit.name = 'hit';
    group.add(body, outline, hit);
    // Knights face each other, turned a little toward the viewer.
    if (type === KNIGHT) group.rotation.y = color ? Math.PI + 0.45 : -0.45;
    return group;
  }
}
