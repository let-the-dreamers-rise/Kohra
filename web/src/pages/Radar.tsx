import { useEffect, useState } from 'react';
import { api, type Reading } from '../api';
import FogMap from '../components/FogMap';
import { fogClass, fogColor } from '../lib/fog';

export default function Radar() {
  const [data, setData] = useState<{ readings: Reading[]; stations: Reading[]; generated: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const load = () => api.radar(6).then(setData).catch((e) => setErr(e.message));
    load(); const id = setInterval(load, 30000); return () => clearInterval(id);
  }, []);
  const st = (data?.stations || []).map((s) => ({ ...s, source: 'airport' as const }));
  const worst = [...st].sort((a, b) => a.visibility_m - b.visibility_m).slice(0, 8);
  return (
    <div className="radar">
      <FogMap readings={data?.readings || []} stations={st} className="map full" />
      <aside className="panel glass">
        <h2>Fog radar</h2>
        <p className="muted">Live phone readings plus {st.length} airport visibility instruments, refreshed every 10 minutes.</p>
        <div className="stats">
          <div><b>{data?.readings.length ?? '–'}</b><span>phone readings, 6 h</span></div>
          <div><b>{st.filter((s) => s.visibility_m < 1000).length}</b><span>airports in fog now</span></div>
        </div>
        <h3>Blindest right now</h3>
        <ul className="worst">
          {worst.map((s) => (
            <li key={s.icao}><i style={{ background: fogColor(s.visibility_m) }} /><span>{(s.name || s.icao || '').replace(/ (Intl|International|Arpt|Airport).*/, '')}</span><b>{s.visibility_m} m</b><small>{fogClass(s.visibility_m)}</small></li>
          ))}
        </ul>
        {err && <div className="err">{err}</div>}
        <div className="legend">{[[30, '<50'], [120, '<200'], [300, '<500'], [700, '<1 km'], [1500, '<2 km'], [9999, 'clear']].map(([v, l]) => <span key={l}><i style={{ background: fogColor(+v) }} />{l}</span>)}</div>
      </aside>
    </div>
  );
}
