import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * 手绘水墨描边 + 水彩调色（Messenger 风三渲二）：
 * 深度差检测物体边缘压墨线；轻微去饱和 + 纸色提亮统一水彩感。
 */

const FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tDepth;
uniform vec2 uResolution;
uniform float uEdgeStrength;
uniform vec3 uInkColor;
uniform float uDesat;
uniform vec3 uPaperTint;
uniform float uCamNear;
uniform float uCamFar;
uniform float uFogNear;
uniform float uFogFar;
varying vec2 vUv;

float readDepth(vec2 uv) {
  return texture2D(tDepth, uv).x;
}

// 透视深度 → 线性视距
float linearize(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * uCamNear * uCamFar) / (uCamFar + uCamNear - z * (uCamFar - uCamNear));
}

void main() {
  vec2 px = 1.0 / uResolution;
  float d0 = linearize(readDepth(vUv));
  float dL = linearize(readDepth(vUv + vec2(px.x, 0.0)));
  float dR = linearize(readDepth(vUv - vec2(px.x, 0.0)));
  float dU = linearize(readDepth(vUv + vec2(0.0, px.y)));
  float dD = linearize(readDepth(vUv - vec2(0.0, px.y)));
  float eL = dL - d0, eR = dR - d0, eU = dU - d0, eD = dD - d0;
  // 掠射角平面：深度单调变化（四差同号）不是边；d0 为局部极值（符号相反）才是真折边
  float ridge = sqrt(max(-eL * eR, 0.0) + max(-eU * eD, 0.0));
  float side = abs(eL) + abs(eR) + abs(eU) + abs(eD);
  float th = 0.1 + d0 * 0.01; // 阈值随距离放宽（压低贴图面颗粒感）
  float edge = max(
    smoothstep(th, th * 2.6, ridge),       // 折边/棱角
    smoothstep(th * 5.0, th * 10.0, side)  // 轮廓大跳变（一侧是远方）
  ) * uEdgeStrength;
  // 墨线随雾衰减：远处物体已融进雾色，再压黑边会穿帮
  edge *= 1.0 - smoothstep(uFogNear, uFogFar, d0);

  vec4 col = texture2D(tDiffuse, vUv);
  // 水彩化：去饱和一点 + 纸色轻染（向暖米白提亮）
  float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
  col.rgb = mix(col.rgb, vec3(lum), uDesat);
  col.rgb = mix(col.rgb, uPaperTint, 0.06);

  gl_FragColor = vec4(mix(col.rgb, uInkColor, edge), col.a);
}
`;

export class InkPass extends Pass {
  private quad: FullScreenQuad;
  private uniforms: Record<string, THREE.IUniform>;

  constructor(camera: THREE.PerspectiveCamera, width: number, height: number) {
    super();
    this.uniforms = {
      tDiffuse: { value: null },
      tDepth: { value: null },
      uResolution: { value: new THREE.Vector2(width, height) },
      uEdgeStrength: { value: 0.8 },
      uInkColor: { value: new THREE.Color(0x1d1b24) },
      uDesat: { value: 0.08 },
      uPaperTint: { value: new THREE.Color(0xf2ead8) },
      uCamNear: { value: camera.near },
      uCamFar: { value: camera.far },
      uFogNear: { value: 140 }, // 与 sky.ts 的场景雾一致
      uFogFar: { value: 460 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(material);
  }

  setSize(width: number, height: number): void {
    this.uniforms.uResolution.value.set(width, height);
  }

  /** 由外部在渲染前写入本帧的深度纹理 */
  setDepthTexture(tex: THREE.Texture): void {
    this.uniforms.tDepth.value = tex;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    const dt = (readBuffer as THREE.WebGLRenderTarget & { depthTexture?: THREE.Texture }).depthTexture;
    if (dt) this.uniforms.tDepth.value = dt;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.quad.render(renderer);
  }
}
