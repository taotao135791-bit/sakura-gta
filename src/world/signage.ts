import * as THREE from 'three';

/** 程序化日式招牌：canvas 生成竖排/横排文字贴图，暖帘色系 */

export interface SignStyle {
  bg: string;
  fg: string;
  border?: string;
}

const STYLES: SignStyle[] = [
  { bg: '#f5f0e6', fg: '#c22', border: '#c22' },   // 白纸红字（经典）
  { bg: '#c8281f', fg: '#fff', border: '#f5f0e6' }, // 红底白字（酒）
  { bg: '#f5c518', fg: '#1c1c1c', border: '#1c1c1c' }, // 黄底黑字（拉面）
  { bg: '#1e3a6e', fg: '#fff', border: '#f5f0e6' }, // 绀底白字（喫茶）
  { bg: '#2e7d4f', fg: '#fff', border: '#f5f0e6' }, // 绿底白字（药局）
  { bg: '#282c34', fg: '#ffd23e', border: '#ffd23e' }, // 黑底金字（烧肉）
];

const TEXTS = [
  'カラオケ', 'ラーメン', '酒', '喫茶', '薬局', '本', 'パン', 'そば', 'カレー',
  '花屋', '魚', '肉', '牛乳', '文具', '床屋', 'たばこ', '米', '茶', '甘味', '焼き鳥', '古書', '時計',
];

let seed = 12345;
function rnd(): number {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}

const texCache = new Map<string, THREE.CanvasTexture>();

/** 生成招牌贴图。vertical=true 竖排（凸出灯箱用），false 横排（墙面用） */
export function makeSignTexture(text: string, style: SignStyle, vertical: boolean): THREE.CanvasTexture {
  const key = `${text}|${style.bg}|${vertical}`;
  const hit = texCache.get(key);
  if (hit) return hit;
  const chars = [...text];
  const cw = vertical ? 96 : 96 * chars.length;
  const ch = vertical ? 112 * chars.length + 16 : 112;
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d')!;
  g.fillStyle = style.bg;
  g.fillRect(0, 0, cw, ch);
  g.fillStyle = style.fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (vertical) {
    g.font = '900 72px "Hiragino Sans", "PingFang SC", sans-serif';
    chars.forEach((c, i) => g.fillText(c, cw / 2, 64 + i * 112));
  } else {
    g.font = '900 76px "Hiragino Sans", "PingFang SC", sans-serif';
    g.fillText(text, cw / 2, ch / 2);
  }
  if (style.border) {
    g.strokeStyle = style.border;
    g.lineWidth = 8;
    g.strokeRect(6, 6, cw - 12, ch - 12);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  texCache.set(key, tex);
  return tex;
}

export interface SignSpec {
  text: string;
  style: SignStyle;
  vertical: boolean;
}

/** 确定性伪随机取一个招牌样式 */
export function pickSign(i: number): SignSpec {
  const text = TEXTS[i % TEXTS.length];
  const style = STYLES[Math.floor(rnd() * STYLES.length)];
  return { text, style, vertical: rnd() < 0.6 };
}

/** 平面招牌网格（贴墙面，横排） */
export function flatSignMesh(spec: SignSpec, w: number, h: number): THREE.Mesh {
  const tex = makeSignTexture(spec.text, spec.style, false);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })
  );
  return m;
}

/** 凸出灯箱网格（垂直墙面伸出，竖排双面 + 细框） */
export function projectSignMesh(spec: SignSpec, w: number, h: number, thick: number): THREE.Group {
  const g = new THREE.Group();
  const tex = makeSignTexture(spec.text, spec.style, true);
  const mat = new THREE.MeshBasicMaterial({ map: tex });
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(thick, h, w),
    new THREE.MeshToonMaterial({ color: 0x2a2c33 })
  );
  g.add(frame);
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    p.rotation.y = s * Math.PI / 2;
    p.position.x = s * (thick / 2 + 0.01);
    g.add(p);
  }
  return g;
}
