import { ROADS, RIVER_X, RIVER_HALF, BRIDGE_Z, EAST_EDGE } from '../world/city';
import { HILL } from '../world/ground';
import { POIS } from '../world/city';

const SIZE = 180;
const SCALE = SIZE / 460; // 世界 460m（含河东岸）→ 180px

function toPx(w: number): number {
  return SIZE / 2 + w * SCALE;
}

/** 俯视小地图：静态路网预渲染 + 玩家箭头/黄点/红点/绿点 */
export class Minimap {
  private canvas = document.getElementById('minimap') as HTMLCanvasElement;
  private ctx = this.canvas.getContext('2d')!;
  private staticLayer: HTMLCanvasElement;
  private beacon: { x: number; z: number } | null = null;

  constructor() {
    this.staticLayer = document.createElement('canvas');
    this.staticLayer.width = this.staticLayer.height = SIZE;
    this.renderStatic();
  }

  private renderStatic(): void {
    const c = this.staticLayer.getContext('2d')!;
    // 草地底
    c.fillStyle = '#92df84';
    c.fillRect(0, 0, SIZE, SIZE);
    // 街区
    c.fillStyle = '#cfc8bd';
    for (const bx of [-120, -40, 40, 120]) {
      for (const bz of [-120, -40, 40, 120]) {
        c.fillRect(toPx(bx - 36), toPx(bz - 36), 72 * SCALE, 72 * SCALE);
      }
    }
    // 道路
    c.fillStyle = '#4a4c58';
    for (const r of ROADS) {
      c.fillRect(toPx(r - 4), toPx(-176), 8 * SCALE, 352 * SCALE);
      c.fillRect(toPx(-176), toPx(r - 4), 352 * SCALE, 8 * SCALE);
    }
    // 河 + 桥 + 东岸
    c.fillStyle = '#92df84';
    c.fillRect(toPx(RIVER_X + RIVER_HALF + 2), toPx(-230), (EAST_EDGE - RIVER_X - RIVER_HALF) * SCALE, 460 * SCALE);
    c.fillStyle = '#54b2e4';
    c.fillRect(toPx(RIVER_X - RIVER_HALF), toPx(-230), RIVER_HALF * 2 * SCALE, 460 * SCALE);
    c.fillStyle = '#4a4c58';
    for (const bz of BRIDGE_Z) {
      c.fillRect(toPx(176), toPx(bz - 5), (EAST_EDGE - 176) * SCALE, 10 * SCALE);
    }
    // 神社山
    c.fillStyle = '#7fbf78';
    c.beginPath();
    c.arc(toPx(HILL.x), toPx(HILL.z), HILL.radius * SCALE, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#e8e0ce';
    c.beginPath();
    c.arc(toPx(HILL.x), toPx(HILL.z), 6 * SCALE, 0, Math.PI * 2);
    c.fill();
    // 隼人家（绿点，静态）
    c.fillStyle = '#2ecc71';
    c.beginPath();
    c.arc(toPx(POIS.home.x), toPx(POIS.home.z), 4, 0, Math.PI * 2);
    c.fill();
  }

  setBeacon(x: number, z: number): void {
    this.beacon = { x, z };
  }
  clearBeacon(): void {
    this.beacon = null;
  }

  update(px: number, pz: number, heading: number, cops: Array<{ x: number; z: number }>, t: number, rival?: { x: number; z: number } | null): void {
    const c = this.ctx;
    c.clearRect(0, 0, SIZE, SIZE);
    c.drawImage(this.staticLayer, 0, 0);
    // M3 目标车：红色闪烁大点
    if (rival) {
      const r = 4.5 + Math.sin(t * 8) * 1.8;
      c.fillStyle = '#ff2a2a';
      c.strokeStyle = '#ffffff';
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(toPx(rival.x), toPx(rival.z), r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    }
    // 任务黄点（呼吸）
    if (this.beacon) {
      const r = 5 + Math.sin(t * 5) * 1.5;
      c.fillStyle = '#ffd23e';
      c.strokeStyle = '#1c1c26';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(toPx(this.beacon.x), toPx(this.beacon.z), r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    }
    // 警车红点
    c.fillStyle = '#ff4a4a';
    for (const cop of cops) {
      c.beginPath();
      c.arc(toPx(cop.x), toPx(cop.z), 3.5, 0, Math.PI * 2);
      c.fill();
    }
    // 玩家箭头
    c.save();
    c.translate(toPx(px), toPx(pz));
    c.rotate(Math.PI - heading); // 世界 +z = 地图下方
    c.fillStyle = '#ffffff';
    c.strokeStyle = '#1c1c26';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, -7);
    c.lineTo(5, 6);
    c.lineTo(0, 3);
    c.lineTo(-5, 6);
    c.closePath();
    c.fill();
    c.stroke();
    c.restore();
  }
}
