# Stellaris

**A space flight simulator you play in a browser tab.** Build a ship in an orbital hangar, learn to fly it with real momentum, jump between star systems and land it by hand on an ocean world. Nothing to install and no account to make. Your progress stays in your browser.

### [Play it at stellaris.pranaybathini.com](https://stellaris.pranaybathini.com)

![Arriving at the Helios Binary after a hyperspace jump](.github/screenshots/arrival.jpg)

| The hangar | A hyperspace jump | Landing on Thalassa IV |
|---|---|---|
| ![The ship configurator in the Kestrel Relay hangar](.github/screenshots/hangar.jpg) | ![Hyperspace transit to the Helios Binary](.github/screenshots/hyperspace.jpg) | ![Final approach to pad AZ-3 with the landing instruments up](.github/screenshots/landing.jpg) |

Most space games hide the physics. Stellaris puts it in front of you: the ship keeps drifting until you brake, turning the nose doesn't change where you're going, and a landing pad four kilometres away needs a plan. It's peaceful most of the time. There is one story, told across nine missions, and only a few of them ask you to fight.

## How to play

### Your first ten minutes

1. **Open the game and press Start the story.** A short prologue plays once, then Commander Varn at Kestrel Relay gives you your first job.
2. **Press Enter for the briefing.** Every mission opens with one, and Enter accepts it.
3. **Fly First Light.** Five rings sit off the station's bow, and each one teaches a single control: throttle and steering, pitch and roll, boost, drifting with flight assist off, and braking. The keys for the current ring are always on screen, and the game shows a hint if you miss.
4. **Dock.** Fly slowly to a docking port, keeping the nose on the amber collar. The docking readout shows your distance, closing speed and alignment.

After that the campaign opens up. Missions take you to other star systems, the career mode starts paying, and the hangar's **Azure Approach** button starts the game's longest flight.

### The Azure Approach

About ten minutes from launch to touchdown. You ask the tower for clearance, leave the hangar bay, cruise across the system, enter Thalassa IV's atmosphere and land on an offshore pad. The PAPI lights tell you if you're on the glide slope: two white and two red means you are. Lower the gear with **G** before you touch down. You get a grade at the end, and if you crash, **U** twice takes you back to the last checkpoint.

### Flying, in short

- **W** and **S** set the throttle. **A** and **D** turn, the arrow keys pitch and roll, and **Backspace** cuts the engines.
- **Flight assist (L)** is on by default and quietly cancels your drift. Turn it off and the ship behaves like a real spacecraft: you can spin to face backwards and keep flying forwards.
- **B** brakes. The HUD shows your stopping distance, so you can see whether you'll stop in time.
- **J** starts the cruise drive for long distances inside a system. **H** jumps to another star system. Missions set the destination for you, or you can pick one on the hangar's Galaxy Map.
- **M** opens the mission log, and **F1** shows every control.

<details>
<summary><strong>All controls</strong></summary>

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

Every key can be rebound in Settings, Controls. A gamepad works without setup.

</details>

### Phones and tablets

<img src=".github/screenshots/phone.jpg" alt="The hangar on a phone" width="220" align="right">

The game works on touch screens, with an on-screen stick, a throttle slider and buttons. A keyboard or gamepad gives you finer control, especially for landings. If your device struggles, open Settings and pick a lower quality preset. If WebGL isn't available at all, the game tells you why instead of showing a black screen.

<br clear="right">

## What's in it

- **Six ships** to buy and fly: Wraith, Phantom, Nova, Titan, Spectre and Voyager. Each handles differently, and you can change the wings, fins, armour and paint in the hangar.
- **The Quiet Route**, a nine-mission campaign: training, deliveries, a courier jump, an investigation, an escort, a time trial, a recon run, one defence mission and a finale with a choice. Finishing it unlocks free flight.
- **A career**: credits, rank, reputation, upgrades with real trade-offs, power and heat management, and a contract board.
- **Traffic and radio**: named freighters and patrols that queue, dock and leave, with subtitled radio chatter.
- **Things to find**: hidden sites with clues and scans, and a journal of where you've been and your best landings.
- **Cameras**: chase, cockpit, orbit, cinematic and a photo mode, plus three HUD styles from minimal to full instruments.

## Run it yourself

You need Node.js 22 or newer.

```sh
git clone https://github.com/pranaybathini/stellaris.git
cd stellaris
npm install
npm run dev          # http://localhost:3000
```

For a production build, run `npm run build`, then `npm run preview` and open http://localhost:4173.

There's no game engine, bundler or backend. The game is plain JavaScript modules and a small WebGL renderer written for it, and Next.js only serves the page. [ARCHITECTURE.md](ARCHITECTURE.md) walks through how the pieces fit together.

## Contributing

Bug reports, ideas and pull requests are all welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests and what makes a pull request easy to merge. If you're new to the code, the mission scripts in `public/missions.js` and the ship data in `public/js/sim/` are friendly places to start.

## Credits

- Fonts: [Geist and Geist Mono](https://github.com/vercel/geist-font), SIL Open Font License 1.1 (see `public/fonts/OFL.txt`).
- Every ship, station, world, sound and line of dialogue is original to this project. Sound is generated in the browser with the Web Audio API.

## License

[MIT](LICENSE)
