import * as THREE from 'three';
import type { Assets } from '../core/assets';
import { Car } from './car';
import { makeCharacter, type Character } from './characters';
import { ROADS } from '../world/city';
import { surfaceHeight } from '../world/ground';
import { rayHitsBox } from '../world/colliders';

const LANE = 2; // 左侧通行
const NODE_MIN = ROADS[0];
const NODE_MAX = ROADS[ROADS.length - 1];

interface TrafficState {
  car: Car;
  driver: Character | null; // 驾驶座上的司机（不再是幽灵车）
  axis: 'v' | 'h';
  road: number;
  dir: 1 | -1;
  coord: number;
  speed: number;
  cruise: number;
  turning: null | {
    p0: THREE.Vector2; pc: THREE.Vector2; p1: THREE.Vector2;
    t: number; len: number;
  };
}

/** M3 目标车：外环矩形逃跑路线（可预测），速度 14 m/s（≈50 km/h 市区逃窜） */
export const RIVAL_ROUTE: Array<[number, number]> = [
  [-158, -78], [-158, 158], [158, 158], [158, -78],
];
export const RIVAL_SPEED = 14;

/** 交通车司机用的 KayKit 角色（轮换 + 换色相） */
const DRIVER_KEYS = ['knight', 'barbarian', 'mage', 'sophia', 'rogue'];

export class RivalState {
  routeIndex = 0;
  stopped = false;   // 3 次撞停后永久瘫痪
  hitCooldown = 0;
  stopT = 0;         // 每次被撞后停下 4 秒（打双闪/冒烟）
}

export class CarSystem {
  readonly cars: Car[] = [];
  private traffic: TrafficState[] = [];
  rival: Car | null = null;
  rivalState = new RivalState();
  private rivalDriver: Character | null = null;
  /** AI 车撞到玩家（onFoot）回调 */
  onCarHitPlayer: ((dx: number, dz: number) => void) | null = null;
  private hazardL: THREE.Mesh | null = null;
  private hazardR: THREE.Mesh | null = null;
  private hazardT = 0;

  constructor(private assets: Assets, private scene: THREE.Scene) {}

  addCar(key: string, x: number, z: number, heading: number, tag: string, onHit?: (speed: number) => void): Car {
    const car = new Car(this.assets, key, x, z, heading, {
      onStaticHit: (s) => onHit?.(s),
    });
    car.aiTag = tag;
    this.scene.add(car.group);
    this.cars.push(car);
    return car;
  }

  removeCar(car: Car): void {
    const i = this.cars.indexOf(car);
    if (i >= 0) this.cars.splice(i, 1);
    this.scene.remove(car.group);
    const ti = this.traffic.findIndex((t) => t.car === car);
    if (ti >= 0) {
      const d = this.traffic[ti].driver;
      if (d) this.scene.remove(d.group);
      this.traffic.splice(ti, 1);
    }
    if (this.rival === car) this.rival = null;
  }

  /** 街边停靠车（可抢） */
  spawnParked(specs: Array<{ key: string; x: number; z: number; rotY: number }>): void {
    for (const s of specs) this.addCar(s.key, s.x, s.z, s.rotY, 'parked');
  }

  /** 交通巡游车 */
  spawnTraffic(count: number, avoidX: number, avoidZ: number): void {
    const keys = ['sedan', 'taxi', 'suv', 'delivery', 'hatchbackSports'];
    let guard = 0;
    while (this.traffic.length < count && guard++ < 200) {
      const axis: 'v' | 'h' = Math.random() < 0.5 ? 'v' : 'h';
      const road = ROADS[Math.floor(Math.random() * ROADS.length)];
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const coord = NODE_MIN + Math.random() * (NODE_MAX - NODE_MIN);
      const x = axis === 'v' ? road + LANE * dir : coord;
      const z = axis === 'v' ? coord : road - LANE * dir;
      if (Math.hypot(x - avoidX, z - avoidZ) < 30) continue;
      const heading = axis === 'v' ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
      const car = this.addCar(keys[this.traffic.length % keys.length], x, z, heading, 'traffic');
      // 司机：KayKit 角色换色相，坐进驾驶座
      const dkey = DRIVER_KEYS[this.traffic.length % DRIVER_KEYS.length];
      const driver = makeCharacter(this.assets, dkey, { height: 1.7, hue: (this.traffic.length % 5) * 0.04 - 0.08, outline: 0.02 });
      driver.anims.play('Sit_Chair_Idle');
      this.scene.add(driver.group);
      this.traffic.push({
        car, driver, axis, road, dir, coord,
        speed: 0,
        cruise: 8 + Math.random() * 3,
        turning: null,
      });
    }
  }

  spawnRival(x: number, z: number, heading: number): Car {
    this.rivalState = new RivalState();
    this.rival = this.addCar('rx7', x, z, heading, 'rival'); // M3 对手开 Veilside RX-7
    this.rival.hp = 3;
    // 对手司机（不再是幽灵车）
    this.rivalDriver = makeCharacter(this.assets, 'barbarian', { height: 1.75, tint: 0x666a75, outline: 0.02 });
    this.rivalDriver.anims.play('Sit_Chair_Idle');
    this.scene.add(this.rivalDriver.group);
    // 双闪灯（被撞停顿时交替闪烁）
    const mk = (sx: number) => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.28, 0.12),
        new THREE.MeshBasicMaterial({ color: 0xffa726 })
      );
      m.position.set(sx * 0.72, 0.85, -1.55);
      m.visible = false;
      this.rival!.group.add(m);
      return m;
    };
    this.hazardL = mk(-1);
    this.hazardR = mk(1);
    this.hazardT = 0;
    return this.rival;
  }

  clearRival(): void {
    if (this.rival) this.removeCar(this.rival);
    if (this.rivalDriver) { this.scene.remove(this.rivalDriver.group); this.rivalDriver = null; }
    this.rivalState = new RivalState();
  }

  /** 玩家可上的最近车（默认 2.5m 内、速度慢、非警车/目标车、有视线） */
  nearestEnterable(x: number, z: number, radius = 2.5): Car | null {
    let best: Car | null = null;
    let bd = radius;
    for (const c of this.cars) {
      if (c.byPlayer) continue;
      if (c.aiTag === 'police') continue;
      if (c.speed > 3) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d >= bd) continue;
      // 隔墙不上车
      if (rayHitsBox(x, z, (c.x - x) / d, (c.z - z) / d, d - 0.6)) continue;
      bd = d; best = c;
    }
    return best;
  }

  /** 交通 AI + 目标车（ kinematic ）。px/pz/onFoot 用于撞倒步行玩家 */
  update(dt: number, obstacles: Array<{ x: number; z: number }>, px = 0, pz = 0, onFoot = false): void {
    for (const t of this.traffic) this.updateTrafficCar(t, dt, obstacles);
    this.updateRival(dt);
    // AI 车撞倒步行玩家（此前只是无害推挤）
    if (onFoot && this.onCarHitPlayer) {
      for (const t of this.traffic) {
        if (t.speed < 4) continue;
        const dx = px - t.car.x, dz = pz - t.car.z;
        if (dx * dx + dz * dz < 1.6 * 1.6) {
          this.onCarHitPlayer(dx, dz);
          break;
        }
      }
      const r = this.rival;
      if (r && !r.byPlayer && !this.rivalState.stopped) {
        const dx = px - r.x, dz = pz - r.z;
        if (dx * dx + dz * dz < 1.8 * 1.8) this.onCarHitPlayer(dx, dz);
      }
    }
  }

  /** 司机跟随驾驶座 */
  private updateDriver(t: TrafficState, dt: number): void {
    if (!t.driver) return;
    const seat = new THREE.Vector3();
    t.car.seatWorld(seat);
    t.driver.group.position.copy(seat);
    t.driver.group.rotation.y = t.car.heading;
    t.driver.anims.update(dt);
  }

  private updateTrafficCar(t: TrafficState, dt: number, obstacles: Array<{ x: number; z: number }>): void {
    const car = t.car;
    if (car.byPlayer) {
      // 玩家抢车：司机已被「逃逸行人」顶替，移除座位上的司机
      if (t.driver) { this.scene.remove(t.driver.group); t.driver = null; }
      this.traffic.splice(this.traffic.indexOf(t), 1);
      return;
    }

    // 前方障碍（玩家/行人/其它车）→ 刹车；按车道横向偏移判断，路侧停车/人行道不误刹
    let blocked = false;
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const blockedBy = (ox: number, oz: number, latMax: number): boolean => {
      const rx = ox - car.x, rz = oz - car.z;
      const fwd = rx * fx + rz * fz;
      const lat = Math.abs(rx * -fz + rz * fx);
      return fwd > -1 && fwd < 6.5 && lat < latMax;
    };
    for (const o of obstacles) {
      if (blockedBy(o.x, o.z, 1.7)) { blocked = true; break; }
    }
    if (!blocked) {
      for (const c of this.cars) {
        if (c === car) continue;
        if (blockedBy(c.x, c.z, 1.8)) { blocked = true; break; }
      }
    }
    const want = blocked ? 0 : t.cruise;
    t.speed += (want - t.speed) * Math.min(dt * (blocked ? 8 : 2.5), 1);

    if (t.turning) {
      const tn = t.turning;
      tn.t = Math.min(tn.t + (t.speed * dt) / tn.len, 1);
      const u = tn.t;
      const iu = 1 - u;
      const x = iu * iu * tn.p0.x + 2 * iu * u * tn.pc.x + u * u * tn.p1.x;
      const z = iu * iu * tn.p0.y + 2 * iu * u * tn.pc.y + u * u * tn.p1.y;
      const tx = 2 * iu * (tn.pc.x - tn.p0.x) + 2 * u * (tn.p1.x - tn.pc.x);
      const tz = 2 * iu * (tn.pc.y - tn.p0.y) + 2 * u * (tn.p1.y - tn.pc.y);
      car.group.position.set(x, surfaceHeight(x, z), z);
      if (Math.abs(tx) + Math.abs(tz) > 1e-4) {
        car.heading = Math.atan2(tx, tz);
        car.group.rotation.y = car.heading;
      }
      if (tn.t >= 1) {
        // 进入新车道
        t.turning = null;
        t.coord = t.axis === 'v' ? car.z : car.x;
      }
      this.updateDriver(t, dt);
      return;
    }

    // 直线巡航
    t.coord += t.dir * t.speed * dt;
    const x = t.axis === 'v' ? t.road + LANE * t.dir : t.coord;
    const z = t.axis === 'v' ? t.coord : t.road - LANE * t.dir;
    car.group.position.set(x, surfaceHeight(x, z), z);
    car.heading = t.axis === 'v' ? (t.dir > 0 ? 0 : Math.PI) : (t.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    car.group.rotation.y = car.heading;
    this.updateDriver(t, dt);

    // 到达路口：决定直行/转弯
    const nextNode = t.dir > 0
      ? ROADS.find((r) => r > t.coord + 0.01)
      : [...ROADS].reverse().find((r) => r < t.coord - 0.01);
    const atNode = nextNode !== undefined && Math.abs(t.coord - nextNode) < 1.2;
    if (atNode || (t.dir > 0 && t.coord > NODE_MAX) || (t.dir < 0 && t.coord < NODE_MIN)) {
      const node = nextNode !== undefined && atNode
        ? nextNode
        : (t.dir > 0 ? NODE_MAX : NODE_MIN);
      this.chooseTurn(t, node);
    }
  }

  private chooseTurn(t: TrafficState, node: number): void {
    const mustTurn = (t.dir > 0 && node >= NODE_MAX) || (t.dir < 0 && node <= NODE_MIN);
    const goStraight = !mustTurn && Math.random() < 0.55;
    // 当前位置（路口内）
    const ix = t.axis === 'v' ? t.road : node;
    const iz = t.axis === 'v' ? node : t.road;
    let nAxis: 'v' | 'h' = t.axis;
    let nRoad = t.road;
    let nDir: 1 | -1 = t.dir;
    if (!goStraight) {
      nAxis = t.axis === 'v' ? 'h' : 'v';
      // 可选横路 = 当前 node（沿新轴的 road 是 node 本身）
      nRoad = node;
      nDir = Math.random() < 0.5 ? 1 : -1;
    }
    // 入口点（旧车道，路口前 4m）
    const p0 = new THREE.Vector2(
      t.axis === 'v' ? t.road + LANE * t.dir : node - t.dir * 4,
      t.axis === 'v' ? node - t.dir * 4 : t.road - LANE * t.dir
    );
    // 出口点（新车道，过路口 4m）
    const p1 = new THREE.Vector2(
      nAxis === 'v' ? nRoad + LANE * nDir : ix + nDir * 4,
      nAxis === 'v' ? iz + nDir * 4 : nRoad - LANE * nDir
    );
    const pc = new THREE.Vector2(ix, iz);
    t.axis = nAxis; t.road = nRoad; t.dir = nDir;
    t.turning = { p0, pc, p1, t: 0, len: Math.max(p0.distanceTo(p1) * 0.85, 4) };
    t.coord = nAxis === 'v' ? iz : ix;
  }

  private updateRival(dt: number): void {
    const r = this.rival;
    if (!r || r.byPlayer) return;
    const st = this.rivalState;
    st.hitCooldown = Math.max(0, st.hitCooldown - dt);
    // 双闪：被撞停顿期间或永久瘫痪时交替闪烁
    if (st.stopT > 0 || st.stopped) {
      this.hazardT += dt;
      const phase = Math.floor(this.hazardT * 2.5) % 2 === 0;
      if (this.hazardL) this.hazardL.visible = phase;
      if (this.hazardR) this.hazardR.visible = !phase;
    } else {
      if (this.hazardL) this.hazardL.visible = false;
      if (this.hazardR) this.hazardR.visible = false;
    }
    if (st.stopped || r.hp <= 0) { st.stopped = true; r.fs = 0; return; }
    // 被撞后停下 4 秒
    if (st.stopT > 0) {
      st.stopT -= dt;
      r.fs = 0;
      return;
    }
    const route = RIVAL_ROUTE;
    const [tx, tz] = route[st.routeIndex];
    const dx = tx - r.x, dz = tz - r.z;
    const d = Math.hypot(dx, dz);
    if (d < 4) { st.routeIndex = (st.routeIndex + 1) % route.length; return; }
    const want = Math.atan2(dx, dz);
    let dh = want - r.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    r.heading += THREE.MathUtils.clamp(dh, -2.4 * dt, 2.4 * dt);
    const sp = RIVAL_SPEED;
    const nx = r.x + Math.sin(r.heading) * sp * dt;
    const nz = r.z + Math.cos(r.heading) * sp * dt;
    r.group.position.set(nx, surfaceHeight(nx, nz), nz);
    r.group.rotation.y = r.heading;
    r.fs = sp;
    // 司机跟座
    if (this.rivalDriver) {
      const seat = new THREE.Vector3();
      r.seatWorld(seat);
      this.rivalDriver.group.position.copy(seat);
      this.rivalDriver.group.rotation.y = r.heading;
      this.rivalDriver.anims.update(dt);
    }
  }
}
