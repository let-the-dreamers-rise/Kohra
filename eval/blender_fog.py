"""Known-answer test in path-traced fog: Blender Cycles renders a road inside a homogeneous
scattering volume whose extinction coefficient is set from a chosen visibility, then KOHRA
measures the frame blind. The fog is computed by Cycles' volume path tracer, not by KOHRA's
Koschmieder model. Usage (bpy wheel, Python 3.11):
    python eval/blender_fog.py <out_dir> [vis_m ...]   # default 50 100 200 400
"""
import math, sys
from pathlib import Path

import bpy

import os
W, H = (int(x) for x in os.environ.get("KOHRA_RES", "640x360").split("x"))
CAM_H, PITCH, HFOV = 1.2, 2.0, 65.0
MOR_K = -math.log(0.05)


def material(name, color, rough=0.9, noise=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Roughness"].default_value = rough
    if noise:
        tex = nt.nodes.new("ShaderNodeTexNoise")
        tex.inputs["Scale"].default_value = noise
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = (*[c * 0.8 for c in color], 1)
        ramp.color_ramp.elements[1].color = (*[min(1, c * 1.2) for c in color], 1)
        nt.links.new(tex.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def box(name, loc, size, mat):
    bpy.ops.mesh.primitive_cube_add(location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = (size[0] / 2, size[1] / 2, size[2] / 2)
    o.data.materials.append(mat)
    return o


def build_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 96
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 6
    sc.cycles.volume_bounces = 8
    sc.render.resolution_x, sc.render.resolution_y = W, H
    sc.view_settings.view_transform = "Standard"  # plain sRGB, like a phone JPEG without a film curve

    world = bpy.data.worlds.new("overcast")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.85, 0.87, 0.9, 1)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 1.0
    sc.world = world

    asphalt = material("asphalt", (0.07, 0.07, 0.075), 0.85, noise=400)
    grass = material("verge", (0.09, 0.12, 0.06), 1.0, noise=60)
    paint = material("paint", (0.8, 0.8, 0.78), 0.6)
    kerb = material("kerb", (0.35, 0.35, 0.33), 0.9)
    trunk = material("trunk", (0.12, 0.09, 0.07))
    pole = material("pole", (0.4, 0.4, 0.42), 0.5)

    box("ground", (0, 1000, -0.02), (400, 2400, 0.02), grass)
    box("road", (0, 1000, 0), (7.0, 2400, 0.01), asphalt)
    for side in (-1, 1):
        box(f"kerb{side}", (side * 3.65, 1000, 0.05), (0.3, 2400, 0.12), kerb)
        box(f"edge{side}", (side * 3.3, 1000, 0.006), (0.12, 2400, 0.002), paint)
    for y in range(4, 1200, 12):
        box(f"dash{y}", (0, y, 0.006), (0.12, 4.5, 0.002), paint)
    for i, y in enumerate(range(15, 900, 30)):
        for side in (-1, 1):
            x = side * (6.5 + (i * 7 % 5) * 0.6)
            box(f"pole{y}{side}", (side * 4.2, y + 15, 4), (0.15, 0.15, 8), pole)
            bpy.ops.mesh.primitive_cone_add(radius1=1.8, depth=6, location=(x, y, 5))
            bpy.context.object.data.materials.append(grass)
            box(f"trunk{y}{side}", (x, y, 1), (0.3, 0.3, 2), trunk)

    bpy.ops.object.camera_add(location=(-1.6, 0, CAM_H), rotation=(math.radians(90 - PITCH), 0, 0))
    cam = bpy.context.object
    cam.data.sensor_fit = "HORIZONTAL"
    cam.data.angle = math.radians(HFOV)
    cam.data.clip_end = 5000
    sc.camera = cam

    # A shallow radiation-fog layer, 30 m deep, lit from the sky above like plains fog at dawn.
    bpy.ops.mesh.primitive_cube_add(location=(0, 1000, 15))
    fog = bpy.context.object
    fog.name = "fog"
    fog.scale = (1500, 1500, 15)
    fm = bpy.data.materials.new("fog")
    fm.use_nodes = True
    nt = fm.node_tree
    nt.nodes.remove(nt.nodes["Principled BSDF"])
    scat = nt.nodes.new("ShaderNodeVolumeScatter")
    scat.inputs["Anisotropy"].default_value = 0.6
    nt.links.new(scat.outputs["Volume"], nt.nodes["Material Output"].inputs["Volume"])
    fog.data.materials.append(fm)
    return sc, scat


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    vis_list = [float(v) for v in sys.argv[2:]] or [50, 100, 200, 400]
    sc, scat = build_scene()
    for v in vis_list:
        scat.inputs["Density"].default_value = MOR_K / v  # extinction = scattering, per metre
        sc.render.filepath = str(out / f"fog_{int(v)}m.png")
        bpy.ops.render.render(write_still=True)
        print("rendered", v, flush=True)


if __name__ == "__main__":
    main()
