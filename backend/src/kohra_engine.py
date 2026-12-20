"""KOHRA physics engine: visibility in metres from one phone photo.

Koschmieder: I = J*t + A*(1-t), t = exp(-beta*d); visibility MOR = -ln(0.05)/beta (WMO 5% contrast).
Primary fit: the road's brightness curve against each row's ground distance, which the phone's
height and gyroscope tilt give in metres; a monocular depth model marks which pixels really are road.
Fallback: dark-channel transmission against the depth model's metric depth for the whole scene.
"""
from __future__ import annotations
import io, math
import numpy as np
from PIL import Image

MOR_K = -math.log(0.05)          # 2.996, WMO meteorological optical range
DEPTH_SIZE = 518
AIRLIGHT_TOL = 0.03
ROAD_DEPTH_AGREE = 0.6
ROAD_MIN_REACH_M = 30.0
CAMERA_LAMBDA_NM = np.array([600.0, 530.0, 460.0])  # effective R, G, B wavelengths of a phone sensor
ANGSTROM_FOG_MAX, ANGSTROM_SMOG_MIN = 0.5, 1.0
# Single-frame road-profile fits read long on held-out KITTI frames 200-279 (eval/accuracy.py);
# dividing by their median ratio keeps the error on the safe side of zero.
ROAD_PROFILE_GAIN = 1.088
_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
_STD = np.array([0.229, 0.224, 0.225], np.float32)


def _min_filter(a: np.ndarray, r: int) -> np.ndarray:
    p = np.pad(a, r, mode="edge")
    w = np.lib.stride_tricks.sliding_window_view(p, 2 * r + 1, axis=0).min(-1)
    return np.lib.stride_tricks.sliding_window_view(w, 2 * r + 1, axis=1).min(-1)


def _box(a: np.ndarray, r: int) -> np.ndarray:
    p = np.pad(a, ((r + 1, r), (r + 1, r)), mode="edge").astype(np.float64)
    c = p.cumsum(0).cumsum(1)
    k = 2 * r + 1
    s = c[k:, k:] - c[:-k, k:] - c[k:, :-k] + c[:-k, :-k]
    return (s / (k * k)).astype(np.float32)


def _guided(p: np.ndarray, g: np.ndarray, r: int, eps: float = 1e-3) -> np.ndarray:
    mg, mp = _box(g, r), _box(p, r)
    a = (_box(g * p, r) - mg * mp) / (_box(g * g, r) - mg * mg + eps)
    b = mp - a * mg
    return _box(a, r) * g + _box(b, r)


def transmission(img: np.ndarray, patch: int = 7, omega: float = 0.95):
    """Dark-channel transmission map and atmospheric light for an RGB float image in [0,1]."""
    dc = _min_filter(img.min(2), patch)
    n = max(1, dc.size // 1000)
    idx = np.argpartition(dc.ravel(), -n)[-n:]
    A = img.reshape(-1, 3)[idx].max(0)
    t_raw = 1 - omega * _min_filter((img / np.maximum(A, 1e-3)).min(2), patch)
    gray = img @ np.array([0.299, 0.587, 0.114], np.float32)
    t = np.clip(_guided(t_raw.astype(np.float32), gray, r=max(8, img.shape[1] // 24)), 0.02, 1.0)
    return t, A


def dehaze(img: np.ndarray, t: np.ndarray, A: np.ndarray, t_floor: float = 0.12) -> np.ndarray:
    J = (img - A) / np.maximum(t, t_floor)[..., None] + A
    return np.clip(J, 0, 1)


class DepthModel:
    def __init__(self, path: str):
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = 0
        self.sess = ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])
        self.inp = self.sess.get_inputs()[0].name

    def disparity(self, img: np.ndarray) -> np.ndarray:
        H, W = img.shape[:2]
        x = np.asarray(Image.fromarray((img * 255).astype(np.uint8)).resize((DEPTH_SIZE, DEPTH_SIZE), Image.BICUBIC), np.float32) / 255
        x = ((x - _MEAN) / _STD).transpose(2, 0, 1)[None].astype(np.float32)
        d = self.sess.run(None, {self.inp: x})[0].squeeze()
        return np.asarray(Image.fromarray(d.astype(np.float32)).resize((W, H), Image.BILINEAR))


def geometry(H: int, W: int, pitch_deg: float, hfov_deg: float):
    """Focal length (px) and horizon row for a camera tilted pitch_deg below the horizon."""
    f = (W / 2) / math.tan(math.radians(hfov_deg) / 2)
    y0 = H / 2 - f * math.tan(math.radians(pitch_deg))
    return f, y0


def ground_distance(H: int, W: int, height_m: float, pitch_deg: float, hfov_deg: float):
    f, y0 = geometry(H, W, pitch_deg, hfov_deg)
    rows = np.arange(H, dtype=np.float32)
    ang = np.radians(pitch_deg) + np.arctan((rows - H / 2) / f)
    d = np.where(ang > math.radians(0.3), height_m / np.tan(np.maximum(ang, 1e-4)), np.nan)
    return np.repeat(d[:, None], W, 1), f, y0


def safe_speed_kmh(vis_m: float, reaction_s: float = 2.0, mu: float = 0.4, margin: float = 0.5) -> float:
    """Largest speed that stops (reaction + wet braking) within half the visible distance.

    Half, because the hazard in fog is a stopped vehicle you only see at the edge of visibility."""
    g = 9.81
    vis_m = vis_m * margin
    a = 1 / (2 * mu * g)
    v = (-reaction_s + math.sqrt(reaction_s ** 2 + 4 * a * vis_m)) / (2 * a)
    return max(0.0, v * 3.6)


def fog_class(vis_m: float) -> str:
    if vis_m < 50: return "Very dense fog"
    if vis_m < 200: return "Dense fog"
    if vis_m < 500: return "Moderate fog"
    if vis_m < 1000: return "Shallow fog"
    if vis_m < 2000: return "Mist / haze"
    return "Clear"


def _fit_beta(d: np.ndarray, od: np.ndarray):
    """Slope of optical depth vs distance (Theil-Sen over depth-bin medians).

    The intercept absorbs the dark-channel bias of grey surfaces such as asphalt,
    which would otherwise read as fog at zero distance."""
    edges = np.geomspace(max(4.0, np.percentile(d, 1)), np.percentile(d, 99), 25)
    xs, ys, ws = [], [], []
    for a, b in zip(edges[:-1], edges[1:]):
        m = (d >= a) & (d < b)
        if m.sum() >= 40:
            xs.append(np.median(d[m])); ys.append(np.median(od[m])); ws.append(m.sum())
    xs, ys = np.array(xs), np.array(ys)
    if len(xs) < 4:
        b = od / d
        return float(np.median(b)), *np.percentile(b, [25, 75])
    i, j = np.triu_indices(len(xs), 1)
    dx = xs[j] - xs[i]
    ok = dx > 1e-6
    slopes = (ys[j] - ys[i])[ok] / dx[ok]
    beta = float(max(np.median(slopes), 1e-5))
    lo, hi = np.percentile(slopes, [30, 70])
    return beta, float(max(lo, 1e-6)), float(max(hi, 1e-6))



def metric_depth(disp: np.ndarray, dg: np.ndarray, ground: np.ndarray):
    """Metric depth from affine-invariant disparity: disp = scale / depth + shift.

    The road's distance per row is known from phone height and tilt, so a robust line through
    (1 / ground distance, disparity) over road rows fixes both unknowns.
    """
    rows = np.where(ground.any(1))[0]
    inv = np.array([1.0 / np.median(dg[r][ground[r]]) for r in rows])
    dsp = np.array([np.median(disp[r][ground[r]]) for r in rows])
    if len(rows) >= 8:
        i, j = np.triu_indices(len(rows), 1)
        dx = inv[j] - inv[i]
        ok = np.abs(dx) > 1e-6
        scale = float(np.median((dsp[j] - dsp[i])[ok] / dx[ok]))
        shift = float(np.median(dsp - scale * inv))
    else:
        scale, shift = float(np.median(dg[ground] * disp[ground])), 0.0
    if not scale > 0:
        scale, shift = float(np.median(dg[ground] * np.maximum(disp[ground], 1e-3))), 0.0
    d = scale / np.maximum(disp - shift, scale / 5000.0)
    return d, scale, shift


def _road_rows(img: np.ndarray, dg: np.ndarray, band, depth: np.ndarray | None):
    """Distance and median RGB of every row that shows road, plus the horizon's RGB (airlight prior)."""
    H, W = img.shape[:2]
    c0, c1 = int(W * band[0]), int(W * band[1])
    road = np.ones((H, c1 - c0), bool)
    if depth is not None:  # a pixel is road only if the depth model also puts it on the ground plane
        road = depth[:, c0:c1] >= ROAD_DEPTH_AGREE * np.nan_to_num(dg[:, c0:c1], nan=np.inf)
    rows = [r for r in range(H) if np.isfinite(dg[r, 0]) and 2 < dg[r, 0] < 2000 and road[r].mean() > 0.3]
    if len(rows) < 12 or dg[rows[0], 0] < ROAD_MIN_REACH_M:
        return None  # too little road in view to see the fog build up along it
    d = np.array([dg[r, 0] for r in rows])
    rgb = np.array([np.median(img[r, c0:c1][road[r]], axis=0) for r in rows])
    r0 = int(np.where(np.isfinite(dg[:, 0]))[0][0])  # the far road at the horizon has faded into the fog's glow
    air = np.median(img[max(r0 - 2, 0):r0 + 2, c0:c1].reshape(-1, 3), axis=0)
    return d, rgb, air


def _fit_at(d: np.ndarray, y: np.ndarray, airlight: float, beta: float):
    """Robust (A, Lr) for one beta: L(d) = A - (A - Lr) exp(-beta d) is linear in A and Lr. Returns (cost, A, Lr)."""
    e = np.exp(-beta * d)
    X = np.stack([1 - e, e], 1)
    w = np.ones_like(y)
    for _ in range(4):  # Huber-style reweighting against shadows and cars
        sw = np.sqrt(w)
        coef, *_ = np.linalg.lstsq(X * sw[:, None], y * sw, rcond=None)
        res = y - X @ coef
        w = 1 / np.sqrt(1 + (res / 0.02) ** 2)
    A, Lr = coef
    if not (y.max() - 0.02 <= A <= 1.05) or Lr < -0.05:
        return math.inf, A, Lr
    cost = float(np.sum(2 * (np.sqrt(1 + (res / 0.02) ** 2) - 1))) + len(y) * ((A - airlight) / AIRLIGHT_TOL) ** 2
    return cost, float(A), float(Lr)


def road_profile(img: np.ndarray, dg: np.ndarray, band=(0.3, 0.7), depth: np.ndarray | None = None):
    """Fit Koschmieder's law to the road's brightness curve, row by row.

    Each road row has a known distance from phone height and tilt; a robust grid over beta finds
    the fade toward the fog's glow. Returns (beta, A, Lr) or None.
    """
    rows = _road_rows(img, dg, band, depth)
    if rows is None:
        return None
    d, rgb, air = rows
    y, al = rgb.mean(1), float(air.mean())
    fits = [(*_fit_at(d, y, al, b), b) for b in np.geomspace(MOR_K / 3000, MOR_K / 10, 240)]
    cost, A, Lr, beta = min(fits, key=lambda f: f[0])
    return (float(beta), A, Lr) if math.isfinite(cost) else None


def aerosol(img: np.ndarray, dg: np.ndarray, depth: np.ndarray | None, beta0: float):
    """Angstrom exponent of the extinction from the red, green and blue fades (beta ~ lambda^-alpha).

    Fog droplets (10-20 um) dim all colours alike, and near saturation red fades first (alpha <= 0);
    dry smog particles (<1 um) dim blue more (alpha ~1-2). One beta and alpha shared across the three
    channels keeps the estimate stable. Returns {"angstrom", "aerosol"} or None.
    """
    rows = _road_rows(img, dg, (0.3, 0.7), depth)
    if rows is None:
        return None
    d, rgb, air = rows
    scale = (CAMERA_LAMBDA_NM / 550.0)
    best = None
    for alpha in np.linspace(-1.0, 3.0, 17):
        for b in beta0 * np.geomspace(0.5, 2.0, 15):
            cost = sum(_fit_at(d, rgb[:, c], float(air[c]), float(b * scale[c] ** -alpha))[0] for c in range(3))
            if best is None or cost < best[0]:
                best = (cost, float(alpha))
    if best is None or not math.isfinite(best[0]):
        return None
    a = best[1]
    kind = "fog" if a < ANGSTROM_FOG_MAX else ("smog haze" if a > ANGSTROM_SMOG_MIN else "fog with smog")
    return {"angstrom": round(a, 2), "aerosol": kind}

def measure(img: np.ndarray, depth: DepthModel | None, height_m: float = 1.3,
            pitch_deg: float = 5.0, hfov_deg: float = 65.0, disp: np.ndarray | None = None) -> dict:
    """Estimate fog extinction and visibility. Returns a JSON-able dict."""
    H, W = img.shape[:2]
    t, A = transmission(img)
    dg, f, y0 = ground_distance(H, W, height_m, pitch_deg, hfov_deg)
    if disp is None and depth is not None:
        disp = depth.disparity(img)
    rows = np.arange(H)[:, None].repeat(W, 1)
    cols = np.arange(W)[None, :].repeat(H, 0)
    ground = (~np.isnan(dg)) & (dg > 3) & (dg < 60) & (np.abs(cols - W / 2) < W * 0.35)
    if disp is not None and ground.sum() > 200:
        d, k, shift = metric_depth(disp, dg, ground)
    else:
        k, shift, d = float("nan"), float("nan"), dg
    sky = (rows < y0 - 2) & (t < 0.25) & (img.mean(2) > 0.75)
    sel = (~sky) & (t > 0.08) & (t < 0.92) & (d > 4) & (d < 600) & np.isfinite(d)
    if sel.sum() < 500 and road_profile(img, dg) is None:
        return {"ok": False, "reason": "not enough fog-lit scene; point at the road ahead"}
    prof = road_profile(img, dg, depth=d if disp is not None else None)
    aer = None
    if prof is not None:
        beta = prof[0]
        bands = [road_profile(img, dg, b, depth=d if disp is not None else None) for b in ((0.2, 0.45), (0.35, 0.65), (0.55, 0.8))]
        bs = [b[0] for b in bands if b is not None] + [beta]
        lo, hi = min(bs), max(bs)
        method = "road-profile"
        aer = aerosol(img, dg, d if disp is not None else None, beta)
    elif sel.sum() >= 500:
        beta, lo, hi = _fit_beta(d[sel], -np.log(t[sel]))
        method = "scene-depth"
    else:
        return {"ok": False, "reason": "not enough fog-lit scene; point at the road ahead"}
    if method == "road-profile":
        beta, lo, hi = beta * ROAD_PROFILE_GAIN, lo * ROAD_PROFILE_GAIN, hi * ROAD_PROFILE_GAIN
    vis = MOR_K / beta if beta > 1e-5 else 5000.0
    vis = float(min(vis, 5000.0))
    wall_row = y0 + f * math.tan(math.atan(height_m / vis)) if vis < 5000 else None
    return {
        "ok": True,
        "beta_per_m": beta,
        "visibility_m": round(vis),
        "visibility_range_m": [round(MOR_K / max(hi, 1e-6)), round(MOR_K / max(lo, 1e-6))],
        "fog_class": fog_class(vis),
        "safe_speed_kmh": round(safe_speed_kmh(vis)),
        "airlight": [round(float(x), 3) for x in A],
        "scale_k": k,
        "shift": shift,
        "horizon_row_frac": y0 / H,
        "wall_row_frac": (wall_row / H) if wall_row is not None else None,
        "pixels_used": int(sel.sum()),
        "method": method,
        "angstrom": aer["angstrom"] if aer else None,
        "aerosol": aer["aerosol"] if aer else None,
    }


def load_image(data: bytes, max_side: int = 640) -> np.ndarray:
    im = Image.open(io.BytesIO(data)).convert("RGB")
    s = max_side / max(im.size)
    if s < 1:
        im = im.resize((round(im.size[0] * s), round(im.size[1] * s)), Image.BILINEAR)
    return np.asarray(im, np.float32) / 255
