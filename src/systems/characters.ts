import * as THREE from 'three';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import type { Assets } from '../core/assets';
import { toonify, addOutline, fitHeight, dropToGround } from '../core/toon';
import { AnimSet } from './anim';
import { makeVrmHero, makeRigHero, CC2U } from './vrmhero';

export interface Character {
  group: THREE.Group;
  body: THREE.Group;
  anims: AnimSet;
}

const prepped = new Set<string>();

/** 可选主角目录：动画名映射（游戏通用名 → 模型剪辑名）+ 展示名 */
export interface HeroDef { key: string; label: string; desc: string; animAlias: Record<string, string>; outline?: number; vrm?: boolean; rig?: 'cc' }
export const HEROES: HeroDef[] = [
  { key: 'rogueHooded', label: '隼人', desc: '连帽衫少年 · 经典造型', animAlias: {}, outline: 0.022 },
  { key: 'dkBoy', label: '翔', desc: 'DK 少年 · 绿卫衣（真·二次元）', animAlias: {}, outline: 0.02, rig: 'cc' },
  { key: 'jkRin', label: '凛', desc: 'JK 少女 · 白 T（真·二次元）', animAlias: {}, outline: 0, vrm: true },
  { key: 'jkYayoi', label: '弥生', desc: 'JK 少女 · 紫双马尾（真·二次元）', animAlias: {}, outline: 0, vrm: true },
  { key: 'jkKoyuki', label: '小雪', desc: 'JK 少女 · 开衫（真·二次元）', animAlias: {}, outline: 0, vrm: true },
];
export function heroDef(key: string): HeroDef {
  return HEROES.find((h) => h.key === key) ?? HEROES[0];
}

/** 主角工厂：VRM 走专用通道，CC 骨架 GLB 走通用重定向通道 */
export function makeHero(
  assets: Assets,
  key: string,
  opts: { height?: number; tint?: number; hue?: number; outline?: number } = {}
): Character {
  const def = heroDef(key);
  if (def.vrm) return makeVrmHero(assets, key);
  if (def.rig === 'cc') return makeRigHero(assets, key, CC2U, { height: 1.68, outline: def.outline });
  return makeCharacter(assets, key, opts);
}

/** 克隆一个 KayKit 系角色：toon 化 + 描边 + 动画机。hue 可给路人换色相 */
export function makeCharacter(
  assets: Assets,
  key: string,
  opts: { height?: number; tint?: number; hue?: number; outline?: number } = {}
): Character {
  const src = assets.model(key);
  if (!prepped.has(key)) {
    toonify(src);
    prepped.add(key);
  }
  const body = skeletonClone(src) as THREE.Group;
  if (opts.tint !== undefined || opts.hue !== undefined) {
    // 实例级换色：克隆材质避免污染共享模板
    const hue = opts.hue ?? 0;
    body.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.__outline) return;
      const conv = (mat: THREE.Material) => {
        const c = (mat as THREE.MeshToonMaterial).clone();
        if (opts.tint !== undefined) c.color.multiply(new THREE.Color(opts.tint));
        if (hue !== 0) c.color.offsetHSL(hue, 0, 0);
        return c;
      };
      m.material = Array.isArray(m.material) ? m.material.map(conv) : conv(m.material);
    });
  }
  const group = new THREE.Group();
  group.add(body);
  fitHeight(body, opts.height ?? 1.7);
  dropToGround(body, 0);
  const outline = opts.outline ?? 0.02;
  if (outline > 0) addOutline(body, outline);
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });
  const anims = new AnimSet(body, assets.clips(key), heroDef(key).animAlias);
  return { group, body, anims };
}
