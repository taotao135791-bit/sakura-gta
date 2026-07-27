import * as THREE from 'three';
import type { Assets } from '../core/assets';
import type { Input } from './input';
import type { AudioSys } from './audio';
import type { Car } from './car';
import { makeHero, heroDef, type Character } from './characters';
import { resolveCircle } from '../world/colliders';
import { surfaceHeight } from '../world/ground';
import { EAST_EDGE } from '../world/city';

const WALK = 1.5; // 常人步行 ~1.4 m/s
const RUN = 6;

export class Player {
  readonly char: Character;
  mode: 'foot' | 'drive' = 'foot';
  x: number;
  z: number;
  heading: number;
  currentCar: Car | null = null;
  locked = false; // 对话/过场锁定操作
  private speed = 0;
  private vy = 0;
  private airborne = false;
  private knockT = 0; // 被车撞倒的硬直时间
  private kx = 0;
  private kz = 0;
  private stepTimer = 0;
  private stepFlip = false;
  private camYawSeen = 0;

  constructor(assets: Assets, scene: THREE.Scene, x: number, z: number, heading = 0, charKey = 'rogueHooded') {
    this.char = makeHero(assets, charKey, { height: 1.7, outline: heroDef(charKey).outline ?? 0.022 });
    this.x = x; this.z = z; this.heading = heading;
    this.char.group.position.set(x, surfaceHeight(x, z), z);
    this.char.group.rotation.y = heading;
    this.char.anims.play('Idle');
    scene.add(this.char.group);
  }

  get pos(): THREE.Vector3 {
    return this.char.group.position;
  }

  get moveSpeed(): number {
    return this.currentCar ? this.currentCar.speed : this.speed;
  }

  teleport(x: number, z: number, heading: number): void {
    this.x = x; this.z = z; this.heading = heading;
    this.speed = 0; this.vy = 0; this.airborne = false; this.knockT = 0;
    this.char.group.position.set(x, surfaceHeight(x, z), z);
    this.char.group.rotation.y = heading;
  }

  /** 被行驶中的车撞到：击退 + 倒地硬直 1.6s */
  hitByCar(dx: number, dz: number): void {
    if (this.mode !== 'foot' || this.knockT > 0) return;
    this.knockT = 1.6;
    const l = Math.hypot(dx, dz) || 1;
    this.kx = dx / l; this.kz = dz / l;
    this.speed = 0;
    this.char.anims.play('Death_A', 0.08, { once: true });
  }

  enterCar(car: Car): void {
    this.mode = 'drive';
    this.currentCar = car;
    car.byPlayer = true;
    this.char.anims.play('Sit_Chair_Idle', 0.12);
  }

  /** 下车：人放回驾驶座侧（右侧），返回是否成功（速度需 <5） */
  exitCar(): boolean {
    const car = this.currentCar;
    if (!car || car.speed > 5) return false;
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const px = -fz, pz = fx;
    let nx = car.x + px * 1.9;
    let nz = car.z + pz * 1.9;
    const res = resolveCircle(nx, nz, 0.4);
    nx = res.x; nz = res.z;
    this.mode = 'foot';
    this.currentCar = null;
    car.byPlayer = false;
    car.fs = 0; // 拉手刹下车，空车不再滑行
    car.ls = 0;
    this.teleport(nx, nz, car.heading);
    this.char.anims.play('Idle', 0.15);
    return true;
  }

  update(dt: number, camYaw: number, input: Input, cars: Car[], audio: AudioSys): void {
    const g = this.char.group;
    if (this.mode === 'drive') {
      // 坐在驾驶座
      const car = this.currentCar;
      if (car) {
        const seat = new THREE.Vector3();
        car.seatWorld(seat);
        g.position.copy(seat);
        g.rotation.y = car.heading;
        this.x = car.x; this.z = car.z; this.heading = car.heading;
      }
      this.char.anims.update(dt);
      return;
    }

    // ---- 步行 ----
    // 被车撞倒：击退滑行 + 硬直，结束后起身
    if (this.knockT > 0) {
      this.knockT -= dt;
      const fly = this.knockT > 1.0 ? 5 : 0; // 前 0.6 秒被撞飞
      if (fly > 0) {
        let nx = this.x + this.kx * fly * dt;
        let nz = this.z + this.kz * fly * dt;
        const res = resolveCircle(nx, nz, 0.4);
        nx = res.x; nz = res.z;
        this.x = THREE.MathUtils.clamp(nx, -174, EAST_EDGE);
        this.z = THREE.MathUtils.clamp(nz, -174, 174);
      }
      if (this.knockT <= 0) this.char.anims.play('Lie_StandUp', 0.15, { once: true });
      g.position.set(this.x, surfaceHeight(this.x, this.z), this.z);
      this.char.anims.update(dt);
      return;
    }

    let mx = 0, mz = 0;
    if (!this.locked) {
      const ax = input.axes();
      if (ax.x !== 0 || ax.y !== 0) {
        const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
        // 相机右向 = dir × up = (-fz, 0, fx)
        mx = fx * ax.y - fz * ax.x;
        mz = fz * ax.y + fx * ax.x;
        const l = Math.hypot(mx, mz);
        if (l > 1e-4) { mx /= l; mz /= l; }
      }
    }
    const wantSpeed = (mx !== 0 || mz !== 0) ? (input.isDown('ShiftLeft') || input.isDown('ShiftRight') ? RUN : WALK) : 0;
    this.speed += (wantSpeed - this.speed) * Math.min(dt * 10, 1);

    if (mx !== 0 || mz !== 0) {
      const wantHeading = Math.atan2(mx, mz);
      let dh = wantHeading - this.heading;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      this.heading += dh * Math.min(dt * 12, 1);
    }

    let nx = this.x + Math.sin(this.heading) * this.speed * dt;
    let nz = this.z + Math.cos(this.heading) * this.speed * dt;
    nx = THREE.MathUtils.clamp(nx, -174, EAST_EDGE);
    nz = THREE.MathUtils.clamp(nz, -174, 174);
    const res = resolveCircle(nx, nz, 0.4);
    nx = res.x; nz = res.z;
    // 与车辆（除本车）推挤：半径按车长（大模型车不再被穿模）
    for (const c of cars) {
      const dx = nx - c.x, dz = nz - c.z;
      const d2 = dx * dx + dz * dz;
      const min = Math.max(1.5, c.spec.len * 0.38);
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        nx = c.x + (dx / d) * min;
        nz = c.z + (dz / d) * min;
      }
    }
    this.x = nx; this.z = nz;

    // 跳跃
    const gy = surfaceHeight(this.x, this.z);
    let y = g.position.y;
    if (!this.locked && input.wasPressed('Space') && !this.airborne) {
      this.airborne = true;
      this.vy = 4.6;
      this.char.anims.play('Jump_Full_Short', 0.08, { once: true });
    }
    if (this.airborne) {
      this.vy -= 12 * dt;
      y += this.vy * dt;
      if (y <= gy) { y = gy; this.airborne = false; this.vy = 0; }
    } else {
      y += (gy - y) * Math.min(dt * 14, 1);
    }

    g.position.set(this.x, y, this.z);
    g.rotation.y = this.heading;

    // 动画
    if (!this.airborne) {
      if (this.speed > 4) this.char.anims.play('Running_A');
      else if (this.speed > 0.25) this.char.anims.play('Walking_A');
      else this.char.anims.play('Idle');
    }
    this.char.anims.update(dt);

    // 脚步声
    if (this.speed > 0.5 && !this.airborne) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.stepTimer = this.speed > 4 ? 0.3 : 0.48;
        this.stepFlip = !this.stepFlip;
        audio.play(this.stepFlip ? 'footstep1' : 'footstep2', 0.35);
      }
    }
  }

  /** 相机跟随用的朝向：移动时跟随人物，停车时缓随车身 */
  followHeading(): number {
    return this.heading;
  }

  noteCamYaw(yaw: number): void {
    this.camYawSeen = yaw;
  }
  get camYaw(): number {
    return this.camYawSeen;
  }
}
