# STELLARIS

Build a starfighter, jump through hyperspace and fight across eight star systems. Runs in the browser with three.js, served by Next.js.

Built from the original STELLARIS simulator (kept in `legacy/` for the frame-rate comparison): the same ship classes, liveries, modules, star systems and eight-stage hyperspace jump, now with lasers, homing missiles, enemy pilots and a campaign.

## Play

- **Mouse**: steer (click the screen to take the stick)
- **Left click / Space**: lasers. **Right click / F**: missile, after the lock tone
- **W / S**: throttle. **Shift**: boost. **Q / E**: roll. **A / D** or arrows: turn without the mouse
- **T**: next target. **C**: chase or cockpit camera. **Esc**: pause
- Phones and tablets get an on-screen stick and buttons.

## Develop

```sh
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests (combat maths, campaign, stats)
npm run build
npm run test:e2e   # browser tests (needs `npx playwright install chromium`)
npm run perf       # original vs new frame-rate benchmark, needs `npm run build && npm run preview` running
```

CI runs the unit tests, the browser tests and the benchmark on every push. The benchmark table lands in the job summary and the screenshots on the `ci-screenshots` branch.

## How it stays fast

- Ships are merged into one mesh per material, so a fighter is about six draw calls.
- Asteroids, laser bolts and missiles are instanced; particles, space dust and hyperspace streaks run on the GPU.
- The nebula is baked once per system into a cubemap that also lights the ships.
- Bloom runs at half resolution, and the render resolution drops on its own if the frame rate does.
- No allocations in the per-frame paths, and the HUD only writes to the page when a value changes.

## Layout

- `app/` is the Next.js app: `layout.jsx` sets the page metadata and global styles, `page.jsx` renders the game's static markup (canvas, HUD and menus), and `GameBoot.jsx` starts the game in the browser once the page has hydrated.
- `src/` is the game itself: plain DOM and three.js modules, started by `src/main.js`.
