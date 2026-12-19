export const API = (import.meta.env.VITE_API as string) || '/api';

export type Measurement = {
  ok: boolean; reason?: string; visibility_m: number; visibility_range_m: [number, number];
  fog_class: string; safe_speed_kmh: number; beta_per_m: number; airlight: number[];
  horizon_row_frac: number; wall_row_frac: number | null; reading_id?: string; cell?: string;
  angstrom?: number | null; aerosol?: 'fog' | 'fog with smog' | 'smog haze' | null;
};
export type Reading = { lat: number; lon: number; visibility_m: number; ts: number; source: 'phone' | 'airport'; icao?: string; name?: string; raw?: string; fog_class?: string; rvr_m?: number[] };

async function j<T>(r: Response): Promise<T> {
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(b.reason || b.error || r.statusText), { body: b });
  return b as T;
}

export const api = {
  measure: (body: Record<string, unknown>) =>
    fetch(`${API}/measure`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(j<Measurement>),
  radar: (hours = 3) => fetch(`${API}/radar?hours=${hours}`).then(j<{ readings: Reading[]; stations: Reading[]; generated: number }>),
  watch: (body: { name: string; email?: string; route: number[][] }) =>
    fetch(`${API}/watch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(j<{ id: string; km: number; cells: number }>),
  watchStatus: (id: string) => fetch(`${API}/watch/${id}`).then(j<{ id: string; name: string; route: number[][]; km: number; hits: (Reading & { route_km: number; off_route_m: number })[]; worst_visibility_m: number | null }>),
  speak: (text: string, lang: 'en' | 'hi') =>
    fetch(`${API}/speak`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, lang }) }).then(j<{ audio: string }>),
};
