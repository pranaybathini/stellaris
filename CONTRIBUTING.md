# Contributing to Stellaris

Thanks for taking a look. Bug reports, ideas, new missions, fixes and performance work are all welcome.

## Reporting a bug

Open an issue with:

- what you did and what you expected to happen,
- your browser, operating system and device (desktop, phone or tablet),
- a screenshot if it's visual,
- any errors from the browser console.

If the game shows its WebGL diagnostics screen instead of the hangar, copy the text from that screen into the issue.

## Setting up

You need Node.js 22 or newer.

```sh
npm install
npm run dev          # http://localhost:3000
```

Most changes don't need a restart. The game is plain ES modules served from `public/`, so refreshing the page picks up your edits.

## Tests

```sh
npm test                       # unit tests (Vitest), a few seconds
npm run build
npx playwright install chromium
npm run test:e2e               # browser tests (Playwright), a few minutes
```

The browser tests start the production server themselves and fly real missions: First Light, a hyperspace jump, a combat mission, drifting with flight assist off, the Azure Approach landing, and recovery from corrupt saves. They save screenshots to `shots/`, which is handy for checking visual changes. On a machine without a GPU, Chromium renders in software, which is slow but works.

`npm run perf` measures frame times. Start `npm run preview` in another terminal first.

## Finding your way around

[ARCHITECTURE.md](ARCHITECTURE.md) explains the boot order, the folders, the units and the save files. In short:

- `public/js/sim/` is the flight physics, with no DOM or WebGL. It's unit tested in Node.
- `public/js/game/` connects the physics to the screen: the loop, cameras, HUD, hangar, input and audio.
- `public/js/engine/` is the WebGL renderer.
- `public/missions.js` is the story campaign. Each mission is a list of steps (fly gates, go to, dock, land, jump, scan, escort and so on), so a new mission is mostly data.
- `career/`, `journey/`, `life/` and `discovery/` are optional systems that load after the core game. If one fails, the game keeps running.

## Pull requests

- Keep each pull request to one change, and say what it does and why.
- Run `npm test` and `npm run build` before you open it. Run the browser tests too if you touched flight, missions, the HUD or saves.
- Add a screenshot or short clip for anything you can see.
- Add or update a unit test when you change rules or physics.
- Don't allocate in the per-frame paths (the render loop, the simulation step and the HUD drawing). Reuse vectors and objects instead, so the game doesn't stutter.
- If you change a save format, bump its version and add a migration. Players keep their progress across updates.
- Only add assets that are your own work or openly licensed for this use, and credit them in the README.

## Code style

Match the code around you: small modules, plain JavaScript, comments that explain why rather than what. There's no formatter enforced, so keep diffs focused and avoid reformatting lines you didn't change.

## License

By contributing, you agree that your contributions are licensed under the project's [MIT License](LICENSE).
