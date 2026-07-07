import * as THREE from "three";

const PITCH_MAX = 85 * (Math.PI / 180);
const LOOK_SENSITIVITY = 0.003;
const SPEED_SLOW = 0.2;

export class FlyControls {
  yaw = 0;
  pitch = 0;
  sceneCenter = new THREE.Vector3();

  private camera: THREE.PerspectiveCamera;
  private domElement: HTMLElement;
  readonly keys = new Set<string>();
  private lookDown = false;
  private lastMouse = { x: 0, y: 0 };

  constructor(camera: THREE.PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;

    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    this.yaw = Math.atan2(dir.x, dir.y);
    this.pitch = Math.asin(Math.max(-1, Math.min(1, dir.z)));

    domElement.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
  }

  private distanceBasedSpeed(): number {
    return Math.max(0.01, this.camera.position.distanceTo(this.sceneCenter));
  }

  update(dt: number) {
    const slowing = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const speed = this.distanceBasedSpeed() * (slowing ? SPEED_SLOW : 1);
    const move = speed * dt;

    const sy = Math.sin(this.yaw),
      cy = Math.cos(this.yaw);
    const fwd = new THREE.Vector3(sy, cy, 0);
    const right = new THREE.Vector3(cy, -sy, 0);

    if (this.keys.has("KeyW")) this.camera.position.addScaledVector(fwd, move);
    if (this.keys.has("KeyS")) this.camera.position.addScaledVector(fwd, -move);
    if (this.keys.has("KeyA"))
      this.camera.position.addScaledVector(right, -move);
    if (this.keys.has("KeyD"))
      this.camera.position.addScaledVector(right, move);
    if (this.keys.has("KeyE")) this.camera.position.z += move;
    if (this.keys.has("KeyQ")) this.camera.position.z -= move;

    const cp = Math.cos(this.pitch),
      sp = Math.sin(this.pitch);
    const lookTarget = this.camera.position
      .clone()
      .add(new THREE.Vector3(sy * cp, cy * cp, sp));
    this.camera.lookAt(lookTarget);
  }

  effectiveSpeed() {
    const slowing = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    return this.distanceBasedSpeed() * (slowing ? SPEED_SLOW : 1);
  }

  dispose() {
    this.domElement.removeEventListener("mousedown", this.onMouseDown);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
  }

  private onMouseDown = (e: MouseEvent) => {
    if (e.button === 0) {
      this.lookDown = true;
      this.lastMouse = { x: e.clientX, y: e.clientY };
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.lookDown = false;
  };

  private onMouseMove = (e: MouseEvent) => {
    if (!this.lookDown) return;
    const dx = e.clientX - this.lastMouse.x;
    const dy = e.clientY - this.lastMouse.y;
    this.lastMouse = { x: e.clientX, y: e.clientY };
    this.yaw -= dx * LOOK_SENSITIVITY;
    this.pitch = Math.max(
      -PITCH_MAX,
      Math.min(PITCH_MAX, this.pitch - dy * LOOK_SENSITIVITY),
    );
  };

  private onKeyDown = (e: KeyboardEvent) => {
    this.keys.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };
}
