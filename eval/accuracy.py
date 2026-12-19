"""KOHRA accuracy check on real KITTI road frames (camera 1.65 m high, level, fx 721.5 px).

A. Metric scale: does phone geometry turn the depth model's relative output into metres?
   Compared with the 3D distance KITTI's annotators give for every car, pedestrian and cyclist.
B. Visibility: fog with a known visibility is added to clear frames by the same Koschmieder law
   used for Foggy Cityscapes (Sakaridis et al. 2018), then KOHRA measures the foggy frame blind.
   Fog depth comes from KITTI's calibration and annotations, never from KOHRA's own depth model.
Usage: python eval/accuracy.py <kitti.parquet> <depth.onnx> [n_frames]
"""
import io, json, math, sys
import numpy as np
import pyarrow.parquet as pq
from PIL import Image

sys.path.insert(0, "backend/src")
import kohra_engine as E  # noqa: E402

HEIGHT = 1.65
# KITTI principal point sits 14.65 px above image centre (cy 172.85 of 375): same as a 1.16 deg downward tilt.
PITCH = math.degrees(math.atan((375 / 2 - 172.854) / 721.5377))
HFOV = math.degrees(2 * math.atan(1242 / 2 / 721.5377))
VIS_TARGETS = [50, 100, 200, 400]
AIR = np.array([0.80, 0.82, 0.85], np.float32)


def frames(path, n, offset=0):
    t = pq.read_table(path, columns=["image", "label"]).slice(offset, n).to_pylist()
    for row in t:
        yield row["image"]["bytes"], row["label"]


def main():
    path, model = sys.argv[1], sys.argv[2]
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 80
    offset = int(sys.argv[4]) if len(sys.argv) > 4 else 0  # frames 0-79 test; 200+ were used to calibrate
    dm = E.DepthModel(model)
    scale_err, vis_rows = [], []
    for raw, labels in frames(path, n, offset):
        full = Image.open(io.BytesIO(raw)).convert("RGB")
        img = E.load_image(raw, 640)
        H, W = img.shape[:2]
        sx = W / full.size[0]
        disp = dm.disparity(img)
        dg, f, y0 = E.ground_distance(H, W, HEIGHT, PITCH, HFOV)
        cols = np.arange(W)[None, :].repeat(H, 0)
        ground = (~np.isnan(dg)) & (dg > 3) & (dg < 60) & (np.abs(cols - W / 2) < W * 0.35)
        d, _, _ = E.metric_depth(disp, dg, ground)
        # A. per-object metric depth
        for ob in labels:
            if ob["type"] not in ("Car", "Pedestrian", "Cyclist", "Van", "Truck"):
                continue
            z = ob["location"][2]
            if not (4 < z < 70) or ob["occluded"] > 1 or ob["truncated"] > 0.3:
                continue
            x1, y1, x2, y2 = [v * sx for v in ob["bbox"]]
            if (x2 - x1) < 6 or (y2 - y1) < 6:
                continue
            ys, xs = slice(int((y1 + y2) / 2), max(int(y2) - 1, int((y1 + y2) / 2) + 1)), slice(int(x1 + (x2 - x1) * .3), int(x2 - (x2 - x1) * .3) + 1)
            est = float(np.median(d[ys, xs]))
            scale_err.append((est - z) / z)
        # B. synthetic fog with known visibility
        # Ground truth depth for the fog: the road plane from KITTI's calibrated geometry, every
        # annotated object at its annotated distance, everything above the horizon at least 300 m.
        dsyn = np.where(np.isnan(dg), np.maximum(d, 300), dg).astype(np.float32)
        for ob in labels:
            if ob["type"] == "DontCare":
                continue
            x1, y1, x2, y2 = [int(v * sx) for v in ob["bbox"]]
            dsyn[y1:y2 + 1, x1:x2 + 1] = np.minimum(dsyn[y1:y2 + 1, x1:x2 + 1], ob["location"][2])
        dsyn = np.clip(dsyn, 1, 3000)
        for V in VIS_TARGETS:
            beta = E.MOR_K / V
            t = np.exp(-beta * dsyn)[..., None]
            fog = np.clip(img * t + AIR * (1 - t), 0, 1).astype(np.float32)
            r = E.measure(fog, dm, height_m=HEIGHT, pitch_deg=PITCH, hfov_deg=HFOV)
            vis_rows.append({"true": V, "est": r.get("visibility_m") if r["ok"] else None,
                             "raw": E.MOR_K / r["beta_per_m"] * E.ROAD_PROFILE_GAIN if r["ok"] else None})
    se = np.abs(np.array(scale_err))
    raw = np.array([r["raw"] / r["true"] for r in vis_rows if r["raw"]])
    out = {"frames": n, "offset": offset, "uncalibrated_median_ratio": float(np.median(raw)), "objects": len(se), "hfov_deg": HFOV,
           "scale_abs_rel_median": float(np.median(se)), "scale_abs_rel_mean": float(se.mean()),
           "scale_within_25pct": float((se < .25).mean()), "scale_signed_median": float(np.median(scale_err)),
           "visibility": {}}
    for V in VIS_TARGETS:
        est = np.array([r["est"] for r in vis_rows if r["true"] == V and r["est"] is not None], float)
        tot = sum(1 for r in vis_rows if r["true"] == V)
        rel = np.abs(est - V) / V
        out["visibility"][V] = {"measured": len(est), "of": tot, "median_est": float(np.median(est)),
                                "abs_rel_median": float(np.median(rel)), "within_25pct": float((rel < .25).mean()),
                                "within_50pct": float((rel < .5).mean()), "class_correct": float(np.mean([E.fog_class(e) == E.fog_class(V) for e in est]))}
    print(json.dumps(out, indent=1))
    json.dump(out, open(f"eval/accuracy_{offset}.json", "w"), indent=1)


if __name__ == "__main__":
    main()
