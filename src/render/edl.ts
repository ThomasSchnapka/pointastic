import * as THREE from "three";

const edlVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

// EDL: for each pixel, sample 4 neighbours in screen space.
// Compute the sum of max(0, log(depth) - log(neighbour_depth)) and darken.
const edlFrag = /* glsl */ `
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform vec2 texelSize;
  uniform float strength;
  uniform float radius;
  uniform float cameraNear;
  uniform float cameraFar;
  varying vec2 vUv;

  float linearize(float d) {
    return cameraNear * cameraFar / (cameraFar - d * (cameraFar - cameraNear));
  }

  void main() {
    vec4 color = texture2D(tColor, vUv);
    float depth = texture2D(tDepth, vUv).r;

    // Background pixels: pass through unchanged
    if (depth >= 1.0) {
      gl_FragColor = color;
      return;
    }

    float z = linearize(depth);

    vec2 offsets[4];
    offsets[0] = vec2( radius, 0.0);
    offsets[1] = vec2(-radius, 0.0);
    offsets[2] = vec2(0.0,  radius);
    offsets[3] = vec2(0.0, -radius);

    float shade = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 uv2 = vUv + offsets[i] * texelSize;
      float d2 = texture2D(tDepth, uv2).r;
      float z2 = (d2 >= 1.0) ? z * 4.0 : linearize(d2);
      shade += max(0.0, log(z) - log(z2));
    }

    float factor = exp(-strength * shade);
    gl_FragColor = vec4(color.rgb * factor, color.a);
  }
`;

export class EdlPass {
  private target: THREE.WebGLRenderTarget;
  private quadScene: THREE.Scene;
  private quadCamera: THREE.OrthographicCamera;
  private material: THREE.ShaderMaterial;
  enabled = true;

  constructor(width: number, height: number) {
    this.target = new THREE.WebGLRenderTarget(width, height, {
      depthBuffer: true,
      depthTexture: new THREE.DepthTexture(width, height),
    });

    this.material = new THREE.ShaderMaterial({
      vertexShader: edlVert,
      fragmentShader: edlFrag,
      uniforms: {
        tColor: { value: this.target.texture },
        tDepth: { value: this.target.depthTexture },
        texelSize: { value: new THREE.Vector2(1 / width, 1 / height) },
        strength: { value: 3.0 },
        radius: { value: 1.5 },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 1000 },
      },
      depthTest: false,
      depthWrite: false,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;

    this.quadScene = new THREE.Scene();
    this.quadScene.add(quad);

    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  setSize(width: number, height: number) {
    this.target.setSize(width, height);
    this.material.uniforms.texelSize.value.set(1 / width, 1 / height);
  }

  updateCamera(near: number, far: number) {
    this.material.uniforms.cameraNear.value = near;
    this.material.uniforms.cameraFar.value = far;
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    renderer.setRenderTarget(this.target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    this.updateCamera(camera.near, camera.far);
    renderer.render(this.quadScene, this.quadCamera);
  }

  dispose() {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.material.dispose();
    (this.quadScene.children[0] as THREE.Mesh).geometry.dispose();
  }
}
