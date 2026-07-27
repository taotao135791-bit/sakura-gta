import * as THREE from 'three';
import type { Assets } from '../core/assets';
import type { Character } from './characters';
import { makeVrmPed } from './vrmhero';
import { ROADS } from '../world/city';
import { surfaceHeight } from '../world/ground';

type PedState = 'walk' | 'pause' | 'down' | 'getup' | 'flee' | 'turn';

interface Ped {
  char: Character;
  axis: 'v' | 'h';
  fixed: number;  // 人行道线（另一轴坐标）
  coord: number;  // 沿线坐标
  dir: 1 | -1;
  state: PedState;
  stateT: number;
  fleeX: number;
  fleeZ: number;
  fleeing: boolean; // 抢车逃逸型（远离后移除）
  // 路口转弯：贝塞尔绕弯，不再换轴瞬移
  turning: null | {
    p0: THREE.Vector2; pc: THREE.Vector2; p1: THREE.Vector2;
    t: number; len: number;
    nAxis: 'v' | 'h'; nFixed: number; nCoord: number; nDir: 1 | -1;
  };
}

const PED_KEYS = ['jkRin', 'jkYayoi', 'jkKoyuki'];
const WALK_SPEED = 1.4;
const BOUND = 166;

/** 人行道漫步路人 */
export class Pedestrians {
  private peds: Ped[] = [];
  onPedHit: (() => void) | null = null;

  constructor(private assets: Assets, private scene: THREE.Scene) {}

  spawnCrowd(count: number): void {
    for (let i = 0; i < count; i++) {
      const key = PED_KEYS[i % PED_KEYS.length];
      const char = makeVrmPed(this.assets, key);
      const axis: 'v' | 'h' = Math.random() < 0.5 ? 'v' : 'h';
      const road = ROADS[Math.floor(Math.random() * ROADS.length)];
      const side = Math.random() < 0.5 ? -6 : 6;
      const ped: Ped = {
        char, axis,
        fixed: road + side,
        coord: -BOUND + Math.random() * BOUND * 2,
        dir: Math.random() < 0.5 ? 1 : -1,
        state: 'walk',
        stateT: Math.random() * 4,
        fleeX: 0, fleeZ: 0,
        fleeing: false,
        turning: null,
      };
      this.scene.add(char.group);
      this.peds.push(ped);
      char.anims.play('Walking_A');
    }
  }

  /** 抢车时从车里逃出的司机 */
  spawnFleeing(x: number, z: number, fromX: number, fromZ: number): void {
    const key = PED_KEYS[Math.floor(Math.random() * PED_KEYS.length)];
    const char = makeVrmPed(this.assets, key);
    const dx = x - fromX, dz = z - fromZ;
    const l = Math.hypot(dx, dz) || 1;
    const ped: Ped = {
      char, axis: 'v', fixed: 0, coord: 0, dir: 1,
      state: 'flee', stateT: 6,
      fleeX: dx / l, fleeZ: dz / l,
      fleeing: true,
      turning: null,
    };
    char.group.position.set(x, surfaceHeight(x, z), z);
    this.scene.add(char.group);
    this.peds.push(ped);
    char.anims.play('Running_A');
  }

  /** 玩家车撞人检测（主循环调用）。车头/车身双判定点，不再只用中心 */
  tryHitByCar(carX: number, carZ: number, carSpeed: number, fx = 0, fz = 1): boolean {
    if (carSpeed < 3) return false;
    for (const p of this.peds) {
      if (p.state === 'down' || p.state === 'getup') continue;
      const g = p.char.group.position;
      const hitBody = Math.hypot(g.x - carX, g.z - carZ) < 1.7;
      const hitNose = Math.hypot(g.x - (carX + fx * 1.6), g.z - (carZ + fz * 1.6)) < 1.3;
      if (hitBody || hitNose) {
        p.state = 'down';
        p.stateT = 3;
        p.turning = null;
        p.char.anims.play('Death_A', 0.1, { once: true });
        this.onPedHit?.();
        return true;
      }
    }
    return false;
  }

  obstaclePoints(out: Array<{ x: number; z: number }>): void {
    for (const p of this.peds) {
      if (p.state === 'down') continue;
      out.push({ x: p.char.group.position.x, z: p.char.group.position.z });
    }
  }

  update(dt: number, playerX: number, playerZ: number): void {
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      const g = p.char.group;
      switch (p.state) {
        case 'walk': {
          p.stateT -= dt;
          if (p.stateT <= 0 && Math.random() < 0.3) {
            p.state = 'pause';
            p.stateT = 1 + Math.random() * 2.5;
            p.char.anims.play('Idle');
            break;
          }
          p.coord += p.dir * WALK_SPEED * dt;
          // 路口随机转弯：贝塞尔绕过转角（换轴瞬移会穿帮）
          for (const r of ROADS) {
            if (Math.abs(p.coord - r) < WALK_SPEED * dt * 0.6 && Math.random() < 0.45) {
              const side = Math.random() < 0.5 ? -6 : 6;
              const nAxis = p.axis === 'v' ? 'h' : 'v';
              const nFixed = r + side;
              const nDir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
              // 旧位置 → 转角（两条人行道线的交点）→ 新人行道线上 2m
              const cur = p.axis === 'v' ? new THREE.Vector2(p.fixed, p.coord) : new THREE.Vector2(p.coord, p.fixed);
              const corner = p.axis === 'v' ? new THREE.Vector2(p.fixed, nFixed) : new THREE.Vector2(nFixed, p.fixed);
              const out = nAxis === 'v'
                ? new THREE.Vector2(nFixed, corner.y + nDir * 2)
                : new THREE.Vector2(corner.x + nDir * 2, nFixed);
              p.turning = {
                p0: cur, pc: corner, p1: out, t: 0,
                len: Math.max(cur.distanceTo(corner) + 2, 2),
                nAxis, nFixed, nCoord: nAxis === 'v' ? out.y : out.x, nDir,
              };
              p.state = 'turn';
              break;
            }
          }
          if (p.state === 'turn') break;
          if (p.coord > BOUND) { p.coord = BOUND; p.dir = -1; }
          if (p.coord < -BOUND) { p.coord = -BOUND; p.dir = 1; }
          const x = p.axis === 'v' ? p.fixed : p.coord;
          const z = p.axis === 'v' ? p.coord : p.fixed;
          g.position.set(x, surfaceHeight(x, z), z);
          g.rotation.y = p.axis === 'v' ? (p.dir > 0 ? 0 : Math.PI) : (p.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
          break;
        }
        case 'turn': {
          const tn = p.turning!;
          tn.t = Math.min(tn.t + (WALK_SPEED * dt) / tn.len, 1);
          const u = tn.t, iu = 1 - u;
          const x = iu * iu * tn.p0.x + 2 * iu * u * tn.pc.x + u * u * tn.p1.x;
          const z = iu * iu * tn.p0.y + 2 * iu * u * tn.pc.y + u * u * tn.p1.y;
          const tx = 2 * iu * (tn.pc.x - tn.p0.x) + 2 * u * (tn.p1.x - tn.pc.x);
          const tz = 2 * iu * (tn.pc.y - tn.p0.y) + 2 * u * (tn.p1.y - tn.pc.y);
          g.position.set(x, surfaceHeight(x, z), z);
          if (Math.abs(tx) + Math.abs(tz) > 1e-4) g.rotation.y = Math.atan2(tx, tz);
          if (tn.t >= 1) {
            p.axis = tn.nAxis; p.fixed = tn.nFixed; p.coord = tn.nCoord; p.dir = tn.nDir;
            p.turning = null;
            p.state = 'walk';
          }
          break;
        }
        case 'pause': {
          p.stateT -= dt;
          if (p.stateT <= 0) {
            p.state = 'walk';
            p.stateT = 3 + Math.random() * 5;
            p.char.anims.play('Walking_A');
          }
          break;
        }
        case 'down': {
          p.stateT -= dt;
          if (p.stateT <= 0) {
            p.state = 'getup';
            p.stateT = 1.2;
            p.char.anims.play('Lie_StandUp', 0.15, { once: true });
          }
          break;
        }
        case 'getup': {
          p.stateT -= dt;
          if (p.stateT <= 0) {
            p.state = 'flee';
            p.stateT = 4;
            const dx = g.position.x - playerX, dz = g.position.z - playerZ;
            const l = Math.hypot(dx, dz) || 1;
            p.fleeX = dx / l; p.fleeZ = dz / l;
            p.char.anims.play('Running_A');
          }
          break;
        }
        case 'flee': {
          p.stateT -= dt;
          const sp = p.fleeing ? 5 : 4;
          let nx = g.position.x + p.fleeX * sp * dt;
          let nz = g.position.z + p.fleeZ * sp * dt;
          nx = THREE.MathUtils.clamp(nx, -BOUND, BOUND);
          nz = THREE.MathUtils.clamp(nz, -BOUND, BOUND);
          g.position.set(nx, surfaceHeight(nx, nz), nz);
          g.rotation.y = Math.atan2(p.fleeX, p.fleeZ);
          if (p.stateT <= 0) {
            if (p.fleeing || Math.hypot(nx - playerX, nz - playerZ) > 70) {
              // 逃逸型远离后移除
              this.scene.remove(g);
              this.peds.splice(i, 1);
            } else {
              p.state = 'walk';
              p.stateT = 2;
              p.char.anims.play('Walking_A');
            }
          }
          break;
        }
      }
      p.char.anims.update(dt);
    }
  }

  get count(): number {
    return this.peds.length;
  }
}
