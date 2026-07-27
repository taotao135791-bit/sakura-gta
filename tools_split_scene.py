# Blender headless: 把 Sketchfab 整城场景拆成单个建筑 GLB
# 用法: Blender --background --python tools_split_scene.py -- <input.glb> <outdir> <prefix>
import bpy
import os
import sys
import json

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT, PREFIX = argv[0], argv[1], argv[2]
os.makedirs(OUT, exist_ok=True)

# 清空默认场景
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

# 收集所有 Mesh 对象（排除辅助节点）
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
print('MESH_COUNT', len(meshes))

report = []
for o in meshes:
    # 全局 bbox
    import mathutils
    corners = [o.matrix_world @ mathutils.Vector(c) for c in o.bound_box]
    xs = [c.x for c in corners]; ys = [c.y for c in corners]; zs = [c.z for c in corners]
    dx = max(xs) - min(xs); dy = max(ys) - min(ys); dz = max(zs) - min(zs)
    if dx < 0.3 or dz < 0.3 or dy < 0.3:
        continue  # 太小的碎片不要
    report.append({'name': o.name, 'dim': [round(dx, 1), round(dy, 1), round(dz, 1)]})

for i, o in enumerate(meshes):
    r = next((r for r in report if r['name'] == o.name), None)
    if not r:
        continue
    # 平移：底面到 0，中心到原点（保留世界缩放）
    import mathutils
    corners = [o.matrix_world @ mathutils.Vector(c) for c in o.bound_box]
    cx = sum(c.x for c in corners) / 8
    cy = sum(c.y for c in corners) / 8
    minz = min(c.z for c in corners)
    o.location.x -= cx / o.matrix_world.to_scale().x if o.matrix_world.to_scale().x else cx
    o.location.y -= cy / o.matrix_world.to_scale().y if o.matrix_world.to_scale().y else cy
    o.location.z -= minz / o.matrix_world.to_scale().z if o.matrix_world.to_scale().z else minz
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    out = os.path.join(OUT, f'{PREFIX}_{i:03d}.glb')
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True)

with open(os.path.join(OUT, f'{PREFIX}_report.json'), 'w') as f:
    json.dump(report, f, ensure_ascii=False, indent=1)
print('DONE', len(report))
