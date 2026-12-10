"""Set up a packed image in the new Blender process started by Workbench."""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Quaternion

source = Path(sys.argv[sys.argv.index("--") + 1])
receipt = source.parent / "ready"
try:
    scene = bpy.context.scene
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    image = bpy.data.images.load(str(source))
    if not image.size[0]:
        raise ValueError("Blender could not decode this image.")
    image.pack()
    if not image.packed_file:
        raise ValueError("Blender could not pack this image.")
    reference = bpy.data.objects.new("Workbench reference", None)
    scene.collection.objects.link(reference)
    reference.empty_display_type = 'IMAGE'
    reference.data = image
    reference.empty_display_size = 5
    reference.rotation_euler.x = math.pi / 2
    reference.select_set(True)
    bpy.context.view_layer.objects.active = reference
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            view = area.spaces.active.region_3d
            view.view_rotation = Quaternion((1, 0, 0), math.pi / 2)
            view.view_perspective = 'ORTHO'
            view.view_distance = 8
    message = 'ready'
except Exception as exc:
    message = str(exc) or 'Blender could not prepare the reference.'
partial = receipt.with_suffix('.tmp')
partial.write_text(message)
partial.replace(receipt)
