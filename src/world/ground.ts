/** 地面高度：神社山是一个圆顶山丘，其余为平地 */

export const HILL = { x: 120, z: -120, radius: 38, height: 8 };

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function groundHeight(x: number, z: number): number {
  const dx = x - HILL.x;
  const dz = z - HILL.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d >= HILL.radius) return 0;
  const t = 1 - d / HILL.radius;
  return HILL.height * smoothstep(t);
}

/** 是否在山丘区域内（含边缘余量） */
export function onHill(x: number, z: number, margin = 0): boolean {
  const dx = x - HILL.x;
  const dz = z - HILL.z;
  return Math.sqrt(dx * dx + dz * dz) < HILL.radius + margin;
}

const BLOCK_CENTERS = [-120, -40, 40, 120];

function nearestBlock(w: number): number {
  let best = BLOCK_CENTERS[0];
  for (const b of BLOCK_CENTERS) if (Math.abs(w - b) < Math.abs(w - best)) best = b;
  return best;
}

/**
 * 行走/停车表面高度：人行道与地块板比路面高 6cm，河畔步道高 12cm。
 * 角色/车辆贴地一律用这个，否则脚会陷进人行道。
 */
export function surfaceHeight(x: number, z: number): number {
  let y = groundHeight(x, z);
  if (Math.abs(x) <= 176 && Math.abs(z) <= 176) {
    const bx = nearestBlock(x);
    const bz = nearestBlock(z);
    if (Math.max(Math.abs(x - bx), Math.abs(z - bz)) <= 36) y += 0.06;
  }
  // 西岸河边步道（x≈178..192）与东岸步道（x≈217..227），板厚 0.12
  if ((x > 178 && x < 192 && Math.abs(z) <= 174) || (x > 217 && x < 227 && Math.abs(z) <= 150)) {
    y += 0.12;
  }
  return y;
}
