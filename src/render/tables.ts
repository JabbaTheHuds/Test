import {
  CanvasTexture, CircleGeometry, ExtrudeGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, Shape,
  RepeatWrapping, SRGBColorSpace, TorusGeometry, Vector2, Path, Color,
} from 'three';
import { Layout, TABLE_HALF } from './layout';

const TOP = 9; // eight squares plus a half-square border for labels
const SIZE = 1152;

const mix = (a: string, b: string, t: number): string => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;

/** Paints one board top. Square colors alternate in all four dimensions. */
function paint(ctx: CanvasRenderingContext2D, parity: number, flipped: boolean, contrast: number): void {
  const u = SIZE / TOP;
  const light = mix('#7e899e', '#aab4c4', contrast);
  const dark = mix('#46536e', '#465069', contrast);
  ctx.fillStyle = '#151c2e';
  ctx.fillRect(0, 0, SIZE, SIZE);
  for (let r = 0; r < 8; r++)
    for (let f = 0; f < 8; f++) {
      ctx.fillStyle = (f + r + parity) % 2 ? light : dark;
      // Row 0 of the canvas is the far edge, which is rank 8 unless flipped.
      ctx.fillRect(u * (0.5 + f), u * (0.5 + 7 - r), u + 0.5, u + 0.5);
    }
  ctx.strokeStyle = '#c69c55';
  ctx.lineWidth = 5;
  ctx.strokeRect(u / 2, u / 2, u * 8, u * 8);
  ctx.fillStyle = '#dcc592';
  ctx.font = `600 ${u * 0.32}px "Commissioner Variable", Commissioner, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 8; i++) {
    const n = flipped ? 7 - i : i;
    const file = 'abcdefgh'[n]!;
    ctx.fillText(file, u * (1 + i), u * 8.76);
    ctx.fillText(file, u * (1 + i), u * 0.26);
    ctx.fillText(String(n + 1), u * 0.25, u * (8 - i));
    ctx.fillText(String(n + 1), u * 8.75, u * (8 - i));
  }
}

function roundedSquare(half: number, radius: number): Shape {
  const s = new Shape();
  const h = half;
  s.moveTo(-h + radius, -h);
  s.lineTo(h - radius, -h);
  s.quadraticCurveTo(h, -h, h, -h + radius);
  s.lineTo(h, h - radius);
  s.quadraticCurveTo(h, h, h - radius, h);
  s.lineTo(-h + radius, h);
  s.quadraticCurveTo(-h, h, -h, h - radius);
  s.lineTo(-h, -h + radius);
  s.quadraticCurveTo(-h, -h, -h + radius, -h);
  return s;
}

/** Fine streaks along one direction, so the rims catch light like brushed metal. */
function brushed(): CanvasTexture {
  const c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#999';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    const v = 90 + Math.random() * 130;
    ctx.fillStyle = `rgb(${v} ${v} ${v} / .35)`;
    ctx.fillRect(Math.random() * 256 - 60, Math.random() * 256, 60 + Math.random() * 160, 1);
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(0.5, 1.4);
  t.anisotropy = 8;
  return t;
}

/** Nine floating observatory tables: inlaid tops, brass rims, turned undersides, orbit rings. */
export class Tables {
  readonly group = new Group();
  readonly rings: Mesh[] = [];
  private readonly canvases = [0, 1].map(() => Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE }));
  private readonly textures = this.canvases.map((c) => {
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });

  constructor(layout: Layout, brass: MeshStandardMaterial) {
    const tops = this.textures.map((map) => new MeshStandardMaterial({ map, roughness: 0.42, metalness: 0.08, envMapIntensity: 0.55 }));
    const rimBrass = brass.clone();
    rimBrass.roughnessMap = brushed();
    rimBrass.roughness = 0.75;
    const stone = new MeshStandardMaterial({ color: '#141b2d', roughness: 0.5, metalness: 0.3 });
    const topGeo = new PlaneGeometry(TOP, TOP).rotateX(-Math.PI / 2);
    const rim = roundedSquare(TABLE_HALF, 0.45);
    rim.holes.push(new Path(roundedSquare(TOP / 2 - 0.02, 0.06).getPoints(6)));
    const rimGeo = new ExtrudeGeometry(rim, { depth: 0.3, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3 })
      .rotateX(-Math.PI / 2)
      .translate(0, -0.27, 0);
    const slabGeo = new ExtrudeGeometry(roundedSquare(TABLE_HALF - 0.1, 0.4), { depth: 0.24, bevelEnabled: false })
      .rotateX(-Math.PI / 2)
      .translate(0, -0.29, 0);
    const underGeo = new LatheGeometry(
      ([[0, -3.4], [0.16, -3.2], [0.1, -2.9], [0.5, -2.5], [0.42, -2.1], [1.2, -1.5], [3.4, -0.75], [4.3, -0.29], [0, -0.29]] as const).map(([r, y]) => new Vector2(r, y)),
      48,
    );
    const ringGeo = new TorusGeometry(5.45, 0.045, 10, 120).rotateX(Math.PI / 2);
    const jewel = new CircleGeometry(0.14, 20).rotateX(-Math.PI / 2);

    for (let b = 0; b < 9; b++) {
      const table = new Group();
      layout.boardCenter(b, table.position);
      const parity = ((b % 3) + Math.floor(b / 3)) % 2;
      const top = new Mesh(topGeo, tops[parity]);
      top.receiveShadow = true;
      const rimMesh = new Mesh(rimGeo, rimBrass);
      rimMesh.receiveShadow = true;
      const ring = new Mesh(ringGeo, brass);
      ring.position.y = -0.8;
      ring.rotation.set(0.05, b, 0.05);
      const bead = new Mesh(jewel, brass);
      bead.position.set(5.45, 0.06, 0);
      ring.add(bead);
      this.rings.push(ring);
      table.add(top, rimMesh, new Mesh(slabGeo, stone), new Mesh(underGeo, stone), ring);
      this.group.add(table);
    }
  }

  repaint(flipped: boolean, contrast: number): void {
    this.canvases.forEach((c, parity) => {
      paint(c.getContext('2d')!, parity, flipped, contrast);
      this.textures[parity]!.needsUpdate = true;
    });
  }
}
