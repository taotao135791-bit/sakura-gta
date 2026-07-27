# Blender headless: 把 kyoto_japan 场景按前缀重组为完整建筑 GLB
# 用法: Blender --background --python tools_merge_kyoto.py
import bpy
import os
import mathutils

SRC = '建模/kyoto_japan.glb'
OUT = '建模/parts_kyoto'
os.makedirs(OUT, exist_ok=True)

GROUPS = {
    'kyoto_teashop': ['SM_TeaShop'],
    'kyoto_dojo': ['SM_Dojo'],
    'kyoto_weaponshop': ['SM_WeaponShop'],
    'kyoto_sakura1': ['Tree_Sakura tree bark', 'Tree_Vegetation'],
    'kyoto_sakura2': ['Tree001_Sakura tree bark', 'Tree001_Vegetation'],
    'kyoto_sakura3': ['Tree002_Sakura tree bark', 'Tree002_Vegetation'],
    'kyoto_sakura4': ['Tree003_Sakura tree bark', 'Tree003_Vegetation'],
    'kyoto_sakura5': ['Tree004_Sakura tree bark', 'Tree004_Vegetation'],
    'kyoto_bridge': ['Bridge_Bridge'],
    'kyoto_stair_long': ['Long Stair'],
    'kyoto_stair_short': ['Short Stair'],
    'kyoto_lamp': ['Lamp_Material'],
    'kyoto_torii': ['Torii Gate'],
    'kyoto_boat': ['Boat_Material'],
}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
all_objs = {o.name: o for o in bpy.context.scene.objects if o.type == 'MESH'}

def export_group(name, prefixes):
    sel = []
    for oname, o in all_objs.items():
        for p in prefixes:
            if oname.startswith(p):
                sel.append(o)
    if not sel:
        print('MISS', name)
        return
    # 组 bbox 中心/底对齐
    mins = [1e9] * 3; maxs = [-1e9] * 3
    for o in sel:
        for c in o.bound_box:
            w = o.matrix_world @ mathutils.Vector(c)
            for i in range(3):
                mins[i] = min(mins[i], w[i]); maxs[i] = max(maxs[i], w[i])
    cx, cy, mz = (mins[0] + maxs[0]) / 2, (mins[1] + maxs[1]) / 2, mins[2]
    # 用空物体做父级，整体平移
    bpy.ops.object.select_all(action='DESELECT')
    for o in sel:
        o.select_set(True)
        o.location.x -= cx / (o.matrix_world.to_scale().x or 1)
        o.location.y -= cy / (o.matrix_world.to_scale().y or 1)
        o.location.z -= mz / (o.matrix_world.to_scale().z or 1)
    out = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_selection=True)
    dim = [round(maxs[i] - mins[i], 1) for i in range(3)]
    print('EXPORTED', name, dim)
    # 撤销平移，避免影响下一组（重新导入代价高，直接加回去）
    for o in sel:
        o.location.x += cx / (o.matrix_world.to_scale().x or 1)
        o.location.y += cy / (o.matrix_world.to_scale().y or 1)
        o.location.z += mz / (o.matrix_world.to_scale().z or 1)

for gname, prefixes in GROUPS.items():
    export_group(gname, prefixes)
print('ALLDONE')
