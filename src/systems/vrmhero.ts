import * as THREE from 'three';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { VRMNodeConstraint, VRMSpringBoneCollider, VRMSpringBoneJoint, VRMUtils, type VRM } from '@pixiv/three-vrm';
import type { Assets } from '../core/assets';
import { fitHeight, dropToGround, toonify, addOutline } from '../core/toon';
import { AnimSet } from './anim';
import type { Character } from './characters';

/** VRM humanoid 名 → UAL Rigify DEF 骨骼名（GLTF 加载后点号被清洗） */
const H2U: Record<string, string> = {
  hips: 'DEF-hips', spine: 'DEF-spine001', chest: 'DEF-spine002', upperChest: 'DEF-spine003',
  neck: 'DEF-neck', head: 'DEF-head',
  leftShoulder: 'DEF-shoulderL', leftUpperArm: 'DEF-upper_armL', leftLowerArm: 'DEF-forearmL', leftHand: 'DEF-handL',
  rightShoulder: 'DEF-shoulderR', rightUpperArm: 'DEF-upper_armR', rightLowerArm: 'DEF-forearmR', rightHand: 'DEF-handR',
  leftUpperLeg: 'DEF-thighL', leftLowerLeg: 'DEF-shinL', leftFoot: 'DEF-footL', leftToes: 'DEF-toeL',
  rightUpperLeg: 'DEF-thighR', rightLowerLeg: 'DEF-shinR', rightFoot: 'DEF-footR', rightToes: 'DEF-toeR',
};

/** 游戏通用动画名 → UAL 剪辑名；hipYFloor=true 的剪辑会把髋部最低点抬回站立高度（防陷脚） */
const CLIP_MAP: Record<string, { ual: string; hipYFloor: boolean }> = {
  Idle: { ual: 'Idle_Loop', hipYFloor: true },
  Walking_A: { ual: 'Walk_Loop', hipYFloor: true },
  Running_A: { ual: 'Jog_Fwd_Loop', hipYFloor: true },
  Jump_Full_Short: { ual: 'Jump_Loop', hipYFloor: true },
  Sit_Chair_Idle: { ual: 'Driving_Loop', hipYFloor: false }, // UAL 有真·开车姿势，下沉是刻意的
  Death_A: { ual: 'Death01', hipYFloor: false }, // 倒地要保持贴地
  Lie_StandUp: { ual: 'Roll', hipYFloor: false }, // 没有专用起身，用翻滚起身代替
};

function worldQ(o: THREE.Object3D): THREE.Quaternion {
  return o.getWorldQuaternion(new THREE.Quaternion());
}

interface BoneSnap { o: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }
const cleanPoseCache = new WeakMap<THREE.Object3D, BoneSnap[]>();

/** 采样会污染骨架姿态，必须在首次干净姿态时快照、之后每次先还原 */
function restoreCleanPose(root: THREE.Object3D): void {
  let snap = cleanPoseCache.get(root);
  if (!snap) {
    snap = [];
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) snap!.push({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
    });
    cleanPoseCache.set(root, snap);
    return;
  }
  for (const r of snap) {
    r.o.position.copy(r.p);
    r.o.quaternion.copy(r.q);
    r.o.scale.copy(r.s);
  }
}

/**
 * 手写重定向：把源骨骼的「世界旋转 delta」套到目标骨骼的 rest 世界旋转上。
 * 两副骨骼朝向约定不同（Rigify vs VRM）也能得到正确姿态。
 */
function buildRetargetClip(
  targetRoot: THREE.Object3D,
  sourceRoot: THREE.Object3D,
  clip: THREE.AnimationClip,
  nameMap: Record<string, string>,
  sourceTPose: THREE.AnimationClip | null,
  opts: { fps?: number; hipYFloor?: boolean } = {}
): THREE.AnimationClip {
  const { fps = 30, hipYFloor = false } = opts;
  const tBones: Record<string, THREE.Object3D> = {};
  restoreCleanPose(targetRoot);
  restoreCleanPose(sourceRoot);
  targetRoot.traverse((o) => { if ((o as THREE.Bone).isBone) tBones[o.name] = o; });
  const sBones: Record<string, THREE.Object3D> = {};
  sourceRoot.traverse((o) => { if ((o as THREE.Bone).isBone) sBones[o.name] = o; });
  targetRoot.updateMatrixWorld(true);

  // 关键：源骨架的 rest 必须是 T-pose（和目标一致）。
  // UAL 的静态 rest 是 A-pose，直接用会让 delta 全程带 45° 偏差——手臂横飞、躯干佝偻。
  const restMixer = new THREE.AnimationMixer(sourceRoot);
  if (sourceTPose) {
    restMixer.clipAction(sourceTPose).play();
    restMixer.setTime(0);
  }
  sourceRoot.updateMatrixWorld(true);

  interface Rest {
    t: THREE.Object3D; s: THREE.Object3D;
    tRestWQ: THREE.Quaternion; sRestWQInv: THREE.Quaternion;
    tRestPos: THREE.Vector3; sRestPos: THREE.Vector3; tRestWorldPos: THREE.Vector3;
  }
  const rests: Rest[] = [];
  for (const [tName, sName] of Object.entries(nameMap)) {
    const t = tBones[tName], s = sBones[sName];
    if (!t || !s) continue;
    rests.push({
      t, s,
      tRestWQ: worldQ(t).clone(),
      sRestWQInv: worldQ(s).clone().invert(),
      tRestPos: t.position.clone(),
      sRestPos: s.getWorldPosition(new THREE.Vector3()),
      tRestWorldPos: t.getWorldPosition(new THREE.Vector3()),
    });
  }
  // 父先子后
  const depth = (o: THREE.Object3D): number => {
    let d = 0, p = o.parent;
    while (p && (p as THREE.Bone).isBone) { d++; p = p.parent; }
    return d;
  };
  rests.sort((a, b) => depth(a.t) - depth(b.t));

  const hips = rests.find((r) => nameMap[r.t.name] === 'DEF-hips') ?? null;
  const hipScale = hips ? hips.tRestWorldPos.y / Math.max(hips.sRestPos.y, 1e-4) : 1;
  restMixer.stopAllAction();

  const sMixer = new THREE.AnimationMixer(sourceRoot);
  sMixer.clipAction(clip).play();
  const n = Math.max(2, Math.round(clip.duration * fps));
  const dt = clip.duration / (n - 1);
  const times = new Float32Array(n);
  for (let f = 0; f < n; f++) times[f] = f * dt;
  const quatData = new Map<THREE.Object3D, Float32Array>(rests.map((r) => [r.t, new Float32Array(n * 4)]));
  const hipPosData = hips ? new Float32Array(n * 3) : null;

  const dq = new THREE.Quaternion(), pw = new THREE.Quaternion(), tgtW = new THREE.Quaternion();
  for (let f = 0; f < n; f++) {
    sMixer.setTime(f * dt);
    sourceRoot.updateMatrixWorld(true);
    for (const r of rests) {
      dq.copy(worldQ(r.s)).multiply(r.sRestWQInv);
      tgtW.copy(dq).multiply(r.tRestWQ);
      pw.copy(worldQ(r.t.parent!)).invert();
      r.t.quaternion.copy(pw).multiply(tgtW);
      r.t.updateMatrixWorld(true);
      quatData.get(r.t)!.set([r.t.quaternion.x, r.t.quaternion.y, r.t.quaternion.z, r.t.quaternion.w], f * 4);
    }
    if (hips && hipPosData) {
      const sp = hips.s.getWorldPosition(new THREE.Vector3());
      hipPosData.set([
        hips.tRestPos.x + (sp.x - hips.sRestPos.x) * hipScale,
        hips.tRestPos.y + (sp.y - hips.sRestPos.y) * hipScale,
        hips.tRestPos.z + (sp.z - hips.sRestPos.z) * hipScale,
      ], f * 3);
    }
  }
  sMixer.stopAllAction();
  restoreCleanPose(targetRoot);
  restoreCleanPose(sourceRoot);

  // 站/走/跑/跳：把髋部轨道整体抬到「最低点 = rest 高度」。
  // 源动画的放松站姿髋部比 T-pose 低几厘米，直接套会陷脚（坐姿剪辑不能开）
  if (hips && hipPosData && hipYFloor) {
    let minY = Infinity;
    for (let f = 0; f < n; f++) minY = Math.min(minY, hipPosData[f * 3 + 1]);
    const lift = (hips.tRestPos.y - minY) * 0.7; // 0.7 平衡：全抬会微悬浮，全不抬会陷
    if (lift > 0) for (let f = 0; f < n; f++) hipPosData[f * 3 + 1] += lift;
  }

  const tracks: THREE.KeyframeTrack[] = [];
  for (const r of rests) {
    tracks.push(new THREE.QuaternionKeyframeTrack(r.t.name + '.quaternion', times, quatData.get(r.t)!));
  }
  if (hips && hipPosData) tracks.push(new THREE.VectorKeyframeTrack(hips.t.name + '.position', times, hipPosData));
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

/** AnimSet + VRM 弹簧骨/视线更新 */
class VrmAnimSet extends AnimSet {
  constructor(root: THREE.Object3D, clips: THREE.AnimationClip[], private vrm: VRM) {
    super(root, clips);
  }
  override update(dt: number): void {
    super.update(dt);
    this.vrm.update(dt);
  }
}

const clipCache = new Map<string, THREE.AnimationClip>();

/** Character Creator(CC) 骨架 → UAL（Sketchfab FBX 系角色常见骨架） */
export const CC2U: Record<string, string> = {
  CC_Base_Hip: 'DEF-hips',
  CC_Base_Waist: 'DEF-spine001',
  CC_Base_Spine01: 'DEF-spine002',
  CC_Base_Spine02: 'DEF-spine003',
  CC_Base_NeckTwist01: 'DEF-neck',
  CC_Base_Head: 'DEF-head',
  CC_Base_L_Clavicle: 'DEF-shoulderL',
  CC_Base_L_Upperarm: 'DEF-upper_armL',
  CC_Base_L_Forearm: 'DEF-forearmL',
  CC_Base_L_Hand: 'DEF-handL',
  CC_Base_R_Clavicle: 'DEF-shoulderR',
  CC_Base_R_Upperarm: 'DEF-upper_armR',
  CC_Base_R_Forearm: 'DEF-forearmR',
  CC_Base_R_Hand: 'DEF-handR',
  CC_Base_L_Thigh: 'DEF-thighL',
  CC_Base_L_Calf: 'DEF-shinL',
  CC_Base_L_Foot: 'DEF-footL',
  CC_Base_L_ToeBase: 'DEF-toeL',
  CC_Base_R_Thigh: 'DEF-thighR',
  CC_Base_R_Calf: 'DEF-shinR',
  CC_Base_R_Foot: 'DEF-footR',
  CC_Base_R_ToeBase: 'DEF-toeR',
};

/** 取（或构建）某目标骨架的全套重定向剪辑（名称即游戏通用名，可在克隆体上直接播） */
function buildGameClips(assets: Assets, cachePrefix: string, targetRoot: THREE.Object3D, nameMap: Record<string, string>): THREE.AnimationClip[] {
  const ualScene = assets.model('ual1');
  const tposeClip = assets.clips('ual1').find((a) => a.name === 'A_TPose') ?? null;
  return Object.entries(CLIP_MAP).map(([gameName, def]) => {
    const cacheKey = cachePrefix + '|' + def.ual;
    let c = clipCache.get(cacheKey);
    if (!c) {
      const src = assets.clips('ual1').find((a) => a.name === def.ual);
      if (!src) throw new Error('UAL clip missing: ' + def.ual);
      c = buildRetargetClip(targetRoot, ualScene, src, nameMap, tposeClip, { hipYFloor: def.hipYFloor });
      c.name = gameName;
      clipCache.set(cacheKey, c);
    }
    return c;
  });
}

/** 骨骼名映射：实际节点名 → UAL 名 */
function vrmNameMap(vrm: VRM): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [h, u] of Object.entries(H2U)) {
    const node = vrm.humanoid.getRawBoneNode(h as Parameters<typeof vrm.humanoid.getRawBoneNode>[0]);
    if (node) map[node.name] = u;
  }
  return map;
}

/** VRM0 只旋转一次（双调会转两遍） */
function rotateOnce(vrm: VRM): void {
  if (vrm.meta.metaVersion === '0' && !vrm.scene.userData.__rotated) {
    VRMUtils.rotateVRM0(vrm);
    vrm.scene.userData.__rotated = true;
  }
}

/** 取（或构建）某 VRM 模型的全套重定向剪辑（名称即游戏通用名，可在克隆体上直接播） */
export function vrmClips(assets: Assets, vrmKey: string): THREE.AnimationClip[] {
  const gltf = assets.gltf(vrmKey);
  const vrm = gltf.userData.vrm as VRM;
  if (!vrm) throw new Error('not a VRM: ' + vrmKey);
  rotateOnce(vrm);
  return buildGameClips(assets, vrmKey, vrm.scene, vrmNameMap(vrm));
}

/** 通用骨骼 GLB 角色（已知骨架名映射，如 CC 骨架）：toon 化 + UAL 重定向 */
export function makeRigHero(assets: Assets, key: string, boneMap: Record<string, string>, opts: { height?: number; outline?: number } = {}): Character {
  const src = assets.model(key);
  toonify(src);
  const body = skeletonClone(src) as THREE.Group;
  // FBX 导出常带数字后缀（CC_Base_Hip_02），按「精确名 或 名_数字」匹配真实节点
  const resolved: Record<string, string> = {};
  body.traverse((o) => {
    for (const [cc, ual] of Object.entries(boneMap)) {
      if (o.name === cc || new RegExp('^' + cc + '_\\d+$').test(o.name)) resolved[o.name] = ual;
    }
  });
  const clips = buildGameClips(assets, key, body, resolved);
  const group = new THREE.Group();
  group.add(body);
  fitHeight(body, opts.height ?? 1.68);
  dropToGround(body, 0);
  const outline = opts.outline ?? 0.02;
  if (outline > 0) addOutline(body, outline);
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });
  const anims = new AnimSet(body, clips);
  return { group, body, anims };
}

/** 用 VRM 模型做主角：真·动漫渲染（MToon + 轮廓线 + 弹簧骨头发） */
export function makeVrmHero(assets: Assets, vrmKey: string): Character {
  const gltf = assets.gltf(vrmKey);
  const vrm = gltf.userData.vrm as VRM;
  if (!vrm) throw new Error('not a VRM: ' + vrmKey);
  rotateOnce(vrm);
  // 我们直接驱动 raw 骨骼，不让 normalized pose 覆盖动画
  vrm.humanoid.autoUpdateHumanBones = false;

  const body = vrm.scene as unknown as THREE.Group;
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });

  const clips = vrmClips(assets, vrmKey);

  const group = new THREE.Group();
  group.add(body);
  fitHeight(body, 1.62);
  dropToGround(body, 0);

  const anims = new VrmAnimSet(body, clips, vrm);
  return { group, body, anims };
}

/** 路人用 VRM 克隆体：共享重定向剪辑，不开弹簧骨（省性能） */
export function makeVrmPed(assets: Assets, vrmKey: string): Character {
  const clips = vrmClips(assets, vrmKey); // 先构建（含 VRM0 转正）
  const gltf = assets.gltf(vrmKey);
  const vrm = gltf.userData.vrm as VRM;
  const body = skeletonClone(vrm.scene) as THREE.Group;
  // 剥掉弹簧骨碰撞体/关节/约束节点：克隆后这些辅助对象的内部引用是坏的（bbox 时会崩）
  // 注意：不能用 constructor.name 判断——生产构建压缩后类名会被改写成短名
  const junk: THREE.Object3D[] = [];
  body.traverse((o) => {
    if (o instanceof VRMSpringBoneCollider || o instanceof VRMSpringBoneJoint || o instanceof VRMNodeConstraint) junk.push(o);
  });
  for (const j of junk) j.parent?.remove(j);
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = true;
  });
  const group = new THREE.Group();
  group.add(body);
  fitHeight(body, 1.62 + Math.random() * 0.08);
  dropToGround(body, 0);
  const anims = new AnimSet(body, clips);
  return { group, body, anims };
}
