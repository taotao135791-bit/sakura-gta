import { Input } from './input';
import type { Player } from './player';
import type { CarSystem } from './traffic';
import type { Police } from './police';
import type { Missions } from './missions';
import type { Dialogue } from '../ui/dialogue';
import type { Cutscene } from '../ui/cutscene';

interface Refs {
  player: Player;
  carSys: CarSystem;
  police: Police;
  missions: Missions;
  dialogue: Dialogue;
  cutscene: Cutscene;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * 自动测试机器人（仅 ?auto=1 启用）：模拟输入打完整个任务链。
 * 用于无人值守冒烟测试：跑通 M1→M6、上下车、抢车、撞目标车、限时送达。
 */
export class Autopilot extends Input {
  private refs: Refs | null = null;
  private pressSet = new Set<string>();
  private axX = 0;
  private axY = 0;
  private shift = false;
  private advT = 0;
  private stuckT = 0;
  private reverseT = 0;
  private totalStuck = 0;

  bind(refs: Refs): void {
    this.refs = refs;
  }

  override axes(): { x: number; y: number } {
    return { x: this.axX, y: this.axY };
  }
  override isDown(code: string): boolean {
    return code.startsWith('Shift') ? this.shift : false;
  }
  override wasPressed(code: string): boolean {
    return this.pressSet.has(code);
  }
  override endFrame(): void {
    this.pressSet.clear();
  }

  private press(code: string): void {
    this.pressSet.add(code);
  }

  update(dt: number): void {
    const r = this.refs;
    if (!r) return;
    this.axX = 0; this.axY = 0; this.shift = false;
    this.advT -= dt;

    // 对话/过场 → 按 E 推进
    if (r.dialogue.active || r.cutscene.active) {
      if (this.advT <= 0) { this.advT = 0.65; this.press('KeyE'); }
      return;
    }
    if (r.missions.uiActive) return;

    const p = r.player;
    const m = r.missions;
    // 目标：M3 追逐阶段跟目标车，否则跟光柱
    let tgt: { x: number; z: number } | null = null;
    const rival = r.carSys.rival;
    if (m.mission === 3 && rival && !r.carSys.rivalState.stopped) {
      tgt = { x: rival.x, z: rival.z };
    } else {
      tgt = m.targetPos();
    }
    // M5 逃跑阶段：远离最近警车
    if (m.mission === 5 && r.police.stars > 0) {
      const cops = r.police.copPositions();
      if (cops.length) {
        let nx = 0, nz = 0;
        for (const c of cops) { nx += c.x; nz += c.z; }
        nx /= cops.length; nz /= cops.length;
        const dx = p.x - nx, dz = p.z - nz;
        const l = Math.hypot(dx, dz) || 1;
        tgt = { x: p.x + (dx / l) * 120, z: p.z + (dz / l) * 120 };
        tgt.x = Math.max(-160, Math.min(160, tgt.x));
        tgt.z = Math.max(-160, Math.min(160, tgt.z));
      }
    }
    if (!tgt) return;

    const dist = Math.hypot(tgt.x - p.x, tgt.z - p.z);
    const wantA = Math.atan2(tgt.x - p.x, tgt.z - p.z);

    if (p.mode === 'foot') {
      // M3 捡包裹阶段必须步行 → 不找车
      const needFoot = m.mission === 3 && r.carSys.rivalState.stopped;
      const near = r.carSys.nearestEnterable(p.x, p.z);
      if (!needFoot && near && (dist > 25 || (m.mission >= 2 && m.mission <= 5))) {
        this.press('KeyF');
        return;
      }
      // 目标远且没车：走向 60m 内最近的可抢车辆
      let walkTo = tgt;
      if (!needFoot && dist > 25) {
        const seek = r.carSys.nearestEnterable(p.x, p.z, 60);
        if (seek) walkTo = { x: seek.x, z: seek.z };
      }
      const wa2 = Math.atan2(walkTo.x - p.x, walkTo.z - p.z);
      // 朝目标跑（相机相对换算，用相机实际朝向）
      const cy = p.camYaw;
      const rel = wa2 - cy;
      this.axX = -Math.sin(rel);
      this.axY = Math.cos(rel);
      this.shift = true;
    } else {
      const car = p.currentCar!;
      const dh = wrapAngle(wantA - car.heading);
      // 脱困状态：倒车 1.5 秒再转向
      if (this.reverseT > 0) {
        this.reverseT -= dt;
        this.axY = -1;
        this.axX = Math.max(-1, Math.min(1, dh * 2)); // 倒车时反向打轮
        this.shift = false;
        return;
      }
      const chasingRival = m.mission === 3 && r.carSys.rival !== null && !r.carSys.rivalState.stopped;
      this.axX = -Math.max(-1, Math.min(1, dh * 2));
      if (chasingRival) {
        this.axY = 1; // 追车全程满油
        this.shift = Math.abs(dh) > 1.3 && car.speed > 14;
      } else if (dist > 6) {
        this.axY = 1;
        this.shift = Math.abs(dh) > 1.1 && car.speed > 10; // 大角度漂移
      } else {
        this.axY = car.speed > 3 ? -1 : 0;
      }
      // 蠕行接近（防止提前刹停够不到触发圈）
      if (dist > 4 && dist <= 9 && car.speed < 1) this.axY = 0.6;
      // 到达后需下车的情形（M3 捡包裹）
      if (dist < 8 && car.speed < 4 && m.mission === 3 && r.carSys.rivalState.stopped) {
        this.press('KeyF');
        return;
      }
      // 卡死判定：想动却动不了（低速+继续给油）
      if (this.axY > 0.3 && car.speed < 0.8) this.stuckT += dt;
      else this.stuckT = Math.max(0, this.stuckT - dt * 2);
      if (this.stuckT > 1.5) {
        this.stuckT = 0;
        this.reverseT = 1.5; // 倒车 1.5 秒
        this.totalStuck += 1;
        // 连续多次脱困失败 → 最后手段：向前挪一格
        if (this.totalStuck >= 4) {
          this.totalStuck = 0;
          car.teleport(
            car.x + Math.sin(wantA) * 7,
            car.z + Math.cos(wantA) * 7,
            wantA
          );
        }
      }
    }
  }
}
