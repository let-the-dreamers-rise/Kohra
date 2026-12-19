import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
type MLMap = maplibregl.Map;
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';

maplibregl.setWorkerUrl(workerUrl);
import type { Reading } from '../api';
import { fogClass } from '../lib/fog';

const STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const COLOR = ['step', ['get', 'v'], '#ff2d55', 50, '#ff6b3d', 200, '#ffb340', 500, '#ffe27a', 1000, '#9be7ff', 2000, '#5cf0b4'];

function shortName(n: string) {
  return n.split(/[/,]/)[0].replace(/ (Intl|Arpt|Airport|Int'l).*$/, '').trim();
}

function fc(items: Reading[]) {
  return {
    type: 'FeatureCollection' as const,
    features: items.map((r) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [r.lon, r.lat] },
      properties: { v: r.visibility_m, name: shortName(r.name || r.icao || 'KOHRA phone'), src: r.source, ts: r.ts, raw: r.raw || '' },
    })),
  };
}

export default function FogMap({ readings, stations, route, center = [79.5, 25.5], zoom = 4.4, interactive = true, className }: {
  readings: Reading[]; stations: Reading[]; route?: number[][]; center?: [number, number]; zoom?: number; interactive?: boolean; className?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const loaded = useRef(false);
  const latest = useRef({ readings, stations, route });
  latest.current = { readings, stations, route };

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, style: STYLE, center, zoom, interactive, attributionControl: { compact: true } });
    map.current = m;
    m.on('load', () => {
      m.addSource('st', { type: 'geojson', data: fc([]) });
      m.addSource('ph', { type: 'geojson', data: fc([]) });
      m.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#e8e6ff', 'line-width': 3, 'line-opacity': 0.8 } });
      // fog radar: soft blooms sized by how blind the place is
      m.addLayer({ id: 'st-glow', type: 'circle', source: 'st', paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['interpolate', ['linear'], ['get', 'v'], 50, 34, 1000, 14, 5000, 6], 9, ['interpolate', ['linear'], ['get', 'v'], 50, 160, 1000, 60, 5000, 20]],
        'circle-color': COLOR as never, 'circle-opacity': 0.22, 'circle-blur': 1 } });
      m.addLayer({ id: 'st-dot', type: 'circle', source: 'st', paint: { 'circle-radius': 6, 'circle-color': COLOR as never, 'circle-stroke-width': 2, 'circle-stroke-color': '#0b0b10' } });
      m.addLayer({ id: 'st-label', type: 'symbol', source: 'st', filter: ['<', ['get', 'v'], 3000], layout: { 'text-field': ['concat', ['get', 'name'], '\n', ['to-string', ['get', 'v']], ' m'], 'text-size': 11, 'text-offset': [0, 1.6], 'text-font': ['Montserrat SemiBold'] }, paint: { 'text-color': '#e9e9f2', 'text-halo-color': '#0b0b10', 'text-halo-width': 1.4 } });
      m.addLayer({ id: 'ph-glow', type: 'circle', source: 'ph', paint: { 'circle-radius': 22, 'circle-color': COLOR as never, 'circle-opacity': 0.3, 'circle-blur': 1 } });
      m.addLayer({ id: 'ph-dot', type: 'circle', source: 'ph', paint: { 'circle-radius': 4, 'circle-color': COLOR as never, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff' } });
      for (const id of ['st-dot', 'ph-dot']) {
        m.on('click', id, (e) => {
          const p = e.features![0].properties as Record<string, string | number>;
          const when = new Date(Number(p.ts) * (Number(p.ts) > 1e12 ? 1 : 1000)).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
          new maplibregl.Popup({ closeButton: false }).setLngLat(e.lngLat).setHTML('').setDOMContent(popup(p, when)).addTo(m);
        });
      }
      loaded.current = true;
      update();
    });
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = () => {
    const m = map.current; if (!m || !loaded.current) return;
    const { readings, stations, route } = latest.current; // the load handler holds the first render's closure
    (m.getSource('st') as maplibregl.GeoJSONSource).setData(fc(stations));
    (m.getSource('ph') as maplibregl.GeoJSONSource).setData(fc(readings));
    (m.getSource('route') as maplibregl.GeoJSONSource).setData({ type: 'FeatureCollection', features: route ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: route.map(([a, b]) => [b, a]) } }] : [] });
  };
  useEffect(update, [readings, stations, route]);

  return <div ref={el} className={className || 'map'} />;
}

function popup(p: Record<string, string | number>, when: string) {
  const d = document.createElement('div'); d.className = 'pop';
  const h = document.createElement('b'); h.textContent = `${p.name}`; d.appendChild(h);
  const v = document.createElement('div'); v.textContent = `${p.v} m · ${fogClass(Number(p.v))}`; d.appendChild(v);
  const s = document.createElement('small'); s.textContent = `${p.src === 'airport' ? 'Airport instrument' : 'Phone reading'} · ${when}`; d.appendChild(s);
  return d;
}
