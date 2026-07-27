# Blender headless: 生成京都町屋 GLB × 3（平入大屋根 + 下屋 + 格子 + 漆喰壁）
# 用法: Blender --background --python tools_machiya.py
import bpy
import math
import os

OUT = os.path.join(os.getcwd(), 'public/assets/props')

WOOD = (0.16, 0.11, 0.08, 1)      # 深木色
PLASTER = (0.94, 0.89, 0.80, 1)   # 漆喰
TILE = (0.16, 0.19, 0.24, 1)      # 瓦（青灰）
NOREN = (0.12, 0.20, 0.42, 1)     # 暖帘（靛蓝）
SIGN = (0.55, 0.36, 0.16, 1)      # 看板木
PAPER = (0.95, 0.92, 0.85, 1)     # 格子纸门

def mat(color, name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Roughness'].default_value = 0.85
    return m

def box(name, loc, scale, material):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = (scale[0], scale[1], scale[2])  # size=1 的立方体，scale 即米数
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.data.materials.append(material)
    return o

def prism_roof(name, w, d, h, loc, overhang, material, tile_mat):
    """平入大屋根：沿进深的屋脊，正面朝街的山墙，带挑出檐口"""
    W = w / 2 + overhang
    D = d / 2 + overhang
    # 顶点：前后两个三角形 + 屋脊中点
    verts = [
        (-W, -D, 0), (W, -D, 0), (0, -D, h),     # 后山墙
        (-W, D, 0), (W, D, 0), (0, D, h),        # 前山墙（朝 +Y 即街）
    ]
    faces = [
        (0, 2, 1),          # 后三角
        (3, 4, 5),          # 前三角
        (0, 3, 5), (0, 5, 2),  # 左坡
        (1, 2, 5), (1, 5, 4),  # 右坡
    ]
    mesh = bpy.data.meshes.new(name + 'Mesh')
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    roof = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(roof)
    roof.location = loc
    roof.data.materials.append(material)
    # 瓦垄：坡面加 4 条细棱（视觉瓦片感）
    for i in range(1, 5):
        t = i / 5.0
        z = h * t
        half = W * (1 - t)
        if half < 0.15:
            continue
        strip = box(name + f'_tile{i}', (0, 0, 0), (0.05, D * 2, 0.05), tile_mat)
        strip.location = (loc[0] - half, loc[1], loc[2] + z)
        strip.rotation_euler = (0, math.atan2(h, W), 0)
        strip2 = box(name + f'_tile{i}b', (0, 0, 0), (0.05, D * 2, 0.05), tile_mat)
        strip2.location = (loc[0] + half, loc[1], loc[2] + z)
        strip2.rotation_euler = (0, -math.atan2(h, W), 0)
    # 檐口封板（两端水平薄板）
    eave = box(name + '_eave', (0, 0, 0), (w + overhang * 2, d + overhang * 2, 0.12), tile_mat)
    eave.location = (loc[0], loc[1], loc[2])
    return roof

def make_machiya(idx, W=6.0, D=8.0, shop=True, two_noren=False):
    wood = mat(WOOD, 'wood')
    plaster = mat(PLASTER, 'plaster')
    tile = mat(TILE, 'tile')
    noren_m = mat(NOREN, 'noren')
    sign_m = mat(SIGN, 'sign')
    paper = mat(PAPER, 'paper')
    h1, h2, canopy = 3.0, 2.6, 2.9
    parts = []
    # 1F 木构主体
    parts.append(box('f1', (0, 0, h1 / 2), (W, D, h1), wood))
    # 1F 正面上部纸门（上部 1/3 留白纸感）
    parts.append(box('f1paper', (0, D / 2 + 0.02, h1 * 0.72), (W * 0.8, 0.06, h1 * 0.5), paper))
    # 格子（竖条）：正面下半部
    n_bars = int(W / 0.35)
    for i in range(n_bars):
        x = -W / 2 + 0.2 + i * 0.35
        parts.append(box(f'koshi{i}', (x, D / 2 + 0.06, h1 * 0.38), (0.07, 0.08, h1 * 0.76), wood))
    # 入口（右侧凹进暗门洞）
    parts.append(box('door', (W / 2 - 0.75, D / 2 + 0.03, 1.05), (1.1, 0.05, 2.1), mat((0.05, 0.04, 0.04, 1), 'door')))
    # 2F 漆喰壁
    parts.append(box('f2', (0, 0, h1 + h2 / 2), (W, D, h2), plaster))
    # 2F 木框架（窗间柱 + 上下枋）
    parts.append(box('f2frame_t', (0, D / 2 + 0.03, h1 + h2 - 0.15), (W, 0.1, 0.3), wood))
    parts.append(box('f2frame_b', (0, D / 2 + 0.03, h1 + 0.15), (W, 0.1, 0.3), wood))
    for i in range(3):
        x = -W / 4 + i * W / 4
        parts.append(box(f'f2col{i}', (x, D / 2 + 0.03, h1 + h2 / 2), (0.22, 0.1, h2), wood))
    # 2F 小窗（虫笼窗 × 2）
    for i, x in enumerate([-W / 4, W / 4]):
        parts.append(box(f'f2win{i}', (x, D / 2 + 0.02, h1 + h2 / 2 + 0.1), (0.8, 0.06, 1.0), wood))
        parts.append(box(f'f2winP{i}', (x, D / 2 + 0.05, h1 + h2 / 2 + 0.1), (0.6, 0.05, 0.8), paper))
    # 下屋（hisashi，一层眉檐）
    his = prism_roof('hisashi', W, 1.2, 0.55, (0, D / 2 + 0.1, canopy), 0.4, tile, tile)
    parts.append(his)
    # 大屋根（平入，山面朝街 +Y）
    parts.append(prism_roof('roof', W, D, 2.1, (0, 0, h1 + h2), 0.7, tile, tile))
    # 暖帘 / 看板（商铺版）
    if shop:
        nw = 1.6 if not two_noren else 1.1
        nx = 0 if not two_noren else -1.0
        parts.append(box('noren', (nx, D / 2 + 0.15, 2.35), (nw, 0.04, 1.0), noren_m))
        if two_noren:
            parts.append(box('noren2', (1.0, D / 2 + 0.15, 2.35), (1.1, 0.04, 1.0), noren_m))
        parts.append(box('sign', (0, D / 2 + 0.2, canopy + 0.25), (2.2, 0.12, 0.5), sign_m))
    # 合并导出
    for p in parts:
        if p:
            print('PART', p.name, [round(v,2) for v in p.location], [round(v,2) for v in p.dimensions])
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        if p:
            p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.active_object
    obj.name = f'machiya_{idx}'
    # Blender +Y 正面 → glTF -Z；转 180° 让游戏内 rotY 0 时面朝 +Z
    obj.rotation_euler = (0, 0, math.pi)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    path = os.path.join(OUT, f'machiya_{idx}.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True)
    print('EXPORTED', path)
    # 清空场景给下一栋
    bpy.ops.object.delete()

# A: 商铺町屋（暖帘+看板）
make_machiya('a', W=6.0, D=8.0, shop=True)
# B: 双暖帘宽商铺
make_machiya('b', W=7.5, D=9.0, shop=True, two_noren=True)
# C: 住宅町屋（无暖帘看板）
make_machiya('c', W=6.0, D=8.0, shop=False)
