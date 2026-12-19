# How accurate is KOHRA?

We test the engine on **real road photos with a known answer**, not on photos we picked because they looked good. The script is [`eval/accuracy.py`](../eval/accuracy.py), and the raw numbers are in [`eval/accuracy_heldout.json`](../eval/accuracy_heldout.json).

## Test bench

- **Photos:** KITTI object-detection frames (Geiger et al., CVPR 2012), taken from a car with a calibrated camera 1.65 m above the road. KITTI's licence is CC BY-NC-SA 3.0. We report numbers only; no KITTI image is in this repository.
- **Fog with a known visibility:** clear frames are fogged by Koschmieder's law, the same way as Foggy Cityscapes (Sakaridis et al., IJCV 2018). Fog depth comes from KITTI's calibration (the road plane) and its human-annotated 3D distances for every car, van, truck, pedestrian and cyclist, never from KOHRA's own depth model.
- **Blind measurement:** KOHRA sees only the foggy frame plus the camera height and tilt, which is exactly what a phone gives it.
- **Split:** the single calibration constant (`ROAD_PROFILE_GAIN = 1.088`) was set on frames 200 to 279. Every number below is from frames 0 to 79, which played no part in tuning.

## Results on 80 unseen frames, one photo each

| True visibility | Median KOHRA reading | Median error | Within ±25% | Within ±50% |
|---|---|---|---|---|
| 50 m (very dense) | 53 m | 26% | 47% | 68% |
| 100 m (dense) | 114 m | 34% | 39% | 55% |
| 200 m (dense/moderate) | 225 m | 41% | 33% | 54% |
| 400 m (moderate) | 352 m | 59% | 28% | 42% |

KOHRA measured all 320 foggy frames; none was refused.

**Metric scale from phone geometry.** Over 259 annotated road users 4 to 70 m away, the depth model, scaled by nothing but camera height and tilt, put them at a median 19% from the distance KITTI annotated from laser scans (60% within ±25%). This is the step that lets a ₹10,000 phone give metres rather than a relative haze score.

## What this means, plainly

- **One photo is a coarse reading:** typically within about a third of the true value in the fog that kills (under 200 m), and it gets worse past 300 m, where the road near the horizon covers only a few pixel rows.
- **The middle is unbiased:** medians land within 15% of the truth at every level, so averaging many readings works. Dashcam mode takes one every 5 seconds, and the fog radar pools every phone in the same geohash cell.
- **KITTI is a harsh case:** sunny, hard shadows, bright concrete. Fog mornings are overcast and evenly lit, which suits a road-brightness fit better. We have not yet shown that with a measured number. The live check is the airport cross-check below.
- **It says when not to trust itself:** with under 30 m of visible road, KOHRA drops the road fit, falls back to the whole-scene estimate, and shows the uncertainty band.

## Live cross-check against airport instruments

Every 10 minutes an EventBridge job reads the METAR visibility of 45 Indian airports from aviationweather.gov. Those numbers come from runway transmissometers and forward-scatter sensors. Phone readings and airport readings sit on the same fog radar map, so a reading near an airport can be checked against an instrument at a glance.

## Reproduce

```bash
python eval/accuracy.py <kitti-train-shard.parquet> depth_anything_v2_vits.onnx 80 0     # held-out
python eval/accuracy.py <kitti-train-shard.parquet> depth_anything_v2_vits.onnx 80 200   # calibration split
```

The shard is `nateraw/kitti`, `data/train-00000-of-00013-5723231dc9089e69.parquet`, on Hugging Face.
