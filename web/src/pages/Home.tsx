import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Reading } from '../api';
import { fogColor } from '../lib/fog';

export default function Home() {
  const [stations, setStations] = useState<Reading[]>([]);
  useEffect(() => { api.radar(6).then((d) => setStations(d.stations)).catch(() => {}); }, []);
  const fogged = stations.filter((s) => s.visibility_m < 1000).sort((a, b) => a.visibility_m - b.visibility_m);
  return (
    <div className="home">
      <section className="hero">
        <div className="wipe">
          <img src="/samples/motorway-fog.jpg" alt="Motorway in dense fog" />
          <img src="/samples/motorway-clear.jpg" alt="The same motorway with the fog removed by KOHRA" className="clear" />
          <div className="wipe-line" />
        </div>
        <div className="hero-copy">
          <p className="kicker">KOHRA · कोहरा</p>
          <h1>Your phone can<br /><em>see through fog.</em></h1>
          <p className="lede">Point it at the road. KOHRA measures how far you can really see, in metres, draws the line where your sight ends, and warns every driver behind you before they reach the fog wall.</p>
          <div className="cta">
            <Link to="/measure" className="btn primary">Measure fog now</Link>
            <Link to="/radar" className="btn">Open the fog radar</Link>
          </div>
          {fogged.length > 0 && (
            <div className="ticker">
              <span className="dot" /> Live: {fogged.length} Indian airports are in fog right now.{' '}
              {fogged.slice(0, 3).map((s) => (
                <span key={s.icao} className="tick"><b style={{ color: fogColor(s.visibility_m) }}>{s.visibility_m} m</b> {(s.name || s.icao || '').split(/[ /,]/)[0]}</span>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="three">
        <article><span className="num">01</span><h3>See through it</h3><p>Fog follows a law of physics: light fades with distance at a rate the fog sets. KOHRA reads that rate from your camera and runs the law backwards, live, to show what the fog hides.</p></article>
        <article><span className="num">02</span><h3>Know your metres</h3><p>Your gyroscope and the phone's height tell KOHRA the exact distance to every point on the road. That turns a blurry picture into a number: visibility 74 m, safe speed 40 km/h.</p></article>
        <article><span className="num">03</span><h3>Warn the road behind</h3><p>Every reading lands on a live fog radar beside India's airport instruments. Drivers on the same route get "fog wall ahead" by email and voice, in Hindi or English.</p></article>
      </section>

      <section className="stat-band">
        <div><b>14,583</b><span>people killed in fog and mist crashes on Indian roads in 2022 (MoRTH)</span></div>
        <div><b>₹25 lakh</b><span>cost of one airport visibility instrument. KOHRA runs on the phone already in your pocket.</span></div>
        <div><b>0.5 s</b><span>per measurement on AWS Lambda, with a 25-million-parameter depth model and pure optics</span></div>
      </section>
    </div>
  );
}
