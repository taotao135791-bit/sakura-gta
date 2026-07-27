import bpy, os
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath='建模/tokyo_mailbox.glb')
# 删掉带网格参考线的平面（名字含 Plane/grid 或顶点数最多的大平面）
for o in list(bpy.context.scene.objects):
    if o.type == 'MESH' and ('plane' in o.name.lower() or 'grid' in o.name.lower() or 'plane' in (o.data.name or '').lower()):
        bpy.data.objects.remove(o, do_unlink=True)
# 底对齐+居中
import mathutils
mins=[1e9]*3; maxs=[-1e9]*3
for o in bpy.context.scene.objects:
    if o.type != 'MESH': continue
    for c in o.bound_box:
        w = o.matrix_world @ mathutils.Vector(c)
        for i in range(3):
            mins[i]=min(mins[i],w[i]); maxs[i]=max(maxs[i],w[i])
cx,cy,mz=(mins[0]+maxs[0])/2,(mins[1]+maxs[1])/2,mins[2]
for o in bpy.context.scene.objects:
    if o.type != 'MESH': continue
    s=o.matrix_world.to_scale()
    o.location.x-=cx/(s.x or 1); o.location.y-=cy/(s.y or 1); o.location.z-=mz/(s.z or 1)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath='public/assets/props/tokyo_mailbox.glb', export_format='GLB', use_selection=True)
print('EXPORTED')
