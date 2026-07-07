import * as THREE from "three";
import { buildLut } from "../core/colorRamps";
import type { RampName } from "../core/colorRamps";

export type ColorMode = "height" | "rgb";

const vertexShader = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  uniform float pointSize;
  uniform float scale;
  uniform float minZ;
  uniform float maxZ;
  attribute vec3 color;
  varying vec3 vColor;
  varying float vT;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
    gl_PointSize = pointSize * (scale / -mvPosition.z);
    vT = clamp((position.z - minZ) / (maxZ - minZ + 1e-6), 0.0, 1.0);
    vColor = color;
  }
`;

const fragmentShader = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform int mode;
  uniform sampler2D colorRamp;
  varying vec3 vColor;
  varying float vT;

  void main() {
    #include <clipping_planes_fragment>
    vec3 col = (mode == 1) ? vColor : texture2D(colorRamp, vec2(vT, 0.5)).rgb;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function makeLutTexture(ramp: RampName): THREE.DataTexture {
  const rgb = buildLut(ramp, 256);
  // RGBFormat removed in r152; use RGBA with alpha=1
  const data = new Float32Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    data[i * 4 + 0] = rgb[i * 3 + 0];
    data[i * 4 + 1] = rgb[i * 3 + 1];
    data[i * 4 + 2] = rgb[i * 3 + 2];
    data[i * 4 + 3] = 1;
  }
  const tex = new THREE.DataTexture(
    data,
    256,
    1,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  tex.needsUpdate = true;
  return tex;
}

export function createPointMaterial(
  minZ: number,
  maxZ: number,
  scale: number,
  ramp: RampName = "viridis",
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    clipping: true,
    uniforms: {
      pointSize: { value: 0.02 },
      scale: { value: scale },
      minZ: { value: minZ },
      maxZ: { value: maxZ },
      mode: { value: 0 },
      colorRamp: { value: makeLutTexture(ramp) },
    },
    vertexShader,
    fragmentShader,
  });
}

export function setMaterialRamp(mat: THREE.ShaderMaterial, ramp: RampName) {
  const old = mat.uniforms.colorRamp.value as THREE.DataTexture;
  old.dispose();
  mat.uniforms.colorRamp.value = makeLutTexture(ramp);
}
