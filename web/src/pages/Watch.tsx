import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api, type Reading } from '../api';
import FogMap from '../components/FogMap';
import { CITIES } from '../lib/cities';
import { fogClass, fogColor, safeSpeedKmh } from '../lib/fog';

async function osrm(a: [number, number], b: [number, number]): Promise<number[][]> {
  const u = `https://router.project-osrm.org/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=simplified&geometries=geojson`;
  const r = await fetch(u).then((x) => x.json());
  return (r.routes?.[0]?.geometry?.coordinates || []).map(([lon, lat]: number[]) => [lat, lon]);
}

type Status = Awaited<ReturnType<typeof api.watchStatus>>;

export default function Watch() {
  const { id } = useParams();
  const nav = useNavigate();
  const [from, setFrom] = useState('Delhi');
  const [to, setTo] = useState('Lucknow');
  const [email, setEmail] = useState('');
  const [route, setRoute] = useState<number[][]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [radar, setRadar] = useState<{ readings: Reading[]; stations: Reading[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { api.radar(6).then(setRadar).catch(() => {}); }, []);
  useEffect(() => {
    if (id) {
      const load = () => api.watchStatus(id).then((s) => { setStatus(s); setRoute(s.route); }).catch((e) => setErr(e.message));
      load(); const t = setInterval(load, 30000); return () => clearInterval(t);
    }
    const a = CITIES.find((c) => c[0] === from)!, b = CITIES.find((c) => c[0] === to)!;
    if (a && b && a !== b) osrm([a[1], a[2]], [b[1], b[2]]).then(setRoute).catch(() => setRoute([[a[1], a[2]], [b[1], b[2]]]));
  }, [id, from, to]);

  const start = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.watch({ name: `${from} → ${to}`, email: email || undefined, route });
      nav(`/watch/${r.id}`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const hits = status?.hits || [];
  const worst = status?.worst_visibility_m ?? null;
  const st = useMemo(() => (radar?.stations || []).map((s) => ({ ...s, source: 'airport' as const })), [radar]);

  return (
    <div className="radar">
      <FogMap readings={radar?.readings || []} stations={st} route={route} className="map full" />
      <aside className="panel glass">
        <h2>Fog Ahead</h2>
        {!id ? (
          <>
            <p className="muted">Tell KOHRA your trip. Every phone and airport instrument along the way watches the fog for you, and you get a warning before you drive into a wall of it.</p>
            <label className="field">From<select value={from} onChange={(e) => setFrom(e.target.value)}>{CITIES.map((c) => <option key={c[0]}>{c[0]}</option>)}</select></label>
            <label className="field">To<select value={to} onChange={(e) => setTo(e.target.value)}>{CITIES.map((c) => <option key={c[0]}>{c[0]}</option>)}</select></label>
            <label className="field">Email for alerts (optional)<input type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <button className="btn primary wide" disabled={busy || route.length < 2} onClick={start}>{busy ? 'Starting…' : 'Watch this trip'}</button>
            <p className="muted small">Alerts fire when any reading on your route drops below 200 m. Email needs one confirmation click from AWS.</p>
          </>
        ) : (
          <>
            <h3>{status?.name || '…'} <small className="muted">{status?.km} km</small></h3>
            <div className="verdict" style={{ borderColor: worst != null ? fogColor(worst) : '#5cf0b4' }}>
              {worst == null ? <><b>No fog reported on your route</b><span>Watching. This page refreshes every 30 s.</span></>
                : <><b style={{ color: fogColor(worst) }}>Worst: {worst} m, {fogClass(worst).toLowerCase()}</b><span>Plan for {safeSpeedKmh(worst)} km/h there. Leave later if you can.</span></>}
            </div>
            <ul className="worst">
              {hits.map((h, i) => (
                <li key={i}><i style={{ background: fogColor(h.visibility_m) }} /><span>km {h.route_km} · {h.source === 'airport' ? (h.icao || 'airport') : 'phone'}</span><b>{h.visibility_m} m</b><small>{fogClass(h.visibility_m)}</small></li>
              ))}
            </ul>
            <button className="btn wide" onClick={() => navigator.clipboard?.writeText(location.href)}>Copy link to share with family</button>
          </>
        )}
        {err && <div className="err">{err}</div>}
      </aside>
    </div>
  );
}
