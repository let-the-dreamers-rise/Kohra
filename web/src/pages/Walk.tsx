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
    ].filter(Boolean).join(' ');
  }
  return [
    `${fogClass(v)}. Drivers can see you from about ${v} metres.`,
    `A car at ${CITY_KMH} kilometres an hour needs ${stop} metres to stop.`,
    unsafe ? 'Cross only at a signal, and wear something bright.' : 'Take care when crossing.',
    smog ? 'The air is smoggy. Wear a mask.' : '',
  ].filter(Boolean).join(' ');
}

function vibration(v: number) {
  if (v < stoppingDistanceM(CITY_KMH)) return [900];
  if (v < 200) return [200, 150, 200];
  return [200];
}

/** Posts the reading as a system notification; Wear OS and Apple Watch mirror phone notifications. */
async function notifyWatch(r: Measurement, text: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  const opts: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: text, tag: 'kohra-walk', renotify: true, vibrate: vibration(r.visibility_m), icon: '/icon-192.png', badge: '/icon-192.png',
  };
  await reg.showNotification(`Fog: drivers see you at ${r.visibility_m} m`, opts);
}

/** One buzz for light fog, two for dense, a long one when drivers cannot stop in time. */
function buzz(v: number) {
  if (!navigator.vibrate) return;
  navigator.vibrate(vibration(v));
}

export default function Walk() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [on, setOn] = useState(false);
  const [sample, setSample] = useState(false);
  const [lang, setLang] = useState<Lang>('en');
  const [said, setSaid] = useState('Walk mode is off. Press start, then hold the phone at chest height, camera facing the street.');
  const [last, setLast] = useState<Measurement | null>(null);
  const [watch, setWatch] = useState(() => 'Notification' in window && Notification.permission === 'granted');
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
      if (watch) notifyWatch(r, text).catch(() => undefined);
      api.speak(text, lang).then((a) => new Audio(`data:audio/mpeg;base64,${a.audio}`).play()).catch(() => {
        const u = new SpeechSynthesisUtterance(text); u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN'; speechSynthesis.speak(u);
      });
    } catch { setSaid('No connection. Try again in a moment.'); }
  }, [sample, lang, watch]);

  // Earbud and headset buttons: play/pause toggles Walk mode, next track asks for a reading now.
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    ms.metadata = new MediaMetadata({ title: 'KOHRA Walk mode', artist: 'Fog warnings', artwork: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }] });
    ms.setActionHandler('play', () => setOn(true));
    ms.setActionHandler('pause', () => { setOn(false); setSaid('Walk mode is off.'); });
    ms.setActionHandler('nexttrack', () => { read(); });
    return () => { (['play', 'pause', 'nexttrack'] as const).forEach((a) => ms.setActionHandler(a, null)); };
  }, [read]);

  const toggleWatch = async () => {
    if (watch) { setWatch(false); return; }
    if (!('Notification' in window)) { setSaid('This browser cannot send notifications to a watch.'); return; }
    const p = await Notification.requestPermission();
    setWatch(p === 'granted');
    setSaid(p === 'granted' ? 'Watch alerts on. Each reading also appears on your paired watch.' : 'Notifications are blocked, so watch alerts stay off.');
  };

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
        <button className={`chip ${watch ? 'on' : ''}`} onClick={toggleWatch} aria-pressed={watch}>Watch alerts</button>
        <button className={`chip ${sample ? 'on' : ''}`} onClick={() => setSample((s) => !s)} aria-pressed={sample}>Try with a sample photo</button>
      </div>
      <p className="walk-said" role="status" aria-live="assertive">{said}</p>
      {last?.ok && <p className="walk-big" aria-hidden="true">{last.visibility_m} m</p>}
      <section className="walk-works" aria-labelledby="works-h">
        <h2 id="works-h">Works with what you already use</h2>
        <ul>
          <li><b>Screen readers and braille displays.</b> Every warning is a live announcement, so TalkBack and VoiceOver read it and send it to a connected braille display.</li>
          <li><b>Smartwatches.</b> Turn on watch alerts and each reading arrives as a notification that a paired Wear OS watch or Apple Watch shows and buzzes.</li>
          <li><b>Earbuds and headsets.</b> The play and pause button starts and stops Walk mode; next track asks for a reading now. Bone-conduction headsets keep traffic sounds audible.</li>
          <li><b>Home screen and voice.</b> Add KOHRA to the home screen and long-press its icon for a Walk mode shortcut.</li>
        </ul>
      </section>
    </div>
  );
}
