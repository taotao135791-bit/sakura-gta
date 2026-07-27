import * as THREE from 'three';
import type { Assets } from '../core/assets';
import { Car } from './car';
import type { CarSystem } from './traffic';
import { makeCharacter, type Character } from './characters';
import { ROADS } from '../world/city';

interface Cop {
  car: Car;
  driver: Character;
  stuckT: number;
  reversing: number; // 剩余倒车脱困时间
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** 通缉系统：0~3★，警车追击、消星、被捕 */
export class Police {
  stars = 0;
  private cops: Cop[] = [];
  private lastCrimeAt = -9999;
  private bustedT = 0;
  private carSys: CarSystem;

  constructor(private assets: Assets, private scene: THREE.Scene, carSys: CarSystem) {
    this.carSys = carSys;
  }

  addCrime(n: number, now: number, px: number, pz: number): void {
    const before = this.stars;
    this.stars = Math.min(3, this.stars + n);
    this.lastCrimeAt = now;
    if (this.stars > before) this.ensureCops(px, pz);
  }

  setStars(n: number, now: number, px: number, pz: number): void {
    this.stars = n;
    this.lastCrimeAt = now;
    if (n > 0) this.ensureCops(px, pz);
    else this.clearCops();
  }

  get copCount(): number {
    return this.cops.length;
  }

  /** 最近警车距离（无警车返回 Infinity） */
  nearestCopDist(px: number, pz: number): number {
    let d = Infinity;
    for (const c of this.cops) d = Math.min(d, Math.hypot(c.car.x - px, c.car.z - pz));
    return d;
  }

  copPositions(): Array<{ x: number; z: number }> {
    return this.cops.map((c) => ({ x: c.car.x, z: c.car.z }));
  }

  /** 距犯案时间（HUD 闪烁用） */
  timeSinceCrime(now: number): number {
    return now - this.lastCrimeAt;
  }

  private ensureCops(px: number, pz: number): void {
    const want = this.stars;
    while (this.cops.length < want) {
      let bx = ROADS[0], bz = ROADS[0];
      if (px > 190) {
        // 玩家在东岸：路口网格过不去河，直接刷在东岸
        bx = 224;
        bz = THREE.MathUtils.clamp(pz + 30, -150, 150);
      } else {
        // 最近路口（30~70m 之间）
        let bestScore = Infinity;
        for (const rx of ROADS) {
          for (const rz of ROADS) {
            const d = Math.hypot(rx - px, rz - pz);
            if (d < 30) continue;
            const score = Math.abs(d - 50);
            if (score < bestScore) { bestScore = score; bx = rx; bz = rz; }
          }
        }
      }
      const heading = Math.atan2(px - bx, pz - bz);
      const car = this.carSys.addCar('policeCarK', bx + 2, bz + 2, heading, 'police');
      const driver = makeCharacter(this.assets, 'rogue', { height: 1.7, tint: 0x33477a, outline: 0.02 });
      driver.anims.play('Sit_Chair_Idle');
      this.scene.add(driver.group);
      this.cops.push({ car, driver, stuckT: 0, reversing: 0 });
    }
  }

  clearCops(): void {
    for (const c of this.cops) {
      this.carSys.removeCar(c.car);
      this.scene.remove(c.driver.group);
    }
    this.cops = [];
  }

  clear(): void {
    this.stars = 0;
    this.lastCrimeAt = -9999;
    this.bustedT = 0;
    this.clearCops();
  }

  update(
    dt: number,
    now: number,
    px: number,
    pz: number,
    playerSpeed: number,
    playerMaxSpeed: number,
    onBusted: () => void
  ): void {
    if (this.stars === 0) { this.bustedT = 0; return; }

    // 消星：20 秒无新罪且距离 >60m
    if (now - this.lastCrimeAt > 20 && this.nearestCopDist(px, pz) > 60) {
      this.clear();
      return;
    }

    const chaseMax = playerMaxSpeed * 0.9;
    let touching = false;
    for (const cop of this.cops) {
      const car = cop.car;
      const dx = px - car.x, dz = pz - car.z;
      const dist = Math.hypot(dx, dz);
      const want = Math.atan2(dx, dz);
      const dh = wrapAngle(want - car.heading);
      let steer = THREE.MathUtils.clamp(dh * 2.2, -1, 1);
      let throttle = 1;
      if (car.fs > chaseMax) throttle = 0;
      if (dist < 4.5 && playerSpeed < 3) throttle = -0.4; // 贴近刹车
      // 卡死脱困：先倒车甩尾自救，连续卡死且离玩家很远才重刷（不当着玩家的面瞬移）
      if (cop.reversing > 0) {
        cop.reversing -= dt;
        throttle = -0.9;
        steer = -steer;
        if (cop.reversing <= 0) cop.stuckT = 0;
      }
      car.step(dt, { throttle, steer, handbrake: false });
      // 驾驶员坐姿
      const seat = new THREE.Vector3();
      car.seatWorld(seat);
      cop.driver.group.position.copy(seat);
      cop.driver.group.rotation.y = car.heading;
      cop.driver.anims.update(dt);

      if (car.speed < 1 && dist > 8 && cop.reversing <= 0) cop.stuckT += dt;
      else if (car.speed >= 1) cop.stuckT = 0;
      if (cop.stuckT > 1.6) {
        if (dist > 120) {
          // 远在视野外，才允许重刷到附近路口
          cop.stuckT = 0;
          let bx = ROADS[0], bz = ROADS[0], bd = Infinity;
          for (const rx of ROADS) for (const rz of ROADS) {
            const d = Math.hypot(rx - px, rz - pz);
            if (d > 30 && d < bd) { bd = d; bx = rx; bz = rz; }
          }
          if (px > 190) { bx = 224; bz = THREE.MathUtils.clamp(pz + 30, -150, 150); }
          car.teleport(bx + 2, bz + 2, Math.atan2(px - bx, pz - bz));
        } else {
          cop.reversing = 1.4; // 倒车 1.4 秒脱困
        }
      }

      if (dist < 2.8 && playerSpeed < 2) touching = true;
    }

    // 被捕判定：贴住 3 秒
    if (touching) {
      this.bustedT += dt;
      if (this.bustedT > 3) {
        this.bustedT = 0;
        onBusted();
      }
    } else {
      this.bustedT = Math.max(0, this.bustedT - dt * 2);
    }
  }
}
