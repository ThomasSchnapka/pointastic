import * as THREE from "three";

// Gribb/Hartmann frustum plane extraction.
// Returns 6 planes as flat array [a,b,c,d, a,b,c,d, ...], unnormalized.
export function extractFrustumPlanes(
  camera: THREE.PerspectiveCamera,
): number[] {
  const m = new THREE.Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  const me = m.elements;
  const planes: number[] = [];

  const rows = [
    [me[3] + me[0], me[7] + me[4], me[11] + me[8], me[15] + me[12]],
    [me[3] - me[0], me[7] - me[4], me[11] - me[8], me[15] - me[12]],
    [me[3] + me[1], me[7] + me[5], me[11] + me[9], me[15] + me[13]],
    [me[3] - me[1], me[7] - me[5], me[11] - me[9], me[15] - me[13]],
    [me[3] + me[2], me[7] + me[6], me[11] + me[10], me[15] + me[14]],
    [me[3] - me[2], me[7] - me[6], me[11] - me[10], me[15] - me[14]],
  ];
  for (const [a, b, c, d] of rows) planes.push(a, b, c, d);
  return planes;
}
