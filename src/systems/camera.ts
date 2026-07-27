import * as THREE from 'three';
import { rayFreeDist } from '../world/colliders';

/** 每帧视角输入：锁定时为相对增量，未锁定时用 fallbackX（屏幕位置） */
export interface LookInput {
  dx: number;
  dy: number;
  wheel: number;
  fallbackX: number;
  locked: boolean;
}

const SENS = 0.0022; // 弧度/像素（低灵敏度）
const PITCH_MIN = -0.5; // 负值 = 相机放低 → 抬头看天
const PITCH_MAX = 0.8;

/** 第三人称弹簧臂跟随相机：指针锁定时自由环绕 + 俯仰 + 滚轮缩放 */
export class FollowCamera {
  readonly camera: THREE.PerspectiveCamera;
  private pos = new THREE.Vector3(0, 4, 8);
  private yawOffset = 0;
  private footYaw = 0; // 步行时相机自己的基准朝向（不随人物转头，否则移动方向会一直追相机 → 原地转圈）
  private pitch = 0;
  private distExtra = 0;
  private shake = 0;
  private curFov = 55;
  currentYaw = 0; // 实际使用的朝向（含鼠标偏航）

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(55, aspect, 0.1, 600);
  }

  addShake(amount: number): void {
    this.shake = Math.min(this.shake + amount, 0.6);
  }

  snapBehind(target: THREE.Vector3, heading: number): void {
    this.yawOffset = 0;
    this.pitch = 0;
    this.footYaw = heading;
    const dist = 6.5, height = 3.2;
    this.pos.set(
      target.x - Math.sin(heading) * dist,
      target.y + height,
      target.z - Math.cos(heading) * dist
    );
  }

  update(dt: number, target: THREE.Vector3, heading: number, driving: boolean, look: LookInput): void {
    if (look.locked) {
      // 自由视角：不回弹，可 360° 环绕 + 俯仰
      this.yawOffset -= look.dx * SENS;
      this.pitch = THREE.MathUtils.clamp(this.pitch + look.dy * SENS, PITCH_MIN, PITCH_MAX);
      this.distExtra = THREE.MathUtils.clamp(this.distExtra + look.wheel * 0.005, -2, 4);
    } else {
      // 未锁定：鼠标 X → ±60° 偏航，俯仰缓慢回正
      const targetYaw = look.fallbackX * (Math.PI / 3);
      this.yawOffset += (targetYaw - this.yawOffset) * Math.min(dt * 4, 1);
      this.pitch += (0 - this.pitch) * Math.min(dt * 4, 1);
    }

    const yaw = (driving ? heading : this.footYaw) + this.yawOffset;
    this.currentYaw = yaw;
    const dist = (driving ? 9 : 6.5) + this.distExtra;
    const height = driving ? 4.2 : 3.2;
    const wantFov = driving ? 60 : 55;

    const horiz = Math.cos(this.pitch) * dist;
    let wx = target.x - Math.sin(yaw) * horiz;
    let wz = target.z - Math.cos(yaw) * horiz;
    const wy = target.y + height + Math.sin(this.pitch) * dist;

    // 相机不穿楼：沿目标→相机方向探测，撞上碰撞盒就拉近
    const freeD = rayFreeDist(target.x, target.z, wx - target.x, wz - target.z);
    const wantD = Math.hypot(wx - target.x, wz - target.z);
    let wyC = wy;
    if (freeD < wantD && wantD > 1e-4) {
      const s = Math.max(freeD, 1.4) / wantD; // 至少保留贴身小距离
      wx = target.x + (wx - target.x) * s;
      wz = target.z + (wz - target.z) * s;
      // 高度同步下压，避免拉近后变成垂直俯视
      wyC = target.y + (wy - target.y) * Math.max(s, 0.35);
    }

    const k = 1 - Math.exp(-6 * dt); // 弹簧臂
    this.pos.x += (wx - this.pos.x) * k;
    this.pos.y += (wyC - this.pos.y) * k;
    this.pos.z += (wz - this.pos.z) * k;

    this.curFov += (wantFov - this.curFov) * Math.min(dt * 3, 1);
    if (Math.abs(this.curFov - this.camera.fov) > 0.1) {
      this.camera.fov = this.curFov;
      this.camera.updateProjectionMatrix();
    }

    this.shake = Math.max(0, this.shake - dt * 1.8);
    const sh = this.shake * this.shake;
    const sx = (Math.random() - 0.5) * sh;
    const sy = (Math.random() - 0.5) * sh;

    this.camera.position.set(this.pos.x + sx, Math.max(this.pos.y, 0.6) + sy, this.pos.z);
    this.camera.lookAt(target.x + sx * 0.5, target.y + 1.5, target.z);
  }
}
