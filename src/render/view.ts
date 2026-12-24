import {
  AmbientLight, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, Group, HemisphereLight,
  MeshStandardMaterial, NeutralToneMapping, PCFShadowMap, PMREMGenerator, Points, PointsMaterial, Raycaster, Scene, Vector2,
  Vector3, WebGLRenderer, type Object3D,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { boardOf, type Square } from '../engine/geometry';
import { moveFrom, movePromotion, moveTo, type Move, type Piece, type Position } from '../engine/position';
import { CameraRig, type Focus } from './camera';
import { Layout, RouteCurve, TABLE_HALF } from './layout';
import { COLORS, Markers, Route, Trail, type MarkerKind } from './markers';
import { PieceFactory } from './pieces';
import { Tables } from './tables';

export interface ViewEvents {
  /** A click or tap. `square` is -1 off the squares, `board` is -1 off the tables. */
  click(square: Square, board: number): void;
  hover(square: Square, x: number, y: number): void;
  /** Return true if the piece may be picked up. */
  dragStart(square: Square): boolean;
  drop(from: Square, to: Square): void;
  /** Called when overlays need repositioning. */
  moved(): void;
  /** Squares the current selection may move to, used to resolve ambiguous clicks. */
  prefers(square: Square): boolean;
}

type Tween = { start: number; duration: number; step: (t: number) => void; done: () => void };
const smooth = (t: number): number => t * t * (3 - 2 * t);

/** The 3D scene. Knows how to draw positions and report input, nothing about rules or turns. */
export class View {
  readonly layout = new Layout();
  readonly rig = new CameraRig(this.layout);
  readonly markers = new Markers(this.layout);
  reducedMotion = false;

  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly tables: Tables;
  private readonly factory: PieceFactory;
  private readonly pieces = new Map<Square, { code: Piece; node: Group }>();
  private readonly pieceGroup = new Group();
  private readonly sky = new Group();
  private readonly tweens = new Set<Tween>();
  private readonly routes = new Map<string, Route>();
  private readonly raycaster = new Raycaster();
  private readonly keyLight: DirectionalLight;
  private contrast = 0.35;
  private dirty = true;
  private last = 0;
  private slowFrames = 0;
  private quality: number;
  private odd = false;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly events: ViewEvents) {
    const small = matchMedia('(pointer: coarse)').matches;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.quality = Math.min(devicePixelRatio, 2);
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene.background = new Color('#05070f');

    const pmrem = new PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    pmrem.dispose();

    const brass = new MeshStandardMaterial({ color: '#c79a4e', metalness: 1, roughness: 0.34, envMapIntensity: 1.7 });
    this.tables = new Tables(this.layout, brass);
    this.factory = new PieceFactory(brass, !small);

    this.keyLight = new DirectionalLight('#fff3dd', 2.5);
    this.keyLight.position.set(-14, 34, 16);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.setScalar(small ? 2048 : 4096);
    Object.assign(this.keyLight.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 5, far: 80 });
    this.keyLight.shadow.radius = 4;
    this.keyLight.shadow.normalBias = 0.03;
    const rim = new DirectionalLight('#7f9dff', 1.3);
    rim.position.set(12, 14, -26);
    this.scene.add(this.keyLight, rim, new HemisphereLight('#aebcff', '#2a2233', 0.6), new AmbientLight('#ffffff', 0.12));

    this.buildSky();
    this.scene.add(this.sky, this.tables.group, this.pieceGroup, this.markers.group);
    this.setContrast(this.contrast);
    this.bindPointer();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();
    this.rig.reset();
    this.rig.update(0, true);
    document.fonts?.ready.then(() => this.repaint());
    requestAnimationFrame(this.frame);
  }

  private buildSky(): void {
    const dot = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
    const ctx = dot.getContext('2d')!;
    const glow = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    glow.addColorStop(0, '#fff');
    glow.addColorStop(0.35, 'rgba(255,255,255,.55)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 32, 32);
    const map = new CanvasTexture(dot);
    const tints = ['#8fa4dd', '#c9d4ff', '#e8d6ae'].map((c) => new Color(c));
    for (const [count, size, opacity] of [[1700, 2.2, 0.6], [280, 4, 0.8]] as const) {
      const position = new Float32Array(count * 3);
      const color = new Float32Array(count * 3);
      const v = new Vector3();
      for (let i = 0; i < count; i++) {
        v.randomDirection().multiplyScalar(420).toArray(position, i * 3);
        const c = tints[Math.floor(Math.random() ** 2 * 3)]!;
        const dim = 0.35 + Math.random() * 0.65;
        color.set([c.r * dim, c.g * dim, c.b * dim], i * 3);
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(position, 3));
      g.setAttribute('color', new BufferAttribute(color, 3));
      this.sky.add(
        new Points(g, new PointsMaterial({ map, size: size * Math.min(devicePixelRatio, 2), sizeAttenuation: false, vertexColors: true, transparent: true, opacity, depthWrite: false })),
      );
    }
  }

  // ---- State ---------------------------------------------------------------

  /** Shows a position at once, reusing models that are already in place. */
  setPosition(pos: Position): void {
    this.finishTweens();
    for (const [s, p] of this.pieces)
      if ((pos.board[s]! & 15) !== p.code) {
        this.pieceGroup.remove(p.node);
        this.pieces.delete(s);
      }
    pos.board.forEach((code, s) => {
      if (code && !this.pieces.has(s)) this.addPiece(s, code & 15);
    });
    this.invalidate(true);
  }

  private addPiece(s: Square, code: Piece): Group {
    const node = this.factory.create(code);
    this.layout.square(s, node.position);
    this.pieceGroup.add(node);
    this.pieces.set(s, { code, node });
    return node;
  }

  /** Animates one move already known to be legal, then calls back. */
  animate(move: Move, after: Position): Promise<void> {
    this.finishTweens();
    const from = moveFrom(move);
    const to = moveTo(move);
    const mover = this.pieces.get(from);
    const victim = this.pieces.get(to);
    if (!mover || this.reducedMotion) {
      this.setPosition(after);
      return Promise.resolve();
    }
    this.pieces.delete(from);
    this.pieces.set(to, mover);
    const curve = new RouteCurve(this.layout, from, to, 0);
    const between = boardOf(from) !== boardOf(to);
    const trail = between ? new Trail(curve, mover.code & 8 ? '#7f9dff' : '#ffe2a3') : null;
    if (trail) this.scene.add(trail.mesh);
    const travel = between ? 520 + 160 * curve.steps : 360;
    return new Promise((resolve) => {
      if (victim)
        this.tween(260, (t) => victim.node.scale.setScalar(Math.max(0.001, 1 - t)), () => this.pieceGroup.remove(victim.node), travel * 0.75);
      if (trail)
        this.tween(travel * 1.4, (t) => trail.show(smooth(Math.min(1, t * 1.4)) + Math.max(0, t * 1.4 - 1)), () => {
          this.scene.remove(trail.mesh);
          trail.dispose();
        });
      this.tween(travel, (t) => curve.getPoint(smooth(t), mover.node.position), () => {
        this.layout.square(to, mover.node.position);
        if (movePromotion(move)) {
          this.pieceGroup.remove(mover.node);
          this.addPiece(to, after.board[to]! & 15);
        }
        this.invalidate(true);
        resolve();
      });
    });
  }

  private tween(duration: number, step: (t: number) => void, done: () => void, delay = 0): void {
    this.tweens.add({ start: performance.now() + delay, duration, step, done });
  }

  private finishTweens(): void {
    for (const t of [...this.tweens]) {
      this.tweens.delete(t);
      t.step(1);
      t.done();
    }
  }

  /** Named routes: "preview", "attack0", "hint", ... Pass null to clear a prefix. */
  setRoute(name: string, squares: [Square, Square] | null, color: string = COLORS.legal): void {
    for (const [key, r] of this.routes)
      if (key.startsWith(name)) {
        this.scene.remove(r.group);
        r.dispose();
        this.routes.delete(key);
      }
    if (squares) {
      const r = new Route(this.layout, squares[0], squares[1], color);
      this.routes.set(name, r);
      this.scene.add(r.group);
    }
    this.invalidate();
  }

  mark(kind: MarkerKind, squares: Square[]): void {
    this.markers.set(kind, squares);
    this.invalidate();
  }

  setFlipped(flipped: boolean): void {
    if (this.layout.flipped === flipped) return;
    this.finishTweens();
    this.layout.flipped = flipped;
    for (const [s, p] of this.pieces) this.layout.square(s, p.node.position);
    this.markers.refresh();
    this.setRoute('', null);
    this.repaint();
  }

  setContrast(value: number): void {
    this.contrast = value;
    this.factory.setContrast(value);
    this.repaint();
  }

  private repaint(): void {
    this.tables.repaint(this.layout.flipped, this.contrast);
    this.invalidate(true);
  }

  setFocus(focus: Focus): void {
    this.rig.setFocus(focus);
    this.invalidate();
  }

  resetCamera(): void {
    this.rig.reset();
    this.invalidate();
  }

  invalidate(shadows = false): void {
    this.dirty = true;
    if (shadows) this.renderer.shadowMap.needsUpdate = true;
  }

  // ---- Frames --------------------------------------------------------------

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas.parentElement!;
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.quality);
    this.renderer.setSize(w, h, false);
    this.rig.topInset = w < 560 ? 44 / h : 0;
    this.rig.resize(w, h);
    this.invalidate();
  }

  private readonly frame = (time: number): void => {
    requestAnimationFrame(this.frame);
    const elapsed = time - this.last;
    const dt = Math.min(0.1, elapsed / 1000);
    const animating = this.tweens.size > 0;
    for (const t of [...this.tweens]) {
      const k = (performance.now() - t.start) / t.duration;
      if (k < 0) continue;
      t.step(Math.min(1, k));
      if (k >= 1) {
        this.tweens.delete(t);
        t.done();
      }
    }
    if (animating) this.invalidate(true);
    const moving = this.rig.update(dt, this.reducedMotion);
    if (moving || this.dirty) this.events.moved();
    const busy = moving || this.dirty || animating;
    this.last = time;

    if (!busy) {
      if (this.reducedMotion) return;
      // Only the sky is turning: half the frames are plenty.
      if ((this.odd = !this.odd)) return;
    }
    if (!this.reducedMotion) {
      this.sky.rotation.y = time * 0.0000045 * Math.PI;
      this.sky.rotation.x = 0.3;
      this.tables.rings.forEach((r, i) => (r.rotation.y = i + time * 0.00004));
    }
    this.dirty = false;
    this.renderer.render(this.scene, this.rig.camera);
    if (busy) this.adapt(elapsed);
  };

  /** Lowers resolution on devices that cannot keep up. */
  private adapt(elapsed: number): void {
    if (this.reducedMotion || elapsed > 400) return;
    this.slowFrames = elapsed > 34 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 45 && this.quality > 0.8) {
      this.quality = Math.max(0.8, this.quality * 0.8);
      this.slowFrames = 0;
      this.resize();
    }
  }

  // ---- Projection and picking ----------------------------------------------

  /** Screen position of a world point, in CSS pixels inside the stage. */
  project(p: Vector3): { x: number; y: number } {
    const v = p.clone().project(this.rig.camera);
    const { clientWidth: w, clientHeight: h } = this.canvas;
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  }

  /** Where a board's label goes: the middle of its near edge. */
  labelPoint(board: number): { x: number; y: number } {
    const c = this.layout.boardCenter(board);
    c.z += TABLE_HALF + 0.15;
    return this.project(c);
  }

  private aim(x: number, y: number): void {
    const r = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), this.rig.camera);
  }

  private groundPoint(height = 0): Vector3 | null {
    const { origin, direction } = this.raycaster.ray;
    if (direction.y > -1e-4) return null;
    return origin.clone().addScaledVector(direction, (height - origin.y) / direction.y);
  }

  private pick(x: number, y: number): { square: Square; board: number } {
    this.aim(x, y);
    const ground = this.groundPoint();
    const under = ground ? this.layout.squareAt(ground.x, ground.z) : -1;
    const board = ground ? this.layout.boardAt(ground.x, ground.z) : -1;
    const hits: Object3D[] = [];
    for (const p of this.pieces.values()) hits.push(p.node.getObjectByName('hit')!);
    const first = this.raycaster.intersectObjects(hits, false)[0]?.object.parent;
    let onPiece = -1;
    if (first) for (const [s, p] of this.pieces) if (p.node === first) onPiece = s;
    // A tall piece can hide the square behind it. Prefer whichever is a legal destination.
    const square = onPiece < 0 || (under >= 0 && this.events.prefers(under) && !this.events.prefers(onPiece)) ? under : onPiece;
    return { square, board: square >= 0 ? boardOf(square) : board };
  }

  // ---- Pointer input -------------------------------------------------------

  private bindPointer(): void {
    const { canvas } = this;
    const active = new Map<number, { x: number; y: number }>();
    let start = { x: 0, y: 0 };
    let mode: 'idle' | 'pending' | 'orbit' | 'pan' | 'piece' | 'pinch' = 'idle';
    let from: Square = -1;
    let spread = 0;

    const middle = (): { x: number; y: number; d: number } => {
      const [a, b] = [...active.values()] as [{ x: number; y: number }, { x: number; y: number }];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    const putBack = (): void => {
      const p = this.pieces.get(from);
      if (p) this.layout.square(from, p.node.position);
      this.invalidate(true);
    };

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (active.size === 2) {
        if (mode === 'piece') putBack();
        mode = 'pinch';
        const m = middle();
        start = m;
        spread = m.d;
        return;
      }
      if (active.size > 1) return;
      start = { x: e.clientX, y: e.clientY };
      from = this.pick(e.clientX, e.clientY).square;
      mode = e.button === 2 || e.button === 1 ? 'pan' : 'pending';
    });

    canvas.addEventListener('pointermove', (e) => {
      const prev = active.get(e.pointerId);
      if (!prev) {
        if (e.pointerType === 'mouse') this.events.hover(this.pick(e.clientX, e.clientY).square, e.clientX, e.clientY);
        return;
      }
      active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (mode === 'pinch' && active.size === 2) {
        const m = middle();
        this.rig.zoom(spread / Math.max(20, m.d));
        this.rig.pan(m.x - start.x, m.y - start.y, canvas.clientHeight);
        spread = m.d;
        start = m;
        this.invalidate();
        return;
      }
      if (mode === 'pending' && Math.hypot(e.clientX - start.x, e.clientY - start.y) > (e.pointerType === 'mouse' ? 5 : 10))
        mode = from >= 0 && this.pieces.has(from) && this.events.dragStart(from) ? 'piece' : 'orbit';
      if (mode === 'orbit') this.rig.orbit(dx, dy);
      if (mode === 'pan') this.rig.pan(dx, dy, canvas.clientHeight);
      if (mode === 'piece') {
        this.aim(e.clientX, e.clientY);
        const held = this.pieces.get(from);
        const p = this.groundPoint(0.6);
        if (held && p) held.node.position.copy(p);
        const under = this.groundPoint();
        this.events.hover(under ? this.layout.squareAt(under.x, under.z) : -1, e.clientX, e.clientY);
        this.invalidate(true);
      }
      this.invalidate();
    });

    const end = (e: PointerEvent): void => {
      if (!active.delete(e.pointerId)) return;
      if (mode === 'piece') {
        const p = this.groundPointAt(e.clientX, e.clientY);
        const to = p && e.type === 'pointerup' ? this.layout.squareAt(p.x, p.z) : -1;
        putBack();
        mode = 'idle';
        this.events.drop(from, to);
      } else if (mode === 'pending' && e.type === 'pointerup') {
        const { square, board } = this.pick(e.clientX, e.clientY);
        mode = 'idle';
        this.events.click(square, board);
      }
      if (!active.size) mode = 'idle';
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', () => active.size || this.events.hover(-1, 0, 0));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.rig.zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.0022));
        this.invalidate();
      },
      { passive: false },
    );
  }

  private groundPointAt(x: number, y: number): Vector3 | null {
    this.aim(x, y);
    return this.groundPoint();
  }
}
