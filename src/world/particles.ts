import * as THREE from 'three';
import { groundHeight } from './ground';

/** 画一片樱花花瓣纹理 */
function makePetalTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 32, 32);
  ctx.fillStyle = '#ffc7d9';
  ctx.beginPath();
  // 花瓣：两个椭圆拼 + 顶端缺口
  ctx.ellipse(13, 16, 7, 10, -0.5, 0, Math.PI * 2);
  ctx.ellipse(19, 16, 7, 10, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.ellipse(16, 5, 3.2, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.premultiplyAlpha = true; // 透明区 RGB 为黑，mip 平均会把花瓣染黑——预乘让混合在预乘空间进行
  return tex;
}

/** 600 片樱花花瓣，环绕玩家飘落的包裹体积 */
export class SakuraPetals {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private seed: Float32Array;
  private static BOX = 130;
  private static H = 42;

  constructor(scene: THREE.Scene, count = 600) {
    this.pos = new Float32Array(count * 3);
    this.seed = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      this.pos[i * 3] = (Math.random() - 0.5) * SakuraPetals.BOX;
      this.pos[i * 3 + 1] = Math.random() * SakuraPetals.H;
      this.pos[i * 3 + 2] = (Math.random() - 0.5) * SakuraPetals.BOX;
      this.seed[i * 2] = Math.random() * Math.PI * 2;
      this.seed[i * 2 + 1] = 0.5 + Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.28,
      map: makePetalTexture(),
      transparent: true,
      depthWrite: false,
      color: 0xffffff,
      sizeAttenuation: true,
      premultipliedAlpha: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  update(dt: number, t: number, cx: number, cz: number): void {
    const B = SakuraPetals.BOX, H = SakuraPetals.H;
    const n = this.seed.length / 2;
    for (let i = 0; i < n; i++) {
      const s = this.seed[i * 2], v = this.seed[i * 2 + 1];
      let x = this.pos[i * 3];
      let y = this.pos[i * 3 + 1];
      let z = this.pos[i * 3 + 2];
      y -= v * 0.55 * dt;
      x += Math.sin(t * 0.8 + s) * 0.5 * dt + 0.35 * dt; // 微风
      z += Math.cos(t * 0.6 + s * 1.7) * 0.4 * dt;
      // 落到当地地面就回收（山上地面 8m，不再穿山）
      const gy = groundHeight(x, z);
      if (y < gy + 0.05) y = gy + H;
      // 包裹体积跟随玩家
      if (x - cx > B / 2) x -= B; else if (x - cx < -B / 2) x += B;
      if (z - cz > B / 2) z -= B; else if (z - cz < -B / 2) z += B;
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    }
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}

/** 漂移烟尘粒子池（自定义 shader 支持逐点大小/透明度） */
export class SmokePool {
  readonly points: THREE.Points;
  private static MAX = 200;
  private pos: Float32Array;
  private attr: Float32Array; // size, alpha
  private vel: Float32Array;
  private life: Float32Array;
  private head = 0;

  constructor(scene: THREE.Scene) {
    const MAX = SmokePool.MAX;
    this.pos = new Float32Array(MAX * 3);
    this.attr = new Float32Array(MAX * 2);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aData', new THREE.BufferAttribute(this.attr, 2));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true, // 贴图是预乘 alpha，远端 mip 不再发黑
      uniforms: { uTex: { value: makeSmokeTexture() } },
      vertexShader: `
        attribute vec2 aData;
        varying float vAlpha;
        void main() {
          vAlpha = aData.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aData.x * (180.0 / -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uTex;
        varying float vAlpha;
        void main() {
          vec4 c = texture2D(uTex, gl_PointCoord);
          // 预乘贴图：rgb 已含 alpha，只需整体乘 vAlpha
          gl_FragColor = vec4(c.rgb * vAlpha, c.a * vAlpha);
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  spawn(x: number, y: number, z: number): void {
    const i = this.head;
    this.head = (this.head + 1) % SmokePool.MAX;
    this.pos[i * 3] = x + (Math.random() - 0.5) * 0.5;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.5;
    this.vel[i * 3] = (Math.random() - 0.5) * 1.2;
    this.vel[i * 3 + 1] = 1.2 + Math.random();
    this.vel[i * 3 + 2] = (Math.random() - 0.5) * 1.2;
    this.life[i] = 0.8;
    this.attr[i * 2] = 0.7;
    this.attr[i * 2 + 1] = 0.55;
  }

  update(dt: number): void {
    for (let i = 0; i < SmokePool.MAX; i++) {
      if (this.life[i] <= 0) { this.attr[i * 2 + 1] = 0; continue; }
      this.life[i] -= dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const k = Math.max(this.life[i] / 0.8, 0);
      this.attr[i * 2] += dt * 2.2;      // 扩散
      this.attr[i * 2 + 1] = 0.55 * k;   // 渐隐
    }
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.attributes.aData as THREE.BufferAttribute).needsUpdate = true;
  }
}

function makeSmokeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, 'rgba(240,238,240,0.9)');
  g.addColorStop(1, 'rgba(240,238,240,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.premultiplyAlpha = true;
  return tex;
}
