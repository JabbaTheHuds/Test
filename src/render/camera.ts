import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { TABLE_HALF, type Layout } from './layout';

const { clamp, damp, degToRad } = MathUtils;
export type Focus = 'overview' | number;

interface Pose {
  target: Vector3;
  azimuth: number;
  elevation: number;
  distance: number;
}

/**
 * Orbits either the whole field or one table. Turning is limited so that
 * Z1 W1 always stays at the upper left of the screen.
 */
export class CameraRig {
  readonly camera = new PerspectiveCamera(32, 1, 1, 900);
  focus: Focus = 'overview';
  /** Fraction of the screen height to keep clear at the top, for buttons. */
  topInset = 0;
  private readonly now: Pose = { target: new Vector3(), azimuth: 0, elevation: 1, distance: 60 };
  private readonly goal: Pose = { target: new Vector3(), azimuth: 0, elevation: 1, distance: 60 };
  private fitted = 60;
  /** True once the person has turned, zoomed or panned away from the standard pose. */
  private adjusted = false;

  constructor(private readonly layout: Layout) {}

  setFocus(focus: Focus): void {
    this.focus = focus;
    this.reset();
  }

  /** Back to the standard pose for the current view. */
  reset(): void {
    this.adjusted = false;
    const pose = this.standardPose();
    this.fitted = pose.distance;
    Object.assign(this.goal, pose);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (!this.adjusted) return this.reset();
    const zoom = this.goal.distance / this.fitted;
    this.fitted = this.standardPose().distance;
    this.goal.distance = this.fitted * zoom;
  }

  orbit(dx: number, dy: number): void {
    this.adjusted = true;
    this.goal.azimuth = clamp(this.goal.azimuth - dx * 0.005, -0.7, 0.7);
    this.goal.elevation = clamp(this.goal.elevation + dy * 0.005, degToRad(22), degToRad(88));
  }

  zoom(factor: number): void {
    this.adjusted = true;
    this.goal.distance = clamp(this.goal.distance * factor, this.fitted * 0.35, this.fitted * 1.5);
  }

  pan(dx: number, dy: number, viewHeight: number): void {
    this.adjusted = true;
    const scale = (2 * this.goal.distance * Math.tan(degToRad(this.camera.fov / 2))) / viewHeight;
    const { azimuth: a, target, elevation } = this.goal;
    const right = -dx * scale;
    const back = (-dy * scale) / Math.max(0.4, Math.sin(elevation));
    target.x = clamp(target.x + right * Math.cos(a) + back * Math.sin(a), -16, 16);
    target.z = clamp(target.z - right * Math.sin(a) + back * Math.cos(a), -16, 16);
  }

  /** Moves toward the goal. Returns true while still moving. */
  update(dt: number, instant: boolean): boolean {
    const { now, goal } = this;
    const before = now.distance + now.azimuth * 50 + now.elevation * 50 + now.target.x + now.target.z * 3;
    const ease = (a: number, b: number): number => (instant ? b : damp(a, b, 6.5, dt));
    now.azimuth = ease(now.azimuth, goal.azimuth);
    now.elevation = ease(now.elevation, goal.elevation);
    now.distance = ease(now.distance, goal.distance);
    now.target.set(ease(now.target.x, goal.target.x), 0, ease(now.target.z, goal.target.z));
    this.place(now);
    const after = now.distance + now.azimuth * 50 + now.elevation * 50 + now.target.x + now.target.z * 3;
    return Math.abs(after - before) > 0.002;
  }

  private place({ target, azimuth, elevation, distance }: Pose): void {
    const flat = Math.cos(elevation) * distance;
    this.camera.position.set(target.x + Math.sin(azimuth) * flat, Math.sin(elevation) * distance, target.z + Math.cos(azimuth) * flat);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
  }

  /** The closest straight-on pose that shows all focused tables, centered vertically. */
  private standardPose(): Pose {
    const overview = this.focus === 'overview';
    const tall = this.camera.aspect < 0.9;
    const center = this.focus === 'overview' ? new Vector3() : this.layout.boardCenter(this.focus);
    const half = overview ? 12 + TABLE_HALF : TABLE_HALF;
    const near = new Vector3(half, 0, half + (overview ? 1.4 : 0.4)).add(center);
    const far = new Vector3(half, overview ? 0.3 : 1.7, -half).add(center);
    const pose: Pose = { target: center.clone(), azimuth: 0, elevation: degToRad(overview ? (tall ? 68 : 60) : tall ? 56 : 46), distance: 60 };
    // The visible band runs from -0.96 up to `ceiling` in screen units (-1 to 1).
    const ceiling = 0.94 - 2 * this.topInset;
    const slope = Math.tan(degToRad(this.camera.fov / 2));
    const p = new Vector3();
    const measure = (): { side: number; top: number; bottom: number } => {
      this.place(pose);
      const top = p.copy(far).project(this.camera).y;
      const { x, y: bottom } = p.copy(near).project(this.camera);
      const middle = p.copy(center).project(this.camera).x;
      return { side: x - middle, top, bottom };
    };
    // Perspective makes the near row larger, so alternate between fitting and centering.
    for (let round = 0; round < 8; round++) {
      let lo = 5;
      let hi = 260;
      for (let i = 0; i < 20; i++) {
        pose.distance = (lo + hi) / 2;
        const { side, top, bottom } = measure();
        if (side < 0.96 && top < ceiling && bottom > -0.96) hi = pose.distance;
        else lo = pose.distance;
      }
      pose.distance = hi;
      const { top, bottom } = measure();
      pose.target.z -= ((top + bottom + 0.96 - ceiling) / 2) * hi * slope;
    }
    this.place(this.now);
    return pose;
  }
}
