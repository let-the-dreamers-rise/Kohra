export default function Science() {
  return (
    <div className="science">
      <h1>How KOHRA measures fog</h1>
      <section>
        <h2>1. Fog is a measurable law</h2>
        <p>Light from an object at distance <i>d</i> reaches your eye dimmed by the factor <code>t = e<sup>−βd</sup></code> and mixed with bright fog light <i>A</i>: <code>I = J·t + A·(1 − t)</code> (Koschmieder, 1924). <b>β</b>, the extinction coefficient, is the fog. Visibility, as weather services define it, is the distance where contrast falls to 5%: <code>V = 3.0 / β</code>.</p>
      </section>
      <section>
        <h2>2. Your phone knows how far the road is</h2>
        <p>A laser rangefinder is not needed. Camera height plus the gyroscope's tilt gives the exact distance to every row of road in the frame: <code>d = h / tan(θ)</code>. A row near the bottom is 3 m away; a row just under the horizon is 150 m away.</p>
      </section>
      <section>
        <h2>3. Watch the road fade into the fog</h2>
        <p>Row by row, the road brightens toward the fog's own glow as it recedes: <code>L(d) = A − (A − L<sub>road</sub>)·e<sup>−βd</sup></code>. KOHRA fits that curve with a robust grid search that shrugs off shadows and lane paint. Out come β, visibility and a confidence range from three slices of the road.</p>
      </section>
      <section>
        <h2>4. Let a depth model say what is road</h2>
        <p>A car or a wall in your lane is closer than the road behind it and would fool the fit. Depth Anything V2 (ONNX, on AWS Lambda), scaled to metres by the same phone geometry, flags every pixel that sits off the road plane, and those pixels are left out. When too little road is in view, KOHRA fits the dark-channel haze map (He et al., CVPR 2009) of the whole scene against that metric depth instead.</p>
      </section>
      <section>
        <h2>5. Fog or smog? Read the colours</h2>
        <p>Extinction depends on wavelength as <code>β ∝ λ<sup>−α</sup></code>. Smog particles are far smaller than light's wavelength and dim blue first (α ≈ 1–2; Delhi's winter air averages α ≈ 1.19, Attri et al. 2016). Fog droplets are 10–20 µm across and dim every colour almost alike. A May 2026 study found that past about 92% humidity, real fog <em>reverses</em> the order, so a camera reads α below zero (Sim et al., Environ. Sci.: Processes Impacts 2026). Until now that measurement needed dark targets at lidar-measured distances and a fixed camera (Kim &amp; Noh, Sensors 2021). KOHRA fits the red, green and blue fades along the road with one shared β and α. The phone's own geometry supplies the distances, so it gives the answer in the same photo: water fog means slow down, smog means wear a mask.</p>
      </section>
      <section>
        <h2>Tested, not claimed</h2>
        <p>On 80 unseen KITTI road frames fogged to a known visibility, one photo each gave a median of 53 m for true 50 m, 114 m for 100 m and 225 m for 200 m. Single readings land within ±50% about 55–68% of the time under 200 m, so KOHRA averages: dashcam mode reads every 5 seconds and the fog radar pools every phone nearby. Full numbers and the test method are in docs/accuracy.md in the repository.</p>
        <p>Because that fog uses the same formula KOHRA inverts, we also rendered a road inside physically simulated fog with Blender's path tracer and measured it blind: 50 m read 48 m, 100 m read 81 m, 200 m read 121 m. In lighter fog KOHRA under-reads, so its warnings err toward caution.</p>
      </section>
      <section>
        <h2>6. See through it, and stop in time</h2>
        <p>Invert the law, <code>J = (I − A) / t + A</code>, on the GPU every frame, and the fog lifts. The safe speed is the largest speed whose reaction distance (2 s) plus braking distance on a wet road (μ = 0.4) fits inside half the visibility, because in fog the hazard is a stopped vehicle that appears only at the edge of what you can see.</p>
      </section>
      <section>
        <h2>Honest limits</h2>
        <ul>
          <li>Readings assume a roughly flat road ahead and a level horizon. Hills and sharp bends widen the range shown.</li>
          <li>At night, headlight glare breaks the daylight fog model. KOHRA is built for dawn and day fog.</li>
          <li>One reading is coarse, and past about 300 m it gets rough: the far road covers only a few pixel rows.</li>
          <li>Walk mode's stopping distance assumes a car at 50 km/h on a wet road (2 s reaction, μ = 0.4). It is advice for crossing safely, not a guarantee that drivers have seen you.</li>
          <li>Watch alerts are phone notifications that the watch mirrors. On iPhone they need KOHRA added to the home screen (iOS 16.4 or later). We have tested the notification and headset paths in Chrome, not yet on a braille display or a smart cane; no smart cane we found offers a public SDK today.</li>
          <li>Fog or smog is a hint: phone white balance can shift the colours. It is tested on synthetic fog only, and the visibility number does not depend on it.</li>
          <li>Phone readings are cross-checked live against airport instruments on the fog radar. KOHRA is a driving aid, not a replacement for official weather warnings.</li>
        </ul>
      </section>
      <section className="credits">
        <h2>Credits</h2>
        <p>Sample photos from Wikimedia Commons: "Transmission Gully Motorway driving in fog" (CC BY-SA 4.0), "Car In Fog" (Unsplash, CC0), "Mahendra Highway" (CC BY-SA 4.0). Airport visibility from aviationweather.gov METAR. Depth Anything V2 Small (Apache 2.0) via fabio-sim/Depth-Anything-ONNX. Map © OpenStreetMap contributors, © CARTO.</p>
      </section>
    </div>
  );
}
