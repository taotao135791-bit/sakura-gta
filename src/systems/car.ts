import * as THREE from 'three';
import type { Assets } from '../core/assets';
import { toonify, addOutline, bboxOf } from '../core/toon';
import { resolveCircle } from '../world/colliders';
import { surfaceHeight } from '../world/ground';
import { EAST_EDGE } from '../world/city';

export interface CarSpec { len: number; max: number; reverse: number; accel: number; seatY: number }

export const CAR_SPECS: Record<string, CarSpec> = {
  // accel ≈ 家用车 5~6 m/s²（0-100 约 5 秒）；reverse ≈ 16 km/h
  // seatY 按「实测坐姿头顶 = seatY + 1.875（KayKit 短腿大头）」反推：头顶收进车顶下 0.06
  sedan: { len: 4.6, max: 28, reverse: 4.5, accel: 5.4, seatY: -0.43 },  // 车顶 1.5
  hatchbackSports: { len: 4.5, max: 34, reverse: 4.5, accel: 6.0, seatY: -0.6 },
  taxi: { len: 4.5, max: 28, reverse: 4.5, accel: 5.2, seatY: 0.45 },    // 车顶 2.69 含顶灯，厢顶 ≈2.3
  suv: { len: 4.6, max: 28, reverse: 4.5, accel: 5.0, seatY: -0.18 },    // 1.75
  delivery: { len: 4.8, max: 26, reverse: 4.5, accel: 4.4, seatY: 0.45 }, // 2.56 含货厢，驾驶室顶 ≈2.3
  policeCarK: { len: 4.5, max: 30, reverse: 4.5, accel: 5.6, seatY: 0.4 }, // K-car 厢顶 ≈2.2
  ae86: { len: 4.3, max: 34, reverse: 4.5, accel: 6.2, seatY: -0.6 },
  rx7: { len: 4.4, max: 38, reverse: 5, accel: 7.0, seatY: -0.6 },
};

export interface CarControls { throttle: number; steer: number; handbrake: boolean }

export interface CarHitEvents {
  onStaticHit?: (speed: number) => void;
}

const carTemplates = new Map<string, { scale: number }>();

/** 个别模型默认朝向与 kenney(+z) 不同，装车前先转正 */
const MODEL_YAW: Record<string, number> = {
  taxi: -Math.PI / 2, // PUSHILIN 出租车默认面朝 +x
};

/** 街机向侧向加速度上限（m/s²），限制高速过弯的轨道感 */
const LAT_G = 16;

export class Car {
  readonly group = new THREE.Group();
  readonly key: string;
  readonly spec: CarSpec;
  heading: number;
  fs = 0; // 前向速度
  ls = 0; // 侧向速度
  private steerCur = 0; // 平滑后的转向量（键盘 0/1 输入 → 渐进打轮）
  drifting = false;
  byPlayer = false;
  aiTag = ''; // 'traffic' | 'police' | 'rival' | 'parked'
  hp = 0;

  constructor(assets: Assets, key: string, x: number, z: number, heading: number, events: CarHitEvents = {}) {
    this.key = key;
    this.spec = CAR_SPECS[key] ?? CAR_SPECS.sedan;
    this.heading = heading;
    this.events = events;

    const src = assets.model(key);
    let tmpl = carTemplates.get(key);
    const inst = src.clone(true) as THREE.Group;
    if (MODEL_YAW[key]) inst.rotation.y = MODEL_YAW[key]; // 先转正再走缩放/对中
    if (!tmpl) {
      toonify(inst);
      // 模型原长 → 缩放到目标长度（长边视为前后轴）
      const b = bboxOf(inst);
      const rawLen = Math.max(b.max.x - b.min.x, b.max.z - b.min.z);
      const scale = this.spec.len / rawLen;
      tmpl = { scale };
      carTemplates.set(key, tmpl);
      inst.scale.setScalar(scale);
      addOutline(inst, 0.02);
      // 把车底对齐 y=0、中心对齐原点
      const b2 = bboxOf(inst);
      inst.position.x -= (b2.min.x + b2.max.x) / 2;
      inst.position.z -= (b2.min.z + b2.max.z) / 2;
      inst.position.y -= b2.min.y;
      // 保存为模板（此实例即模板，挂载到本车）
      (src.userData as { __carTmpl?: THREE.Group }).__carTmpl = inst;
    }
    const body = ((src.userData as { __carTmpl?: THREE.Group }).__carTmpl ?? inst).clone(true);
    this.group.add(body);
    this.group.position.set(x, surfaceHeight(x, z), z);
    this.group.rotation.y = heading;
    this.castShadow();
  }

  private castShadow(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) { m.castShadow = true; m.receiveShadow = false; }
    });
  }

  get x(): number { return this.group.position.x; }
  get z(): number { return this.group.position.z; }
  get speed(): number { return Math.hypot(this.fs, this.ls); }
  get forwardX(): number { return Math.sin(this.heading); }
  get forwardZ(): number { return Math.cos(this.heading); }
  get speed01(): number { return Math.min(Math.abs(this.fs) / this.spec.max, 1); }

  private events: CarHitEvents;

  /** 街机车物核心 */
  step(dt: number, c: CarControls): { crashed: boolean; impact: number } {
    // 渐进打轮：按下时较快到位，松开稍慢回正，避免瞬间满舵的顿挫感
    const steerRate = c.steer !== 0 && Math.sign(c.steer) !== Math.sign(this.steerCur) ? 7 : (c.steer !== 0 ? 5 : 3.5);
    this.steerCur += (c.steer - this.steerCur) * Math.min(steerRate * dt, 1);
    if (Math.abs(this.steerCur) < 0.01 && c.steer === 0) this.steerCur = 0;
    const maxSteer = 0.5;
    const steerAngle = this.steerCur * maxSteer * (1 / (1 + Math.abs(this.fs) * 0.045));
    // 引擎 / 刹车 / 倒车
    if (c.throttle > 0) {
      this.fs += c.throttle * this.spec.accel * dt;
    } else if (c.throttle < 0) {
      if (this.fs > 0.5) this.fs += c.throttle * this.spec.accel * 1.7 * dt; // 刹车 ≈ 9 m/s²
      else this.fs += c.throttle * this.spec.accel * 0.6 * dt; // 倒车
    } else {
      // 滑行阻力：风阻+滚阻，缓慢减速（之前 0.8 等于松油门就急刹）
      this.fs -= this.fs * Math.min(0.12 * dt, 1);
      this.fs -= Math.sign(this.fs) * Math.min(0.35 * dt, Math.abs(this.fs));
    }
    this.fs = THREE.MathUtils.clamp(this.fs, -this.spec.reverse, this.spec.max);
    if (c.handbrake) this.fs -= this.fs * Math.min(1.2 * dt, 1);

    // 侧向摩擦（手刹时骤降 → 漂移）
    const grip = c.handbrake ? 1.4 : 8;
    this.ls *= Math.exp(-grip * dt);
    // 转向把一部分前向速度转成侧向
    this.ls += steerAngle * this.fs * dt * 2.2;
    // 侧向加速度上限（≈1.6G）：高速满舵不再轨道式过弯
    const yawRate = steerAngle * this.fs * 0.62;
    const maxYaw = LAT_G / Math.max(Math.abs(this.fs), 1);
    this.heading += THREE.MathUtils.clamp(yawRate, -maxYaw, maxYaw) * dt;

    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const px = -fz, pz = fx; // 垂直方向
    let nx = this.x + (fx * this.fs + px * this.ls) * dt;
    let nz = this.z + (fz * this.fs + pz * this.ls) * dt;

    // 城市边界（东至河岸新区）
    nx = THREE.MathUtils.clamp(nx, -174, EAST_EDGE);
    nz = THREE.MathUtils.clamp(nz, -174, 174);

    const before = this.speed;
    // 前后双圆碰撞（单圆半径会让车头/尾穿墙）
    const off = this.spec.len * 0.3;
    let hit = false;
    for (const s of [1, -1]) {
      const cxp = nx + fx * off * s;
      const czp = nz + fz * off * s;
      const res = resolveCircle(cxp, czp, 1.05);
      if (res.hit) {
        hit = true;
        nx += res.x - cxp;
        nz += res.z - czp;
      }
    }
    let crashed = false;
    if (hit) {
      crashed = before > 4;
      this.fs *= 0.5;
      this.ls *= 0.5;
      if (crashed) this.events.onStaticHit?.(before);
    }
    this.group.position.set(nx, surfaceHeight(nx, nz), nz);

    this.drifting = c.handbrake && Math.abs(this.fs) > 8 && Math.abs(this.steerCur) > 0.3;

    // 车身姿态：坡度俯仰 + 转向倾斜 + 加减速俯仰
    const body = this.group.children[0];
    if (body) {
      const gAhead = surfaceHeight(this.x + fx * 1.7, this.z + fz * 1.7);
      const gBack = surfaceHeight(this.x - fx * 1.7, this.z - fz * 1.7);
      const slopePitch = Math.atan2(gBack - gAhead, 3.4);
      body.rotation.z = THREE.MathUtils.lerp(body.rotation.z, -this.steerCur * this.speed01 * 0.09, Math.min(dt * 8, 1));
      body.rotation.x = THREE.MathUtils.lerp(
        body.rotation.x,
        slopePitch + THREE.MathUtils.clamp(c.throttle, -1, 1) * 0.02,
        Math.min(dt * 6, 1)
      );
    }
    this.group.rotation.y = this.heading;
    return { crashed, impact: before };
  }

  /** 车尾烟尘喷口（世界坐标） */
  rearPositions(out: [THREE.Vector3, THREE.Vector3]): void {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const px = -fz, pz = fx;
    const y = this.group.position.y + 0.25;
    out[0].set(this.x - fx * 1.6 + px * 0.7, y, this.z - fz * 1.6 + pz * 0.7);
    out[1].set(this.x - fx * 1.6 - px * 0.7, y, this.z - fz * 1.6 - pz * 0.7);
  }

  /** 驾驶座世界坐标（右侧驾驶） */
  seatWorld(out: THREE.Vector3): void {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const px = -fz, pz = fx;
    out.set(this.x + px * 0.42 + fx * 0.1, this.group.position.y + this.spec.seatY, this.z + pz * 0.42 + fz * 0.1);
  }

  teleport(x: number, z: number, heading: number): void {
    this.heading = heading;
    this.fs = 0; this.ls = 0; this.steerCur = 0;
    this.group.position.set(x, surfaceHeight(x, z), z);
    this.group.rotation.y = heading;
  }
}
