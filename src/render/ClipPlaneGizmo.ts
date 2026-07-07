import * as THREE from "three";

type DragType =
  | "translateX"
  | "translateY"
  | "translateZ"
  | "rotateX"
  | "rotateY"
  | "rotateZ";

interface DragState {
  type: DragType;
  startX: number;
  startY: number;
  startGizmoPos: THREE.Vector3;
  startQuat: THREE.Quaternion;
  axis: THREE.Vector3;
}

export class ClipPlaneGizmo {
  readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private domElement: HTMLElement;
  private getSceneRadius: () => number;
  private onChanged: () => void;

  private gizmoPos = new THREE.Vector3();
  private gizmoQuat = new THREE.Quaternion();
  private group: THREE.Group | null = null;
  private drag: DragState | null = null;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    getSceneRadius: () => number,
    onChanged: () => void,
  ) {
    this.scene = scene;
    this.camera = camera;
    this.domElement = domElement;
    this.getSceneRadius = getSceneRadius;
    this.onChanged = onChanged;
  }

  enable() {
    this.gizmoPos.set(0, 0, 0);
    this.gizmoQuat.identity();
    this.syncPlane();
    this.buildGizmo();
    this.onChanged();
  }

  disable() {
    this.removeGizmo();
    this.drag = null;
    this.onChanged();
  }

  reset() {
    this.gizmoPos.set(0, 0, 0);
    this.gizmoQuat.identity();
    this.syncPlane();
    this.updateTransform();
    this.onChanged();
  }

  updateTransform() {
    if (!this.group) return;
    this.group.position.copy(this.gizmoPos);
    this.group.quaternion.copy(this.gizmoQuat);
    const dist = this.camera.position.distanceTo(this.gizmoPos);
    this.group.scale.setScalar(dist * 0.3);
  }

  onPointerDown(e: PointerEvent, controls: { enabled: boolean }): boolean {
    if (!this.group) return false;

    const rect = this.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);

    const hits = ray.intersectObjects([this.group], true);
    if (hits.length === 0) return false;

    let tagged: THREE.Object3D | null = hits[0].object;
    while (tagged && !tagged.userData.gizmoType) tagged = tagged.parent;
    if (!tagged) return false;

    e.stopPropagation();
    controls.enabled = false;

    const q = this.gizmoQuat;
    const worldX = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const worldY = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const worldZ = new THREE.Vector3(0, 0, 1).applyQuaternion(q);

    const gizmoType = tagged.userData.gizmoType as DragType;
    const axisMap: Record<DragType, THREE.Vector3> = {
      translateX: worldX,
      translateY: worldY,
      translateZ: worldZ,
      rotateX: worldX,
      rotateY: worldY,
      rotateZ: worldZ,
    };

    this.drag = {
      type: gizmoType,
      startX: e.clientX,
      startY: e.clientY,
      startGizmoPos: this.gizmoPos.clone(),
      startQuat: this.gizmoQuat.clone(),
      axis: axisMap[gizmoType],
    };
    this.domElement.setPointerCapture(e.pointerId);
    return true;
  }

  onPointerMove(e: PointerEvent): boolean {
    if (!this.drag) return false;

    const dx = e.clientX - this.drag.startX;
    const dy = e.clientY - this.drag.startY;

    if (this.drag.type.startsWith("translate")) {
      const screenAxis = this.projectToScreen(this.drag.axis);
      const dot = screenAxis.x * dx + screenAxis.y * -dy;
      const r = this.getSceneRadius();
      this.gizmoPos
        .copy(this.drag.startGizmoPos)
        .addScaledVector(this.drag.axis, dot * r * 0.004);
      this.syncPlane();
    } else {
      const screenAxis = this.projectToScreen(this.drag.axis);
      const perpX = screenAxis.y;
      const perpY = -screenAxis.x;
      const dot = perpX * dx + perpY * -dy;
      const angle = dot * 0.008;
      const delta = new THREE.Quaternion().setFromAxisAngle(
        this.drag.axis,
        angle,
      );
      this.gizmoQuat.copy(delta).multiply(this.drag.startQuat);
      this.syncPlane();
    }

    this.updateTransform();
    this.onChanged();
    return true;
  }

  onPointerUp(
    controls: { enabled: boolean },
    measureEnabled: boolean,
  ): boolean {
    if (!this.drag) return false;
    this.drag = null;
    controls.enabled = !measureEnabled;
    return true;
  }

  private syncPlane() {
    this.plane.normal.set(0, 0, -1).applyQuaternion(this.gizmoQuat).normalize();
    this.plane.constant = -this.plane.normal.dot(this.gizmoPos);
  }

  private projectToScreen(worldDir: THREE.Vector3): THREE.Vector2 {
    const cam = this.camera;
    const mv = new THREE.Matrix4().multiplyMatrices(
      cam.projectionMatrix,
      cam.matrixWorldInverse,
    );
    const a = new THREE.Vector4(0, 0, 0, 1).applyMatrix4(mv);
    const b = new THREE.Vector4(
      worldDir.x,
      worldDir.y,
      worldDir.z,
      1,
    ).applyMatrix4(mv);
    const sx = b.x / b.w - a.x / a.w;
    const sy = b.y / b.w - a.y / a.w;
    const len = Math.sqrt(sx * sx + sy * sy);
    return len > 1e-6
      ? new THREE.Vector2(sx / len, sy / len)
      : new THREE.Vector2(1, 0);
  }

  private removeGizmo() {
    if (!this.group) return;
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.group = null;
  }

  private buildGizmo() {
    this.removeGizmo();

    const group = new THREE.Group();
    this.group = group;

    const planeGeo = new THREE.PlaneGeometry(1, 1);
    const planeMat = new THREE.MeshBasicMaterial({
      color: 0xaaaaaa,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const planeMesh = new THREE.Mesh(planeGeo, planeMat);
    planeMesh.raycast = () => {};
    group.add(planeMesh);

    const edgeGeo = new THREE.EdgesGeometry(planeGeo);
    const edgeMat = new THREE.LineBasicMaterial({
      color: 0xcccccc,
      depthTest: false,
    });
    const edgeMesh = new THREE.LineSegments(edgeGeo, edgeMat);
    edgeMesh.raycast = () => {};
    group.add(edgeMesh);

    const makeArrow = (
      localDir: THREE.Vector3,
      color: number,
      type: string,
    ): THREE.Group => {
      const g = new THREE.Group();
      g.userData.gizmoType = type;
      const mat = new THREE.MeshBasicMaterial({ color, depthTest: false });
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, 0.28, 8),
        mat,
      );
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.1, 8), mat);
      shaft.position.y = 0.14;
      head.position.y = 0.33;
      g.add(shaft, head);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), localDir);
      return g;
    };

    const makeArcArrow = (
      localAxis: THREE.Vector3,
      color: number,
      center: THREE.Vector3,
      type: string,
    ): THREE.Group => {
      const g = new THREE.Group();
      g.userData.gizmoType = type;
      const mat = new THREE.MeshBasicMaterial({ color, depthTest: false });
      const r = 0.15;
      const segments = 48;
      const sweepRad = (270 / 360) * Math.PI * 2;
      const startAngle = Math.PI / 4;

      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= segments; i++) {
        const a = startAngle + (i / segments) * sweepRad;
        pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
      }
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(pts),
          segments,
          0.01,
          6,
          false,
        ),
        mat,
      );
      g.add(tube);

      const tipAngle = startAngle + sweepRad;
      const tangentAngle = tipAngle + Math.PI / 2;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.07, 8), mat);
      cone.position.set(Math.cos(tipAngle) * r, Math.sin(tipAngle) * r, 0);
      cone.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(Math.cos(tangentAngle), Math.sin(tangentAngle), 0),
      );
      g.add(cone);

      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), localAxis);
      g.position.copy(center);
      return g;
    };

    const X = new THREE.Vector3(1, 0, 0);
    const Y = new THREE.Vector3(0, 1, 0);
    const Z = new THREE.Vector3(0, 0, 1);
    const arrowReach = 0.38;

    group.add(makeArrow(X, 0xdd6060, "translateX"));
    group.add(makeArrow(Y, 0x55bb55, "translateY"));
    group.add(makeArrow(Z, 0x5588cc, "translateZ"));

    group.add(
      makeArcArrow(X, 0xdd6060, new THREE.Vector3(arrowReach, 0, 0), "rotateX"),
    );
    group.add(
      makeArcArrow(Y, 0x55bb55, new THREE.Vector3(0, arrowReach, 0), "rotateY"),
    );
    group.add(
      makeArcArrow(Z, 0x5588cc, new THREE.Vector3(0, 0, arrowReach), "rotateZ"),
    );

    this.scene.add(group);
    this.updateTransform();
  }
}
