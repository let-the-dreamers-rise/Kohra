"""Measure Blender path-traced fog frames blind and compare with the visibility they were rendered at.
Usage: python eval/blender_measure.py <frames_dir> <depth.onnx> [out.json]"""
import json, re, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend" / "src"))
import kohra_engine as E  # noqa: E402

CAM_H, PITCH, HFOV = 1.2, 2.0, 65.0  # must match eval/blender_fog.py

frames, model = Path(sys.argv[1]), E.DepthModel(sys.argv[2])
rows = []
for p in sorted(frames.glob("fog_*m*.png"), key=lambda q: int(re.findall(r"\d+", q.name)[0])):
    true = int(re.findall(r"\d+", p.name)[0])
    r = E.measure(E.load_image(p.read_bytes()), model, CAM_H, PITCH, HFOV)
    est = r.get("visibility_m")
    rows.append({"frame": p.name, "true_m": true, "kohra_m": est, "range_m": r.get("visibility_range_m"),
                 "error_pct": round(100 * (est - true) / true, 1) if est else None, "method": r.get("method"), "aerosol": r.get("aerosol")})
    print(rows[-1], flush=True)
if len(sys.argv) > 3:
    Path(sys.argv[3]).write_text(json.dumps(rows, indent=1))
