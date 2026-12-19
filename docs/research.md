# The research behind KOHRA

KOHRA rests on published atmospheric optics. This page lists the papers each part comes from, and what KOHRA adds that they did not do.

## 1. Visibility from a camera (Koschmieder)

- A camera pixel at distance d mixes the object's light with fog glow: I = J·e^(−βd) + A·(1 − e^(−βd)). Meteorological optical range is MOR = 3.0/β (5% contrast, WMO).
- Road cameras have used this since [Hautière et al. 2006](https://doi.org/10.1007/s00138-005-0011-1) (not read in full). Their onboard camera knows its height and tilt, so it gets the distance of each road row from geometry. KOHRA uses the same geometry, but from a phone's gyroscope. The phone can be held at any height and tilt.
- **Open problem: one camera cannot see depth.** Recent papers say that Koschmieder visibility needs metric scene depth, which a single camera does not give. Learned monocular depth is defined only up to scale. Their answer is stereo cameras (MDPI *Atmosphere* 16:1161, 2025; not read in full).
- **KOHRA's answer:** phone height and gyro tilt fix the metric scale of the road. A monocular depth model (Depth Anything V2) only decides which pixels are road.

## 2. Fog or smog, from the same frame (Ångström exponent)

- Extinction follows β(λ) ∝ λ^−α. Small smog and haze particles (well under 1 µm) scatter blue more than red, so α is about 1 to 2. Delhi's winter aerosol averages α ≈ 1.19 in sun-photometer records ([Attri et al. 2016](https://doi.org/10.54302/mausam.v67i3.1378) (not read in full)).
- Fog droplets are 10 to 20 times larger than the wavelength, so they dim all colours almost alike (α ≈ 0).
- **Newest finding (May 2026):** [Sim et al. 2026](https://doi.org/10.1039/d5em00826c) (not read in full) measured fog with an RGB camera in Daejeon, Korea. The red, green and blue extinctions **reverse their order** once relative humidity passes about 92%, so α turns **negative** in real fog. It climbs back above zero as the fog dries into haze. Köhler–Mie simulations put the reversal near 98% RH.
- The same group's earlier method, [Kim & Noh 2021](https://doi.org/10.3390/s21217282), reports a negative RGB Ångström exponent on foggy days. However, it needs **fixed dark targets at known distances**, measured by lidar, and a camera that never moves.
- **What KOHRA adds:** it measures α with no fixed targets and no lidar. The phone's own geometry gives the distance of every road row, so the red, green and blue fades are each fitted along the road. One β and one α are shared across the three channels. The readout labels the air: α below 0.5 means **water fog** (slow down), α above 1.0 means **smog haze** (wear a mask), and values in between mean fog with smog.

## 3. Phones as atmospheric sensors

- [Snik et al. 2014](https://doi.org/10.1002/2014GL061462) (not read in full) turned about 3,000 smartphones into aerosol sensors (iSPEX, Netherlands). A single reading was noisy. Averaged over many people and over time, the maps matched satellite data and an AERONET station.
- KOHRA's Fog Radar works the same way. It merges many phone readings per map cell (geohash) on AWS and checks them against airport METAR visibility.

## How well the colour split works (synthetic test)

The test used 25 unseen KITTI road frames. Each was fogged at 80 m and 200 m with a known α, and the same engine was run on every frame (`eval/`, frames 300–324):

| True α | Frames | Median read α | One reading on the right side | Median of 5 readings on the right side | Median of 5 on the wrong side |
|---|---|---|---|---|---|
| −0.4 (saturated fog) | 38 | −0.25 | 68% | 82% | 5% |
| 0.0 (fog) | 38 | 0.25 | 64% | 74% | 3% |
| 1.3 (smog) | 37 | 1.25 | 57% | 62% | 6% |

The middle "fog with smog" band takes the rest. One photo is a hint. KOHRA therefore labels the air from the median of the last 5 readings (25 s in dashcam mode). With that median, fog is read as smog, or smog as fog, at most 6% of the time. The median-of-5 figures come from resampling readings across frames. Five readings from one drive are more alike than that, so the field figure may be somewhat lower.

## Known-answer test in path-traced fog (Blender)

KITTI's fog is added with Koschmieder's own formula, so it can't catch a mistake in that model. For an independent check, `eval/blender_fog.py` renders a straight road inside a 30 m deep layer of scattering fog with Blender Cycles' volume path tracer (multiple scattering, forward-peaked phase function g = 0.6, overcast sky). The fog's extinction is set from a chosen visibility; KOHRA then measures each frame blind with the phone's height and tilt (`eval/blender_measure.py`, results in `eval/blender_heldout.json`).

| Rendered visibility | 50 m | 75 m | 100 m | 150 m | 200 m | 300 m | 400 m |
|---|---|---|---|---|---|---|---|
| KOHRA reads | 48 m | 65 m | 81 m | 102 m | 121 m | 140 m | 146 m |
| Error | −4% | −13% | −19% | −32% | −40% | −53% | −64% |

Every frame was correctly labelled water fog by the colour test. In the dense fog that kills people (under 100 m) KOHRA is within 20%. Beyond that it under-reads, and always in the safe direction: it says the fog is thicker than it is. The renders show why: dry asphalt reflects more sky at grazing angles, so the far road brightens even in clear air (a clear-air render reads 91 m), and at 640 px everything past 150 m sits in the last four rows above the horizon. We tried a fit with a grazing-sheen term; it fixed the renders at 100 to 200 m but over-read KITTI by 40 to 60%, so we kept the current estimator.

![Path-traced fog at 50, 100, 200 and 400 m](img/blender-fog-grid.jpg)

## Honest limits

- The Ångström thresholds come from the physics and the papers above. KOHRA's test of them is synthetic: KITTI road frames fogged with a known α (see `docs/accuracy.md`). They have not yet been checked against a field instrument.
- Phone white balance and tone curves differ between camera apps. They can shift α, so the label stays a hint and the visibility number does not depend on it.
