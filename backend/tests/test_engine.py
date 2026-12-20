import math
import numpy as np
import pytest
import kohra_engine as E

H, W, HEIGHT, PITCH, HFOV = 360, 640, 1.3, 5.0, 65.0


def foggy_road(vis_m, road=0.22, air=0.86, seed=0):
    """A flat road seen from a phone, fogged by Koschmieder's law with a known visibility."""
    dg, _, _ = E.ground_distance(H, W, HEIGHT, PITCH, HFOV)
    beta = E.MOR_K / vis_m
    t = np.where(np.isnan(dg), 0.0, np.exp(-beta * np.nan_to_num(dg, nan=1e9)))
    rng = np.random.default_rng(seed)
    albedo = road + rng.normal(0, 0.015, (H, W))
    lum = albedo * t + air * (1 - t)
    return np.clip(np.repeat(lum[..., None], 3, 2), 0, 1).astype(np.float32), dg


@pytest.mark.parametrize("vis", [40, 80, 150, 250])
def test_road_profile_recovers_visibility(vis):
    img, dg = foggy_road(vis)
    beta, A, Lr = E.road_profile(img, dg)
    assert abs(E.MOR_K / beta - vis) / vis < 0.1
    assert abs(A - 0.86) < 0.03 and abs(Lr - 0.22) < 0.05


@pytest.mark.parametrize("vis", [60, 150])
def test_measure_end_to_end_without_depth_model(vis):
    img, _ = foggy_road(vis)
    r = E.measure(img, None, height_m=HEIGHT, pitch_deg=PITCH, hfov_deg=HFOV)
    assert r["ok"] and r["method"] == "road-profile"
    expected = vis / E.ROAD_PROFILE_GAIN  # calibrated toward short readings
    assert abs(r["visibility_m"] - expected) / expected < 0.15
    lo, hi = r["visibility_range_m"]
    assert lo <= r["visibility_m"] <= hi


def test_denser_fog_reads_lower():
    vals = [E.measure(foggy_road(v)[0], None, HEIGHT, PITCH, HFOV)["visibility_m"] for v in (50, 100, 200)]
    assert vals[0] < vals[1] < vals[2]


def test_ground_distance_matches_trigonometry():
    dg, f, y0 = E.ground_distance(H, W, HEIGHT, PITCH, HFOV)
    row = H - 1
    ang = math.radians(PITCH) + math.atan((row - H / 2) / f)
    assert dg[row, 0] == pytest.approx(HEIGHT / math.tan(ang), rel=1e-4)
    assert np.isnan(dg[0, 0])  # sky has no ground distance


def test_metric_depth_recovers_scale_and_shift():
    dg, _, _ = E.ground_distance(H, W, HEIGHT, PITCH, HFOV)
    ground = np.isfinite(dg) & (dg > 3) & (dg < 60)
    disp = np.where(np.isfinite(dg), 4.0 / np.nan_to_num(dg, nan=1e9) + 0.07, 0.07).astype(np.float32)
    d, scale, shift = E.metric_depth(disp, dg, ground)
    assert scale == pytest.approx(4.0, rel=0.02) and shift == pytest.approx(0.07, abs=0.005)
    assert np.allclose(d[ground], dg[ground], rtol=0.03)


def test_dark_channel_transmission_orders_by_fog():
    img, _ = foggy_road(80)
    t, A = E.transmission(img)
    assert t[-1].mean() > t[H // 2 + 5].mean()  # near road clearer than far road
    assert 0.8 < A.mean() < 0.9


def test_safe_speed_and_classes():
    assert E.safe_speed_kmh(20) < E.safe_speed_kmh(50) < E.safe_speed_kmh(200)
    v = E.safe_speed_kmh(100) / 3.6  # must stop within half the visibility
    assert v * 2.0 + v * v / (2 * 0.4 * 9.81) == pytest.approx(50, rel=0.02)
    assert E.fog_class(30) == "Very dense fog" and E.fog_class(150) == "Dense fog" and E.fog_class(5000) == "Clear"


def colour_fog(vis_m, alpha, air=0.86, seed=1):
    """Each channel fades with its own extinction beta_c = beta * (lambda_c / 550 nm) ** -alpha."""
    dg, _, _ = E.ground_distance(H, W, HEIGHT, PITCH, HFOV)
    rng = np.random.default_rng(seed)
    albedo = 0.22 + rng.normal(0, 0.015, (H, W))
    dd = np.nan_to_num(dg, nan=1e9)
    chans = []
    for lam in E.CAMERA_LAMBDA_NM:
        t = np.where(np.isnan(dg), 0.0, np.exp(-E.MOR_K / vis_m * (lam / 550.0) ** -alpha * dd))
        chans.append(albedo * t + air * (1 - t))
    return np.clip(np.stack(chans, 2), 0, 1).astype(np.float32), dg


@pytest.mark.parametrize("alpha,kind", [(-0.5, "fog"), (0.0, "fog"), (1.5, "smog haze")])
def test_aerosol_tells_fog_from_smog(alpha, kind):
    img, dg = colour_fog(100, alpha)
    beta = E.road_profile(img, dg)[0]
    r = E.aerosol(img, dg, None, beta)
    assert abs(r["angstrom"] - alpha) <= 0.3 and r["aerosol"] == kind


def test_frames_without_a_usable_scene_never_crash():
    rng = np.random.default_rng(0)
    for img in (np.full((240, 320, 3), 0.5, np.float32), np.zeros((240, 320, 3), np.float32),
                rng.random((240, 320, 3), dtype=np.float32)):
        for pitch in (-20.0, 5.0, 40.0):
            r = E.measure(img, None, 1.3, pitch, 65.0)
            assert r["ok"] in (True, False) and (r["ok"] or r["reason"])
