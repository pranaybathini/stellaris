// Radio line library and a no-repeat picker. Original lines; placeholders in {braces}.
// The picker never repeats the last line of a category, avoids the last `memory` lines overall,
// and skips lines whose placeholders the context can't fill, so nothing reads "{pad}".

export const SPEAKERS = {
  KESTREL_CONTROL: 'Kestrel Control',
  AZURE_APPROACH: 'Azure Approach',
  AZURE_TOWER: 'Azure Tower',
  AMBER_GATE: 'Amber Gate',
  HARBOUR_WEATHER: 'Harbour Weather',
  TRAFFIC: 'Traffic',
  DISTRESS: 'Distress band',
  CORRIDOR: 'Corridor band',
  SANCTUM: 'Aetheria Sanctum',
  SHIP: 'Ship to ship',
  PATROL: 'Relay Patrol'
};

// [speaker, text]. Each category has enough variety that two in a row never sound copied.
export const RADIO_LINES = {
  atc_departure: [
    ['KESTREL_CONTROL', '{callsign}, Kestrel Control. Hangar doors opening. Hold on the pad until the light goes green.'],
    ['KESTREL_CONTROL', '{callsign}, you are cleared to launch. Exit the hangar at walking pace, then the sky is yours.'],
    ['KESTREL_CONTROL', '{callsign}, launch approved. Freighter traffic crossing above the relay spine: stay low until you clear it.'],
    ['KESTREL_CONTROL', 'Doors are open, {callsign}. Mind the clamp arms on the way out; Ilsa just had them painted.'],
    ['AMBER_GATE', '{callsign}, Amber Gate releasing you. Both suns are bright today; dim your canopy.']
  ],
  atc_approach: [
    ['AZURE_APPROACH', '{callsign}, Azure Approach. Radar contact. Descend through the corridor markers, not before.'],
    ['AZURE_APPROACH', '{callsign}, you are number one for the port. Follow the gates down, heading {heading}.'],
    ['AZURE_APPROACH', 'Corridor is clear of traffic, {callsign}. Keep it under {speed} metres a second through the cloud deck.'],
    ['AZURE_APPROACH', '{callsign}, slight drift left of the corridor. No rush, just ease it back.'],
    ['KESTREL_CONTROL', '{callsign}, Kestrel. Docking light is lit. Bring it in slow and straight.']
  ],
  atc_landing: [
    ['AZURE_TOWER', '{callsign}, Azure Tower. Pad {pad} is yours. Wind {windDir} at {wind} knots.'],
    ['AZURE_TOWER', '{callsign}, cleared to land pad {pad}. Gear down, please; the deck crew likes their feet.'],
    ['AZURE_TOWER', 'Pad {pad} lights on for you, {callsign}. Gusting {wind} knots across the deck, so expect a nudge.'],
    ['AZURE_TOWER', 'Touchdown confirmed, {callsign}. Welcome to Azure Deep Port. Ground crew is on the way out.'],
    ['AZURE_TOWER', '{callsign}, go around if it does not feel right. Pad {pad} will still be here.']
  ],
  traffic: [
    ['TRAFFIC', 'Hauler Patient Gull departing {station}, outbound for the Hyperion jump point.'],
    ['TRAFFIC', 'Heads up on the corridor: ore barge under tow, moving slow past {body}.'],
    ['TRAFFIC', 'Liner Saint Ottoline holding for a pad. Anyone with a spare berth at {base}?'],
    ['TRAFFIC', 'Copper Moth lifting from {base}. Thanks for the coffee, tower.'],
    ['TRAFFIC', 'Two ice haulers in formation off {body}, if anyone wants a photograph.'],
    ['TRAFFIC', 'Courier skiff coming through the ring gap. Fast and apologetic.']
  ],
  weather: [
    ['HARBOUR_WEATHER', 'Azure Expanse: storm cell forty kilometres east, moving slowly toward the Nerath coast.'],
    ['HARBOUR_WEATHER', 'Rain on the Azure pads, visibility five kilometres under the cloud base.'],
    ['HARBOUR_WEATHER', 'Kharon Highlands: crosswinds over thirty knots on the plateau. Approach with care.'],
    ['HARBOUR_WEATHER', 'Clear skies over the Valkor plateau. A good day to be a turbine.'],
    ['HARBOUR_WEATHER', 'Erebus Basin: ash haze from the excavation, visibility under three kilometres near the pit.'],
    ['HARBOUR_WEATHER', 'Cloud deck over {base} between five and eighteen kilometres. Lightning reported inside it.']
  ],
  distress: [
    ['DISTRESS', 'Any ship, any ship, this is the skiff Bracken. Drive is cold near {body}. We have air for a while.'],
    ['DISTRESS', 'Mayday, hauler Low Lantern, hull breach in the cargo spine. Crew in suits, beacon active.'],
    ['DISTRESS', 'This is an automated beacon. Lifeboat drifting. Two aboard. Please respond.'],
    ['DISTRESS', 'Survey drone carrier calling. We have lost a drone in the {sys} debris and would very much like it back.']
  ],
  ambient: [
    ['CORRIDOR', 'Anyone else seeing the aurora off {body}? It is green tonight.'],
    ['CORRIDOR', 'Reminder from the Kestrel galley: the soup is not optional.'],
    ['CORRIDOR', 'If you are the pilot who parked across two pads at {base}, the harbourmaster would like a word.'],
    ['CORRIDOR', 'Quiet run today. That is the way we like it.'],
    ['CORRIDOR', 'Race heats at {station} this weekend. Bring your own rings.'],
    ['CORRIDOR', 'My daughter wants to know if the rings sing. I told her only when you fly through them.'],
    ['CORRIDOR', 'Long haul to Aetheria. If I stop talking, I am asleep, not dead.']
  ],
  faction: [
    ['KESTREL_CONTROL', 'Kestrel Relay Authority: beacon maintenance on the Proxima leg. Expect a gap in coverage.'],
    ['AMBER_GATE', 'Helios Traffic Authority: twin-sun eclipse at 19:40. Navigation sensors may flicker.'],
    ['CORRIDOR', 'The Thalassa Harbour Guild is paying a bonus on buoy deliveries to Azure this week.'],
    ['CORRIDOR', 'Miners\' Combine notice: the Vulcan relay is taking contracts again. Mind the rocks.'],
    ['SANCTUM', 'The Sanctum archive asks pilots to log anything strange near the Veil. Strange is welcome.']
  ],
  // ---- living universe (js/life): appended categories, so 'category:index' ids above never shift ----
  kestrel_departure: [
    ['KESTREL_CONTROL', '{callsign}, Kestrel Control. You are clear of the doors. Follow the white buoys out; arrivals are on the amber lanes.'],
    ['KESTREL_CONTROL', '{callsign}, departure noted. Keep the lane to the three-kilometre mark, then turn where you like.'],
    ['KESTREL_CONTROL', 'Clean exit, {callsign}. Two inbound on the amber lanes, both well clear of you.'],
    ['KESTREL_CONTROL', '{callsign}, Kestrel. Lane is yours. The tugs on the low circuit will give way.'],
    ['KESTREL_CONTROL', '{callsign}, you are released from Kestrel traffic at the last buoy. Fly safe.'],
    ['AMBER_GATE', '{callsign}, Amber Gate departure. Lane is clear to the outer buoys; mind the glare off the arrays.'],
    ['AMBER_GATE', 'Clear of the bay, {callsign}. Amber Gate wishes you cool hulls and short shadows.']
  ],
  kestrel_arrival: [
    ['KESTREL_CONTROL', '{callsign}, Kestrel Control has you. Join the amber lane for port {port} and keep it slow inside two kilometres.'],
    ['KESTREL_CONTROL', '{callsign}, welcome back. Port {port} is free. Collar lights will turn green when you are on the axis.'],
    ['KESTREL_CONTROL', '{callsign}, Kestrel. Traffic is holding off the arms, so the amber lane is yours. No hurry.'],
    ['KESTREL_CONTROL', 'Radar contact, {callsign}. Expect port {port}. Hauler traffic at the anchorage, high and to your left.'],
    ['KESTREL_CONTROL', '{callsign}, approach approved. Under twenty metres a second past the last buoy, please; the clamps at {station} are old.'],
    ['AMBER_GATE', '{callsign}, Amber Gate approach. Port {port} is lit for you. Both suns behind you on this lane, so watch the shadows.'],
    ['AMBER_GATE', '{callsign}, Amber Gate has you on scope. Follow the amber buoys in; the arrays will dazzle you near the arms.']
  ],
  azure_arrival: [
    ['AZURE_APPROACH', '{callsign}, Azure Approach. Expect pad {pad}. Wind {windDir} at {wind} knots, sea state moderate.'],
    ['AZURE_APPROACH', '{callsign}, radar contact over the Expanse. Pad {pad} is yours after the shuttle ahead lifts.'],
    ['AZURE_APPROACH', '{callsign}, join the corridor from the south. Pad {pad}, strobes are running for you.'],
    ['AZURE_TOWER', '{callsign}, Azure Tower. Deck crew is clearing pad {pad}. Wind {windDir} at {wind}, gusting a little more.'],
    ['AZURE_APPROACH', '{callsign}, two landers on short final ahead of you. Slow it down and take pad {pad} when they are on the deck.'],
    ['AZURE_TOWER', 'Pad {pad} is lit, {callsign}. The glide lights will tell you the truth; trust them over your eyes.']
  ],
  azure_departure: [
    ['AZURE_TOWER', '{callsign}, Azure Tower. Lift when ready, climb straight up to one hundred metres, then out over the quay.'],
    ['AZURE_TOWER', 'Clear to lift, {callsign}. Departures leave to the north; arrivals are coming up from the south.'],
    ['AZURE_TOWER', '{callsign}, you are off the deck. Thanks for the visit. The crew says your gear sounded healthy.'],
    ['AZURE_TOWER', '{callsign}, departure approved. Wind {windDir} at {wind}, so expect a push as you clear the piles.'],
    ['AZURE_APPROACH', '{callsign}, Azure Departure has you climbing. Contact Kestrel when you are above the weather.']
  ],
  traffic_warning: [
    ['KESTREL_CONTROL', '{callsign}, traffic, {vessel}, {clock} o\'clock, {range}. They see you.'],
    ['KESTREL_CONTROL', '{callsign}, you have company close aboard. Keep a steady line and let the heavy ships pass.'],
    ['AZURE_APPROACH', '{callsign}, traffic in your vicinity. Check your scope and give the lanes a little more room.'],
    ['KESTREL_CONTROL', '{callsign}, heads up: {vessel} crossing at {clock} o\'clock, {range}. Hold your line, they will pass behind.'],
    ['AZURE_APPROACH', '{callsign}, traffic alert. {vessel}, {clock} o\'clock, {range}, converging. Ease off a little.'],
    ['TRAFFIC', '{vessel} to the ship at {range}: we have you visual. Holding our heading, you pass in front.'],
    ['TRAFFIC', '{vessel} here. Friend, you are close enough to read our hull paint. Give us a little room?'],
    ['KESTREL_CONTROL', '{callsign}, {vessel} is slow and heavy at {clock} o\'clock, {range}. Better you move than they do.']
  ],
  weather_alert: [
    ['HARBOUR_WEATHER', 'Weather alert for {base}: a storm cell is building offshore. Crosswinds to {wind} knots on the pads within the hour.'],
    ['HARBOUR_WEATHER', 'Harbour Weather: lightning inside the cell south of {base}. Landers, expect turbulence below three kilometres.'],
    ['HARBOUR_WEATHER', 'Squall line moving across the Expanse toward {base}. Gusts {wind} knots. Pilots who like a challenge, this is it.'],
    ['AZURE_TOWER', 'All traffic, Azure Tower. Storm cell on the horizon. Pads stay open, but go around if the deck moves under you.'],
    ['HARBOUR_WEATHER', 'Thalassa advisory: heavy rain and a low cloud base near {base}. Visibility two kilometres and falling.']
  ],
  weather_clear: [
    ['HARBOUR_WEATHER', 'The storm near {base} has blown itself out. Winds back under fifteen knots.'],
    ['HARBOUR_WEATHER', 'Cell is moving off to the north of {base}. Sun on the pads again in a few minutes.'],
    ['AZURE_TOWER', 'Weather has passed. Deck crew is out with the squeegees, which they insist is a real job.']
  ],
  chatter: [
    ['CORRIDOR', 'Does anyone know if the Azure canteen still does the fish with the green sauce? Asking for a crew of nine.'],
    ['CORRIDOR', 'Third time round the holding circle. I have counted every rivet on that anchorage buoy.'],
    ['CORRIDOR', 'Whoever left a crate of oranges at port two, thank you. Whoever left the empty crate, less so.'],
    ['CORRIDOR', 'If the tug on the low circuit could stop waving its floodlight at me, that would be lovely.'],
    ['CORRIDOR', 'Ring shadow is crossing the Expanse right now. Worth the detour if you have ten minutes.'],
    ['CORRIDOR', 'Science barge here. If you see a little drone with a red light, it is ours and it is shy.'],
    ['CORRIDOR', 'Kestrel, your docking music is the same four notes it was last year. We noticed.'],
    ['CORRIDOR', 'Anyone heading to Helios with spare hold space? I have twelve tonnes of very polite cargo.'],
    ['CORRIDOR', 'Night shift on the pads. The sea is loud and the coffee is louder.'],
    ['CORRIDOR', 'First run in a new hauler. She drifts left. I am told they all drift left.']
  ],
  emergency: [
    ['DISTRESS', 'Mayday, mayday. Skiff {vessel}, coolant leak, drive offline near {body}. Three aboard. Beacon is weak but live.'],
    ['DISTRESS', 'Any vessel near {body}, this is {vessel}. We have lost attitude control and we are tumbling slowly. Please respond.'],
    ['DISTRESS', 'This is the survey tender {vessel}. Power failure, running on cells. We can wait, but not forever.'],
    ['DISTRESS', 'Pan-pan, {vessel}, minor hull breach, crew safe in the forward section. Requesting a tow or a lift near {body}.'],
    ['DISTRESS', 'Automated distress relay. Small craft, crew status unknown. Last position near {body}.'],
    ['DISTRESS', 'Mayday from a mining skiff near {body}. Reactor scrammed, cabin is cooling. Anyone close, please come.']
  ],
  distress_resolved: [
    ['TRAFFIC', '{vessel}, this is the hauler Wren Tally. We are alongside and taking your crew aboard. Other ships may stand down.'],
    ['KESTREL_CONTROL', 'All stations, the distress call from {vessel} is answered. A Guild tug is on scene. Thank you for listening out.'],
    ['TRAFFIC', 'Patrol cutter on scene with {vessel}. Everyone is fine. Somebody owes somebody a drink.'],
    ['HARBOUR_WEATHER', 'Rescue update: the stranded crew was recovered by a passing liner. The beacon is off.'],
    ['KESTREL_CONTROL', 'All stations, the distress beacon near {body} has been answered. You may stand down.']
  ],
  rescue_complete: [
    ['SHIP', '{callsign}, you are the best thing we have seen all week. Crew is aboard and breathing easy.'],
    ['SHIP', 'Thank you, {callsign}. We will tell the Guild who came. They pay for this sort of thing.'],
    ['SHIP', '{callsign}, we owe you a hot meal at {station}. Several hot meals.'],
    ['KESTREL_CONTROL', '{callsign}, Kestrel logs your rescue of {vessel}. Well flown. The bounty is on its way.']
  ],
  freighter_pass: [
    ['TRAFFIC', 'Bulk hauler {vessel} crossing above the relay spine, all four drives lit. Give her plenty of room.'],
    ['TRAFFIC', '{vessel} passing through, Kestrel. Nothing for you today; we are bound for the jump point.'],
    ['KESTREL_CONTROL', 'All traffic, heavy hauler {vessel} transiting high over the station. She does not turn quickly.'],
    ['TRAFFIC', 'Hauler crossing high over {station}, eight hundred metres of patience. If you want a photograph, now is the time.'],
    ['KESTREL_CONTROL', 'Heavy transit above {station}. She is slow to turn, so keep out from under her.']
  ],
  race_challenge: [
    ['SHIP', 'You there, the one who flies like they mean it. {vessel} challenges you: six gates off the {station} arm. Small purse.'],
    ['SHIP', 'Anyone bored? Sprint course is lit beside {station}. Six gates, first through the last one wins.'],
    ['SHIP', 'Race heat at {station}, unofficial. Our racer is on the start line. Follow the lit gates if you are in.']
  ],
  race_win: [
    ['SHIP', 'Well, that was humbling. {vessel} concedes. The purse is yours, pilot.'],
    ['SHIP', 'Clean through all six, {callsign}. The purse is yours and so is the bragging.'],
    ['SHIP', 'I saw your exhaust the whole way round, {callsign}. Rematch next week.']
  ],
  race_lose: [
    ['SHIP', '{vessel} takes the heat. Good effort, though. You hesitated at gate four.'],
    ['SHIP', 'Close one, {callsign}, but the local knows these gates. Next time.'],
    ['SHIP', 'Across the line first and the heat goes to the local, {callsign}. Come back with a lighter ship.']
  ],
  cargo_pod: [
    ['TRAFFIC', 'Anyone near {body}: we shed a cargo pod in the last burn. Beacon is on. Salvage pays.'],
    ['HARBOUR_WEATHER', 'Navigation notice: drifting cargo pod reported near {body}. Recover it and the owner will pay a finder fee.'],
    ['TRAFFIC', 'Lost a pod off the stern. It is full of gaskets. Very valuable gaskets. Beacon is live.']
  ],
  cargo_pod_gone: [
    ['TRAFFIC', 'Never mind about the pod. A Guild tug scooped it up. Thanks, everyone.'],
    ['HARBOUR_WEATHER', 'Navigation notice cancelled: the drifting cargo pod has been recovered.']
  ],
  salvage_done: [
    ['TRAFFIC', '{callsign}, you have our pod. That is a relief. Finder fee sent, with thanks.'],
    ['KESTREL_CONTROL', '{callsign}, Kestrel logs your pod recovery. The owner has paid the finder fee.']
  ],
  patrol: [
    ['PATROL', 'Relay Patrol on the Solaris corridor. Every relay is lit and talking. Quiet skies, everyone.'],
    ['PATROL', 'Kestrel Patrol sweep complete. The old Reach hideouts are cold. Fly where you like.'],
    ['PATROL', 'Patrol cutter passing the station. If you need anything, we are on this band all day.'],
    ['PATROL', 'Relay Patrol notice: corridor beacons are back to full strength. Thank the charts for that.']
  ]
};

export const CATEGORIES = Object.keys(RADIO_LINES);

const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((x) => x[1]);

/** Fill {keys}; returns null when the context is missing one. */
export function fillLine(text, ctx = {}) {
  for (const k of placeholders(text)) if (ctx[k] == null || ctx[k] === '') return null;
  return text.replace(/\{(\w+)\}/g, (_, k) => String(ctx[k]));
}

/**
 * createRadioPicker(rng, { memory }): rng is a createRng() object (seeded) or any { next() }.
 * pick(category, ctx) -> { key, speaker, speakerName, text } | null.
 */
export function createRadioPicker(rng, { memory = 10 } = {}) {
  const recent = [];             // keys of recent lines, newest last
  const lastByCat = {};
  return {
    pick(category, ctx = {}) {
      const pool = RADIO_LINES[category];
      if (!pool) return null;
      const usable = pool.map((line, i) => ({ line, key: `${category}:${i}`, text: fillLine(line[1], ctx) })).filter((x) => x.text);
      if (!usable.length) return null;
      // Avoid the last pick of this category always; avoid recent picks when we have alternatives.
      let cands = usable.filter((x) => x.key !== lastByCat[category]);
      if (!cands.length) cands = usable;
      const fresh = cands.filter((x) => !recent.includes(x.key));
      if (fresh.length) cands = fresh;
      else { // all recently used: take the one used longest ago
        cands = [cands.reduce((a, b) => (recent.indexOf(a.key) <= recent.indexOf(b.key) ? a : b))];
      }
      const choice = cands[Math.floor(rng.next() * cands.length)];
      recent.push(choice.key);
      if (recent.length > memory) recent.shift();
      lastByCat[category] = choice.key;
      return { key: choice.key, speaker: choice.line[0], speakerName: SPEAKERS[choice.line[0]] || choice.line[0], text: choice.text };
    },
    get recent() { return recent.slice(); }
  };
}

export const lineCount = () => CATEGORIES.reduce((n, c) => n + RADIO_LINES[c].length, 0);
