# Stellaris

A space flight simulator that runs in the browser. Build a ship in an orbital hangar, fly it with Newtonian physics, cruise across a star system, and land by hand on an ocean world's offshore port. There is a nine-mission story campaign, a contract board, civilian traffic and a handful of things hidden out there to find.

Play it at **[stellaris.pranaybathini.com](https://stellaris.pranaybathini.com)**.

No game engine, no bundler and no backend: the game is native ES modules and a small custom WebGL renderer. Next.js only serves the static page. Progress is saved in your browser.

## What's in it

- **Six ship classes** with different handling, mass and silhouettes: Wraith, Phantom, Nova, Titan, Spectre and Voyager. Thrusters and RCS jets fire from the forces the simulation actually applies.
- **Flight model**: a 120 Hz fixed-step simulation with quaternion orientation. Flight assist on is forgiving. With it off, momentum persists, you can rotate independently of your travel direction, and braking takes planning. The HUD shows prograde, retrograde, closing speed, closest approach and stopping distance.
- **The Azure Approach**: a 10-minute journey from the Kestrel Relay hangar to a manual landing on a pad at Azure Deep Port on Thalassa IV, with launch clearance, system cruise, atmospheric entry, an approach corridor and a landing grade.
- **The Quiet Route campaign**: nine missions, starting with First Light, five gates that teach the controls. Combat only happens in the missions that call for it. The finale has a choice that unlocks free flight afterwards.
- **Career**: credits, rank, reputation, ship purchases, upgrades with real trade-offs, power distribution and heat, and a contract board generated from the world.
- **A living system**: named freighters, transports and patrols that queue, dock and depart; radio chatter with subtitles; a seeded event director that keeps quiet flights quiet.
- **Discoveries and a journal**: handcrafted sites with clues, scans and rewards, plus a log of where you've been, landings and personal records.
- **Cameras and HUD**: chase, cockpit, orbit, cinematic and photo cameras; Cinematic, Flight and Simulation HUD modes; quality presets from Low to Ultra.
- **Input**: keyboard with optional mouse aim, gamepad, touch controls on phones and tablets, and key rebinding.
- **Reliability**: versioned saves with migration and corruption recovery, and a WebGL health check that explains a black screen instead of showing one.

## Controls

| Key | Action |
|---|---|
| W / S | Throttle up / down |
| Backspace | Cut throttle |
| A / D | Yaw |
| Arrow keys or I / K | Pitch; left and right arrows roll |
| Q / E | Roll |
| Z / X, R / F | Strafe left / right, thrust up / down |
| Shift | Boost |
| B | Brake (with flight assist off: full stop) |
| L | Flight assist on / off |
| P | Precision mode |
| G | Landing gear |
| J | Cruise drive (Shift+J: emergency drop) |
| H | Hyperdrive |
| Y / N | Next nav target / navigation panel |
| T | Contact the tower, or next combat target |
| C / V | Camera / HUD mode |
| M | Mission log |
| O (hold) | Systems check |
| U (press twice) | Back to the last checkpoint |
| ` | Exploration journal |
| 1 to 4 | Power to engines, systems, shields and sensors, or balance |
| Space | Lasers (combat missions only) |
| Enter | Open the briefing / accept a mission |
| Esc | Close the top panel, or abort a charging jump |
| F1 or ? | Full controls |

Every binding can be changed in Settings, Controls. A gamepad works with no setup.

## Run it locally

Requires Node.js 22 or newer.

```sh
npm install
npm run dev          # http://localhost:3000
```

Production build:

```sh
npm run build
npm run preview      # http://localhost:4173
```

## Tests

```sh
npm test             # unit tests (Vitest): physics, missions, career, journey, traffic, input
npm run build
npx playwright install chromium
npm run test:e2e     # browser tests (Playwright); starts the production server itself
npm run perf         # frame-time benchmark; run `npm run preview` first
```

The browser tests drive real gameplay: the campaign's first mission, a hyperspace jump, a combat mission, Newtonian drift, the Azure Approach landing, and boot recovery from corrupt saves. On a machine without a GPU, Chromium falls back to software WebGL, which is slow but works.

## How it's built

See [ARCHITECTURE.md](ARCHITECTURE.md) for the module layout, units and the flight state contract.

## Contributing

Issues and pull requests are welcome. Please run `npm test` and `npm run build` before opening a pull request, and include a screenshot for anything visual. Keep modules small and avoid per-frame allocations in the render and simulation loops.

## Credits

- Fonts: [Geist and Geist Mono](https://github.com/vercel/geist-font), SIL Open Font License 1.1 (see `public/fonts/OFL.txt`).
- All ships, stations, worlds, sounds and text are original to this project. Audio is synthesised in the browser with the Web Audio API.

## License

[MIT](LICENSE)
