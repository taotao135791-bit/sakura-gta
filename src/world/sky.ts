import * as THREE from 'three';
import type { Assets } from '../core/assets';
import { getGradientMap } from '../core/toon';

interface Cloud { g: THREE.Group; speed: number }

/** 天空 / 雾 / 光照 / 动漫积雨云（阴影相机跟随玩家 60m） */
export class SkyLight {
  readonly dir: THREE.DirectionalLight;
  private target: THREE.Object3D;
  private clouds: Cloud[] = [];

  constructor(scene: THREE.Scene, assets: Assets) {
    // 等距柱状投影：转视角时天空跟着转（普通贴图是锁屏壁纸，会穿帮）
    const skyTex = assets.tex('sky');
    skyTex.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = skyTex;
    scene.fog = new THREE.Fog(0xd8ecff, 140, 460); // 明亮的蓝白远景雾

    const hemi = new THREE.HemisphereLight(0xcfe4ff, 0xf0e2c8, 1.0); // 天光冷蓝 × 地反暖米（动画感明暗）
    scene.add(hemi);

    this.dir = new THREE.DirectionalLight(0xffe9c4, 2.35); // 暖阳主光
    this.dir.position.set(40, 60, 25);
    this.dir.castShadow = true;
    this.dir.shadow.mapSize.set(2048, 2048);
    this.dir.shadow.camera.near = 1;
    this.dir.shadow.camera.far = 220;
    const s = 60;
    this.dir.shadow.camera.left = -s;
    this.dir.shadow.camera.right = s;
    this.dir.shadow.camera.top = s;
    this.dir.shadow.camera.bottom = -s;
    this.dir.shadow.bias = -0.0004;
    this.dir.shadow.normalBias = 0.06;
    this.target = new THREE.Object3D();
    scene.add(this.target);
    this.dir.target = this.target;
    scene.add(this.dir);

    this.buildClouds(scene);
  }

  /** 新海诚风平顶积雨云：白球堆叠 + 缓慢平流 */
  private buildClouds(scene: THREE.Scene): void {
    const white = new THREE.MeshToonMaterial({
      color: 0xffffff, gradientMap: getGradientMap(),
      emissive: 0xffffff, emissiveIntensity: 0.55, fog: false,
    });
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 16; i++) {
      const g = new THREE.Group();
      const blobs = 3 + Math.floor(rnd() * 3);
      for (let b = 0; b < blobs; b++) {
        const r = 7 + rnd() * 9;
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), white);
        m.position.set(b * r * 1.1 - blobs * r * 0.55 + rnd() * 4, rnd() * 3, (rnd() - 0.5) * 8);
        m.scale.set(1, 0.5 + rnd() * 0.15, 1);
        g.add(m);
      }
      const a = rnd() * Math.PI * 2;
      const dist = 180 + rnd() * 200;
      g.position.set(Math.cos(a) * dist, 55 + rnd() * 45, Math.sin(a) * dist);
      g.rotation.y = rnd() * Math.PI;
      scene.add(g);
      this.clouds.push({ g, speed: 0.6 + rnd() * 0.8 });
    }
  }

  /** 阴影相机跟随玩家；云缓慢平流 */
  update(px: number, pz: number, dt = 0): void {
    this.dir.position.set(px + 40, 60, pz + 25);
    this.target.position.set(px, 0, pz);
    this.target.updateMatrixWorld();
    for (const c of this.clouds) {
      c.g.position.x += c.speed * dt;
      if (c.g.position.x > 400) c.g.position.x = -400;
    }
  }
}
