![Sonic Sculpture. A cobalt and ivory porcelain face opening at the temple, revealing gold inside.](docs/sonic-sculpture.png)

<p align="center">
  <a href="#run-locally">Run locally</a> &nbsp; · &nbsp;
  <a href="#play-the-sculpture">Controls</a> &nbsp; · &nbsp;
  <a href="#from-sound-to-motion">How it works</a> &nbsp; · &nbsp;
  <a href="docs/guide-tr.md">Türkçe rehber</a> &nbsp; · &nbsp;
  <a href="llms.txt">Code map</a>
</p>

# Sonic Sculpture — Interactive 3D Art That Reacts to Your Voice

Say a word and watch a hairline trace move across the porcelain. Snap your fingers to catch a glint of gold. Clap once and the bust breaks into **156 pieces**. As they settle back into place, gold marks the joins, inspired by the Japanese art of *kintsugi*.

Sonic Sculpture is a browser-based, sound-reactive artwork built with **Three.js**, **Rapier** and the **Web Audio API**. Try it with your microphone, a local audio file or the built-in demo. Audio stays in your browser.

## Run locally

Use Node.js 22.21 or a compatible newer version, npm and a browser with WebGL 2. The sculpture is already built. From the repository root, run

```sh
npm ci
npm run dev -- --open
```

**First try without a microphone** · Press <kbd>5</kbd> once. Wait five seconds for the pieces to rejoin, then drag to see where the gold catches the light. Press <kbd>R</kbd> to return to untouched porcelain.

<p align="center">
  <img src="docs/fracture.webp" width="736" alt="A single simulated clap opens the temple. The shell separates, turns in space and rejoins with gold seams." />
  <br />
  <sub>A slowed look at the first fracture, rendered in the browser.</sub>
</p>

## Play the sculpture

The interface is in Turkish. Choose **Mikrofonu aç** to enable live input, **Demo** for manual controls or **Demo → Kayıt testi → Dosya seç** to play a local file.

| Input | What to watch for | Demo key |
| --- | --- | :---: |
| Speech | Small openings follow the rise and fall of each syllable. | <kbd>2</kbd> |
| Finger snap | A short gold highlight travels from the temple. | <kbd>4</kbd> |
| Hand clap | Pieces break free, rotate and collide. | <kbd>5</kbd> |
| Music | Regular beats pulse through the surface. A detected drop can trigger a fracture. | File or mic |
| After a break | Repair starts after 1.5 seconds and takes about 3.55 seconds. Speech can continue during repair. | Automatic |

**Inspect the details** · Drag to orbit, scroll or pinch to zoom, and use <kbd>0</kbd> to recenter. Press <kbd>F</kbd> while idle to open a frozen fracture study. During live input, playback or a break, it freezes the current pose. Use <kbd>Space</kbd> or tap the sculpture to pause and resume.

**Present it** · Press <kbd>H</kbd> to hide the interface, <kbd>T</kbd> to turn the view upside down and <kbd>D</kbd> for diagnostics. On touchscreens, tap to restore hidden controls. The [Turkish guide](docs/guide-tr.md) includes a 30-second sound check.

### Microphone and privacy

- Open the app on **localhost or HTTPS**. Microphone access begins only after you choose it and grant permission. **Mikrofonu kapat** releases the audio tracks.
- The app processes audio locally. It does not record or upload microphone audio or selected files. The demo keys send events directly and stop active audio input.
- To calibrate, open <kbd>D</kbd> and choose **Konuşmamı ayarla**. Wait silently for two seconds, then speak naturally for four. **Darbeleri tanıt** optionally learns three snaps and three claps for the current session.
- Reset keeps an active mic and completed calibration. Closing the mic clears the session. Room acoustics matter. A short, sharp paper crack can still resemble a snap.

## From sound to motion

| Layer | What happens | Start here |
| --- | --- | --- |
| Audio | An AudioWorklet passes mono samples from the microphone or file to the same detector. | [Capture](src/audio.ts) · [Worklet](public/pcm.js) |
| Recognition | The detector follows speech levels, compares short transients, checks for rustling and tracks beats. | [Detector](src/detector.ts) · [Voice](src/voice.ts) · [Rustle](src/rustle.ts) · [Rhythm](src/rhythm.ts) |
| Geometry | A procedural head and hair are cut into adjoining pieces. The bake stores their rims, interiors, collision hulls and bonds. | [Head](src/head.ts) · [Hair](scripts/hair.mjs) · [Fracture](scripts/fracture.mjs) |
| Physics | A bond network releases fragments into a fixed-step Rapier simulation. Repair eases the pieces back into their original poses. | [Motion](src/motion.ts) · [Physics](src/physics.ts) |
| Rendering | Three.js and GLSL shade the glaze, cobalt flowers and gold. The renderer sleeps when the scene is still. | [Studio](src/studio.ts) · [Frame loop](src/playback.ts) |

The [source index for AI agents and developers](llms.txt) links to the event types, tests and build entry points.

## Build and test

```sh
npm run build
npm run preview -- --open
```

Serve the contents of `dist/` over HTTPS. Relative asset paths support hosting in a subdirectory. For slower devices, append `?quality=lite` to the URL. Both model sizes use the same 156 bodies.

<details>
<summary><strong>Regression tests and geometry tools</strong></summary>

The browser tests use Playwright with an installed Google Chrome. Tests that exercise the microphone use a virtual input with attributed audio fixtures. Keep a production preview running at `http://localhost:4173/` for the last four commands, or set `URL` to its address.

| Command | Coverage |
| --- | --- |
| `npm test` | Reset, both meshes, camera, first impacts, rustling, speech, rhythm, repeated repair and the audio pipeline |
| `npm run test:perf` | Production performance and asset loading after a build |
| `npm run test:browser` | Desktop and mobile layouts, touch, demo and permission denial |
| `npm run test:live` | Virtual microphone, speech levels, snaps and claps |
| `npm run test:rustle:browser` | Paper sounds followed by a snap and a clap |
| `npm run test:cycles` | Ten fracture and repair cycles, then file playback |

`npm run bake` regenerates both meshes and the physics data in `public/`. Run it only when changing geometry. The [bake script](scripts/bake.mjs) also accepts a prepared, aligned GLB through `--glb`. See the [loader](scripts/glb.mjs) for its assumptions.

</details>

## Credits

The bust and curls are generated by the geometry code in this repository. The glaze uses a [cobalt peony texture](public/peony.webp). The title is set in Cormorant Garamond.

[Third-party notices](licenses/) · [Test audio sources](tests/fixtures/README.md) · [Additional recordings](tests/fixtures/rev02/README.md) · [Paper sounds](tests/fixtures/rustle/README.md)
