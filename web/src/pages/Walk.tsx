import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Measurement } from '../api';
import { fogClass, stoppingDistanceM } from '../lib/fog';

// Walk mode: KOHRA for blind and low-vision pedestrians. Everything is spoken, vibrated and
// announced to screen readers; nothing depends on seeing the screen.
const CITY_KMH = 50;
const EVERY_MS = 8000;
const SAMPLE = { src: '/samples/car-fog.jpg', pitch: 2.0, height: 1.2 };

type Lang = 'en' | 'hi';

function advice(r: Measurement, lang: Lang) {
  const v = r.visibility_m;
  const stop = stoppingDistanceM(CITY_KMH);
  const unsafe = v < stop;
  const smog = r.aerosol === 'smog haze';
  if (lang === 'hi') {
    return [
      `${v < 200 ? 'घना कोहरा' : 'हल्का कोहरा'}। ड्राइवर आपको लगभग ${v} मीटर से देख सकते हैं।`,
      `पचास की रफ़्तार पर कार को रुकने के लिए ${stop} मीटर चाहिए।`,
      unsafe ? 'सड़क केवल सिग्नल पर पार करें, और चमकीले कपड़े पहनें।' : 'सड़क पार करते समय सावधान रहें।',
      smog ? 'हवा में स्मॉग है, मास्क पहनें।' : '',
    ].join(' ');
  }
  return [
    `${fogClass(v)}. Drivers can see you from about ${v} metres.`,
    `A car at ${CITY_KMH} kilometres an hour needs ${stop} metres to stop.`,
    unsafe ? 'Cross only at a signal, and wear something bright.' : 'Take care when crossing.',
    smog ? 'The air is smoggy. Wear a mask.' : '',
  ].join(' ');
}

/** One buzz for light fog, two for dense, a long one when drivers cannot stop in time. */
function buzz(v: number) {
  if (!navigator.vibrate) return;
  if (v < stoppingDistanceM(CITY_KMH)) navigator.vibrate([900]);
  else if (v < 200) navigator.vibrate([200, 150, 200]);
  else navigator.vibrate([200]);
}

export default function Walk() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [on, setOn] = useState(false);
  const [sample, setSample] = useState(false);
  const [lang, setLang] = useState<Lang>('en');
  const [said, setSaid] = useState('Walk mode is off. Press start, then hold the phone at chest height, camera facing the street.');
  const [last, setLast] = useState<Measurement | null>(null);
  const pitch = useRef(SAMPLE.pitch);

  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    if (sample) {
      const im = new Image(); im.src = SAMPLE.src; imgRef.current = im; pitch.current = SAMPLE.pitch;
    } else {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        .then((s) => { stream = s; if (videoRef.current) { videoRef.current.srcObject = s; videoRef.current.play(); } })
        .catch(() => setSaid('Camera blocked. Allow camera access in your browser settings.'));
      const onTilt = (e: DeviceOrientationEvent) => { if (e.beta != null) pitch.current = pitch.current * 0.8 + (90 - e.beta) * 0.2; };
      window.addEventListener('deviceorientation', onTilt);
      return () => { window.removeEventListener('deviceorientation', onTilt); stream?.getTracks().forEach((t) => t.stop()); };
    }
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, [on, sample]);

  const read = useCallback(async () => {
    const el = sample ? imgRef.current : videoRef.current;
    if (!el) return;
    const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
    const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
    if (!w || !h) return;
    const k = Math.min(1, 640 / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height);
    try {
      const r = await api.measure({ image: c.toDataURL('image/jpeg', 0.85), pitch_deg: pitch.current, height_m: sample ? SAMPLE.height : 1.3, hfov_deg: 65 });
      if (!r.ok) { setSaid('Point the camera along the street, a little down toward the road.'); return; }
      setLast(r);
      const text = advice(r, lang);
      setSaid(text);
      buzz(r.visibility_m);
      api.speak(text, lang).then((a) => new Audio(`data:audio/mpeg;base64,${a.audio}`).play()).catch(() => {
        const u = new SpeechSynthesisUtterance(text); u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'; speechSynthesis.speak(u);
      });
    } catch { setSaid('No connection. Try again in a moment.'); }
  }, [sample, lang]);

  useEffect(() => {
    if (!on) return;
    const first = setTimeout(read, 1200);
    const id = setInterval(read, EVERY_MS);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [on, read]);

  return (
    <div className="page walk">
      <video ref={videoRef} playsInline muted aria-hidden="true" className="walk-video" />
      <h1 className="walk-title">Walk mode</h1>
      <p className="muted">For blind and low-vision pedestrians. KOHRA speaks how far drivers can see you in fog, and buzzes when they could not stop in time.</p>
      <button className={`walk-start ${on ? 'on' : ''}`} onClick={() => { setOn((o) => !o); if (on) setSaid('Walk mode is off.'); }} aria-pressed={on}>
        {on ? 'Stop' : 'Start'}
      </button>
      <div className="row walk-opts" role="group" aria-label="Options">
        <button className={`chip ${lang === 'en' ? 'on' : ''}`} onClick={() => setLang('en')} aria-pressed={lang === 'en'}>English</button>
        <button className={`chip ${lang === 'hi' ? 'on' : ''}`} onClick={() => setLang('hi')} aria-pressed={lang === 'hi'}>हिन्दी</button>
        <button className={`chip ${sample ? 'on' : ''}`} onClick={() => setSample((s) => !s)} aria-pressed={sample}>Try with a sample photo</button>
      </div>
      <p className="walk-said" role="status" aria-live="assertive">{said}</p>
      {last?.ok && <p className="walk-big" aria-hidden="true">{last.visibility_m} m</p>}
    </div>
  );
}
