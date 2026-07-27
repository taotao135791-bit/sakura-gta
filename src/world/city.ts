import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Assets } from '../core/assets';
import { toonify, addOutline, bboxOf, fitHeight, fitFootprint, dropToGround, getGradientMap } from '../core/toon';
import { addColliderRot, addCollider } from './colliders';
import { groundHeight, onHill, HILL } from './ground';
import { pickSign, flatSignMesh, projectSignMesh } from './signage';

export const ROADS = [-160, -80, 0, 80, 160];
export const ROAD_HALF = 4; // 路面半宽（人行道 4m 在街区环里体现）
const CITY_EDGE = 176; // 路端

// 河（混凝土河道 + 桥 + 东岸）
export const RIVER_X = 205;         // 河道中心
export const RIVER_HALF = 11;       // 含堤岸的半宽（194..216）
export const BRIDGE_Z = [-80, 0, 80];
const BRIDGE_HALF = 5;              // 桥面半宽
export const EAST_EDGE = 233;       // 东岸可活动边界

export interface Pt { x: number; z: number }

export interface POI {
  home: Pt;            // 隼人家
  storeFront: Pt;      // 健三商店门口
  storeSedan: Pt;      // M2 借出的 sedan 车位
  cafe: Pt;            // 网吧门口（美咲）
  cafeDoor: Pt;
  safehouse: Pt;       // 商店街安全屋
  warehouse: Pt;       // 工业区仓库
  towerPoint: Pt;      // 东京塔下
  shrineFoot: Pt;      // 神社山脚
  shrineTop: Pt;       // 神社山顶（终点）
  ae86Spot: Pt;        // ae86 解锁后停放
}

export const POIS: POI = {
  home: { x: -88, z: 44 },
  storeFront: { x: 7, z: -62 },
  storeSedan: { x: -2.2, z: -56 },
  cafe: { x: 148, z: -73 },
  cafeDoor: { x: 148, z: -66 },
  safehouse: { x: -58, z: -85.5 },
  warehouse: { x: -40, z: 104 },
  towerPoint: { x: 104, z: 116 },
  shrineFoot: { x: 86, z: -120 },
  shrineTop: { x: 118, z: -120 },
  ae86Spot: { x: -2.2, z: -48 },
};

export interface ParkedCarSpec { key: string; x: number; z: number; rotY: number }
export const PARKED_CARS: ParkedCarSpec[] = [
  // 紧贴路缘（路中心 ±4.6），留出车道，交通车能贴身通过
  { key: 'taxi', x: 20, z: -75.4, rotY: Math.PI / 2 },
  { key: 'suv', x: -52, z: -84.6, rotY: -Math.PI / 2 },
  { key: 'delivery', x: 100, z: -75.4, rotY: Math.PI / 2 },
  { key: 'sedan', x: -164.6, z: -20, rotY: Math.PI },
  { key: 'hatchbackSports', x: 84.6, z: 30, rotY: 0 },
  { key: 'rx7', x: 40, z: -75.4, rotY: Math.PI / 2 }, // 商店街停着可以抢的 RX-7
  { key: 'sedan', x: 226, z: 12, rotY: -Math.PI / 2 }, // 东岸桥边
];

interface PlaceOpts {
  rotY?: number;
  height?: number;      // 等比缩放到该高度
  footprint?: number;   // 等比缩放到该最长水平边
  outline?: number;     // 描边厚度
  noCollider?: boolean;
  colliderShrink?: number;
  groundY?: number;     // 底部对齐高度（默认 groundHeight(x,z)）
  tint?: number;
  emissiveBoost?: number;
  pad?: number;         // 楼底铺一块该边长的砖石地坪（草地块用）
}

const GRASS_BLOCKS = new Set(['-120,-120', '-120,-40', '-120,40', '-120,120', '120,120', '120,-120', '120,40']);

const templates = new Map<string, THREE.Group>();

function template(assets: Assets, key: string): THREE.Group {
  let t = templates.get(key);
  if (!t) {
    t = assets.model(key);
    toonify(t);
    templates.set(key, t);
  }
  return t;
}

/**  neon 类道具：让材质自发光（白天只留一点余辉，全功率会像霓虹大中午全开） */
function boostEmissive(root: THREE.Object3D, intensity: number): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      const t = mat as THREE.MeshToonMaterial;
      if (t.isMeshToonMaterial) {
        t.emissive = t.color.clone();
        t.emissiveIntensity = intensity * 0.3;
      }
    }
  });
}

function makeStatic(obj: THREE.Object3D): void {
  obj.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  obj.updateMatrixWorld(true);
}

export class City {
  readonly group = new THREE.Group();
  constructor(private assets: Assets) {
    this.group.name = 'city';
    this.buildRoads();
    this.buildBlocks();
    this.buildHill();
    this.buildShopStreet();
    this.buildResidential();
    this.buildCenter();
    this.buildShrineHill();
    this.buildTowerBlock();
    this.buildIndustrial();
    this.buildTempleBlock();
    this.buildStreetWalls();
    this.buildSignage();
    this.buildBicycles();
    this.buildShrineRailings();
    this.buildInfill();
    this.buildPocketParks();
    this.buildRiver();
    this.buildRiversideFurniture();
    this.buildEastBank();
    this.buildStreetGreen();
    this.buildStreetLights();
    this.buildTrafficLights();
    this.buildHydrants();
    this.buildWires();
    this.buildRoadEnds();
    this.buildSkyline();
    this.buildGroundRing();
  }

  /** 已占用的水平位置（用于填充建筑避让） */
  private occupied: Array<{ x: number; z: number; r: number }> = [];
  /** 街墙立面记录（挂招牌/空调用）：off = 实测楼体半深（外法向），招牌贴墙不埋不浮 */
  private facades: Array<{ x: number; z: number; rotY: number; fp: number; off: number }> = [];

  private place(key: string, x: number, z: number, o: PlaceOpts = {}): THREE.Group {
    const obj = template(this.assets, key).clone(true) as THREE.Group;
    if (o.tint !== undefined) {
      // tint 需要独立材质
      obj.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh) return;
        const conv = (mat: THREE.Material) => {
          const c = (mat as THREE.MeshToonMaterial).clone();
          c.color.multiply(new THREE.Color(o.tint!));
          return c;
        };
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(conv) : conv(mesh.material);
      });
    }
    if (o.height) fitHeight(obj, o.height);
    else if (o.footprint) fitFootprint(obj, o.footprint);
    obj.rotation.y = o.rotY ?? 0;
    obj.position.set(x, 0, z);
    let gy = o.groundY !== undefined ? o.groundY : groundHeight(x, z);
    const sizeEst = o.footprint ?? o.height ?? 6;
    if (o.groundY === undefined && onHill(x, z) && sizeEst >= 8) {
      // 坡地上的大体量：按楼体半径五点取样取最高处，楼不再被坡沿埋掉
      // （小树/灯等小物件保持点贴地，避免下坡侧悬空）
      const r = Math.max(sizeEst / 2, 1.5);
      gy = Math.max(
        gy,
        groundHeight(x + r, z), groundHeight(x - r, z),
        groundHeight(x, z + r), groundHeight(x, z - r)
      );
    }
    dropToGround(obj, gy);
    if (o.emissiveBoost) boostEmissive(obj, o.emissiveBoost);
    if (o.outline) addOutline(obj, o.outline);
    if (!o.noCollider) {
      const b = bboxOf(obj);
      // 樱花树只用树干粗细的碰撞盒（树冠不挡人/挡相机）
      const shrink = o.colliderShrink ?? (key === 'sakuraTree' ? 0.2 : 0.85);
      const hx = ((b.max.x - b.min.x) / 2) * shrink;
      const hz = ((b.max.z - b.min.z) / 2) * shrink;
      addColliderRot(x, z, Math.max(hx, 0.4), Math.max(hz, 0.4), o.rotY ?? 0);
    }
    makeStatic(obj);
    this.group.add(obj);
    if (o.pad) {
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(o.pad, 0.14, o.pad),
        new THREE.MeshToonMaterial({ color: 0xb9b2a6, gradientMap: getGradientMap() })
      );
      pad.position.set(x, 0.07, z);
      pad.rotation.y = o.rotY ?? 0;
      pad.receiveShadow = true;
      makeStatic(pad);
      this.group.add(pad);
    }
    // 占位按真实包围盒半径（宽楼不再被电线/后续楼穿过）
    const bAll = bboxOf(obj);
    const rAll = Math.max(bAll.max.x - bAll.min.x, bAll.max.z - bAll.min.z) / 2;
    this.occupied.push({ x, z, r: Math.max(rAll, 1) });
    return obj;
  }

  /** 与已放置物件保持间距才摆放（用于自动填充） */
  private isFree(x: number, z: number, r: number, gap = 3): boolean {
    for (const ob of this.occupied) {
      if (Math.hypot(ob.x - x, ob.z - z) < ob.r + r + gap) return false;
    }
    return true;
  }

  private placeIfFree(key: string, x: number, z: number, o: PlaceOpts = {}, gap = 3): THREE.Group | null {
    const r = (o.footprint ?? o.height ?? 10) / 2;
    if (!this.isFree(x, z, r, gap)) return null;
    return this.place(key, x, z, o);
  }

  /** 记录一处街墙立面：实测包围盒沿外法向的半深，供招牌/空调贴墙 */
  private addFacade(obj: THREE.Group, x: number, z: number, rotY: number, fp: number): void {
    const b = bboxOf(obj);
    const alongZ = Math.abs(Math.abs(rotY) - Math.PI / 2) > Math.PI / 4; // rotY 0/π → 法向沿 z
    const off = (alongZ ? b.max.z - b.min.z : b.max.x - b.min.x) / 2;
    this.facades.push({ x, z, rotY, fp, off });
  }

  /** 代码生成的动漫风圆头灌木（替代贴图糊的 shrub 模型） */
  private makeBush(x: number, z: number, scale = 1, groundY = 0.12): void {
    const g = new THREE.Group();
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    const s1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), toon(0x5cb96e));
    s1.scale.set(1, 0.72, 1);
    s1.position.y = 0.55;
    const s2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6, 1), toon(0x4ca85f));
    s2.scale.set(1, 0.8, 1);
    s2.position.set(0.55, 0.7, 0.3);
    const s3 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), toon(0x6cc67d));
    s3.position.set(-0.5, 0.62, -0.25);
    g.add(s1, s2, s3);
    g.position.set(x, groundY, z);
    g.scale.setScalar(scale);
    g.rotation.y = (x * 7.3 + z * 3.1) % (Math.PI * 2); // 伪随机朝向
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    makeStatic(g);
    this.group.add(g);
    this.occupied.push({ x, z, r: 0.9 * scale });
  }

  private makeBushIfFree(x: number, z: number, scale = 1, groundY = 0.12, gap = 2): boolean {
    if (!this.isFree(x, z, 0.9 * scale, gap)) return false;
    this.makeBush(x, z, scale, groundY);
    return true;
  }

  /** 代码生成的动漫风绿树（圆柱干 + 圆头冠，替代贴图糊的树模型） */
  private makeGreenTree(x: number, z: number, height = 4.5, groundY = 0.12): void {
    const g = new THREE.Group();
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    const k = height / 4.5;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * k, 0.18 * k, 1.6 * k, 6), toon(0x8a6a4f));
    trunk.position.y = 0.8 * k;
    const c1 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15 * k, 1), toon(0x57b96b));
    c1.position.y = 2.1 * k; c1.scale.set(1, 0.85, 1);
    const c2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8 * k, 1), toon(0x4aa75e));
    c2.position.set(0.6 * k, 2.6 * k, 0.3 * k);
    const c3 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.65 * k, 1), toon(0x69c77c));
    c3.position.set(-0.55 * k, 2.5 * k, -0.35 * k);
    g.add(trunk, c1, c2, c3);
    g.position.set(x, groundY, z);
    g.rotation.y = (x * 5.7 + z * 2.9) % (Math.PI * 2);
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    makeStatic(g);
    this.group.add(g);
    this.occupied.push({ x, z, r: 1.1 * k });
  }

  private makeGreenTreeIfFree(x: number, z: number, height = 4.5, groundY = 0.12, gap = 2): boolean {
    if (!this.isFree(x, z, 1.1 * (height / 4.5), gap)) return false;
    this.makeGreenTree(x, z, height, groundY);
    return true;
  }

  // ---------- 口袋公园（住宅区草地中央的小广场） ----------
  private buildPocketParks(): void {
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    for (const bz of [-120, -40, 40, 120]) {
      const bx = -120; // 住宅区一列
      // 中央砖石小广场
      const plaza = new THREE.Mesh(new THREE.BoxGeometry(14, 0.14, 14), toon(0xc9c0b0));
      plaza.position.set(bx, 0.1, bz);
      plaza.receiveShadow = true;
      makeStatic(plaza);
      this.group.add(plaza);
      // 四条长椅朝外 + 中央一盏祭典灯
      const benchAt = (dx: number, dz: number, rotY: number) =>
        this.placeIfFree('bench', bx + dx, bz + dz, { footprint: 2.2, rotY, groundY: 0.17 });
      benchAt(0, -5.2, 0); benchAt(0, 5.2, Math.PI); benchAt(-5.2, 0, Math.PI / 2); benchAt(5.2, 0, -Math.PI / 2);
      this.placeLampPost(bx, bz, 1, (bz * Math.PI) / 160);
      // 广场四角花灌木（代码生成的圆头灌木，贴图糊的不P用）
      this.makeBushIfFree(bx - 6.4, bz - 6.4, 1.2, 0.17);
      this.makeBushIfFree(bx + 6.4, bz + 6.4, 1.2, 0.17);
    }
  }

  // ---------- 河与桥（东侧下沉混凝土河道，目黑川风） ----------
  private buildRiver(): void {
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    const R = RIVER_X, H = RIVER_HALF;
    const bedY = -1.5, waterY = -1.0;

    // 河床 + 水面
    const bed = new THREE.Mesh(new THREE.PlaneGeometry((H + 2) * 2, 920), toon(0x8d8a80));
    bed.rotation.x = -Math.PI / 2;
    bed.position.set(R, bedY, 0);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(H * 2 - 1, 920), toon(0x54b2e4));
    water.rotation.x = -Math.PI / 2;
    water.position.set(R, waterY, 0);
    makeStatic(bed); makeStatic(water);
    this.group.add(bed, water);

    // 堤岸墙（两侧，桥口留缺）+ 水面碰撞（缺口比护栏窄，防止从桥端缝隙下水）
    const wallGeos: THREE.BufferGeometry[] = [];
    const wallGaps = BRIDGE_Z.map((z) => [z - BRIDGE_HALF - 1.5, z + BRIDGE_HALF + 1.5] as [number, number]);
    const waterGaps = BRIDGE_Z.map((z) => [z - BRIDGE_HALF + 0.8, z + BRIDGE_HALF - 0.8] as [number, number]);
    const splitSegs = (gaps: Array<[number, number]>): Array<[number, number]> => {
      const out: Array<[number, number]> = [];
      let c = -460;
      for (const [a, b] of gaps) { out.push([c, a]); c = b; }
      out.push([c, 460]);
      return out;
    };
    for (const [a, b] of splitSegs(wallGaps)) {
      const len = b - a;
      if (len < 2) continue;
      const mid = (a + b) / 2;
      for (const wx of [R - H - 1, R + H + 1]) {
        const g = new THREE.BoxGeometry(2, 2.3, len);
        g.translate(wx, bedY + 1.15, mid); // 顶面高出街面 ~0.8
        wallGeos.push(g);
      }
    }
    for (const [a, b] of splitSegs(waterGaps)) {
      const len = b - a;
      if (len < 2) continue;
      addCollider(R, (a + b) / 2, H + 2, len / 2); // 水面区域不可进入
    }
    const walls = new THREE.Mesh(mergeGeometries(wallGeos)!, toon(0xb0a99c));
    walls.castShadow = walls.receiveShadow = true;
    makeStatic(walls);
    this.group.add(walls);

    // 桥：路面延伸（城边 176 → 东岸 233）+ 桥墩 + 护栏 + 桥头灯
    const deckGeos: THREE.BufferGeometry[] = [];
    const lineGeos: THREE.BufferGeometry[] = [];
    for (const bz of BRIDGE_Z) {
      const deck = new THREE.PlaneGeometry(EAST_EDGE - CITY_EDGE, BRIDGE_HALF * 2);
      deck.rotateX(-Math.PI / 2);
      deck.translate((CITY_EDGE + EAST_EDGE) / 2, 0.02, bz);
      deckGeos.push(deck);
      for (let x = CITY_EDGE + 2; x < EAST_EDGE - 2; x += 4) {
        const d = new THREE.PlaneGeometry(2, 0.18);
        d.rotateX(-Math.PI / 2);
        d.translate(x + 1, 0.035, bz);
        lineGeos.push(d);
      }
      // 桥墩立在河里撑桥面
      this.place('bridgePillarWide', R - 3, bz, { height: 1.5, rotY: Math.PI / 2, noCollider: true, groundY: bedY });
      this.place('bridgePillarWide', R + 3, bz, { height: 1.5, rotY: Math.PI / 2, noCollider: true, groundY: bedY });
      // 护栏（桥两侧）+ 碰撞
      for (const side of [-1, 1]) {
        const fz = bz + side * (BRIDGE_HALF - 0.35);
        for (let x = R - H - 1; x <= R + H + 1; x += 2.2) {
          this.place('wallFence', x, fz, { footprint: 2.2, rotY: Math.PI / 2, noCollider: true, groundY: 0.02 });
        }
        addCollider(R, fz, H + 1.6, 0.4);
      }
      // 桥头灯（灯柱挑臂朝桥）
      this.placeLampPost(R - H - 3, bz - BRIDGE_HALF - 1.8, 1, 0);
      this.placeLampPost(R + H + 3, bz + BRIDGE_HALF + 1.8, 2, Math.PI);
    }
    const decks = new THREE.Mesh(mergeGeometries(deckGeos)!, toon(0x3d3f4a));
    decks.receiveShadow = true;
    const dlines = new THREE.Mesh(mergeGeometries(lineGeos)!, new THREE.MeshBasicMaterial({ color: 0xf5f2ea }));
    makeStatic(decks); makeStatic(dlines);
    this.group.add(decks, dlines);

    // 桥头鸟居（京都场景拆出的写实鸟居，桥の入口；穿行门不加碰撞）
    this.place('kyotoTorii', 180, 0, { height: 8, rotY: -Math.PI / 2, outline: 0.03, noCollider: true });

    // 西岸河边步道：砖石带 + 樱花 + 长椅 + 灯
    const walk = new THREE.Mesh(new THREE.BoxGeometry(14, 0.12, 348), toon(0xc9c0b0));
    walk.position.set(185, 0.06, 0);
    walk.receiveShadow = true;
    makeStatic(walk);
    this.group.add(walk);
    let flip = 1;
    for (let z = -168; z <= 168; z += 16) {
      // 粉樱与写实樱混种
      if (z % 48 === 0) this.placeIfFree('kyotoSakura', 189 + flip * 1.5, z, { height: 7.5, outline: 0.02, groundY: 0.06 });
      else this.placeIfFree('sakuraTree', 189 + flip * 1.5, z, { height: 7.5, outline: 0.02, groundY: 0.06 });
      flip = -flip;
    }
    for (let z = -160; z <= 160; z += 40) {
      this.placeIfFree('bench', 180.5, z + 8, { footprint: 2.2, rotY: Math.PI / 2, groundY: 0.06 });
      this.placeLampPost(190.5, z, z % 80 === 0 ? 1 : 2, 0); // 挑臂朝河
    }
  }

  // ---------- 东岸住宅街（安静宜居的河畔居民区） ----------
  private buildEastBank(): void {
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    // 人行道带
    const walk = new THREE.Mesh(new THREE.BoxGeometry(10, 0.12, 300), toon(0xcfc8bd));
    walk.position.set(222, 0.06, 0);
    walk.receiveShadow = true;
    makeStatic(walk);
    this.group.add(walk);

    const houseKeys = ['houseB', 'houseD', 'houseF', 'houseH', 'houseJ', 'houseK'];
    const spots: Array<[number, number]> = [[229, -108], [229, -56], [229, -18], [229, 22], [229, 60], [229, 108]];
    spots.forEach(([x, z], i) => {
      this.placeIfFree(houseKeys[i % houseKeys.length], x, z, { footprint: 9.5, rotY: -Math.PI / 2 });
    });
    // 河畔小神社（北端地标）
    this.placeIfFree('shrineSmall', 228, -140, { footprint: 7, rotY: -Math.PI / 2, outline: 0.02 });
    this.placeIfFree('torii', 219, -140, { height: 6, rotY: -Math.PI / 2, outline: 0.02, noCollider: true });
    // 沿岸樱花 + 电线杆 + 路灯
    for (let z = -150; z <= 150; z += 25) {
      this.placeIfFree('sakuraTree', 218.5, z, { height: 7, outline: 0.02, groundY: 0.06 });
    }
    for (const z of [-120, -40, 40, 120]) {
      this.placeIfFree('telephonePole', 226, z, { height: 8, noCollider: true, groundY: 0.06 });
      this.placeIfFree('streetLight', 218, z + 20, { height: 4.5, rotY: Math.PI / 2, noCollider: true, groundY: 0.06 });
    }
    // 东岸长椅 + 自动贩卖机
    this.placeIfFree('bench', 220, -80, { footprint: 2.2, rotY: Math.PI / 2, groundY: 0.06 });
    this.placeIfFree('bench', 220, 80, { footprint: 2.2, rotY: Math.PI / 2, groundY: 0.06 });
    this.placeIfFree('vendingMachine', 219.5, 2, { height: 2.2, rotY: -Math.PI / 2, outline: 0.015, emissiveBoost: 0.4, groundY: 0.06 });
  }

  // ---------- 街道绿化（行道树 + 绿篱，宜居感） ----------
  private buildStreetGreen(): void {
    let n = 0;
    // 沿每条路的两侧人行道边，路口附近留空
    for (const c of ROADS) {
      for (let d = -164; d <= 164; d += 22) {
        if (ROADS.some((r) => Math.abs(d - r) < 11)) continue; // 路口留空
        for (const side of [-1, 1]) {
          const off = c + side * 6.3;
          // 纵横两个方向各摆一次；灌木/绿树用代码圆头款，樱花树用模型
          if (n % 5 === 4) {
            this.makeBushIfFree(off, d + (n % 2), 1.3);
            this.makeBushIfFree(d + (n % 2), off, 1.3);
          } else if (n % 3 === 0) {
            this.makeGreenTreeIfFree(off, d + (n % 2), 4.5);
            this.makeGreenTreeIfFree(d + (n % 2), off, 4.5);
          } else {
            this.placeIfFree('sakuraTree', off, d + (n % 2), { height: 7, outline: 0.02, groundY: 0.06 });
            this.placeIfFree('sakuraTree', d + (n % 2), off, { height: 7, outline: 0.02, groundY: 0.06 });
          }
          n++;
        }
      }
    }
  }

  // ---------- 路灯（沿路网双侧交替） ----------
  private buildStreetLights(): void {
    let n = 0;
    for (const c of ROADS) {
      for (let d = -150; d <= 150; d += 44) {
        if (ROADS.some((r) => Math.abs(d - r) < 12)) continue; // 路口留空
        const side = (n++ % 2) ? 1 : -1;
        this.placeIfFree('streetLight', c + side * 6.8, d, { height: 4.5, rotY: side > 0 ? -Math.PI / 2 : Math.PI / 2, groundY: 0.06 }, 1.5);
        this.placeIfFree('streetLight', d, c + side * 6.8, { height: 4.5, rotY: side > 0 ? Math.PI : 0, groundY: 0.06 }, 1.5);
      }
    }
  }

  // ---------- 电线（电线杆 + 悬链线缆 + 变压器 + 跨街拉线，日系街景的灵魂） ----------
  private buildWires(): void {
    const wireMat = new THREE.MeshBasicMaterial({ color: 0x3a3f4c }); // 淡灰蓝，远景不刺眼
    const wireGeos: THREE.BufferGeometry[] = [];
    const span = (a: THREE.Vector3, b: THREE.Vector3, sag: number): boolean => {
      // 电线不穿过建筑：沿线采样，撞上任何楼的占位就整段跳过
      for (const t of [0.3, 0.5, 0.7]) {
        const px = a.x + (b.x - a.x) * t, pz = a.z + (b.z - a.z) * t;
        if (!this.isFree(px, pz, 0.3, 1.0)) return false;
      }
      const mid = a.clone().lerp(b, 0.5);
      mid.y -= sag;
      wireGeos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a, mid, b]), 8, 0.016, 4, false));
      return true;
    };
    const OFFSET = 6.0, STEP = 39, TOP = 7.4; // 杆贴路沿（路缘与人行道之间），不穿立面
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    const transformerMat = toon(0x8b9099);
    const polesByRoad = new Map<string, THREE.Vector3[]>(); // 'v|c|side' → tops
    for (const c of ROADS) {
      for (const side of [-1, 1]) {
        for (const orient of ['v', 'h'] as const) {
          const tops: THREE.Vector3[] = [];
          for (let d = -156; d <= 156; d += STEP) {
            if (ROADS.some((r) => Math.abs(d - r) < 14)) continue;
            const x = orient === 'v' ? c + side * OFFSET : d;
            const z = orient === 'v' ? d : c + side * OFFSET;
            if (!this.isFree(x, z, 0.5, 2.5)) continue;
            this.place('telephonePole', x, z, { height: 8, noCollider: true, groundY: 0.06 });
            tops.push(new THREE.Vector3(x, TOP, z));
            // 杆上变压器（每 3 杆一台）
            if (tops.length % 3 === 1) {
              const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.7, 10), transformerMat);
              tr.position.set(x, TOP - 0.9, z);
              makeStatic(tr);
              this.group.add(tr);
            }
          }
          polesByRoad.set(`${orient}|${c}|${side}`, tops);
          for (let i = 0; i + 1 < tops.length; i++) {
            // 主线 + 侧线各一；被楼挡就整段不拉（该档断，但不留悬空中线）
            const off = orient === 'v' ? new THREE.Vector3(0.35 * side, -0.35, 0) : new THREE.Vector3(0, -0.35, 0.35 * side);
            span(tops[i], tops[i + 1], 0.9);
            span(tops[i].clone().add(off), tops[i + 1].clone().add(off), 0.9);
          }
        }
      }
    }
    // 跨街拉线：同一条路两侧杆位相近就连一条（形成电线网）
    for (const c of ROADS) {
      for (const o of ['v', 'h'] as const) {
        const a = polesByRoad.get(`${o}|${c}|-1`) ?? [];
        const b = polesByRoad.get(`${o}|${c}|1`) ?? [];
        for (const ta of a) {
          let best: THREE.Vector3 | null = null;
          let bd = Infinity;
          for (const tb of b) {
            const d = Math.abs((o === 'v' ? ta.z - tb.z : ta.x - tb.x));
            if (d < bd) { bd = d; best = tb; }
          }
          if (best && bd < 6) span(ta, best, 1.0);
        }
      }
    }
    if (wireGeos.length) {
      const wires = new THREE.Mesh(mergeGeometries(wireGeos)!, wireMat);
      makeStatic(wires);
      this.group.add(wires);
    }
  }

  // ---------- 消火栓（路口转角 + 沿街补点） ----------
  private buildHydrants(): void {
    let n = 0;
    for (const cx of [-80, 0, 80, -160, 160]) {
      for (const cz of [-80, 0, 80, -160, 160]) {
        if ((n++ % 2) === 0) {
          this.placeIfFree('fireHydrant', cx + 7.2, cz + 7.2, { height: 0.75, outline: 0.008, groundY: 0.06 }, 1.2);
        } else {
          this.placeIfFree('fireHydrant', cx - 7.2, cz - 7.2, { height: 0.75, outline: 0.008, groundY: 0.06 }, 1.2);
        }
      }
    }
    // 商业街 + 河边步道补几个
    this.placeIfFree('fireHydrant', -28, -84.5, { height: 0.75, outline: 0.008, groundY: 0.06 }, 1.2);
    this.placeIfFree('fireHydrant', 52, -75.5, { height: 0.75, outline: 0.008, groundY: 0.06 }, 1.2);
    this.placeIfFree('fireHydrant', 190, -20, { height: 0.75, outline: 0.008, groundY: 0.06 }, 1.2);
    this.placeIfFree('fireHydrant', 190, 90, { height: 0.75, outline: 0.008, groundY: 0.06 }, 1.2);
  }

  /** 灯柱 + 挑臂挂灯（festivalLamp 不再悬空）：rotY 决定挑臂朝向（沿 +x 旋转） */
  private placeLampPost(x: number, z: number, variant: 1 | 2, rotY: number, armY = 3.3): void {
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 3.4, 6), toon(0x5a4433));
    pole.position.y = 1.7;
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.1, 6), toon(0x5a4433));
    arm.rotation.z = Math.PI / 2;
    arm.position.set(0.45, armY, 0);
    g.add(pole, arm);
    g.position.set(x, 0.06, z);
    g.rotation.y = rotY;
    makeStatic(g);
    this.group.add(g);
    // 灯挂在臂端（arm 沿局部 +x）
    const ax = x + Math.cos(rotY) * 0.9, az = z - Math.sin(rotY) * 0.9;
    this.place(variant === 1 ? 'festivalLamp1' : 'festivalLamp2', ax, az, { height: 2.4, noCollider: true, emissiveBoost: 0.5, groundY: armY - 1.35 });
  }

  // ---------- 路端护栏（路不再修进荒地） ----------
  private buildRoadEnds(): void {
    for (const c of ROADS) {
      for (const e of [-1, 1]) {
        // 南北向路端 (x=c, z=±174) 与东西向路端 (x=±174, z=c)
        this.placeIfFree('barrier', c - 2.2, 174 * e, { footprint: 2.4, rotY: 0, groundY: 0.06 }, 1);
        this.placeIfFree('barrier', c + 2.2, 174 * e, { footprint: 2.4, rotY: 0, groundY: 0.06 }, 1);
        this.placeIfFree('barrier', 174 * e, c - 2.2, { footprint: 2.4, rotY: Math.PI / 2, groundY: 0.06 }, 1);
        this.placeIfFree('barrier', 174 * e, c + 2.2, { footprint: 2.4, rotY: Math.PI / 2, groundY: 0.06 }, 1);
      }
    }
  }

  // ---------- 红绿灯（中心 3×3 路口东北角） ----------
  private buildTrafficLights(): void {
    for (const cx of [-80, 0, 80]) {
      for (const cz of [-80, 0, 80]) {
        this.placeIfFree('trafficLight', cx + 6.4, cz + 6.4, { height: 3.6, rotY: Math.PI, groundY: 0.06 }, 1.5);
      }
    }
  }

  // ---------- 街墙（建筑沿街连排，立面贴人行道边——日系城市的密度感） ----------
  private buildStreetWalls(): void {
    const lowKeys = ['lowA', 'lowB', 'lowC', 'lowD', 'lowE', 'lowF', 'lowG', 'lowH'];
    const shopKeys = ['shopA', 'shopB', 'shopC', 'shopE', 'shopF', 'shopH', 'shopJ', 'shopL'];
    const houseKeys = ['houseA', 'houseB', 'houseC', 'houseE', 'houseF', 'houseG', 'houseH', 'houseI', 'houseJ', 'houseK'];
    const tints: Array<number | undefined> = [undefined, 0xf2dcc8, 0xd4e0f0, 0xe8e4d4, 0xf6d4d4];
    const centers = [-120, -40, 40, 120];
    // 四条边：法向 + 立面朝向
    const edges: Array<[number, number, number]> = [
      [0, -1, Math.PI],      // 北边，面向 -z
      [0, 1, 0],             // 南边，面向 +z
      [-1, 0, Math.PI / 2],  // 西边，面向 -x
      [1, 0, -Math.PI / 2],  // 东边，面向 +x
    ];
    let n = 0;
    for (const bx of centers) {
      for (const bz of centers) {
        if (bx === 120 && (bz === -120 || bz === 120 || bz === 40)) continue; // 神社山/塔/寺院
        const residential = bx === -120;
        const commercial = bz === -120 || (bx <= 0 && bz <= 0); // 商店街一带 + 中心区偏商业
        for (const [nx, nz, rotY] of edges) {
          // 沿边推进：间距 = 面宽 + 缝，转角留 4m；楼体外缘对齐到地块边（不上人行道/路）
          let t = -24 + (n % 3) * 1.7; // 相位错开，避免全城网格感
          while (t <= 24) {
            const w = 9 + ((n * 7) % 5); // 面宽 9~13
            const off = Math.min(27, 31.5 - w / 2);
            const x = bx + (nx === 0 ? t : nx * off);
            const z = bz + (nz === 0 ? t : nz * off);
            const tint = tints[n % tints.length];
            if (residential) {
              // 住宅街：Blender 町屋 + 两种写实日式住宅 + kenney 民宅混排
              let key = 'machiyaC';
              if (n % 4 === 1) key = 'jpHouse';
              else if (n % 4 === 3) key = 'jpHome';
              else if (n % 8 === 7) key = houseKeys[n % houseKeys.length];
              const fp = key === 'jpHouse' ? 12 : key === 'jpHome' ? 10 : 8.5;
              const obj = this.placeIfFree(key, x, z, { footprint: fp, rotY, tint: key === 'machiyaC' || key.startsWith('house') ? tint : undefined });
              if (obj) this.addFacade(obj, x, z, rotY, fp);
            } else if (commercial && n % 3 === 0) {
              // 商店街：Blender 町屋商铺（暖帘看板）为主，穿插 kenney 商铺
              const key = n % 5 === 0 ? shopKeys[n % shopKeys.length] : (n % 2 ? 'machiyaA' : 'machiyaB');
              const obj = this.placeIfFree(key, x, z, { footprint: w, rotY, tint });
              if (obj) this.addFacade(obj, x, z, rotY, w);
            } else {
              const fp = w + 2 + (n % 3);
              const opts: PlaceOpts = { footprint: fp, rotY, tint };
              if (GRASS_BLOCKS.has(bx + ',' + bz)) Object.assign(opts, { pad: fp + 2.5, groundY: 0.14 });
              const obj = this.placeIfFree(lowKeys[n % lowKeys.length], x, z, opts, 1.5);
              if (obj) this.addFacade(obj, x, z, rotY, fp);
            }
            t += w + 2.2;
            n++;
          }
        }
      }
    }
  }

  // ---------- 立面招牌（满墙招牌 + 竖排凸出灯箱 + 海报 + 空调外机） ----------
  private buildSignage(): void {
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    let i = 0;
    for (const f of this.facades) {
      const nx = Math.sin(f.rotY), nz = Math.cos(f.rotY); // 立面外法向
      const off = f.off; // 实测楼体半深：招牌贴墙不埋不浮
      i++;
      const roll = (i * 37) % 100;
      if (roll < 38) {
        // 横排墙面招牌（离墙 0.15m，防 z-fight 频闪）
        const spec = pickSign(i * 3 + 1);
        const w = 1.8 + (i % 3) * 0.8, h = 0.55;
        const m = flatSignMesh(spec, w, h);
        m.position.set(f.x + nx * (off + 0.15), 2.6 + (i % 4) * 0.9, f.z + nz * (off + 0.15));
        m.rotation.y = f.rotY;
        this.group.add(m);
      } else if (roll < 62) {
        // 竖排凸出灯箱（垂直伸出，日式街景灵魂）
        const spec = pickSign(i * 5 + 2);
        const g = projectSignMesh(spec, 0.75, 2.2 + (i % 3) * 0.6, 0.16);
        // 沿墙面挪到楼边，再向外伸出
        const wx = -nz, wz = nx; // 墙面切向
        const side = (i % 2) ? 1 : -1;
        g.position.set(
          f.x + wx * side * (f.fp / 2 - 0.4) + nx * (off + 0.45),
          3.0 + (i % 3) * 0.7,
          f.z + wz * side * (f.fp / 2 - 0.4) + nz * (off + 0.45)
        );
        g.rotation.y = f.rotY;
        this.group.add(g);
      } else if (roll < 72) {
        // AI 海报贴墙（离墙 0.15m，防 z-fight 频闪）
        const keys = ['billboardDrink', 'billboardRamen', 'billboardIdol'];
        const m = new THREE.Mesh(
          new THREE.PlaneGeometry(1.4, 1.0),
          new THREE.MeshBasicMaterial({ map: this.assets.tex(keys[i % 3]) })
        );
        m.position.set(f.x + nx * (off + 0.15), 1.9, f.z + nz * (off + 0.15));
        m.rotation.y = f.rotY;
        this.group.add(m);
      }
      // 空调外机（商业立面约一半有）
      if ((i % 2) === 0) {
        const ac = new THREE.Group();
        const boxm = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.55, 0.3), toon(0xd8dade));
        const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 12), toon(0x9ea2a8));
        fan.rotation.x = Math.PI / 2;
        fan.position.set(-0.18, 0, 0.16);
        ac.add(boxm, fan);
        ac.position.set(f.x + nx * (off + 0.18) + (i % 3 - 1) * 0.8, 2.3 + (i % 3) * 0.8, f.z + nz * (off + 0.18) + (i % 4 - 2) * 0.3);
        ac.rotation.y = f.rotY;
        this.group.add(ac);
      }
    }
  }

  // ---------- 路边自行车（人行道成排，日式生活感） ----------
  private buildBicycles(): void {
    const frameMat = new THREE.MeshToonMaterial({ color: 0x3a6ea8, gradientMap: getGradientMap() });
    const frameMat2 = new THREE.MeshToonMaterial({ color: 0xc8556d, gradientMap: getGradientMap() });
    const metalMat = new THREE.MeshToonMaterial({ color: 0x585d66, gradientMap: getGradientMap() });
    const basketMat = new THREE.MeshToonMaterial({ color: 0x8a6a4f, gradientMap: getGradientMap() });
    let n = 0;
    const makeBike = (x: number, z: number, rotY: number): void => {
      const g = new THREE.Group();
      const mat = (n % 2) ? frameMat : frameMat2;
      for (const dx of [-0.42, 0.42]) {
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 6, 14), metalMat);
        wheel.position.set(dx, 0.3, 0);
        g.add(wheel);
      }
      const bar = (x1: number, y1: number, x2: number, y2: number) => {
        const len = Math.hypot(x2 - x1, y2 - y1);
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 6), mat);
        b.position.set((x1 + x2) / 2, (y1 + y2) / 2, 0);
        b.rotation.z = Math.atan2(y2 - y1, x2 - x1) - Math.PI / 2;
        g.add(b);
      };
      bar(-0.42, 0.3, 0.05, 0.62);   // 后下叉→中管
      bar(0.05, 0.62, 0.42, 0.3);    // 中管→前叉
      bar(-0.42, 0.3, -0.1, 0.85);   // 后叉→座管
      bar(0.42, 0.3, 0.35, 0.9);     // 前叉→把立
      bar(-0.1, 0.85, 0.05, 0.62);   // 座管→中管
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.1), metalMat);
      seat.position.set(-0.12, 0.9, 0);
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.36, 6), metalMat);
      handle.rotation.x = Math.PI / 2;
      handle.position.set(0.35, 0.93, 0);
      const basket = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.2, 0.22), basketMat);
      basket.position.set(0.44, 0.78, 0);
      g.add(seat, handle, basket);
      g.position.set(x, 0.13, z);
      g.rotation.y = rotY + ((n * 13) % 10 - 5) * 0.03;
      g.rotation.z = 0.1; // 脚撑微倾
      g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
      makeStatic(g);
      this.group.add(g);
      n++;
    };
    // 商店街 + 住宅街 + 东岸成排停放
    const rows: Array<[number, number, number, number]> = [ // x,z,朝向,数量
      [-36, -74.5, 0, 3], [24, -85.5, Math.PI, 2], [58, -74.5, 0, 3],
      [-96, -60, Math.PI / 2, 2], [-96, 20, Math.PI / 2, 3], [-96, 100, Math.PI / 2, 2],
      [8, 6.5, 0, 2], [-72, 6.5, 0, 2], [88, -6.5, Math.PI, 2],
      [190, -40, Math.PI / 2, 3], [190, 60, Math.PI / 2, 2], [220, -20, -Math.PI / 2, 2],
    ];
    for (const [x, z, rotY, count] of rows) {
      for (let k = 0; k < count; k++) {
        const bx = x + Math.sin(rotY + Math.PI / 2) * k * 0.75;
        const bz = z + Math.cos(rotY + Math.PI / 2) * k * 0.75;
        if (this.isFree(bx, bz, 0.35, 0.6)) makeBike(bx, bz, rotY);
      }
    }
  }

  // ---------- 神社台阶红栏杆（参考：京都石段の赤い手すり） ----------
  private buildShrineRailings(): void {
    const red = new THREE.MeshToonMaterial({ color: 0xd43a2a, gradientMap: getGradientMap() });
    const geos: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const z = HILL.z + side * 2.1;
      for (let i = 0; i < 14; i++) {
        const x = 84 + i * 2.1;
        const y = groundHeight(x + 1, HILL.z);
        // 立柱
        const post = new THREE.CylinderGeometry(0.045, 0.045, 1.0, 6);
        post.translate(x, y + 0.5, z);
        geos.push(post);
        if (i > 0) {
          // 上下两根扶手（连到上一根柱）
          const x0 = 84 + (i - 1) * 2.1;
          const y0 = groundHeight(x0 + 1, HILL.z);
          for (const h of [0.55, 0.95]) {
            const len = Math.hypot(x - x0, y - y0);
            const rail = new THREE.CylinderGeometry(0.035, 0.035, len, 6);
            rail.rotateZ(Math.PI / 2 - Math.atan2(y - y0, x - x0));
            rail.translate((x + x0) / 2, (y + y0) / 2 + h, z);
            geos.push(rail);
          }
        }
      }
    }
    const rails = new THREE.Mesh(mergeGeometries(geos)!, red);
    rails.castShadow = true;
    makeStatic(rails);
    this.group.add(rails);
  }

  // ---------- 河边家具（矮栏 + 吊灯笼灯 + A 字看板） ----------
  private buildRiversideFurniture(): void {
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    // 沿河矮栏（x=193.4，桥口留缺）
    const fenceGeos: THREE.BufferGeometry[] = [];
    const gaps = BRIDGE_Z.map((z) => [z - BRIDGE_HALF - 1, z + BRIDGE_HALF + 1] as [number, number]);
    let cur = -172;
    const segs: Array<[number, number]> = [];
    for (const [a, b] of gaps) { segs.push([cur, a]); cur = b; }
    segs.push([cur, 172]);
    for (const [a, b] of segs) {
      for (let z = a; z <= b; z += 2.4) {
        const post = new THREE.BoxGeometry(0.1, 0.8, 0.1);
        post.translate(193.4, 0.4, z);
        fenceGeos.push(post);
      }
      const rail = new THREE.BoxGeometry(0.08, 0.08, b - a);
      rail.translate(193.4, 0.72, (a + b) / 2);
      fenceGeos.push(rail);
      const rail2 = new THREE.BoxGeometry(0.06, 0.06, b - a);
      rail2.translate(193.4, 0.42, (a + b) / 2);
      fenceGeos.push(rail2);
    }
    const fence = new THREE.Mesh(mergeGeometries(fenceGeos)!, toon(0xe8e4da));
    fence.castShadow = true;
    makeStatic(fence);
    this.group.add(fence);
    // 吊灯笼路灯（木杆挑臂 + 灯笼，参考河边步道）
    for (let z = -156; z <= 156; z += 39) {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 4.6, 7), toon(0x6a4a34));
      pole.position.y = 2.3;
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 6), toon(0x6a4a34));
      arm.rotation.z = Math.PI / 2;
      arm.position.set(0.65, 4.45, 0);
      g.add(pole, arm);
      g.position.set(186.5, 0.12, z);
      makeStatic(g);
      this.group.add(g);
      this.place('lanternHanging', 187.8, z, { height: 1.6, noCollider: true, emissiveBoost: 0.85 });
    }
    // A 字看板（商店街 + 河边 + 东岸）
    let n = 0;
    const aSign = (x: number, z: number, rotY: number): void => {
      const spec = pickSign(n * 11 + 7);
      const g = new THREE.Group();
      for (const s of [-1, 1]) {
        const m = flatSignMesh(spec, 0.9, 1.1);
        m.position.set(0, 0.55, s * 0.2);
        m.rotation.x = s * -0.22;
        g.add(m);
      }
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 0.06), toon(0x585d66));
      hinge.position.y = 1.08;
      g.add(hinge);
      g.position.set(x, 0.12, z);
      g.rotation.y = rotY + Math.PI / 2;
      makeStatic(g);
      this.group.add(g);
      n++;
    };
    for (const [x, z, r] of [
      [-52, -84, 0], [-6, -76, Math.PI], [44, -84, 0], [96, -76, Math.PI],
      [189, -70, Math.PI / 2], [189, 30, Math.PI / 2], [189, 100, Math.PI / 2],
      [221, -60, -Math.PI / 2], [221, 40, -Math.PI / 2],
    ] as const) {
      if (this.isFree(x, z, 0.5, 0.8)) aSign(x, z, r);
    }
    // 垃圾桶 + 纸箱杂物（商店街角落）
    const binAt = (x: number, z: number, c: number) => {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.7, 10), toon(c));
      b.position.set(x, 0.35 + 0.12, z);
      b.castShadow = true;
      makeStatic(b);
      this.group.add(b);
    };
    binAt(-14, -84.5, 0x4a7ec8); binAt(64, -75.5, 0x5aa05a); binAt(118, -84.5, 0x4a7ec8);
    const boxAt = (x: number, z: number) => {
      const g = new THREE.Group();
      const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.45), toon(0xb08a5a));
      b1.position.y = 0.2;
      const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.35, 0.4), toon(0xa07c50));
      b2.position.set(0.08, 0.58, 0.02);
      g.add(b1, b2);
      g.position.set(x, 0.12, z);
      g.rotation.y = x * 3.3;
      makeStatic(g);
      this.group.add(g);
    };
    boxAt(-46.5, -84.8); boxAt(12.5, -75.2); boxAt(71, -85);
  }

  // ---------- 街区填充（让街区不再空旷） ----------
  private buildInfill(): void {
    const lowKeys = ['lowA', 'lowB', 'lowC', 'lowD', 'lowE', 'lowF', 'lowG', 'lowH'];
    const houseKeys = ['houseA', 'houseB', 'houseC', 'houseE', 'houseF', 'houseG', 'houseH', 'houseI', 'houseJ', 'houseK'];
    const tints: Array<number | undefined> = [undefined, 0xf2dcc8, 0xd4e0f0, 0xe8e4d4];
    const centers = [-120, -40, 40, 120];
    // 每街区 8 个候选位：四角 + 四边中点（板块半宽 32，留出道牙）
    const slots = [[-24, -24], [24, -24], [-24, 24], [24, 24], [-25, 0], [25, 0], [0, -25], [0, 25]] as const;
    let n = 0;
    for (const bx of centers) {
      for (const bz of centers) {
        if (bx === 120 && (bz === -120 || bz === 120 || bz === 40)) continue; // 神社山 / 塔下公园 / 寺院留白
        const residential = bx === -120;
        for (const [sx, sz] of slots) {
          const x = bx + sx, z = bz + sz;
          const rotY = Math.abs(sx) > Math.abs(sz) ? (sx > 0 ? Math.PI / 2 : -Math.PI / 2) : (sz > 0 ? 0 : Math.PI);
          const tint = tints[n % tints.length];
          const onGrass = GRASS_BLOCKS.has(bx + ',' + bz);
          const padOpt = (fp: number): Partial<PlaceOpts> => onGrass ? { pad: fp + 3, groundY: 0.14 } : {};
          if (residential) {
            this.placeIfFree(houseKeys[n % houseKeys.length], x, z, { footprint: 8.5, rotY, tint, ...padOpt(8.5) });
          } else if (n % 3 === 2) {
            this.placeIfFree(n % 2 ? 'littleShop' : 'shopM', x, z, { footprint: 9.5, rotY, tint, ...padOpt(9.5) });
          } else {
            this.placeIfFree(lowKeys[n % lowKeys.length], x, z, { footprint: 11 + (n % 3), rotY, tint, ...padOpt(12) });
          }
          n++;
        }
      }
    }
  }

  /** 代码生成的广告牌：深色立柱 + 发光海报面 */
  private placeBillboard(texKey: string, x: number, z: number, rotY: number): void {
    const g = new THREE.Group();
    const toon = (c: number) => new THREE.MeshToonMaterial({ color: c, gradientMap: getGradientMap() });
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7, 0.5), toon(0x2e2f38));
    pole.position.y = 3.5;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(7.4, 4.4, 0.3), toon(0x23242e));
    frame.position.y = 8;
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(6.8, 3.8),
      new THREE.MeshBasicMaterial({ map: this.assets.tex(texKey) })
    );
    panel.position.set(0, 8, 0.18);
    g.add(pole, frame, panel);
    g.position.set(x, 0.12, z);
    g.rotation.y = rotY;
    addOutline(frame, 0.03);
    addColliderRot(x, z, 3.7, 0.4, rotY);
    makeStatic(g);
    this.group.add(g);
  }

  // ---------- 路网 ----------
  private buildRoads(): void {
    const asphalt = new THREE.MeshToonMaterial({ color: 0x3d3f4a, gradientMap: getGradientMap() });
    const white = new THREE.MeshBasicMaterial({ color: 0xf5f2ea });
    const roadGeos: THREE.BufferGeometry[] = [];
    const lineGeos: THREE.BufferGeometry[] = [];

    const breaks = ROADS.flatMap((c) => [c - ROAD_HALF, c + ROAD_HALF]);
    const segs: Array<[number, number]> = [];
    let cur = -CITY_EDGE;
    for (const b of breaks) { segs.push([cur, b]); cur = b; }
    segs.push([cur, CITY_EDGE]);
    const valid = segs.filter(([a, b]) => b - a > 1);

    const addPlane = (arr: THREE.BufferGeometry[], w: number, l: number, x: number, z: number, rotY: number, y: number) => {
      const p = new THREE.PlaneGeometry(w, l);
      p.rotateX(-Math.PI / 2);
      p.rotateY(rotY);
      p.translate(x, y, z);
      arr.push(p);
    };

    // 路面段 + 路口方块
    for (const c of ROADS) {
      for (const [a, b] of valid) {
        const mid = (a + b) / 2;
        addPlane(roadGeos, 8, b - a, c, mid, 0, 0);        // 纵向路（沿 Z）
        addPlane(roadGeos, 8, b - a, mid, c, Math.PI / 2, 0); // 横向路（沿 X）
      }
      for (const c2 of ROADS) addPlane(roadGeos, 8, 8, c, c2, 0, 0);
    }
    // 车道虚线
    for (const c of ROADS) {
      for (const [a, b] of valid) {
        for (let d = a + 1.5; d < b - 1.5; d += 4) {
          addPlane(lineGeos, 0.18, 2, c, d + 1, 0, 0.02);
          addPlane(lineGeos, 0.18, 2, d + 1, c, Math.PI / 2, 0.02);
        }
      }
    }
    // 斑马线（每个路口 4 个方向）
    for (const cx of ROADS) {
      for (const cz of ROADS) {
        for (const [dx, dz, rot] of [[0, -1, 0], [0, 1, 0], [-1, 0, Math.PI / 2], [1, 0, Math.PI / 2]] as const) {
          for (let i = -2; i <= 2; i++) {
            const off = i * 1.4;
            const px = cx + dx * 6.5 + (rot === 0 ? off : 0);
            const pz = cz + dz * 6.5 + (rot === 0 ? 0 : off);
            addPlane(lineGeos, 0.7, 3.2, px, pz, rot, 0.02);
          }
        }
      }
    }
    const roads = new THREE.Mesh(mergeGeometries(roadGeos)!, asphalt);
    roads.receiveShadow = true;
    const lines = new THREE.Mesh(mergeGeometries(lineGeos)!, white);
    makeStatic(roads); makeStatic(lines);
    this.group.add(roads, lines);
  }

  // ---------- 街区板块（人行道圈 + 内板） ----------
  private buildBlocks(): void {
    const sidewalk = new THREE.MeshToonMaterial({ color: 0xcfc8bd, gradientMap: getGradientMap() });
    const grass = new THREE.MeshToonMaterial({ color: 0x92df84, gradientMap: getGradientMap() });
    const pave = new THREE.MeshToonMaterial({ color: 0xb9b2a6, gradientMap: getGradientMap() });
    const swGeos: THREE.BufferGeometry[] = [];
    const grassGeos: THREE.BufferGeometry[] = [];
    const paveGeos: THREE.BufferGeometry[] = [];
    const centers = [-120, -40, 40, 120];
    const grassBlocks = new Set(['-120,-120', '-120,-40', '-120,40', '-120,120', '120,120', '120,-120', '120,40']);
    for (const bx of centers) {
      for (const bz of centers) {
        // 人行道环（4 条）
        const o = 36, i = 32, h = 0.06;
        const strips: Array<[number, number, number, number]> = [
          [bx, bz - (o + i) / 2, o * 2 + 0, o - i],
          [bx, bz + (o + i) / 2, o * 2, o - i],
          [bx - (o + i) / 2, bz, o - i, i * 2],
          [bx + (o + i) / 2, bz, o - i, i * 2],
        ];
        for (const [cx, cz, w, l] of strips) {
          const g = new THREE.BoxGeometry(w, h, l);
          g.translate(cx, h / 2, cz);
          swGeos.push(g);
        }
        const plate = new THREE.BoxGeometry(i * 2, 0.05, i * 2);
        plate.translate(bx, 0.025, bz);
        (grassBlocks.has(bx + ',' + bz) ? grassGeos : paveGeos).push(plate);
      }
    }
    const sw = new THREE.Mesh(mergeGeometries(swGeos)!, sidewalk);
    const gr = new THREE.Mesh(mergeGeometries(grassGeos)!, grass);
    const pv = new THREE.Mesh(mergeGeometries(paveGeos)!, pave);
    sw.receiveShadow = gr.receiveShadow = pv.receiveShadow = true;
    makeStatic(sw); makeStatic(gr); makeStatic(pv);
    this.group.add(sw, gr, pv);
  }

  // ---------- 外圈草地 + 远景楼影 ----------
  private buildGroundRing(): void {
    const mat = new THREE.MeshToonMaterial({ color: 0x92df84, gradientMap: getGradientMap() });
    // 河道位置开洞：西半 + 东半两块
    const westW = 450 + (RIVER_X - RIVER_HALF - 2);   // -450 .. 193
    const eastW = 450 - (RIVER_X + RIVER_HALF + 2);   // 217 .. 450
    const west = new THREE.Mesh(new THREE.PlaneGeometry(westW, 900), mat);
    west.rotation.x = -Math.PI / 2;
    west.position.set(-450 + westW / 2, -0.05, 0);
    const east = new THREE.Mesh(new THREE.PlaneGeometry(eastW, 900), mat);
    east.rotation.x = -Math.PI / 2;
    east.position.set(RIVER_X + RIVER_HALF + 2 + eastW / 2, -0.05, 0);
    west.receiveShadow = east.receiveShadow = true;
    makeStatic(west); makeStatic(east);
    this.group.add(west, east);
  }

  private buildSkyline(): void {
    const keys = ['lowA', 'lowB', 'lowC', 'lowD', 'lowE', 'lowF', 'lowG', 'lowH'];
    let n = 0;
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 7) {
      const r = 250 + (n % 3) * 28;
      let x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (x > 190) x += 130; // 东侧让开河道/东岸，推远成天边剪影
      this.place(keys[n % keys.length], x, z, {
        height: 26 + (n % 4) * 9,
        rotY: a + Math.PI / 2,
        tint: 0xc2d6f0, // 大气透视淡蓝（深了会像浮空黑盒）
        noCollider: true,
      });
      n++;
    }
  }

  // ---------- 山丘 ----------
  private buildHill(): void {
    const size = HILL.radius * 2 + 6;
    const geo = new THREE.PlaneGeometry(size, size, 30, 30);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + HILL.x;
      const z = pos.getZ(i) + HILL.z;
      pos.setY(i, groundHeight(x, z) + 0.06);
    }
    geo.computeVertexNormals();
    const hill = new THREE.Mesh(geo, new THREE.MeshToonMaterial({ color: 0x92df84, gradientMap: getGradientMap() }));
    hill.position.set(HILL.x, 0, HILL.z);
    hill.receiveShadow = true;
    makeStatic(hill);
    this.group.add(hill);

    // 石阶路（视觉件，可走）
    const stepMat = new THREE.MeshToonMaterial({ color: 0xd8d2c4, gradientMap: getGradientMap() });
    const stepGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 14; i++) {
      const x = 84 + i * 2.1;
      const z = HILL.z;
      const y = groundHeight(x + 1, z);
      const s = new THREE.BoxGeometry(2.3, 0.18, 3.4);
      s.translate(x, y - 0.06, z); // 踏步面 ≈ 行走表面，不绊脚不穿帮
      stepGeos.push(s);
    }
    const steps = new THREE.Mesh(mergeGeometries(stepGeos)!, stepMat);
    steps.receiveShadow = true;
    makeStatic(steps);
    this.group.add(steps);
  }

  // ---------- 商店街 ----------
  private buildShopStreet(): void {
    // 北侧商铺（面南）
    const north = ['shopA', 'shopB', 'shopC', 'shopD', 'shopE', 'shopF', 'shopG', 'shopH'];
    const nx = [-64, -48, -32, -16, 16, 32, 48, 64];
    north.forEach((k, i) => {
      this.place(k, nx[i], -101, { footprint: 13, rotY: 0, outline: 0 });
    });
    // 东侧延伸商铺（面北）—— block (120,-40)
    const east = ['shopI', 'shopJ', 'shopK', 'shopL'];
    const ex = [96, 112, 128, 144];
    east.forEach((k, i) => {
      this.place(k, ex[i], -58, { footprint: 12, rotY: Math.PI });
    });
    this.place('shopM', 100, -26, { footprint: 12, rotY: Math.PI });
    this.place('shopN', 140, -26, { footprint: 12, rotY: Math.PI });
    // 网吧（美咲）
    this.place('littleShop', 148, -64, { footprint: 9, rotY: Math.PI, outline: 0.02 });
    this.place('neonAd1', 153.5, -64, { footprint: 3, rotY: Math.PI, emissiveBoost: 0.9, noCollider: true });

    // 京都场景拆出的写实建筑作端头亮点
    this.placeIfFree('kyotoTeashop', -84, -101, { footprint: 15, rotY: 0, outline: 0.02 });
    this.placeIfFree('kyotoDojo', 84, -101, { footprint: 15, rotY: 0, outline: 0.02 });
    // 街道装饰：灯柱灯笼 + 红灯笼 + 悬挂灯笼 + 霓虹 + 广告牌 + 自贩机 + 公交站 + 寿司车
    let side = -1;
    for (let x = -150; x <= 150; x += 24) {
      const z = side < 0 ? -86.5 : -73.5;
      // 灯柱挑臂朝路（北侧灯路在南，南侧灯路在北）
      this.placeLampPost(x, z, side < 0 ? 1 : 2, side < 0 ? Math.PI / 2 : -Math.PI / 2);
      side = -side;
    }
    for (const x of nx) {
      // 红灯笼吊在檐口（落地会像悬浮红球）
      this.place('redLantern', x - 5, -92.5, { height: 1.6, noCollider: true, emissiveBoost: 0.8, groundY: 2.0 });
    }
    for (const x of [-58, -26, 22, 54]) {
      // 挂灯笼吊在檐下（落地放会像蹲便器）
      this.place('lanternHanging', x, -92.5, { height: 1.8, noCollider: true, emissiveBoost: 0.8, groundY: 2.2 });
    }
    this.place('neonSigns', -42, -90.2, { height: 4, noCollider: true, emissiveBoost: 1.0 });
    this.place('neonAd2', 6, -90.2, { height: 4.5, noCollider: true, emissiveBoost: 1.0 });
    this.place('neonAd1', 104, -52.5, { height: 3.5, rotY: Math.PI, noCollider: true, emissiveBoost: 1.0 });
    this.place('neonRamen', -8, -90.2, { height: 2.4, noCollider: true, emissiveBoost: 0.85 });
    this.placeBillboard('billboardDrink', -100, -95, 0);
    this.placeBillboard('billboardRamen', 30, -95, 0);
    this.placeBillboard('billboardIdol', 110, -73.2, Math.PI);
    this.place('vendingMachine', -20, -86.8, { height: 2.2, outline: 0.015, emissiveBoost: 0.35 });
    this.place('vendingMachine', 60, -73.2, { height: 2.2, rotY: Math.PI, outline: 0.015, emissiveBoost: 0.35 });
    this.place('busStop', -40, -73.4, { height: 3, rotY: Math.PI, outline: 0.015 });
    this.place('busStop', 80, -86.6, { height: 3, outline: 0.015 });
    this.place('jpMailbox', 8, -84.2, { height: 1.15, outline: 0.012 });
    this.place('jpMailbox', -84, 42, { height: 1.15, rotY: Math.PI / 2, outline: 0.012 });
    // 寿司车（Quaternius 模态法线会让反壳描边炸成黑色尖刺，禁止描边，同 townCenter）
    this.place('sushiTruck', -20, -77.2, { footprint: 5, rotY: Math.PI / 2 });
    // 街口樱花树
    for (const [x, z] of [[-74, -86], [-86, -74], [74, -74], [166.5, -86]] as const) {
      this.place('sakuraTree', x, z, { height: 7.5, outline: 0.02, groundY: 0.06 });
    }
  }

  // ---------- 住宅区（x=-120 一列） ----------
  private buildResidential(): void {
    const houseKeys = ['houseA', 'houseB', 'houseC', 'houseD', 'houseE', 'houseF', 'houseG', 'houseH', 'houseI', 'houseJ', 'houseK'];
    const blocks: Array<[number, number]> = [[-120, -120], [-120, -40], [-120, 40], [-120, 120]];
    let h = 0;
    for (const [bx, bz] of blocks) {
      const spots: Array<[number, number, number]> = [
        [bx - 14, bz - 14, Math.PI / 2],
        [bx + 14, bz - 14, -Math.PI / 2],
        [bx - 14, bz + 14, Math.PI / 2],
        [bx + 14, bz + 14, -Math.PI / 2],
      ];
      for (const [x, z, r] of spots) {
        this.place(houseKeys[h % houseKeys.length], x, z, { footprint: 10, rotY: r });
        h++;
      }
      // 行道樱花树 + 电线杆
      this.place('sakuraTree', bx - 30, bz, { height: 7, outline: 0.02, groundY: 0.06 });
      this.place('sakuraTree', bx + 30, bz + 10, { height: 8, outline: 0.02, groundY: 0.06 });
      this.place('sakuraTree', bx, bz + 30, { height: 7.5, outline: 0.02, groundY: 0.06 });
      this.place('telephonePole', bx + 34, bz - 20, { height: 8, noCollider: true, groundY: 0.06 });
    }
    // 隼人家标记房（蓝色调）
    this.place('houseD', -104, 44, { footprint: 11, rotY: Math.PI / 2, tint: 0xaac4ff, outline: 0.02 });
  }

  // ---------- 商业中心 ----------
  private buildCenter(): void {
    this.place('townCenter', -40, -30, { footprint: 26, rotY: Math.PI, outline: 0 }); // Quaternius 模态法线会让反壳描边炸成黑色尖刺，禁止描边
    this.place('skyA', -58, -56, { height: 46, rotY: 0 });
    this.place('skyB', 52, -20, { height: 52, rotY: Math.PI });
    this.place('skyC', -52, 34, { height: 40, rotY: Math.PI / 2 });
    this.place('skyD', -26, 46, { height: 48, rotY: 0 });
    this.place('skyE', 42, 46, { height: 44, rotY: Math.PI });
    // 健三商店（路口角，面西）
    this.place('cornerStore', 14, -62, { footprint: 14, rotY: -Math.PI / 2, outline: 0.02 });
    this.place('vendingMachine', 5.6, -66.5, { height: 2.2, rotY: -Math.PI / 2, outline: 0.015, emissiveBoost: 0.4, groundY: 0.06 });
    this.place('vendingMachine', 5.6, -57.5, { height: 2.2, rotY: -Math.PI / 2, outline: 0.015, emissiveBoost: 0.4, groundY: 0.06 });
    this.place('redLantern', 6.5, -62, { height: 1.6, noCollider: true, emissiveBoost: 0.8, groundY: 3 });
    this.place('littleShop', 20, 14, { footprint: 9, rotY: 0 });
    this.place('littleShop', 60, 14, { footprint: 9, rotY: 0 });
  }

  // ---------- 神社山 ----------
  private buildShrineHill(): void {
    // 鸟居是让人穿行的门，不加碰撞（加了会把参道/桥面堵死）
    this.place('torii', 84.5, -120, { height: 8.5, rotY: -Math.PI / 2, outline: 0.03, noCollider: true });
    this.place('torii', 100, -120, { height: 7.5, rotY: -Math.PI / 2, outline: 0.03, noCollider: true });
    this.place('shrineBig', 128, -120, { footprint: 17, rotY: -Math.PI / 2, outline: 0.03 });
    this.place('shrineSmall', 138, -100, { footprint: 8, rotY: -Math.PI / 2 - 0.5, outline: 0.02 });
    for (let i = 0; i < 4; i++) {
      const x = 88 + i * 6.5;
      this.place('stoneLamp', x, -124.2, { height: 2.3, outline: 0.015 });
      this.place('stoneLamp', x, -115.8, { height: 2.3, outline: 0.015 });
    }
    // 樱花树环绕
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
      if (Math.abs(a - Math.PI) < 0.5) continue; // 西侧留出入口
      const x = HILL.x + Math.cos(a) * 30;
      const z = HILL.z + Math.sin(a) * 30;
      this.place('sakuraTree', x, z, { height: 7 + (a % 1.5), outline: 0.02 });
    }
    // 彩蛋机器人位（由 missions/ped 系统摆模型，这里只留空地）
  }

  // ---------- 东京塔 ----------
  private buildTowerBlock(): void {
    this.place('tokyoTower', 120, 120, { height: 62, outline: 0.05 });
    this.place('bench', 108, 112, { footprint: 2.2, rotY: 0.6 });
    this.place('bench', 132, 112, { footprint: 2.2, rotY: -0.6 });
    this.place('bench', 108, 128, { footprint: 2.2, rotY: Math.PI - 0.6 });
    this.place('bench', 132, 128, { footprint: 2.2, rotY: Math.PI + 0.6 });
    this.placeLampPost(104, 104, 1, -Math.PI / 4);
    this.placeLampPost(136, 136, 2, (3 * Math.PI) / 4);
    this.place('vendingMachine', 104, 108, { height: 2.2, outline: 0.015, emissiveBoost: 0.35 });
    this.place('sakuraTree', 96, 120, { height: 8, outline: 0.02, groundY: 0.06 });
    this.place('sakuraTree', 144, 120, { height: 7.5, outline: 0.02, groundY: 0.06 });
    this.place('sakuraTree', 120, 144, { height: 8.5, outline: 0.02, groundY: 0.06 });
  }

  // ---------- 工业区 ----------
  private buildIndustrial(): void {
    this.place('wideA', -52, 124, { footprint: 20, rotY: Math.PI });
    this.place('wideB', -24, 112, { footprint: 16, rotY: Math.PI });
    this.place('wideB', 30, 122, { footprint: 20, rotY: 0 });
    this.place('lowA', 56, 112, { footprint: 12, rotY: Math.PI });
    this.place('dumpster', -34, 128, { footprint: 2.5 });
    this.place('dumpster', 44, 130, { footprint: 2.5 });
    for (const x of [-60, -20, 20, 60]) {
      this.place('electricPost', x, 152, { height: 9, noCollider: true, groundY: 0.06 });
    }
    this.place('barrier', -8, 150, { footprint: 2.4 });
    this.place('barrier', 8, 150, { footprint: 2.4 });
    this.place('cone', -2, 148, { height: 0.8, noCollider: true });
    this.place('cone', 2, 149, { height: 0.8, noCollider: true });
    this.place('telephonePole', -70, 152, { height: 8, noCollider: true, groundY: 0.06 });
  }

  // ---------- 寺塔街区（120,40） ----------
  private buildTempleBlock(): void {
    this.place('temple', 110, 34, { footprint: 15, rotY: -Math.PI / 2, outline: 0.02 });
    this.place('pagoda', 138, 50, { height: 18, outline: 0.02 });
    this.place('stoneLamp', 96, 28, { height: 2.3, outline: 0.015 });
    this.place('stoneLamp', 96, 40, { height: 2.3, outline: 0.015 });
    this.place('sakuraTree', 100, 56, { height: 8, outline: 0.02, groundY: 0.06 });
    this.place('sakuraTree', 140, 26, { height: 7, outline: 0.02, groundY: 0.06 });
    this.placeLampPost(96, 34, 1, Math.PI / 4);
  }
}
