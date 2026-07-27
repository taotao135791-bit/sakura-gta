/** 静态 AABB 碰撞盒集合（2D，城市平坦足够用） */

export interface AABB {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const boxes: AABB[] = [];

export function clearColliders(): void {
  boxes.length = 0;
}

export function addCollider(cx: number, cz: number, halfX: number, halfZ: number): void {
  boxes.push({ minX: cx - halfX, maxX: cx + halfX, minZ: cz - halfZ, maxZ: cz + halfZ });
}

export function addColliderRot(cx: number, cz: number, halfX: number, halfZ: number, rotY: number): void {
  // 仅支持 90° 倍数旋转（城市摆放均如此），其它角度取外接盒
  const q = Math.round(rotY / (Math.PI / 2)) % 2 !== 0;
  if (q) addCollider(cx, cz, halfZ, halfX);
  else addCollider(cx, cz, halfX, halfZ);
}

export function colliderCount(): number {
  return boxes.length;
}

function pushCircleOutOfBox(x: number, z: number, r: number, b: AABB): { x: number; z: number; hit: boolean } {
  const nx = Math.max(b.minX, Math.min(x, b.maxX));
  const nz = Math.max(b.minZ, Math.min(z, b.maxZ));
  const dx = x - nx;
  const dz = z - nz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= r * r) return { x, z, hit: false };
  if (d2 > 1e-9) {
    const d = Math.sqrt(d2);
    const push = (r - d) / d;
    return { x: x + dx * push, z: z + dz * push, hit: true };
  }
  // 圆心在盒内：往最近边推出
  const left = x - b.minX, right = b.maxX - x, top = z - b.minZ, bottom = b.maxZ - z;
  const m = Math.min(left, right, top, bottom);
  if (m === left) return { x: b.minX - r, z, hit: true };
  if (m === right) return { x: b.maxX + r, z, hit: true };
  if (m === top) return { x, z: b.minZ - r, hit: true };
  return { x, z: b.maxZ + r, hit: true };
}

/** 把半径 r 的圆从所有 AABB 中推出，返回修正位置与是否发生碰撞 */
export function resolveCircle(x: number, z: number, r: number): { x: number; z: number; hit: boolean } {
  let hit = false;
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (const b of boxes) {
      if (x + r < b.minX || x - r > b.maxX || z + r < b.minZ || z - r > b.maxZ) continue;
      const res = pushCircleOutOfBox(x, z, r, b);
      if (res.hit) { x = res.x; z = res.z; any = true; hit = true; }
    }
    if (!any) break;
  }
  return { x, z, hit };
}

/** 探测从 (x,z) 沿 (dx,dz) 前进 dist 是否撞盒（车流避障用） */
export function rayHitsBox(x: number, z: number, dx: number, dz: number, dist: number): boolean {
  const steps = 3;
  for (let i = 1; i <= steps; i++) {
    const px = x + (dx * dist * i) / steps;
    const pz = z + (dz * dist * i) / steps;
    for (const b of boxes) {
      if (px >= b.minX && px <= b.maxX && pz >= b.minZ && pz <= b.maxZ) return true;
    }
  }
  return false;
}

/**
 * 从 (x,z) 沿向量 (dx,dz)（长度即目标距离）步进探测，
 * 返回不穿盒的最长距离（相机拉近用，留 margin 防止贴墙看穿）。
 */
export function rayFreeDist(x: number, z: number, dx: number, dz: number, margin = 0.5): number {
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) return 0;
  const nx = dx / dist, nz = dz / dist;
  const step = 0.3;
  for (let d = step; d <= dist; d += step) {
    const px = x + nx * d, pz = z + nz * d;
    for (const b of boxes) {
      if (px > b.minX - margin && px < b.maxX + margin && pz > b.minZ - margin && pz < b.maxZ + margin) {
        return Math.max(0, d - step);
      }
    }
  }
  return dist;
}
