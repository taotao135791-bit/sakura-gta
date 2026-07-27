import * as THREE from 'three';

/** 3 阶灰阶 gradientMap（NEAREST），卡通色阶的灵魂 */
let _gradientMap: THREE.DataTexture | null = null;
export function getGradientMap(): THREE.DataTexture {
  if (!_gradientMap) {
    const data = new Uint8Array([90, 170, 255]);
    _gradientMap = new THREE.DataTexture(data, 3, 1, THREE.RedFormat);
    _gradientMap.minFilter = THREE.NearestFilter;
    _gradientMap.magFilter = THREE.NearestFilter;
    _gradientMap.needsUpdate = true;
  }
  return _gradientMap;
}

/**
 * 遍历 GLB，把材质换成 MeshToonMaterial（保留 map / color / 透明设置）。
 * tint 可选：整体乘一个颜色（如警察深蓝）。
 */
export function toonify(root: THREE.Object3D, tint?: number): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const convert = (m: THREE.Material): THREE.Material => {
      const src = m as THREE.MeshStandardMaterial;
      const toon = new THREE.MeshToonMaterial({
        map: src.map ?? null,
        color: src.color ? src.color.clone() : new THREE.Color(0xffffff),
        gradientMap: getGradientMap(),
        transparent: src.transparent,
        opacity: src.opacity,
        side: src.side, // 保留原始双面设置（树叶/旗帜面片从背面看会消失）
        alphaTest: src.alphaTest > 0 ? src.alphaTest : 0,
      } as THREE.MeshToonMaterialParameters);
      if (tint !== undefined) toon.color.multiply(new THREE.Color(tint));
      // 让自发光贴图（霓虹）保留一点
      if (src.emissiveMap || (src.emissive && (src.emissive.r + src.emissive.g + src.emissive.b) > 0.05)) {
        toon.emissive = src.emissive ? src.emissive.clone() : new THREE.Color(0x000000);
        toon.emissiveMap = src.emissiveMap ?? null;
        toon.emissiveIntensity = src.emissiveIntensity ?? 1;
      }
      return toon;
    };
    if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(convert);
    else mesh.material = convert(mesh.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });
}

/** 反壳描边材质：BackSide 黑色，沿法线外扩 thickness */
function makeOutlineMaterial(thickness: number): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color: 0x16161f, side: THREE.BackSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutline = { value: thickness };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uOutline;'
      )
      .replace(
        // MeshBasic 顶点着色器没有 objectNormal，直接用 normal 属性外扩
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed += normalize(normal) * uOutline;'
      );
  };
  return mat;
}

/**
 * 给 root 下所有 Mesh 加反壳描边（复制一份 BackSide 壳）。
 * 对 SkinnedMesh 复用同一骨架，角色动画时描边跟随。
 * 外扩发生在模型局部空间，这里按 root 缩放归一化，保证世界线宽一致。
 */
export function addOutline(root: THREE.Object3D, thickness = 0.02): void {
  const s = Math.max(root.scale.x, root.scale.y, root.scale.z);
  const mat = makeOutlineMaterial(thickness / Math.max(s, 1e-3));
  const jobs: Array<{ parent: THREE.Object3D; outline: THREE.Object3D }> = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as { userData: { __outline?: boolean } }).userData.__outline) return;
    const skinned = mesh as THREE.SkinnedMesh;
    let shell: THREE.Mesh;
    if (skinned.isSkinnedMesh) {
      const s = new THREE.SkinnedMesh(skinned.geometry, mat);
      s.bind(skinned.skeleton, skinned.bindMatrix);
      s.position.copy(skinned.position);
      s.quaternion.copy(skinned.quaternion);
      s.scale.copy(skinned.scale);
      shell = s;
    } else {
      shell = new THREE.Mesh(skinned.geometry, mat);
      shell.position.copy(mesh.position);
      shell.quaternion.copy(mesh.quaternion);
      shell.scale.copy(mesh.scale);
    }
    shell.userData.__outline = true;
    shell.castShadow = false;
    shell.receiveShadow = false;
    shell.frustumCulled = mesh.frustumCulled;
    if (mesh.parent) jobs.push({ parent: mesh.parent, outline: shell });
  });
  for (const j of jobs) j.parent.add(j.outline);
}

/** 计算包围盒 */
export function bboxOf(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
}

/** 等比缩放：使高度 = target */
export function fitHeight(obj: THREE.Object3D, target: number): number {
  const b = bboxOf(obj);
  const h = Math.max(b.max.y - b.min.y, 1e-4);
  const s = target / h;
  obj.scale.multiplyScalar(s);
  return s;
}

/** 等比缩放：使最长水平边 = target */
export function fitFootprint(obj: THREE.Object3D, target: number): number {
  const b = bboxOf(obj);
  const w = Math.max(b.max.x - b.min.x, b.max.z - b.min.z, 1e-4);
  const s = target / w;
  obj.scale.multiplyScalar(s);
  return s;
}

/** 把物体底部对齐到 y=groundY（基于包围盒） */
export function dropToGround(obj: THREE.Object3D, groundY: number): void {
  const b = bboxOf(obj);
  obj.position.y += groundY - b.min.y;
}
