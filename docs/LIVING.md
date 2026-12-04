# Living images and soundscapes

A still picture (a generated scene, a portrait, a manga panel, a background) is made to feel alive.
It gets depth that shifts with the pointer and drifts when idle, breathing, sway in hair, cloth and
foliage, a slow push-in, flickering light, a colour grade with a vignette and grain, a particle layer
in front, and matching synthesised ambient sound. No model, no download, no asset files.

| File | Role |
|---|---|
| `app/js/ui/living.js` | `createLivingImage`, the WebGL renderer, the CSS fallback, the lifecycle, and pure helpers |
| `app/js/ui/living-depth.js` | Pure pseudo-depth and motion-mask estimation over typed arrays (runs in Node) |
| `app/js/ui/living-particles.js` | Pure, seeded particle simulation plus a 2D-canvas drawer |
| `app/js/ui/soundscape.js` | `createSoundscape`, the Web Audio voices, and the offline loudness probe |
| `app/css/living.css` | Component and fallback styles |
| `app/living-demo.html` | Demo and QA page (`?autotest=1` runs the headless self-check) |
| `tests/living.test.js` | `node --test` suite for the pure parts |

Presets and ambiences are data in `app/js/data/visuals.js` (`LIVING_PRESETS`, `AMBIENCE`,
`LIVING_HINTS`). The renderer imports them; it never copies them.

## API

```js
import { createLivingImage, pickLivingPreset } from './ui/living.js';
import { createSoundscape } from './ui/soundscape.js';

const live = createLivingImage(container, {
  src,                 // URL or data URL
  preset: 'firelit',   // LIVING_PRESETS id or an object of the same shape
  interactive: true,   // pointer parallax (+ device tilt on touch devices, no permission prompt)
  fit: 'cover',        // 'cover' | 'contain' (contain letterboxes with pure #000)
  reduceMotion: false, // true = one static graded frame, no particles
  seed: 1              // optional: particle layout seed
});
// SPEC 7.5 surface
live.el; live.setSource(src); live.setPreset('storm'); live.pause(); live.resume();
live.snapshot();       // PNG data URL of the current frame (null if the source is cross-origin tainted)
live.destroy();
// Extensions
await live.ready;      // resolves with the mode ('gl' | 'css' | 'error'; 'empty' without src) once the first source shows
live.step(1 / 60);     // advance and draw one frame now (exports, thumbnails, headless tests)
live.setReduceMotion(true);
live.setDebugView(1);  // 0 picture, 1 depth map, 2 sway mask, 3 breathe mask
live.getInfo();        // { mode, webgl, logs, size, fps, throttled, frames, rafFrames, analysis, ... }
live.snapshot({ particles: false });

const sound = createSoundscape();
sound.play('rain', { volume: 0.35 }); // cross-fades ~1.5 s; 'none' stops
sound.setVolume(0.5); sound.stop(); sound.destroy();
```

The root element is `position: absolute; inset: 0`, so the container must be positioned and sized.
It follows container resizes with a `ResizeObserver`. Include `css/living.css` once.

Pure helpers exported from `living.js`: `resolvePreset`, `pickLivingPreset`, `fitScale`,
`internalSize`, `springStep`, `breathWave`, `smoothNoise`, `GRADES`, `livingStats`.

## Using it from a view

```js
import { createLivingImage, pickLivingPreset, resolvePreset } from '../living.js';
import { createSoundscape } from '../soundscape.js';

// Sketch: `scene`, `stage` and `soundButton` come from the view. `stage` is position: relative and
// sized by the layout.
export function mount(el, app, params) {
  const preset = resolvePreset(scene.living || pickLivingPreset(scene.prompt)); // explicit choice wins
  const live = createLivingImage(stage, {
    preset,
    reduceMotion: app.settings.ui.reduceMotion                // the media query is watched automatically
  });
  app.asset(scene.imageId).then((url) => url && live.setSource(url));
  const sound = createSoundscape();                        // play() from a user gesture (a click)
  soundButton.onclick = () => sound.play(preset.particles);
  return () => { live.destroy(); sound.destroy(); };       // unmount: release GL context, observers, audio
}
```

- Use one living image per visible scene. Browsers cap live WebGL contexts at about 16, so destroy
  instances that leave the DOM. Off-screen and hidden-tab instances pause by themselves but still
  hold a context.
- Swap pictures with `setSource` rather than recreating: the old frame fades to black and the new
  one fades in.
- Call `setPreset` freely: numbers and the grade ease over about a second, and particles cross-fade.
- Thumbnails and galleries should use a plain `<img>`, or `snapshot()` once. Do not run dozens of
  living instances.
- Every `createSoundscape()` player uses one module-level `AudioContext`. It is created on the first
  `play()` of any player, reference-counted, and closed when the last player that used it is
  destroyed. A view may create and destroy its own player per mount. If the browser refuses to start
  audio (no user gesture yet), `play` fails silently and retries on the next call.

## How it works

### Pipeline

1. **Load.** The picture loads through a probe `Image` with `crossOrigin = 'anonymous'`. Data and blob
   URLs load directly. If the CORS load fails, it is retried without CORS. That picture taints the
   canvas, so the renderer uses the CSS fallback.
2. **Analyse.** The picture is drawn at 256 px on its long edge into a 2D canvas and read back with
   `getImageData`. `analyzeImage()` returns depth, sway and breathe maps packed into one RGBA8 texture
   (R = depth, G = sway, B = breathe), plus a parallax pivot, a focus point and a subject strength.
   This costs a few milliseconds and runs once per source.
3. **Render.** A WebGL2 context is tried first, then WebGL1 (the shader is GLSL ES 1.00, so the same
   code runs on both), then the CSS fallback. The image texture uses mipmaps on WebGL2 (or
   power-of-two images on WebGL1) and is capped at 4096 px (2048 px on WebGL1). One full-screen
   triangle runs the fragment shader. Particles draw on a 2D canvas above it.

### Depth heuristics (`living-depth.js`, each a pure function with tests)

Depth is 1 for near and 0 for far.

| Cue | Function | Idea |
|---|---|---|
| Vertical position | `verticalPrior` | Lower in the frame is nearer (ground plane): 0.1 at the top, easing to 0.9 at the bottom. |
| Border distinctness | `borderDistinctness` | Colour distance from the mean colour of the outer 8 % frame. Figures stand out from plain or dark backgrounds. |
| Local contrast | `localContrast` | Blurred high-pass energy. In-focus subjects carry detail; sky, bokeh and haze are smooth. |
| Centre prior | `centerPrior` | Soft gaussian at (0.5, 0.55). Composed pictures put the subject near the centre. |
| Atmospheric perspective | inside `estimateDepth` | Saturated, contrasty areas read nearer. |

Saliency is `(0.6 x distinctness + 0.4 x contrast) x (0.3 + 0.7 x centre)`, then blurred and
normalised. The subject strength `k` is the ratio of centre saliency to edge saliency, mapped to
0..1. It moves the blend from landscape (vertical cue weight 0.55) toward portrait (saliency weight
up to 0.65):

```
raw = (0.55 - 0.3k) * vertical + (0.3 + 0.35k) * saliency + 0.15 * atmos
```

`raw` is then smoothed with a domain-transform recursive filter guided by luma
(`edgeAwareSmooth`, Gastal and Oliveira 2011, sigmaS = 8 % of the long edge, sigmaR = 0.25, three
iterations). That keeps object outlines while making regions smooth. A final box blur keeps depth
edges soft so the parallax never tears. The result is normalised on the 2nd/98th percentiles.

- The **pivot** is the centre-weighted mean depth. Parallax is zero at the pivot, so the subject
  stays roughly still while the background slides around it.
- The **focus** is the saliency centroid, pulled 40 % toward the centre and clamped to 0.3..0.7.
  Push-in and breathing are centred on it.

### Motion masks (`estimateMotionMasks`)

- **Sway** is fine detail energy (high-pass luma), divided by its 95th percentile. That way a
  uniformly detailed forest sways everywhere and a smooth backdrop does not sway at all. It is then
  weighted by:
  - the upper two thirds of the frame (fades out between 50 % and 78 % height);
  - a gate against bright compact highlights (moon, lamps, lit windows);
  - a gate against far depth (sky, stars).

  A wide blur (long edge / 40) makes neighbouring features move together. A face therefore drifts
  rigidly by a pixel instead of warping.
- **Breathe** is a gaussian around the focus point (sigma 0.24 x 0.30), weighted toward near depth
  and blurred heavily. It has no visible boundary.

### Shader layers (per pixel, in order)

1. **Fit.** Screen UV maps to image UV by `fitScale` (cover crops, contain letterboxes). The letterbox
   edge is anti-aliased and pure black.
2. **Zoom.** The image is zoomed by `overscan x (1 + zoom x push)`. Overscan is the margin needed so
   parallax, sway and breathing never sample outside the picture. Sampling also mirrors at the
   edges as a second guard. `push` is a cosine cycle of 34 s (slow push-in, then pull-out) about the
   focus point.
3. **Parallax.** `uv += P x (depth - pivot)`, with one refinement step: depth is re-sampled at the
   displaced point, which reduces stretching at depth edges. `P = pointer x depthStrength x 0.03`.
   The pointer goes through a critically damped spring (omega 5/s, exact solution, no overshoot).
   With no pointer for 3 s, or on touch devices without tilt, a slow Lissajous drift (23 s and 31 s
   periods plus small harmonics) takes over, blended over about 1.5 s.
4. **Sway.** `uv.x += swayMask x sway x 0.003 x wave x gust`. `wave` is three layered sines with
   spatially varying phase (a wind field moving through the picture); `gust` is a slow amplitude
   modulation. A small vertical component is added.
   - At sway = 1 the peak displacement is about 3.8 px on a 1280 px frame.
   - The wave's peak shear is `0.003 x (0.55 x 4.5 + 0.3 x 8 + 0.25 x 2.4) x aspect`, about 1.7
     degrees on 16:9. That needs all three sines aligned, full gust and a full mask; typical shear is
     under 1 degree.
   - The mask's own falloff adds local stretch at the edge of a swaying region (hair against
     background). There it reads as the region moving.
   - A crop check at `{ sway: 1, breathe: 1 }` of the test cabin (straight window frames) and the test
     face at two moments 1.6 s apart showed no visible bending.
5. **Breathing.** `uv -= (uv - focus) x (0.16, 1) x breatheMask x breathe x 0.012 x breath(t)`. The
   breath waveform has a 4.6 s period with a quicker inhale (42 %) than exhale, eased at both turns.
   That is at most a 1.2 % vertical swell at breathe = 1.
6. **Flicker.** Two C1-continuous value-noise signals (left and right, so the light seems to move)
   modulate luminance. The effect is stronger in bright, warm areas and floored at 80 %. It never
   strobes. The neon grade adds slow smooth dips.
7. **Grade.** `GRADES[id]` is data: saturation, an S-curve contrast, additive split-tone shadow and
   highlight tints (both zero at black, so OLED black stays black) and per-channel gain.
8. **Vignette.** A soft radial falloff; strength comes from the grade (0.24 to 0.48).
9. **Grain.** Animated interleaved-gradient noise at ±1.5 %, faded to zero near black.

Numbers and grade vectors ease toward a new preset with a time constant of about 0.33 s. A new
source fades out over 0.25 s and in over 0.6 s.

### Particles (`living-particles.js`)

`AMBIENCE[id]` drives everything: `count` per megapixel of CSS-pixel area (capped at 900), `size` in
CSS px, `speed` in canvas heights per second, `drift`, `dir`, `color`, `alpha` and `glow`.

| `dir` | Motion | Drawn as |
|---|---|---|
| `up` | Rises with sideways wander; respawns at the bottom | Embers, with a flickering soft glow |
| `down` | Falls with sway | Snow and ash as soft dots; petals as tumbling ellipses |
| `rain` | Fast diagonal fall | Streaks whose length follows speed |
| `side` | Slow horizontal drift | Fog: large soft blobs at very low alpha |
| `float` | Slow wander on a smoothly turning heading | Glowing motes (fireflies, stars, neon) that twinkle and sometimes fade out |

Every particle has a depth `z` that scales its size and its parallax shift, so near motes move more
than the picture. Glow uses additive blending of a cached radial sprite (no `shadowBlur`). The
simulation is seeded (mulberry32) and pure: `createParticleState`, `stepParticles` (dt clamped to
0.1 s), `resizeParticles`. Particles wrap with a margin equal to their size, so nothing pops at an
edge.

### Fallback (no WebGL, lost context, tainted source)

The `<img>` is shown with `object-fit` and gets a transform each frame from the same values:
overscan, push-in, pointer or drift parallax, and a tiny vertical breath. The grade becomes a CSS
`filter`. Flicker is a black overlay whose opacity changes, a compositor-only cost. The vignette is
a radial-gradient `::after`. Particles still run.

- `webglcontextlost` switches to the fallback.
- `webglcontextrestored` rebuilds the program and textures and switches back.
- A picture that fails to load leaves a black stage with particles, never a broken-image icon.

### Lifecycle

- The loop stops when the element is off-screen (`IntersectionObserver`), when the tab is hidden
  (`visibilitychange`), on `pause()`, and under reduced motion (the `reduceMotion` option or the
  `prefers-reduced-motion` media query, which is watched live).
- Paused instances keep the exact last frame. Resizing re-renders it without advancing time.
- Under reduced motion the instance renders one static graded frame: no zoom, sway, breathing,
  grain or particles. It re-renders on resize, `setSource` and `setPreset`.
- `destroy()` removes its own `webglcontextlost` listener before calling
  `WEBGL_lose_context.loseContext()`, so it cannot fall back on itself. It also deletes the GL
  objects, disconnects both observers, removes every listener, cancels the animation frame, shrinks
  the canvases and removes the element.
- `livingStats()` counts live instances, listeners, observers, pending frames and GL contexts. Every
  counter returns to 0 when every instance is destroyed.

## Soundscapes (`soundscape.js`)

- **Output chain:** master gain, then a `DynamicsCompressor` (-18 dB threshold, 12:1), then a tanh
  `WaveShaper` soft clipper that maps any input to |x| < 0.98. The output cannot clip.
- **Sources:** 6 s stereo white, pink (Paul Kellet) and brown noise buffers, built once per
  context with a cross-faded loop seam, plus oscillators, biquads and slow LFOs.
- **Grains:** scheduled one second ahead by a Poisson process. A 200 ms timer refills the window, so
  throttled background timers do not leave gaps.

| id | Voice |
|---|---|
| rain | Pink noise band (380 Hz to 5.2 kHz) with a slow swell, a low brown rumble, and ~22 drops per second (short band-passed noise grains, random pitch and pan) |
| embers | Low brown-noise roar with a moving low-pass, a faint mid hiss, and clustered soft crackles |
| snow | Muffled wind: pink noise through a slowly sweeping low-pass with swells, plus a low bed |
| dust | Quiet room tone: low brown noise and a faint air layer |
| fog | Low drone (55 / 55.3 Hz beating sines and an 82.6 Hz triangle) and distant band-passed wind |
| stars | A slow pad of seven detuned sine partials (A major add-9), each with its own slow LFO, plus rare soft chimes |
| fireflies | Night bed with soft cricket chirps (2 to 4 pulses at 4.2 to 4.8 kHz, panned) |
| petals | Light breeze (sweeping band-pass) and a faint high leaf rustle |
| neon | 50 Hz mains hum with harmonics and slow flutter, plus a low city wash |
| ash | Hollow wind: pink noise through two resonant band-passes (Q 6 and 7) that drift slowly |

Measured with `renderAmbienceOffline` at the default volume 0.35 (2.5 s render, first 0.5 s
skipped):

- Every voice except dust sits at -29.5 to -32 dBFS RMS; dust is lower on purpose at -36 dBFS.
- Peaks are -17.4 dBFS or lower.
- Per-voice trims live in `LEVELS`.

`play(id)` without a `volume` keeps the last volume. It is 0.35 until `setVolume` or a `volume`
option changes it.

## Performance

- **Analysis:** runs once per source on the main thread. It measured 12.6 ms for 256x144 in Node on
  a fast desktop CPU; expect two to four times that on a laptop. Percentiles use a histogram rather
  than a sort, and the edge-aware filter precomputes its weights.
- **Internal resolution:** CSS size times devicePixelRatio, with DPR capped at 2 and the total capped
  at 2.1 megapixels (1920x1080 equivalent). The particle canvas uses the same size.
- **Per pixel:** four texture fetches (three from the 256 px map texture, one from the image) and
  about 60 ALU operations. At 1280x720 that is about 0.9 MP per frame, well within integrated GPUs.
- **Frame rate:** rendering is capped at 60 fps even on 120/144 Hz screens.
  - Slowness is judged on the raw `requestAnimationFrame` interval that follows a rendered frame,
    never on the gap the 60 fps cap creates. That keeps 75 to 144 Hz screens from reading as slow.
  - If more than half of 90 such intervals exceed 22 ms, the loop drops to 30 fps. It retries 60 fps
    after 20 s.
- **Measured** in headless Edge with software rendering (SwiftShader on the CPU, no GPU):
  - 480x270 firelit: 58 fps on WebGL2, 52 fps on WebGL1 (forced), and 55 fps on the CSS fallback
    (WebGL disabled), with no throttling.
  - 1280x720 storm (203 rain streaks): about 10 ms per frame including the particle step, so it
    self-throttled to 31 fps.

  These are worst-case floors; a real GPU runs the same shader far faster. Real GPU numbers were not
  measured here.
- Per frame, the GL path allocates only a couple of small value objects; textures and buffers are
  reused. The particle drawer reuses cached sprites.

## QA

- `node --test tests/living.test.js` checks:
  - depth: range, dimensions, determinism, and a bright centre figure reading nearer than the top
    corners;
  - motion masks: placement and smoothness;
  - particles: determinism, bounds, wrapping, and counts that follow area;
  - presets: id, unknown id falls back to `gentle`, objects are merged and clamped;
  - helpers;
  - DOM-free imports of `living.js` and `soundscape.js`.
- `app/living-demo.html` provides presets, sources (two procedural test pictures, file pick, drop and
  paste), fit, interactive, reduce motion, pause, the debug views, snapshot, every soundscape, an
  FPS HUD, and a 50x create/destroy stress button.
- `living-demo.html?autotest=1` writes a JSON summary into `<pre id="autotest-result">` and shows a
  contact sheet of every preset. It covers:
  - shader compile and link logs;
  - orientation (the frame correlates with the source and not with a flipped one);
  - every preset: GL-only readback statistics (non-blank, has variance) and composite statistics;
  - frame-to-frame motion and the debug views;
  - reduced motion (static, identical frames) and pause;
  - contain letterbox bars that are exactly `0,0,0`;
  - 50 create/destroy cycles with every counter back to zero;
  - a corrupt source;
  - offline soundscape loudness.

  Headless run (serve `app/` first):

  ```
  python -m http.server 8765 --bind 127.0.0.1
  msedge --headless=new --disable-gpu-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader ^
    --virtual-time-budget=30000 --dump-dom "http://127.0.0.1:8765/living-demo.html?autotest=1"
  ```

  Under `--virtual-time-budget`, `requestAnimationFrame` barely fires, so the autotest drives frames
  with `step()`. The offline audio render usually outlasts the virtual clock; `status` and `pass`
  are written before it. A real-time headless run (for example over the DevTools protocol)
  completes the sound section too.
