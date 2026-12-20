# KOHRA

**Your phone can see through fog, and tell you in metres where your sight ends.**

[![CI](https://github.com/let-the-dreamers-rise/kohra/actions/workflows/ci.yml/badge.svg)](https://github.com/let-the-dreamers-rise/kohra/actions/workflows/ci.yml)
[![Built on AWS](https://img.shields.io/badge/built%20on-AWS-ff9900?logo=amazonwebservices&logoColor=white)](docs/architecture.md)
[![Accuracy](https://img.shields.io/badge/accuracy-tested%20on%20KITTI-5b8def)](docs/accuracy.md)

**Live app:** [https://zcfuz2kbt4.execute-api.ap-south-1.amazonaws.com/api/](https://zcfuz2kbt4.execute-api.ap-south-1.amazonaws.com/api/) (open it on a phone) · **Demo video:** _coming_ · **Architecture:** [docs/architecture.md](docs/architecture.md) · **Accuracy:** [docs/accuracy.md](docs/accuracy.md) · **Run it locally, no AWS account:** `python scripts/local.py --model depth_anything_v2_vits.onnx`

It is 5:40 AM on the Agra–Lucknow Expressway in late December. The headlights hit a white wall. Is it 30 m or 300 m? At 80 km/h that is the difference between stopping and the 40-car pile-ups that make the news every winter. In 2022, **14,583 people died in road crashes in fog and mist in India** (MoRTH, *Road Accidents in India 2022*). The instrument that measures visibility on a runway costs about ₹25 lakh. No driver has one.

KOHRA turns the phone already on the dashboard into that instrument.

## What it does

| | |
|---|---|
| **Measure** | Point the phone at the road. KOHRA reads the fog's visibility in metres, gives the uncertainty band, and turns it into a safe speed: the speed at which you can stop inside half of what you can see. |
| **Fog or smog** | From the same photo, KOHRA tells water fog (slow down, it can lift fast) from smog haze (wear a mask) by how the red, green and blue light fade. This follows a May 2026 finding that real fog reverses the camera's colour order. |
| **See through** | A live WebGL dehaze splits the screen into "you see" and "KOHRA sees". A red line on the road marks **"You are blind beyond 112 m"**, with a distance ruler painted on the tarmac from the phone's own tilt. |
| **Fog radar** | Every phone reading and 45 airport instruments (METAR, refreshed every 10 minutes) on one live map of north India. |
| **Fog Ahead** | Tell KOHRA your trip. When any phone or airport on your route reports under 200 m, you get an email warning before you drive into it. |
| **Walk mode** | For blind and low-vision pedestrians: KOHRA says out loud how far drivers can see you and how far a car needs to stop, and vibrates when it couldn't stop in time. It works with TalkBack and VoiceOver (and the braille displays they drive), mirrors each warning to a paired Wear OS or Apple Watch as a notification, answers earbud play/pause/next buttons, and installs to the home screen with a Walk mode shortcut. Hindi or English. |
| **Hands-free voice** | Dashcam mode measures every 5 seconds and speaks warnings in Hindi or English (Amazon Polly, Kajal neural voice). |

No app to install: it is a phone web app served from AWS over HTTPS, so camera and gyroscope just work.

## How the measurement works

Fog follows Koschmieder's law: light from something `d` metres away fades as `e^(−βd)` and is replaced by the fog's own glow. Visibility, as the WMO defines it, is `−ln(0.05) / β`: the distance at which a black object keeps 5% of its contrast.

KOHRA needs distances to recover `β`, and a phone has no laser. Instead:

1. **Phone geometry gives metres.** Camera height and the gyroscope's tilt put an exact distance on every row of road in the frame.
2. **The road's own brightness curve gives β.** As the road recedes it brightens toward the fog's glow. KOHRA fits Koschmieder's curve to that brightness, row by row, with a robust grid fit that shrugs off shadows and lane paint.
3. **A depth model checks what is road.** Depth Anything V2 (ONNX, on Lambda), scaled to metres by the same geometry, marks pixels that sit off the road plane (a car, a wall) so they never enter the fit. On scenes with too little road it takes over and fits the whole scene instead.

4. **The colours say fog or smog.** Each colour fades at its own rate, `β ∝ λ^−α`. Smog dims blue first (α ≈ 1–2). Fog dims every colour alike, and past about 92% humidity it reverses the order, giving α < 0 ([Sim et al. 2026](https://doi.org/10.1039/d5em00826c)). Earlier camera methods needed fixed targets at lidar-measured distances ([Kim & Noh 2021](https://doi.org/10.3390/s21217282)). KOHRA fits one shared β and α to the red, green and blue fades along the road. The papers and the test numbers are in [docs/research.md](docs/research.md).

It runs in about two seconds on a warm Lambda (CloudWatch REPORT lines, 3 GB). Full method and its limits: [Science page](web/src/pages/Science.tsx), [docs/accuracy.md](docs/accuracy.md).

## Accuracy, measured, not claimed

On 80 unseen KITTI road frames fogged to a known visibility, one photo each ([details](docs/accuracy.md)):

| True visibility | 50 m | 100 m | 200 m | 400 m |
|---|---|---|---|---|
| Median KOHRA reading | 53 m | 114 m | 225 m | 352 m |
| Within ±50% | 68% | 55% | 54% | 42% |

Phone geometry alone put the depth model's distances to 259 annotated road users at a median 19% from truth. One photo is a coarse reading. The medians are unbiased, which is why dashcam mode and the shared radar average many.

**Second test, in physically rendered fog.** KITTI's fog uses the same formula KOHRA inverts, so we also rendered a road inside real scattering fog with Blender's path tracer at seven known visibilities and measured each frame blind ([eval/blender_fog.py](eval/blender_fog.py)): 50 m read 48, 75 read 65, 100 read 81, 200 read 121, 400 read 146. Within 20% in dense fog; in lighter fog it under-reads, always toward "thicker than it is", the safe side for a warning. Why, and what we tried: [docs/research.md](docs/research.md#known-answer-test-in-path-traced-fog-blender).

## Built on AWS

```
Phone ─► API Gateway ─► Lambda (web) ─► S3 (app)
              └─► API Gateway ─► Lambda measure (ONNX model from S3) ─► DynamoDB (geohash cells, TTL, stream)
                               ├► Lambda radar / watch / speak (Polly) │
EventBridge (10 min) ─► Lambda METAR (45 airports) ─────────────────────┘
DynamoDB stream ─► Lambda alerts ─► SNS (per-trip filter policy) ─► email
```

Lambda (7 functions + ONNX Runtime layer), API Gateway HTTP API, DynamoDB (single table, GSI, TTL, Streams), S3 (2 buckets), an optional CloudFront distribution with Origin Access Control (`USE_CDN=true`; new accounts must be verified for CloudFront first, so the live demo serves the app from a Lambda behind the same HTTP API), an EventBridge schedule, SNS with filter policies, Amazon Polly neural voices. All in one AWS SAM template, deployed to `ap-south-1` (Mumbai). Why each piece is there: [docs/architecture.md](docs/architecture.md).

## What we set out to beat

We read the READMEs of the last WeMakeDevs x AWS winners before building. Each brought something real into the cloud: Suraksha a Galaxy Watch, Vayu an ESP32 air sensor, WristHeat a smartwatch's heart rate, Beacon a voice loop over live AWS incidents. All of them ship infrastructure as code, tests and CI, and KOHRA does too (SAM, 22 tests, GitHub Actions, a no-account local mode).

What KOHRA adds:

- **The sensor is physics, not a gadget.** No extra hardware: the camera and gyroscope every driver already carries become a calibrated optical instrument.
- **A known-answer test.** 320 foggy frames with a known visibility, a calibration split kept apart from the test split, and the misses published.
- **A live instrument to disagree with.** Airport transmissometer readings sit on the same map as phone readings.

## Run it

```bash
# Local, no AWS account (moto stands in for DynamoDB, S3, SNS)
cd web && npm ci && npm run build && cd ..
pip install numpy pillow onnxruntime boto3 "moto[dynamodb,s3,sns]"
python scripts/local.py --model depth_anything_v2_vits.onnx     # open http://localhost:8787

# Tests
cd backend && pytest -q tests

# Deploy to your AWS account
scripts/deploy.sh   # stack, depth model, web build, optional CloudFront with USE_CDN=true (works in AWS CloudShell)
```

The depth model is Depth Anything V2 Small (Apache-2.0), exported to ONNX by fabio-sim/Depth-Anything-ONNX.

## Honest limits

- KOHRA is a driving aid, not a certified instrument. It never tells you a speed is safe, only that a higher one is not.
- At night, headlight glare breaks the daylight fog model. KOHRA is built for dawn and day fog, which is when most fog crashes happen in north India.
- One frame past about 300 m is rough. See [docs/accuracy.md](docs/accuracy.md).

## Credits

Sample photos: *Transmission Gully Motorway driving in fog* (Wikimedia Commons, CC BY-SA 4.0), *Mahendra Highway* (Wikimedia Commons, CC BY-SA 4.0), a car in fog (Unsplash licence). Basemap © CARTO, © OpenStreetMap contributors. Routes by OSRM. Airport data: NOAA Aviation Weather Center.

**AI tools used:** Claude (Anthropic) as a coding and research assistant. Depth Anything V2 is the depth model inside the product.
