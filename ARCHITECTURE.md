# Architecture

Stellaris is one static page, `public/game.html`, plus native ES modules under `public/js/`. There is no bundler and no runtime dependency. Next.js serves the page (`next.config.mjs` rewrites `/` to `/game.html`) and nothing else; there is no server code.

## Boot

1. `game.html` loads `/js/main.js` as a module, then `/missions.js` with `defer`.
2. `main.js` builds the renderer, which creates its context through the WebGL health check (`platform/gl-health.js`). If WebGL is missing, shaders fail or the context is lost, the game shows an explanation instead of a black screen.
3. It builds the scene and the hangar, starts the loop, and publishes `window.STELLARIS`.
4. Optional systems load afterwards with dynamic `import()`, each wrapped so a failure is logged and the core game keeps running: `career/`, `journey/`, `life/` and `discovery/`. Each reads what it needs from `window.STELLARIS`.

## Folders

| Folder | What it owns |
|---|---|
| `engine/` | The WebGL renderer: math types, geometry, materials, lights, shader programs, quality tiers, AgX tone mapping, logarithmic depth. `three.js` is a small THREE-shaped namespace over these types, not the Three.js library. |
| `sim/` | Pure flight physics with no DOM or WebGL: rigid body, 120 Hz fixed stepper, gravity wells, atmosphere, cruise, landing, flight control laws, ship classes. Unit tested in Node. |
| `game/` | Everything that ties the sim to the screen: state, the main loop, flight integration, cameras, HUD, hangar and ship builder, hyperspace, audio, input (keyboard, gamepad, touch, rebinding) and settings. |
| `gameplay/` | Data and rules shared by the systems above: economy, contracts, the journal, radio lines, a seeded RNG and world data. |
| `career/` | Credits, rank, ship ownership, upgrades and the contract board, with versioned saves. |
| `journey/` | The Azure Approach: the hangar-to-landing journey as a state machine of beats, plus scoring. |
| `life/` | Civilian traffic, docking queues, world events and radio chatter. |
| `discovery/` | Handcrafted discovery sites, the tracker and the journal overlay. |
| `platform/` | WebGL health check and fallback shaders. |
| `public/missions.js` | The story campaign. It is a classic script that talks to the game through `window.STELLARIS` and `window.THREE`, and keeps its own saves. |

## Units and coordinates

- The simulation works in SI units: metres, seconds, kilograms, newtons.
- One render unit is 100 m. Ships are modelled at true size and drawn at 0.01 scale.
- Large distances use a floating origin (`STELLARIS.originShift`) so positions near the camera stay precise.

## Flight state

`game/flight.js` owns the player's ship simulation and publishes it as `state.flight`:

- `active`, `sim`, `frame`: whether flight is running, the sim object and the current frame.
- `telemetry`, `thrusters`, `warnings`: what the HUD and effects read each frame.
- `derived`: values computed from telemetry without allocating, such as `derived.target` (distance, closing speed, ETA, closest approach) and `derived.landing` (pad alignment, descent rate, clearance).

Systems read `state.flight` and do not write to it. To change the ship, go through the sim's own functions, for example `setPayload(sim, kg)` for cargo mass.

## Hooks

`window.STELLARIS.hooks` has two lists:

- `update`: functions called once per frame, after the sim steps and before rendering, with `(dt, elapsedSeconds)`. `dt` is the world time step, so it is 0 while the game is paused.
- `hud`: functions called once per frame after the HUD is drawn, with `(ctx, width, height, time)`. They run in flight and hyperspace, not in photo mode.

Optional systems register here instead of patching the loop.

## Saves

Everything is stored in `localStorage` under keys that start with `stellaris`. Most keys carry a version (`.v1` or `_v1`) so the format can change with a migration. The career save keeps a backup copy and moves an unreadable save aside instead of crashing.

| Key | Contents |
|---|---|
| `stellaris.settings.v1` | Graphics, audio, HUD and control settings, including key bindings |
| `stellaris.career.v1` | Credits, rank, owned ships and upgrades (`.backup` and `.corrupt` copies sit beside it) |
| `stellaris.campaign.v1`, `stellaris.campaign.run.v1` | Campaign progress and the current mission's checkpoint |
| `stellaris.journey.v1` | Azure Approach progress and best grades |
| `stellaris.life.v1` | Traffic and event state |
| `stellaris.discovery.v1`, `stellaris.journal` | Found sites and the journal |
| `stellaris_active_config_v1`, `stellaris_saved_builds_v1` | The ship being built and saved builds |
| `stellaris.nav.base` | The last base picked in the navigation panel |

## Performance rules

- No allocation in per-frame or per-step code: reuse vectors and result objects.
- Batch draw calls. Quality tiers (`renderer.applyQuality`) scale resolution, shadows, bloom and particle counts.
- `npm run perf` measures frame time, JS time per frame and draw calls against the preview server.

## Tests

- `tests/unit/`: Vitest, run in Node. The sim, gameplay rules, career, journey, life, discovery and input logic are all tested without a browser.
- `tests/e2e/`: Playwright against `next start` on port 4173. Set `CHROMIUM_PATH` to use a Chromium other than the one Playwright installs.
