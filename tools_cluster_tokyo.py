# Blender headless: city_scene_tokyo 按空间聚类合并成单栋建筑
# 用法: Blender --background --python tools_cluster_tokyo.py
import bpy
import os
import mathutils

SRC = '建模/city_scene_tokyo.glb'
OUT = '建模/parts_tokyo_b'
os.makedirs(OUT, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']

# 每对象世界 bbox
info = []
for o in meshes:
    corners = [o.matrix_world @ mathutils.Vector(c) for c in o.bound_box]
    xs = [c.x for c in corners]; ys = [c.y for c in corners]; zs = [c.z for c in corners]
    info.append({
        'o': o,
        'min': (min(xs), min(ys), min(zs)),
        'max': (max(xs), max(ys), max(zs)),
    })

# 单链聚类：XY 面上 bbox 间隔 < 6m 即同栋（忽略 Z）
def gap(a, b):
    dx = max(0, max(a['min'][0] - b['max'][0], b['min'][0] - a['max'][0]))
    dy = max(0, max(a['min'][1] - b['max'][1], b['min'][1] - a['max'][1]))
    return max(dx, dy)

parent = list(range(len(info)))
def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x
def union(a, b):
    ra, rb = find(a), find(b)
    if ra != rb:
        parent[ra] = rb

for i in range(len(info)):
    for j in range(i + 1, len(info)):
        if gap(info[i], info[j]) < 6:
            union(i, j)

clusters = {}
for i in range(len(info)):
    clusters.setdefault(find(i), []).append(info[i])
print('CLUSTERS', len(clusters))

n = 0
for root, items in clusters.items():
    mins = [min(it['min'][k] for it in items) for k in range(3)]
    maxs = [max(it['max'][k] for it in items) for k in range(3)]
    dim = [maxs[k] - mins[k] for k in range(3)]
    # 只要像楼的：水平 5~40m，高度 > 5m
    if dim[2] < 5 or dim[0] < 4 or dim[1] < 4 or dim[0] > 40 or dim[1] > 40:
        continue
    cx, cy, mz = (mins[0] + maxs[0]) / 2, (mins[1] + maxs[1]) / 2, mins[2]
    bpy.ops.object.select_all(action='DESELECT')
    for it in items:
        o = it['o']
        s = o.matrix_world.to_scale()
        o.location.x -= cx / (s.x or 1)
        o.location.y -= cy / (s.y or 1)
        o.location.z -= mz / (s.z or 1)
        o.select_set(True)
    out = os.path.join(OUT, f'tokyob_{n:03d}.glb')
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True)
    print('EXPORTED', n, [round(d, 1) for d in dim], 'objs', len(items))
    for it in items:
        o = it['o']
        s = o.matrix_world.to_scale()
        o.location.x += cx / (s.x or 1)
        o.location.y += cy / (s.y or 1)
        o.location.z += mz / (s.z or 1)
    n += 1
print('ALLDONE', n)
