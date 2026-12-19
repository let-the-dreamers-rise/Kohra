import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Measurement } from '../api';
import { fogClass, fogColor, hazeMap, horizonRow, liveVisibility, rowForDistance, safeSpeedKmh, type Geometry, type HazeMap } from '../lib/fog';
import { SeeThrough } from '../lib/seeThrough';

const SAMPLES = [
  { id: 'motorway', label: 'Motorway, dense fog', src: '/samples/motorway-fog.jpg', pitch: 2.2, height: 1.3 },
  { id: 'car', label: 'Roadside, thick fog', src: '/samples/car-fog.jpg', pitch: 2.0, height: 1.2 },
  { id: 'highway', label: 'Highway, morning fog', src: '/samples/highway-fog.jpg', pitch: -14, height: 1.4 },
];
const SMALL_W = 160;

type Src = { kind: 'camera' } | { kind: 'sample'; i: number };

// A single frame's colour split is noisy; the median of the last few is far steadier (docs/research.md).
const AIR_WINDOW = 5;
const AEROSOL_LABEL: Record<string, string> = {
  fog: 'Water fog: all colours fade alike. Slow down, it can lift fast',
  'fog with smog': 'Fog with smog: wet haze. Slow down and wear a mask',
  'smog haze': 'Smog haze: blue fades first. Wear an N95 mask',
};

export default function Measure() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const glRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const small = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const renderer = useRef<SeeThrough | null>(null);
  const hm = useRef<HazeMap | null>(null);
  const [src, setSrc] = useState<Src>({ kind: 'sample', i: 0 });
  const [see, setSee] = useState(0.5);
  const [live, setLive] = useState<number | null>(null);
  const [result, setResult] = useState<Measurement | null>(null);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [voice, setVoice] = useState<'off' | 'en' | 'hi'>('off');
  const [err, setErr] = useState<string | null>(null);
  const [geo, setGeo] = useState<Geometry>({ heightM: 1.3, pitchDeg: 2.2, hfovDeg: 65 });
  const [gyro, setGyro] = useState(false);
  const [pos, setPos] = useState<{ lat: number; lon: number } | null>(null);
  const [share, setShare] = useState(true);
  const lastSpoken = useRef<number>(0);
  const alphas = useRef<number[]>([]);
  const [steadyAir, setSteadyAir] = useState<{ kind: string; alpha: number; n: number } | null>(null);
  useEffect(() => { alphas.current = []; setSteadyAir(null); }, [src]);
  const liveSmooth = useRef<number | null>(null);

  // sources
  useEffect(() => {
    let stream: MediaStream | null = null;
    setResult(null); setErr(null);
    if (src.kind === 'camera') {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
        .then((s) => { stream = s; if (videoRef.current) { videoRef.current.srcObject = s; videoRef.current.play(); } })
        .catch(() => { setErr('Camera blocked. Allow camera access, or try a sample.'); setSrc({ kind: 'sample', i: 0 }); });
      navigator.geolocation?.watchPosition((p) => setPos({ lat: p.coords.latitude, lon: p.coords.longitude }), () => {}, { enableHighAccuracy: true });
    } else {
      const s = SAMPLES[src.i];
      const im = new Image(); im.src = s.src; imgRef.current = im;
      setGeo((g) => ({ ...g, pitchDeg: s.pitch, heightM: s.height }));
    }
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, [src]);

  // gyroscope: pitch below horizon from device orientation (portrait)
  const enableGyro = useCallback(async () => {
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (DOE.requestPermission) { try { if ((await DOE.requestPermission()) !== 'granted') return; } catch { return; } }
    window.addEventListener('deviceorientation', (e) => {
      if (e.beta == null) return;
      const pitch = 90 - e.beta; // 0 = level with the horizon, positive = tilted down
      setGeo((g) => ({ ...g, pitchDeg: Math.max(-20, Math.min(40, g.pitchDeg * 0.8 + pitch * 0.2)) }));
    });
    setGyro(true);
  }, []);

  // render loop
  useEffect(() => {
    let raf = 0, frame = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const el: HTMLVideoElement | HTMLImageElement | null = src.kind === 'camera' ? videoRef.current : imgRef.current;
      if (!el || !glRef.current) return;
      const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
      const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
      if (!w || !h) return;
      if (!renderer.current) { try { renderer.current = new SeeThrough(glRef.current); } catch (e) { setErr(String(e)); return; } }
      const sw = SMALL_W, sh = Math.round((SMALL_W * h) / w);
      frame++;
      if (frame % 2 === 0 || !hm.current) {
        const c = small.current; c.width = sw; c.height = sh;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(el, 0, 0, sw, sh);
        hm.current = hazeMap(ctx.getImageData(0, 0, sw, sh).data, sw, sh, hm.current?.A);
        const v = liveVisibility(hm.current, geo);
        if (v != null) {
          liveSmooth.current = liveSmooth.current == null ? v : liveSmooth.current * 0.85 + v * 0.15;
          if (frame % 20 === 0) setLive(Math.round(liveSmooth.current));
        }
      }
      const H = hm.current!;
      renderer.current.draw(el, w, h, H.t, H.w, H.h, H.A, 1, see);
      drawOverlay(w, h);
    };
    const drawOverlay = (w: number, h: number) => {
      const c = overlayRef.current; if (!c) return;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const ctx = c.getContext('2d')!; ctx.clearRect(0, 0, w, h);
      const vis = result?.ok ? result.visibility_m : (src.kind === 'camera' ? liveSmooth.current : null);
      if (!vis) return;
      const s = w / 1000;
      // distance ruler on the road
      ctx.font = `${600} ${Math.round(13 * s * 1.4)}px "General Sans", system-ui`;
      let lastY = Infinity;
      const ywall = rowForDistance(vis, w, h, geo);
      for (const d of [5, 10, 25, 50, 100, 200]) {
        const y = rowForDistance(d, w, h, geo);
        if (y < horizonRow(w, h, geo) + 4 || y > h || lastY - y < 26 * s) continue;
        if (y > ywall - 60 * s && y < ywall + 22 * s) continue;
        lastY = y;
        const half = (w * 0.18 * 10) / Math.max(10, d) + w * 0.02;
        ctx.strokeStyle = d < vis ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.15)';
        ctx.lineWidth = 1.5 * s;
        ctx.beginPath(); ctx.moveTo(w / 2 - half, y); ctx.lineTo(w / 2 + half, y); ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillText(`${d} m`, w / 2 + half + 8 * s, y + 4 * s);
      }
      // the wall: where your sight ends
      const yw = rowForDistance(vis, w, h, geo);
      if (yw > 0 && yw < h) {
        const col = fogColor(vis);
        const grad = ctx.createLinearGradient(0, yw - h * 0.16, 0, yw);
        grad.addColorStop(0, 'rgba(255,45,85,0)'); grad.addColorStop(1, 'rgba(255,45,85,0.22)');
        ctx.fillStyle = grad; ctx.fillRect(0, yw - h * 0.16, w, h * 0.16);
        ctx.strokeStyle = col; ctx.lineWidth = 3 * s; ctx.shadowColor = col; ctx.shadowBlur = 18 * s;
        ctx.setLineDash([16 * s, 10 * s]);
        ctx.beginPath(); ctx.moveTo(0, yw); ctx.lineTo(w, yw); ctx.stroke(); ctx.setLineDash([]); ctx.shadowBlur = 0;
        const label = `YOU ARE BLIND BEYOND ${Math.round(vis)} m`;
        ctx.font = `700 ${Math.round(18 * s * 1.4)}px "Clash Display", system-ui`;
        const tw = ctx.measureText(label).width;
        const yl = Math.min(yw, h * 0.6); // keep the label clear of the readout card
        if (yl < yw) {
          ctx.strokeStyle = col; ctx.lineWidth = 1.5 * s;
          ctx.beginPath(); ctx.moveTo(w / 2, yl - 14 * s); ctx.lineTo(w / 2, yw); ctx.stroke();
        }
        ctx.fillStyle = 'rgba(10,10,14,0.72)';
        ctx.beginPath(); ctx.roundRect(w / 2 - tw / 2 - 16 * s, yl - 52 * s, tw + 32 * s, 38 * s, 19 * s); ctx.fill();
        ctx.fillStyle = col; ctx.fillText(label, w / 2 - tw / 2, yl - 26 * s);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [src, see, geo, result]);

  const measure = useCallback(async () => {
    const el = src.kind === 'camera' ? videoRef.current : imgRef.current;
    if (!el) return;
    const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
    const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
    const k = Math.min(1, 640 / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height);
    setBusy(true); setErr(null);
    try {
      const r = await api.measure({
        image: c.toDataURL('image/jpeg', 0.85), pitch_deg: geo.pitchDeg, height_m: geo.heightM, hfov_deg: geo.hfovDeg,
        ...(src.kind === 'camera' && pos ? { lat: pos.lat, lon: pos.lon, share_photo: share } : {}),
      });
      setResult(r);
      if (r.ok && r.angstrom != null) {
        alphas.current = [...alphas.current, r.angstrom].slice(-AIR_WINDOW);
        const a = [...alphas.current].sort((x, y) => x - y)[Math.floor(alphas.current.length / 2)];
        setSteadyAir({ kind: a < 0.5 ? 'fog' : a > 1.0 ? 'smog haze' : 'fog with smog', alpha: a, n: alphas.current.length });
      }
      if (voice !== 'off' && Date.now() - lastSpoken.current > 15000) {
        lastSpoken.current = Date.now();
        const text = voice === 'hi'
          ? `सावधान। आगे दृश्यता ${r.visibility_m} मीटर है। गति ${r.safe_speed_kmh} किलोमीटर प्रति घंटा से कम रखें।`
          : `Caution. Visibility ahead is ${r.visibility_m} metres. Keep below ${r.safe_speed_kmh} kilometres an hour.`;
        api.speak(text, voice).then((a) => new Audio(`data:audio/mpeg;base64,${a.audio}`).play()).catch(() => {});
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally { setBusy(false); }
  }, [src, geo, pos, voice, share]);
  const measureRef = useRef(measure);
  measureRef.current = measure;

  useEffect(() => {
    if (src.kind !== 'sample') return;
    const id = setTimeout(() => measureRef.current(), 600);
    return () => clearTimeout(id);
  }, [src]);

  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => { if (!busy) measure(); }, 5000);
    return () => clearInterval(id);
  }, [auto, busy, measure]);

  const vis = result?.ok ? result.visibility_m : (src.kind === 'camera' ? live : null);
  const drag = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setSee(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
  };

  return (
    <div className="measure">
      <div className="stage" onPointerMove={(e) => e.buttons && drag(e)} onPointerDown={drag}>
        <video ref={videoRef} playsInline muted className="hidden" />
        <canvas ref={glRef} className="layer" />
        <canvas ref={overlayRef} className="layer" />
        <div className="tag left">KOHRA SEES</div>
        <div className="tag right">YOU SEE</div>
        <div className="readout">
          <div className="big" style={{ color: vis ? fogColor(vis) : undefined }}>
            {vis ? <>{vis >= 5000 ? '5 km+' : vis}<small>{vis >= 5000 ? '' : ' m'}</small></> : '—'}
          </div>
          <div className="sub">{vis ? fogClass(vis) : busy ? 'Reading the fog…' : 'Point at the road ahead'}{vis ? (result?.ok ? ' · measured on AWS' : ' · live estimate') : ''}</div>
          {vis && vis < 2000 && <div className="speed">Safe speed <b>{safeSpeedKmh(vis)} km/h</b></div>}
        </div>
      </div>

      <div className="controls glass">
        <div className="row">
          <button className="btn primary" onClick={measure} disabled={busy}>{busy ? 'Measuring…' : 'Measure fog'}</button>
          <button className={`btn ${auto ? 'on' : ''}`} onClick={() => setAuto((a) => !a)}>Dashcam {auto ? 'on' : 'off'}</button>
          <select className="btn" value={voice} onChange={(e) => setVoice(e.target.value as 'off' | 'en' | 'hi')}>
            <option value="off">Voice off</option><option value="en">Voice: English</option><option value="hi">Voice: हिंदी</option>
          </select>
        </div>
        <div className="row">
          <button className={`chip ${src.kind === 'camera' ? 'on' : ''}`} onClick={() => setSrc({ kind: 'camera' })}>Live camera</button>
          {SAMPLES.map((s, i) => (
            <button key={s.id} className={`chip ${src.kind === 'sample' && src.i === i ? 'on' : ''}`} onClick={() => setSrc({ kind: 'sample', i })}>{s.label}</button>
          ))}
        </div>
        <div className="row small">
          {!gyro && src.kind === 'camera' && <button className="chip" onClick={enableGyro}>Use gyroscope</button>}
          <label>Phone height <input type="range" min={0.8} max={2} step={0.05} value={geo.heightM} onChange={(e) => setGeo({ ...geo, heightM: +e.target.value })} /> {geo.heightM.toFixed(2)} m</label>
          <label>Tilt <input type="range" min={-20} max={25} step={0.1} value={geo.pitchDeg} onChange={(e) => setGeo({ ...geo, pitchDeg: +e.target.value })} /> {geo.pitchDeg.toFixed(1)}°</label>
          {src.kind === 'camera' && <label><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> Share frame with fog radar</label>}
        </div>
        {result?.ok && (
          <div className="facts">
            <span>Range {result.visibility_range_m[0]}–{result.visibility_range_m[1]} m</span>
            <span>Extinction β = {result.beta_per_m.toFixed(4)} /m</span>
            {result.aerosol && (
              <span className={`aer aer-${(steadyAir?.kind ?? result.aerosol).replace(/ /g, '-')}`} title="Ångström exponent of the red, green and blue fades, median of the last readings">
                {AEROSOL_LABEL[steadyAir?.kind ?? result.aerosol]} · α = {(steadyAir?.alpha ?? result.angstrom ?? 0).toFixed(2)}
                {steadyAir && steadyAir.n > 1 ? ` · ${steadyAir.n} readings` : ''}
              </span>
            )}
            {result.cell && <span>Added to fog radar · cell {result.cell}</span>}
          </div>
        )}
        {err && <div className="err">{err}</div>}
        <p className="hint">Drag across the picture to wipe the fog away. The red line is where your sight ends on the road.</p>
      </div>
    </div>
  );
}
