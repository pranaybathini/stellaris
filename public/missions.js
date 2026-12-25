// ============================================================================
// STELLARIS: story campaign layer, "The Quiet Route"
// Missions, comms, briefings, mission log, checkpoints, adaptive hints, docking, landing, scanning, escorts,
// races, stealth and (only where a mission calls for it) laser combat.
// Plugs into the simulator through window.STELLARIS (hooks.update / hooks.hud).
// The pure logic at the top has no DOM or WebGL and is unit-tested in Node (tests/unit/logic.test.js,
// tests/unit/campaign/**). Scale: positions are system render units (100 m); every size, speed and range that a
// player feels is authored in metres and m/s.
// ============================================================================
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- vectors
  const V = {
    of: (a) => (Array.isArray(a) ? { x: a[0], y: a[1], z: a[2] } : { x: a.x, y: a.y, z: a.z }),
    add: (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }),
    sub: (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }),
    scale: (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s }),
    dot: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
    cross: (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }),
    len: (a) => Math.hypot(a.x, a.y, a.z),
    dist: (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z),
    norm: (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; },
    lerp: (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })
  };
  const isPlain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
  const clampN = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

  // ------------------------------------------------------------- pure logic
  // Units: positions here are render units, 1 unit = 100 m; speeds are checked in m/s.
  const M_PER_U = 100, U = 1 / M_PER_U;
  // Docking: within 40 m of the port's dock point, below 5 m/s relative to the station, held 0.8 s; the clamps
  // release the ship 100 m out along the port axis.
  const DOCK = { captureM: 40, speedMS: 5, holdS: 0.8, releaseM: 100 };
  const RUN_KEY = 'stellaris.campaign.run.v1';
  const Logic = {
    V, M_PER_U, DOCK, RUN_KEY,
    /** Docking capture test in metres and m/s (distance to the dock point, speed relative to the station). */
    dockReady(distM, speedMS) { return distM < DOCK.captureM && speedMS < DOCK.speedMS; },
    /** Ship speed relative to a station in m/s, from velocities in render units/s (stations sit still: v = 0). */
    relSpeedMS(shipVelU, stationVelU) { const s = stationVelU || { x: 0, y: 0, z: 0 }; return V.dist(shipVelU, s) * M_PER_U; },
    /** True when the move prev->cur passes through a ring (centre c, unit normal n, radius r), either direction. */
    ringPassed(prev, cur, c, n, r) {
      const d0 = V.dot(V.sub(prev, c), n), d1 = V.dot(V.sub(cur, c), n);
      if (V.dist(cur, c) < r * 0.6) return true;
      if ((d0 < 0) === (d1 < 0) || d0 === d1) return false;
      const t = d0 / (d0 - d1), hit = V.lerp(prev, cur, t);
      return V.dist(hit, c) <= r;
    },
    /**
     * Gate crossing: like ringPassed, but a slot gate (ring.b set) is an ellipse with semi-axes r along ring.u and b
     * across it, so the hit point must fall inside the ellipse.
     */
    gateCrossed(prev, cur, ring) {
      if (!ring.b) return Logic.ringPassed(prev, cur, ring.c, ring.n, ring.r);
      const d0 = V.dot(V.sub(prev, ring.c), ring.n), d1 = V.dot(V.sub(cur, ring.c), ring.n);
      let hit;
      if ((d0 < 0) !== (d1 < 0) && d0 !== d1) hit = V.lerp(prev, cur, d0 / (d0 - d1));
      else if (Math.abs(d1) < ring.b * 0.3) hit = cur; // sitting in the slot plane
      else return false;
      const rel = V.sub(hit, ring.c), w = V.cross(ring.n, ring.u);
      const a = V.dot(rel, ring.u) / ring.r, b = V.dot(rel, w) / ring.b;
      return a * a + b * b <= 1;
    },
    /** Angle (deg, 0..90) between the ship's wings and a slot's long axis, both seen in the slot plane. */
    rollError(right, ring) {
      const r = V.norm(V.sub(right, V.scale(ring.n, V.dot(right, ring.n))));
      return Math.acos(Math.min(1, Math.abs(V.dot(r, ring.u)))) * 180 / Math.PI;
    },
    /** Speed (m/s) across a ring's normal: the sideways drift a ring 90 degrees off the path asks you to kill. */
    lateralMS(velMS, n) { return V.len(V.sub(velMS, V.scale(n, V.dot(velMS, n)))); },
    /** Is `to` inside a cone of `coneDeg` around the unit vector `fwd` seen from `from`? */
    aligned(fwd, from, to, coneDeg) {
      return V.dot(fwd, V.norm(V.sub(to, from))) >= Math.cos(coneDeg * Math.PI / 180);
    },
    /** Does the segment a->b pass within r of c? */
    segmentHitsSphere(a, b, c, r) {
      const ab = V.sub(b, a), l2 = V.dot(ab, ab);
      const t = l2 > 1e-9 ? Math.max(0, Math.min(1, V.dot(V.sub(c, a), ab) / l2)) : 0;
      return V.dist(V.add(a, V.scale(ab, t)), c) <= r;
    },
    /** Where to aim so a bolt fired at `speed` (plus the shooter's velocity) meets a target moving at tv. */
    leadPoint(shooter, sv, target, tv, speed) {
      const rp = V.sub(target, shooter), rv = V.sub(tv, sv);
      const a = V.dot(rv, rv) - speed * speed, b = 2 * V.dot(rp, rv), c = V.dot(rp, rp);
      let t;
      if (Math.abs(a) < 1e-6) t = b !== 0 ? -c / b : 0;
      else {
        const disc = b * b - 4 * a * c;
        if (disc < 0) return target;
        const s = Math.sqrt(disc), t1 = (-b - s) / (2 * a), t2 = (-b + s) / (2 * a);
        t = Math.min(t1, t2) > 0 ? Math.min(t1, t2) : Math.max(t1, t2);
      }
      if (!(t > 0) || t > 10) return target;
      return V.add(target, V.scale(rv, t));
    },
    /** Point a fraction u (0..1) of the way along a polyline, and the travel direction there. */
    alongPath(path, u) {
      const pts = path.map(V.of), seg = [];
      let total = 0;
      for (let i = 1; i < pts.length; i++) { const l = V.dist(pts[i - 1], pts[i]); seg.push(l); total += l; }
      let d = Math.max(0, Math.min(1, u)) * total;
      for (let i = 0; i < seg.length; i++) {
        if (d <= seg[i] || i === seg.length - 1) {
          const t = seg[i] > 0 ? Math.min(1, d / seg[i]) : 1;
          return { p: V.lerp(pts[i], pts[i + 1], t), dir: V.norm(V.sub(pts[i + 1], pts[i])), total };
        }
        d -= seg[i];
      }
      return { p: pts[pts.length - 1], dir: { x: 0, y: 0, z: -1 }, total };
    },
    /** Euler angles (YXZ, as the simulator uses) that point an object's -Z axis along d. */
    faceEuler(d) {
      const n = V.norm(d);
      return { x: Math.asin(Math.max(-1, Math.min(1, n.y))), y: Math.atan2(-n.x, -n.z) };
    },
    /** Shortest signed angle from a to b. */
    angleTo(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; },
    // v1 ranks from credits: kept only for play without the career layer (and for old tests). The career ranks by XP.
    RANKS: [[0, 'CADET'], [500, 'PILOT'], [1500, 'FLIGHT LIEUTENANT'], [3000, 'CAPTAIN'], [5000, 'COMMANDER'], [8000, 'ACE OF THE CORRIDOR']],
    rankFor(credits) { let r = Logic.RANKS[0][1]; for (const [c, n] of Logic.RANKS) if (credits >= c) r = n; return r; },
    /** Rank to show: the career's XP rank when the career layer runs, else the v1 credit rank. */
    rankName(career, credits) {
      try { const r = career && career.state && career.state.rank; if (typeof r === 'string' && r) return r; } catch (e) { /* career not ready */ }
      return Logic.rankFor(credits);
    },
    /** XP a mission gives on first completion. */
    missionXp: (reward) => Math.round(reward * 0.3),
    /** Campaign save: which missions are done, credits, whether the prologue was shown. */
    createProgress(storage, key = 'stellaris.campaign.v1') {
      let data = { done: [], credits: 0, seenCrawl: false };
      try { const raw = storage && storage.getItem(key); if (raw) data = Object.assign(data, JSON.parse(raw)); } catch (e) { /* corrupt save: start fresh */ }
      const save = () => { try { storage && storage.setItem(key, JSON.stringify(data)); } catch (e) { /* storage full or blocked */ } };
      return {
        get data() { return data; },
        isDone: (id) => data.done.includes(id),
        complete(id, reward) { const first = !data.done.includes(id); if (first) { data.done.push(id); data.credits += reward; } save(); return first; },
        seeCrawl() { data.seenCrawl = true; save(); },
        reset() { data = { done: [], credits: 0, seenCrawl: false }; save(); },
        save
      };
    },
    /** First mission not yet completed (missions unlock in order). */
    nextMission(missions, isDone) { return missions.find((m) => !isDone(m.id)) || null; },
    unlocked(missions, isDone, id) { const i = missions.findIndex((m) => m.id === id); return i >= 0 && missions.slice(0, i).every((m) => isDone(m.id)); },
    /** Checks the mission data: steps known, systems real, entity references resolvable. */
    validate(missions, world, systemIds) {
      const errs = [], kinds = ['rings', 'gates', 'dock', 'goto', 'approach', 'land', 'liftoff', 'climb', 'jump', 'scan', 'escort', 'fight', 'stealth', 'talk', 'choice', 'hold', 'finale'];
      for (const m of missions) {
        if (!m.id || !m.title || !m.steps || !m.steps.length) errs.push(`${m.id}: incomplete`);
        if (!systemIds.includes(m.sys)) errs.push(`${m.id}: unknown system ${m.sys}`);
        const ents = Object.assign({}, world, m.ents || {});
        for (const [k, e] of Object.entries(m.ents || {})) if (!systemIds.includes(e.sys)) errs.push(`${m.id}.${k}: unknown system ${e.sys}`);
        for (const s of m.steps) {
          if (!kinds.includes(s.do)) errs.push(`${m.id}: unknown step ${s.do}`);
          if (s.sys && !systemIds.includes(s.sys)) errs.push(`${m.id}: step system ${s.sys}`);
          if (s.do === 'jump' && !systemIds.includes(s.to)) errs.push(`${m.id}: jump to ${s.to}`);
          if (s.do === 'gates' && (!s.gates || s.gates.length !== (s.rings || []).length)) errs.push(`${m.id}: gates and rings differ`);
          if (s.when && !(m.steps.find((x) => x.do === 'choice') || { options: [] }).options.some((o) => o.id === s.when)) errs.push(`${m.id}: unknown branch ${s.when}`);
          for (const key of [s.at, s.ship, s.protect, s.center, ...(s.targets || []), ...(s.extra || [])]) if (key && typeof key === 'string' && !ents[key]) errs.push(`${m.id}: missing entity ${key}`);
          for (const line of s.say || []) if (!Array.isArray(line) || line.length !== 2) errs.push(`${m.id}: bad comms line`);
        }
      }
      return errs;
    },

    // ---------------------------------------------------------- campaign run state (checkpoints, mastery, choices)
    /** A checkpoint read back from storage: a known mission, a step index inside it, bounded plain data; else null. */
    sanitizeCheckpoint(raw, missions) {
      if (!isPlain(raw) || typeof raw.m !== 'string') return null;
      const m = missions.find((x) => x.id === raw.m);
      const i = Math.floor(Number(raw.i));
      if (!m || !Number.isFinite(i) || i < 0 || i >= m.steps.length) return null;
      let k = null;
      try { k = raw.k == null ? null : JSON.parse(JSON.stringify(raw.k)); if (JSON.stringify(k).length > 4000) k = null; } catch (e) { k = null; }
      const mx = isPlain(raw.mx) ? Object.fromEntries(Object.entries(raw.mx).filter(([a, b]) => a.length <= 24 && ['number', 'boolean'].includes(typeof b)).slice(0, 24)) : {};
      return { m: m.id, i, k, hull: clampN(raw.hull, 0, 100, 100), choice: typeof raw.choice === 'string' && raw.choice.length <= 16 ? raw.choice : null, mx, t: clampN(raw.t, 0, 1e6, 0) };
    },
    /**
     * Campaign run state, kept beside the v1 save (which main.js sanitizes down to done/credits/seenCrawl, so nothing
     * new can live there): the current checkpoint, mastery objectives already paid, story choices, the finale, the
     * post-campaign free-flight flag and a few measured times.
     */
    createCampaignState(storage, missions, key = RUN_KEY) {
      const fresh = () => ({ v: 1, cp: null, mastery: {}, choices: {}, finale: null, free: false, stats: {} });
      let data = fresh();
      try {
        const raw = storage && JSON.parse(storage.getItem(key) || 'null');
        if (isPlain(raw)) {
          data.cp = Logic.sanitizeCheckpoint(raw.cp, missions);
          if (isPlain(raw.mastery)) for (const [k, v] of Object.entries(raw.mastery)) if (/^mastery:m\d:[a-z0-9-]{1,24}$/.test(k) && (v === 'career' || v === 'legacy')) data.mastery[k] = v;
          if (isPlain(raw.choices)) for (const [k, v] of Object.entries(raw.choices)) if (/^m\d$/.test(k) && typeof v === 'string' && v.length <= 16) data.choices[k] = v;
          data.finale = raw.finale === 'charts' || raw.finale === 'truce' ? raw.finale : null;
          data.free = raw.free === true;
          if (isPlain(raw.stats)) for (const [k, v] of Object.entries(raw.stats)) if (k.length <= 40 && Number.isFinite(v)) data.stats[k] = v;
        }
      } catch (e) { data = fresh(); /* corrupt: start fresh */ }
      const save = () => { try { storage && storage.setItem(key, JSON.stringify(data)); } catch (e) { /* storage full or blocked */ } };
      return {
        get data() { return data; },
        setCheckpoint(cp) { data.cp = Logic.sanitizeCheckpoint(cp, missions); save(); return data.cp; },
        clearCheckpoint() { if (data.cp) { data.cp = null; save(); } },
        hasMastery: (k) => !!data.mastery[k],
        /** Record a paid mastery objective; returns false when it was already recorded. */
        markMastery(k, via) { if (data.mastery[k]) return false; data.mastery[k] = via === 'legacy' ? 'legacy' : 'career'; save(); return true; },
        setChoice(m, v) { data.choices[m] = v; save(); },
        /** The finale is decided once; replays keep the first choice. */
        setFinale(c) { if (data.finale || (c !== 'charts' && c !== 'truce')) return false; data.finale = c; save(); return true; },
        setFree() { if (!data.free) { data.free = true; save(); } },
        setStat(k, v, once) { if (once && data.stats[k] != null) return false; data.stats[k] = v; save(); return true; },
        reset() { data = fresh(); save(); },
        save
      };
    },
    /**
     * Pay a finished mission once. The v1 save records completion (and its legacy credit total); when the career layer
     * runs, credits and XP go through career.claim under `mission:<id>`, the same key the career's own campaign sync
     * uses, so a mission can never pay twice.
     */
    payMission(m, { progress, career }) {
      const first = progress.complete(m.id, m.reward);
      if (career && typeof career.claim === 'function') {
        const r = career.claim(`mission:${m.id}`, { credits: m.reward, xp: Logic.missionXp(m.reward) }, m.title);
        return { first, granted: !!r.granted, credits: r.granted ? r.credits : 0, xp: r.granted ? r.xp : 0, via: 'career' };
      }
      return { first, granted: first, credits: first ? m.reward : 0, xp: 0, via: 'campaign' };
    },
    /** Pay one mastery objective once (`mastery:<mission>:<id>`). */
    payMastery(m, obj, { progress, career, camp }) {
      const key = `mastery:${m.id}:${obj.id}`;
      if (camp.data.mastery[key] === 'legacy') return { granted: false, credits: 0, xp: 0, key }; // already paid into the v1 total
      if (career && typeof career.claim === 'function') {
        const r = career.claim(key, { credits: obj.bonus, xp: Logic.missionXp(obj.bonus) }, obj.text);
        camp.markMastery(key, 'career');
        return { granted: !!r.granted, credits: r.granted ? r.credits : 0, xp: r.granted ? r.xp : 0, key };
      }
      if (!camp.markMastery(key, 'legacy')) return { granted: false, credits: 0, xp: 0, key };
      progress.data.credits += obj.bonus; progress.save();
      return { granted: true, credits: obj.bonus, xp: 0, key };
    },

    // ---------------------------------------------------------- First Light gates and adaptive hints
    /**
     * Gate tolerances after `tries` failed attempts at this gate: generous to start and more generous after each miss
     * (+25% per miss, up to three), so a struggling pilot gets through instead of grinding.
     */
    gateTolerance(cfg, tries) {
      const k = 1 + 0.25 * Math.min(3, Math.max(0, tries));
      return {
        maxSpeedMS: cfg.maxSpeedMS ? cfg.maxSpeedMS * k : Infinity,
        maxLateralMS: cfg.maxLateralMS ? cfg.maxLateralMS * k : Infinity,
        maxRollDeg: cfg.maxRollDeg ? Math.min(80, cfg.maxRollDeg * k) : 90,
        withinS: cfg.withinS ? cfg.withinS * k : Infinity
      };
    },
    /** Time limit (s) for a boost leg of distM: the design's figure, or more for a ship that cannot make it in time. */
    boostWindow(distM, boostAccel, baseS) {
      const a = boostAccel > 0 ? boostAccel : 10;
      return Math.max(baseS, Math.ceil(1.5 * Math.sqrt(2 * distM / a) + 3));
    },
    /**
     * Hint level 0..3 for a pilot at one objective: 0 until they struggle (time over `after`, or `tries` misses), then
     * text (1), a HUD aid (2) and a ghost demonstration (3). An expert who clears it quickly never sees one.
     */
    hintLevel(t, tries, struggle) {
      const s = struggle || {};
      const tl = s.after ? (t >= s.after * 2.2 ? 3 : t >= s.after * 1.5 ? 2 : t >= s.after ? 1 : 0) : 0;
      const n = s.tries || 2;
      const fl = tries >= n ? Math.min(3, tries - n + 1) : 0;
      return Math.max(tl, fl);
    },
    /** Ring geometry for a gates step: centre, normal (explicit or from the previous ring), slot axes. */
    gateRings(step, start) {
      return step.rings.map((pt, i) => {
        const c = V.of(pt), cfg = step.gates[i] || {}, from = i === 0 ? V.of(start || [0, 0, 0]) : V.of(step.rings[i - 1]);
        const n = cfg.normal ? V.norm(V.of(cfg.normal)) : V.norm(V.sub(c, from));
        const r = (cfg.radiusM || step.radius * M_PER_U) * U;
        let u = null, b = 0;
        if (cfg.slot) { // long axis: the horizontal in the ring plane, rolled by slot.rollDeg about the normal
          const h = V.norm(Math.abs(n.y) > 0.95 ? { x: 1, y: 0, z: 0 } : V.cross({ x: 0, y: 1, z: 0 }, n));
          const w = V.cross(n, h), a = cfg.slot.rollDeg * Math.PI / 180;
          u = V.add(V.scale(h, Math.cos(a)), V.scale(w, Math.sin(a)));
          b = cfg.slot.widthM * U;
        }
        return { c, n, r, u, b };
      });
    },
    createGateRun(n, k = 0) { return { k, tries: Array.from({ length: n }, () => 0), gt: 0, total: 0, window: null, hints: 0, maxHint: Array.from({ length: n }, () => 0), done: k >= n }; },
    /**
     * One frame of the gate course (pure). inp: { prev, cur (units), velMS (m/s vector), right (unit), dt,
     * bumped (bool), boostAccel (m/s²) }. Returns { event: null|'pass'|'again'|'done', reason, hint }.
     * A miss or a stray respawns at the last gate (the runtime moves the ship); progress is never lost.
     */
    gateTick(run, step, rings, inp) {
      if (run.done) return { event: null, hint: 0 };
      const k = run.k, ring = rings[k], cfg = step.gates[k] || {}, tol = Logic.gateTolerance(cfg, run.tries[k]);
      run.gt += inp.dt; run.total += inp.dt;
      if (run.window != null) run.window -= inp.dt;
      const again = (reason) => { run.tries[k]++; run.window = null; return { event: 'again', reason, hint: Logic.hintLevel(run.gt, run.tries[k], cfg.struggle) }; };
      if (inp.bumped) return again('Bumped. Again');
      if (Logic.gateCrossed(inp.prev, inp.cur, ring)) {
        const speed = V.len(inp.velMS);
        if (speed > tol.maxSpeedMS) return again(`Too fast: ${Math.round(speed)} m/s. Again`);
        if (ring.u && Logic.rollError(inp.right, ring) > tol.maxRollDeg) return again('Match the slot\'s angle. Again');
        if (Logic.lateralMS(inp.velMS, ring.n) > tol.maxLateralMS) return again('Still drifting sideways. Again');
        run.k++; run.gt = 0; run.window = null;
        if (run.k >= rings.length) { run.done = true; return { event: 'done', hint: 0 }; }
        const nx = step.gates[run.k] || {};
        if (nx.withinS) run.window = Logic.gateTolerance(nx, run.tries[run.k]).withinS && Logic.boostWindow(V.dist(ring.c, rings[run.k].c) * M_PER_U, inp.boostAccel, Logic.gateTolerance(nx, run.tries[run.k]).withinS);
        return { event: 'pass', hint: 0 };
      }
      if (run.window != null && run.window <= 0) return again('Too slow. Boost, and again');
      const dNow = V.dist(inp.cur, ring.c) * M_PER_U, dPrev = V.dist(inp.prev, ring.c) * M_PER_U;
      if (dNow > (cfg.awayM || 3200) && dNow > dPrev) return again('Off course. Again');
      return { event: null, hint: Logic.hintLevel(run.gt, run.tries[k], cfg.struggle) };
    },
    /**
     * Where a retry of gate k starts: just past the last gate passed (or the start point), at rest, nose on the gate;
     * a drift gate starts already moving along the old path so the lesson is the same every time.
     */
    gateRespawn(step, rings, k, start) {
      const cfg = step.gates[k] || {}, prev = k > 0 ? rings[k - 1] : null;
      const p = prev ? V.add(prev.c, V.scale(prev.n, 60 * U)) : V.of(start || [0, 0, -1.5]);
      const travel = prev ? prev.n : V.norm(V.sub(rings[k].c, p));
      const face = cfg.respawnFace === 'travel' ? travel : V.norm(V.sub(rings[k].c, p));
      const velMS = cfg.respawnSpeedMS ? V.scale(travel, cfg.respawnSpeedMS) : { x: 0, y: 0, z: 0 };
      return { p, face, velMS };
    },

    // ---------------------------------------------------------- finale
    /**
     * What the decision at the Sanctum does. choice: 'charts' | 'truce'. choices: earlier story choices
     * ({ m5: 'mercy'|'force', m7: 'ghost'|'seen', m4: 'pod' }). Returns reputation changes, the comms that follow,
     * the epilogue text and the persistent flags other systems read.
     */
    finaleOutcome(choice, choices = {}) {
      const mercy = choices.m5 === 'mercy', ghost = choices.m7 === 'ghost';
      if (choice === 'truce') {
        return {
          choice, rep: { sanctum: 20, kestrel: -10, ashen: 40 }, flags: { raiderRisk: 0, ashenEmployer: true, escortAmbush: 0.15 },
          lines: [
            ['CINDER', 'The mask comes off, then. My grandmother flew a Concord tender. They shut the relays and left her crew in the dark.'],
            mercy ? ['CINDER', 'You let my pilots limp home from Hyperion. That is the only reason I am asking instead of taking.']
              : ['CINDER', 'You burned my pilots at Hyperion. I am still willing to talk. Remember that.'],
            ['VARN', '...'],
            ['VARN', 'I hope you are right, pilot.']
          ],
          epilogue: [
            'The dead relays of the old corridor were lit again, one by one, by the people who had lived in their shadow.',
            mercy ? 'Some of the pilots who came to relight them had been spared at Hyperion. They said so, over open comms, at every relay.' : 'Not every Reach crew trusted the truce. Hyperion was not forgotten. But the shooting stopped.',
            ghost ? 'The depot at Talvan became a trading post. Its crew never learned they had once been watched, unseen, from the dark.' : 'Kestrel Relay was colder to the Reach than the Sanctum was. Varn kept her word anyway.',
            'The corridor will be quiet again. The good kind.'
          ]
        };
      }
      return {
        choice: 'charts', rep: { kestrel: 20, sanctum: 5 }, flags: { raiderRisk: 0, ashenEmployer: false, escortAmbush: 0 },
        lines: [
          ['VARN', 'Every hideout, by morning.'],
          mercy ? ['VARN', 'You spared their pilots at Hyperion. Some of them will be at those relays. We will offer them the chance you gave them.']
            : ['VARN', 'They shot first at Hyperion. They will not get the chance again.'],
          ['CINDER', 'Then the quiet you get is the quiet of a closed door, courier.']
        ],
        epilogue: [
          'The Concord charts were copied to every relay in the corridor before the next dawn on Thalassa.',
          ghost ? 'Kestrel patrols went first to Talvan, where a pilot had once scanned the depot without being seen. It surrendered without a shot.' : 'One by one the hideouts of the Ashen Reach went dark. The Cinder was never found.',
          mercy ? 'Many of the crews the patrols found chose to come home rather than fight. Varn signed every pardon herself.' : 'The freighters stopped vanishing.',
          'The corridor will be quiet again. The good kind.'
        ]
      };
    }
  };

  // ------------------------------------------------------------ the story
  const CAST = {
    VARN: { name: 'CMDR. ILSA VARN', role: 'Kestrel Relay Control', color: '#7dd3fc' },
    ODUM: { name: 'HASK ODUM', role: 'Dockmaster, Nerath Prime', color: '#fbbf24' },
    KADE: { name: 'TEO KADE', role: 'Captain, Ardent Wren', color: '#86efac' },
    AMBER: { name: 'AMBER GATE', role: 'Helios Traffic Control', color: '#fdba74' },
    CINDER: { name: 'THE CINDER', role: 'Ashen Reach', color: '#fb7185' },
    ORRA: { name: 'KEEPER ORRA', role: 'Aetheria Sanctum', color: '#c4b5fd' },
    SHIP: { name: 'SHIP COMPUTER', role: '', color: '#cbd5e1' }
  };

  const CRAWL = {
    kicker: 'STELLARIS',
    title: 'THE QUIET ROUTE',
    body: [
      'Forty years after the Concord Wars, the Coreward Trade Corridor runs quiet. Eight stars, one thin chain of relay stations, and the pilots who fly between them.',
      'But the quiet is breaking. Freighters vanish between jumps. Beacons fall silent. Dockhands whisper about a raider band called the ASHEN REACH, and the masked captain they call THE CINDER.',
      'High above the blue fire of Solaris Prime, Commander Ilsa Varn of Kestrel Relay needs a pilot who can fly clean, keep calm, and bring the cargo home.',
      'That pilot is you....'
    ]
  };

  // Places that exist whether or not a mission is running.
  const WORLD = {
    // world: the key of a true-scale relay station that js/game/world.js builds into the system (its hangar bay is the
    // Kestrel launch point); pos is the station origin in system render units and is used only if the world has none.
    kestrel: { kind: 'station', world: 'kestrel', sys: 'SOLARIS', pos: [0, 0, 0], face: [0, 0, -1], name: 'KESTREL RELAY' },
    amber: { kind: 'station', world: 'amber', sys: 'HELIOS', pos: [-30, 25, 300], face: [0, 0, -1], name: 'AMBER GATE STATION', tint: 0xfbbf24 }
  };

  // First Light course (render units; metres in the comments). Kestrel's bay mouth faces -Z at z = -60 m; its
  // docking ports D1/D2 sit at x = +-176 m. Gate 4 lies 90 degrees off the boost leg (normal set explicitly).
  const FIRST_LIGHT_RINGS = [[-1.5, 0, -8], [-5, 2.5, -13.5], [-17, 3, -17], [-21.08, 3.1, -11.95], [-10, 1.5, -7]];
  const FIRST_LIGHT_GATES = [
    { teach: 'Throttle and steer', keys: 'W throttle up, S down  //  A and D turn toward the ring', radiusM: 70,
      struggle: { after: 25 },
      hints: [['VARN', 'W opens the throttle. Point your nose at the ring with A and D, then go.'], 'Follow the arrow to the ring', 'Watch the ghost ship: nose on the ring, throttle up'] },
    { teach: 'Pitch and roll', keys: 'Arrow keys pitch  //  Q and E roll  //  level your wings with the slot', radiusM: 60,
      slot: { rollDeg: 60, widthM: 30 }, maxRollDeg: 30, struggle: { after: 30 },
      hints: [['VARN', 'That slot is tilted. Roll with Q and E until your wings match it, then pitch to line up.'], 'The roll guide shows your wings against the slot', 'Ghost: roll first, then pitch onto the slot'] },
    { teach: 'Boost', keys: 'Hold Shift to boost  //  boosting heats the drive', radiusM: 70, withinS: 14, struggle: { tries: 2 },
      hints: [['VARN', 'Hold Shift and keep it held. Watch the heat: let go before it peaks.'], 'Heat gauge on screen: boost until it is high', 'Ghost: full throttle, Shift held, straight line'] },
    { teach: 'Newtonian drift', keys: 'Flight assist OFF  //  you keep moving until you thrust against it', radiusM: 70,
      normal: [-0.28, 0, 0.959], maxLateralMS: 60, respawnFace: 'travel', respawnSpeedMS: 120, fa: false, struggle: { after: 35 },
      hints: [['SHIP', 'Assist is off: your ship keeps moving. Point opposite your drift and thrust to cancel it, then turn to the ring.'], 'The velocity marker shows where you are really going', 'Ghost: face the circle, thrust until the drift is gone, then fly to the ring'] },
    { teach: 'Braking and precision', keys: 'B brakes  //  slow is precise', radiusM: 25, maxSpeedMS: 20, struggle: { tries: 3 },
      hints: [['VARN', 'B brakes. Slow is precise: come through that little ring under twenty.'], 'Speed target on screen: below 20 m/s', 'Ghost: brake early, drift through at walking pace'] }
  ];

  const MISSIONS = [
    {
      id: 'm1', title: 'FIRST LIGHT', sys: 'SOLARIS', giver: 'VARN', reward: 500, kind: 'TRAINING',
      brief: ['Before I trust you with cargo, I want to see you fly.', 'Five calibration gates off our bow, one lesson each, then dock at one of Kestrel\'s ports. No rush. Smooth is fast.'],
      fails: [], recovery: 'A missed gate puts you back at the last one, instantly.',
      mastery: [{ id: 'no-hints', text: 'No hints used', bonus: 100 }, { id: 'fast', text: 'All five gates within 3 minutes', bonus: 100 }],
      outro: ['VARN', 'Clamps holding. You fly like someone who wants to come back. Good. Nerath Prime needs medicine, and I need a pilot.'],
      steps: [
        { do: 'gates', rings: FIRST_LIGHT_RINGS, radius: 0.6, gates: FIRST_LIGHT_GATES, start: [0, 0, -1.5], text: 'Fly the calibration gates',
          say: [['VARN', 'Calibration gates are lit. One lesson per gate. Throttle with W and S, turn with A and D.']] },
        { do: 'dock', at: 'kestrel', text: 'Dock at Kestrel Relay', hint: { after: 60 },
          hints: [['SHIP', 'Line up on the amber collar from straight out in front. Below 5 m/s inside 40 m, and the clamps take you.'], 'Approach path shown', 'Ghost: hold the lane, brake to a crawl'],
          say: [['VARN', 'Nice lines. Now come home: pick a docking port, the amber collar on the arm.'], ['SHIP', 'Docking: below 5 m/s within 40 m of the port. B brakes.']] }
      ]
    },
    {
      id: 'm2', title: 'THE NERATH RUN', sys: 'SOLARIS', giver: 'VARN', reward: 700, kind: 'DELIVERY',
      brief: ['The storm that hit Thalassa wrecked Nerath Prime\'s harbour. They need medical stock today.', 'Cruise or autopilot down to the coast. The harbour beacons are out, so the last three kilometres are yours to fly.'],
      fails: ['Hull below 15%: the crates will not survive it'], recovery: 'A crash or a failure puts you back on the approach, three kilometres out.',
      mastery: [{ id: 'grade-a', text: 'Landing grade A or better', bonus: 150 }, { id: 'no-assist', text: 'No autopilot at any point', bonus: 100 }],
      outro: ['VARN', 'Clean delivery. Amber Gate has a courier job waiting, the quiet kind.'],
      steps: [
        { do: 'approach', base: 'nerath', sys: 'SOLARIS', withinM: 8000, heightM: 3000, text: 'Fly to NERATH PRIME on Thalassa IV',
          say: [['VARN', 'Nerath is in your navigation panel (N). Cruise drive (J) or the autopilot will get you to the coast.'], ['SHIP', 'Thalassa IV gravity: 0.94 g. Atmospheric entry will be warm.']] },
        { do: 'land', base: 'nerath', pad: 1, sys: 'SOLARIS', text: 'Land on the pad at NERATH PRIME', hint: { after: 90, tries: 1 },
          hints: [['SHIP', 'P is precision mode: it caps your speed for landing. G lowers the gear. Come down slower than 2 m/s.'], 'Pad guidance: vertical speed target shown', ['SHIP', 'If you need it, the autopilot in the navigation panel can set you down. It costs the no-assist bonus.']],
          say: [['ODUM', 'Kestrel pilot, harbour beacons are dark. Only the pad lights work. Bring her in by eye.'], ['SHIP', 'Manual control. Gear: G. Precision mode: P.']] },
        { do: 'talk', say: [['ODUM', 'That is the most beautiful cargo pod I have seen all week.'], ['ODUM', 'The harbour will be running by sundown. Tell Varn the Nerath crews owe her a drink.']] },
        { do: 'liftoff', sys: 'SOLARIS', text: 'Lift off from the pad', say: [['SHIP', 'Hold R for vertical thrust, or press LIFT OFF in the navigation panel.']] },
        { do: 'climb', alt: 1150, sys: 'SOLARIS', text: 'Climb out of the atmosphere', say: [['VARN', 'Climb back to orbit when you are ready.']] }
      ]
    },
    {
      id: 'm3', title: 'QUIET JUMP', sys: 'HELIOS', giver: 'VARN', reward: 800, kind: 'COURIER',
      brief: ['A sealed data core needs to reach Amber Gate Station in the Helios Binary. Nothing exciting, which is how I like courier work.', 'Lock Helios on the galaxy map, light the hyperdrive with H, and dock at Amber Gate.'],
      fails: [], recovery: 'Escape aborts a jump in its first three stages; nothing here can fail.',
      mastery: [{ id: 'quick-jump', text: 'Jump within 30 s of accepting', bonus: 60 }, { id: 'quick-dock', text: 'Dock within 3 minutes of arriving', bonus: 80 }],
      outro: ['VARN', 'The Marrow went missing three days ago. If you are willing, I would like eyes on it.'],
      steps: [
        { do: 'jump', to: 'HELIOS', text: 'Jump to the Helios Binary', say: [['VARN', 'Helios is locked in. Press H to light the hyperdrive. Escape aborts during the first three stages.']] },
        { do: 'dock', at: 'amber', text: 'Dock at Amber Gate Station', hint: { after: 60 },
          hints: [['AMBER', 'Approach the amber collar straight on and slow to a crawl. Five metres a second inside forty metres.'], 'Approach path shown', 'Ghost: hold the lane, brake to a crawl'],
          say: [['AMBER', 'Amber Gate to arriving ship, welcome to Helios. Docking collars are amber, naturally.']] },
        { do: 'talk', say: [['AMBER', 'Core received. One more thing, pilot: we caught a garbled distress call out of Proxima Crimson. A freighter called the Marrow.']] }
      ]
    },
    {
      id: 'm4', title: 'THE SILENT BEACON', sys: 'PROXIMA', giver: 'VARN', reward: 1000, kind: 'INVESTIGATION',
      brief: ['The freighter Marrow was last heard near Proxima Crimson. Its beacon still pings; nobody answers.', 'Find the wreck and scan hull, cargo pod and flight recorder. Stay clear of anything still burning.'],
      fails: ['Hull below 15%: the debris field is burning'], recovery: 'Scans you finish are kept if you have to retry.',
      mastery: [{ id: 'tight', text: 'Scan all three without leaving 3 km of the wreck', bonus: 120 }, { id: 'pod', text: 'Find the fourth pod', bonus: 0 }],
      outro: ['VARN', 'The Cinder. So the stories are true. Teo Kade sails for Hyperion tomorrow, and he will not sail alone.'],
      ents: {
        hull: { kind: 'wreck', sys: 'PROXIMA', pos: [-60, -10, 280], name: 'MARROW HULL', scanned: ['SHIP', 'Hull scan: clean cuts through the reactor housing. Laser fire, not an accident.'] },
        pod: { kind: 'pod', sys: 'PROXIMA', pos: [-55.6, -8.4, 282.2], name: 'CARGO POD', scanned: ['SHIP', 'Cargo pod: empty. Seals opened from outside, by someone with the codes.'] },
        recorder: { kind: 'recorder', sys: 'PROXIMA', pos: [-63.4, -12, 284.1], name: 'FLIGHT RECORDER', scanned: ['SHIP', 'Recorder recovered. Final transmission follows.'] },
        pod4: { kind: 'pod', sys: 'PROXIMA', pos: [-46, 2, 300], name: 'SEALED POD', faint: true, scanned: ['SHIP', 'A fourth pod, still sealed. Concord-era markings under the Marrow\'s paint. Logged for later.'] }
      },
      steps: [
        { do: 'jump', to: 'PROXIMA', text: 'Jump to Proxima Crimson' },
        { do: 'goto', at: 'hull', rM: 3000, text: 'Find the wreck of the Marrow', say: [['SHIP', 'Distress beacon acquired. Bearing marked on your HUD.']] },
        { do: 'scan', targets: ['hull', 'pod', 'recorder'], extra: ['pod4'], rangeM: 1500, time: 3, tightM: 3000, failHull: 15, hint: { after: 40 },
          hints: [['SHIP', 'Put a piece of wreckage in the centre of your view, within 1.5 km, and hold it there.'], 'Scanner cone shown', 'Ghost: turn until the marker sits on the reticle'],
          text: 'Scan the wreckage: keep each piece in your sights',
          say: [['SHIP', 'Hold a piece of wreckage near the centre of your view within 1.5 km to scan it.']] },
        { do: 'talk', say: [['CINDER', '"...this is the Ashen Reach. Your cargo is ours. Your corridor is ours. Tell Kestrel the quiet is over."'], ['VARN', 'Come home, pilot. We need to protect the convoys.']] },
        { do: 'jump', to: 'SOLARIS', text: 'Jump home to Solaris Prime' }
      ]
    },
    {
      id: 'm5', title: 'CONVOY TO HYPERION', sys: 'SOLARIS', giver: 'VARN', reward: 1200, kind: 'ESCORT',
      brief: ['After the Marrow, nobody flies alone. Teo Kade takes the Ardent Wren and the corridor\'s fuel cells to the jump point.', 'Stay within 3 km of the Wren until she jumps. Lasers are cleared, only if someone starts it.'],
      fails: ['The Ardent Wren is destroyed', 'You stay more than 3 km from the Wren for 12 s'], recovery: 'Retry puts you back beside the Wren where you left her.',
      mastery: [{ id: 'wren80', text: 'Wren hull above 80%', bonus: 200 }, { id: 'mercy', text: 'Disable the raiders rather than destroy them', bonus: 150 }],
      outro: ['VARN', 'Kade traced the raiders\' fuel cells. There is a quiet outpost in Talvan I want you to look at.'],
      ents: { wren: { kind: 'freighter', sys: 'SOLARIS', pos: [110, 12, 380], name: 'ARDENT WREN' } },
      steps: [
        { do: 'goto', at: 'wren', rM: 1500, text: 'Join up with the Ardent Wren', say: [['KADE', 'Ardent Wren here. Good to have company, Kestrel. I will hold position until you are on my wing.']] },
        { do: 'escort', ship: 'wren', path: [[110, 12, 380], [150, 20, 440], [200, 28, 500], [240, 35, 560]], speedMS: 120, keepM: 3000,
          ambush: { at: 0.42, count: 2, say: [['CINDER', 'Fuel cells. How thoughtful of you, Kestrel.'], ['KADE', 'Raiders! Holding position. Keep them off me, they are going for my engines!']] },
          text: 'Escort the Ardent Wren to the jump point',
          say: [['KADE', 'Moving out. Nice and steady, a hundred and twenty metres a second.'], ['SHIP', 'Weapons free if attacked: SPACE fires, T cycles targets. A badly hit raider breaks off: hold fire and it leaves.']] },
        { do: 'talk', say: [['KADE', 'Jump drive spooling. Thanks, Kestrel. I owe you one.']] }
      ]
    },
    {
      id: 'm6', title: 'ICE RUN', sys: 'CRYOS', giver: 'VARN', reward: 1000, kind: 'TIME TRIAL',
      brief: ['The Cryos ice miners need a new route charted through their field before the storm season.', 'Fly the course against the clock. Each gate adds time. Boost (Shift) helps on the straights.'],
      fails: ['The clock runs out'], recovery: 'Retry starts at the last gate with the time you had there.',
      mastery: [{ id: 'sub75', text: 'Course under 75 s', bonus: 150 }, { id: 'no-boost', text: 'No boost', bonus: 100 }],
      outro: ['VARN', 'Kade says the Talvan outpost has gone quiet. Too quiet. Ready when you are.'],
      steps: [
        { do: 'jump', to: 'CRYOS', text: 'Jump to Cryos' },
        { do: 'rings', rings: [[0, 0, 6], [13.5, 3, -12], [28.5, 0, -36], [19.5, -4.5, -60], [-3, -3, -73.5], [-25.5, 1.5, -57], [-31.5, 4.5, -30], [-15, 3, -6], [0, 1.5, 12]], radius: 0.6,
          timer: { start: 25, bonus: 11 }, text: 'Race through the ice field',
          say: [['VARN', 'Clock starts at the first gate. Every gate buys you time.']] },
        { do: 'talk', say: [['VARN', 'Route charted. The miners are already arguing about who gets to name it after you.']] }
      ]
    },
    {
      id: 'm7', title: 'SHADOW OF TALVAN', sys: 'TALVAN', giver: 'VARN', reward: 1500, kind: 'RECON',
      brief: ['Kade\'s logs traced the raiders\' fuel to a quiet outpost in the Talvan Expanse system.', 'Scan its three modules from outside the patrol ring. If the patrols see you, back off. No shooting on this one.'],
      fails: ['A patrol keeps you in its sensor reach for 2.5 s', 'You open fire'], recovery: 'Retry keeps the modules you already scanned and starts you outside the patrol ring.',
      mastery: [{ id: 'ghost', text: 'Detection never above 50%', bonus: 200 }],
      outro: ['VARN', 'Vulcan. They are going after the mining relay at Vulcan. That is half the corridor\'s fuel.'],
      ents: {
        outpost: { kind: 'outpost', sys: 'TALVAN', pos: [140, 40, 460], name: 'ASHEN OUTPOST' },
        comms: { kind: 'module', sys: 'TALVAN', pos: [140, 41.1, 460], name: 'COMMS ARRAY', scanned: ['SHIP', 'Comms array: encrypted traffic to the Vulcan system.'] },
        depot: { kind: 'module', sys: 'TALVAN', pos: [141.4, 39.7, 460.3], name: 'FUEL DEPOT', scanned: ['SHIP', 'Fuel depot: cells marked with the Ardent Wren\'s fleet codes.'] },
        hangar: { kind: 'module', sys: 'TALVAN', pos: [138.6, 39.6, 459.7], name: 'HANGAR MODULE', scanned: ['SHIP', 'Hangar: six fighter berths, four empty.'] }
      },
      steps: [
        { do: 'jump', to: 'TALVAN', text: 'Jump to Talvan Expanse' },
        { do: 'stealth', center: 'outpost', targets: ['comms', 'depot', 'hangar'], patrols: { count: 3, radiusM: 2200, detectM: 1000 }, rangeM: 3600, time: 3.2, hint: { after: 60, tries: 1 },
          hints: [['VARN', 'Keep the red circles off you. Their sensors reach a kilometre; your scanner reaches three and a half.'], 'Safe stand-off ring shown', 'Ghost: hold out past the patrol ring and scan from there'],
          text: 'Scan the outpost without being seen',
          say: [['VARN', 'Patrols fly a ring around the outpost. Stay outside their sensor reach: watch the detection meter.'], ['SHIP', 'Scanner range 3.6 km. The red circles mark the patrols\' sensor reach.']] },
        { do: 'talk', say: [['KADE', 'Those are my fuel cells in that depot. Somebody at the yards sold us out.']] }
      ]
    },
    {
      id: 'm8', title: 'ASHFALL', sys: 'VULCAN', giver: 'VARN', reward: 2000, kind: 'DEFENSE',
      brief: ['The Ashen Reach is moving on the Vulcan mining relay. The crews are evacuating, but they need time.', 'Hold the line until the raiders break. This is the fight we hoped to avoid.'],
      fails: ['The relay is destroyed', 'Your hull goes critical'], recovery: 'Retry restarts the wave you were fighting.',
      mastery: [{ id: 'relay60', text: 'Relay above 60%', bonus: 200 }],
      outro: ['VARN', 'The Sanctum at Aetheria keeps the old Concord charts. If anyone knows where the Reach hides, it is Keeper Orra.'],
      ents: { relay: { kind: 'relay', sys: 'VULCAN', pos: [-40, 10, 300], name: 'VULCAN MINING RELAY' } },
      steps: [
        { do: 'jump', to: 'VULCAN', text: 'Jump to Vulcan' },
        { do: 'goto', at: 'relay', rM: 2000, text: 'Reach the mining relay', say: [['VARN', 'Relay crews report contacts inbound. Get there first.']] },
        { do: 'fight', protect: 'relay', waves: [3, 3], text: 'Defend the mining relay',
          say: [['CINDER', 'Kestrel\'s little courier. You should have stayed in the quiet.'], ['SHIP', 'Hostiles inbound. SPACE fires, T cycles targets.']],
          wave2: [['CINDER', 'Everyone, on the relay. Now!'], ['VARN', 'Second wave! Hold on, pilot!']] },
        { do: 'talk', say: [['CINDER', 'This corridor will be quiet again one day, courier. Just not your kind of quiet.'], ['VARN', 'They are running. The relay is safe. Pilot... thank you.']] }
      ]
    },
    {
      id: 'm9', title: 'THE LONG QUIET', sys: 'AETHERIA', giver: 'VARN', reward: 2500, kind: 'FINALE',
      brief: ['The Aetheria Sanctum keeps the old Concord charts, the only maps that show where the Ashen Reach hides.', 'Pass the ancient gate slowly, dock, and ask the Keeper. Peacefully. Aetheria has seen enough war.'],
      fails: [], recovery: 'Nothing here can fail. Take your time.',
      mastery: [{ id: 'slow-gate', text: 'Through the gate under 40 m/s', bonus: 100 }],
      outro: ['VARN', 'Whatever comes next, the corridor is open. Fly it.'],
      ents: {
        gate: { kind: 'gate', sys: 'AETHERIA', pos: [0, 10, 300], face: [0, 0, -1], name: 'CONCORD GATE' },
        sanctum: { kind: 'sanctum', sys: 'AETHERIA', pos: [0, 12, 334], face: [0, 0, -1], name: 'AETHERIA SANCTUM' },
        deadrelay: { kind: 'relay', sys: 'AETHERIA', pos: [26, 6, 352], name: 'DEAD CONCORD RELAY', dark: true }
      },
      steps: [
        { do: 'jump', to: 'AETHERIA', text: 'Jump to Aetheria' },
        { do: 'rings', rings: [[0, 10, 300]], radius: 2.8, ringEnt: 'gate', slowMS: 120, text: 'Pass through the Concord Gate, slowly', say: [['ORRA', 'A ship from Kestrel. Come through the gate, slowly. Let it see you.']] },
        { do: 'dock', at: 'sanctum', text: 'Dock at the Aetheria Sanctum', hint: { after: 60 },
          hints: [['ORRA', 'Our port faces the gate. Come to it slowly, as you came through.'], 'Approach path shown', 'Ghost: hold the line, brake to a crawl'],
          say: [['ORRA', 'The Sanctum will open for you.']] },
        { do: 'talk', say: [['ORRA', 'You came for maps and fought only when you had to. The charts are yours, pilot.'], ['ORRA', 'Look closely. The Reach hide at the dead relays. They are the grandchildren of Concord crews stranded when the corridor was shut.'], ['CINDER', 'Open channel, Sanctum. You have the maps. So now you choose what the quiet means.']] },
        { do: 'choice', text: 'Choose what the quiet means',
          options: [
            { id: 'charts', label: 'Give the charts to Varn', detail: 'Kestrel patrols clear every hideout. The corridor becomes safe and orderly. The Reach stay enemies.' },
            { id: 'truce', label: 'Open the dead relays to the Reach', detail: 'The Reach come in from the dark and the old relays relight. Varn will not like it.' }
          ] },
        { do: 'goto', at: 'deadrelay', rM: 600, when: 'charts', text: 'Fly the patrol line past the dead relay', say: [['VARN', 'Kestrel patrol is on its way. Fly the line with them past the dead relay, so the Sanctum sees we come in peace.']] },
        { do: 'hold', at: 'deadrelay', rM: 400, time: 6, when: 'truce', text: 'Hold beside the dead relay while it relights', say: [['CINDER', 'Bring your ship alongside the relay. My crews will do the rest. Hold steady.']] },
        { do: 'talk', say: [['VARN', 'The corridor will be quiet again. The good kind.']] },
        { do: 'finale' }
      ]
    }
  ];

  Logic.MISSIONS = MISSIONS;
  Logic.WORLD = WORLD;
  Logic.CAST = CAST;
  Logic.CRAWL = CRAWL;
  root.StellarisLogic = Logic;

  if (typeof document === 'undefined' || !root.STELLARIS || !root.THREE) return;
  init(root.STELLARIS, root.THREE);

  // =======================================================================
  function init(S, THREE) {
    const state = S.state;
    const storage = (() => { try { return root.localStorage; } catch (e) { return null; } })();
    const progress = Logic.createProgress(storage);
    const camp = Logic.createCampaignState(storage, MISSIONS);
    const career = () => S.career || null;
    const SYS = (id) => S.STAR_SYSTEMS.find((s) => s.id === id);
    const flying = () => state.mode === 'flight' || state.mode === 'hyperspace';
    const shipSys = () => ({ x: state.shipPos.x + S.originShift.x, y: state.shipPos.y + S.originShift.y, z: state.shipPos.z + S.originShift.z });
    const toWorld = (p) => ({ x: p.x - S.originShift.x, y: p.y - S.originShift.y, z: p.z - S.originShift.z });
    const axis = (x, y, z) => { const f = new THREE.Vector3(x, y, z).applyQuaternion(state.shipQuat); return { x: f.x, y: f.y, z: f.z }; };
    const fwd = () => axis(0, 0, -1), rightV = () => axis(1, 0, 0);
    const velMS = () => V.scale(V.of(state.shipVel), M_PER_U);
    // ship speed relative to the (static) station in m/s: the sim's inertial speed from state.flight telemetry while
    // the flight model runs, else the legacy velocity mirror
    const shipSpeedMS = () => { const T = state.flight && state.flight.active && state.flight.telemetry; return T ? T.speedAbs : Logic.relSpeedMS(state.shipVel); };
    const simOf = () => (state.flight && state.flight.active && state.flight.sim) || null;
    const shipHalfLength = () => { const sim = simOf(), d = sim && sim.params && sim.params.cls && sim.params.cls.dims; return d ? d[2] / 2 : 15; };
    const boostAccel = () => { const sim = simOf(), p = sim && sim.params; return p && p.thrustN && sim.body && sim.body.mass ? p.thrustN.main * (p.boostMult || 1) / sim.body.mass : 20; };
    const baseIndex = (id) => S.BASES.findIndex((b) => b.id === id || b.name === id);

    // ------------------------------------------------------------- styles + DOM
    const css = document.createElement('style');
    css.textContent = `
      :root.ms-training #btn-engage-hyperdrive{display:none}
      .ms-sub{display:block;margin-top:3px;font:11px/1.3 var(--font-text,system-ui);letter-spacing:.02em;text-transform:none;color:var(--ui-text-2,#A3AEB9)}
      #ms-track{position:fixed;top:96px;left:14px;width:310px;z-index:36;pointer-events:none;font:11px/1.4 var(--font-tech,monospace);color:#cfeefa;display:none}
      #ms-track .k{letter-spacing:.16em;color:#fbbf24;font-weight:700;font-size:10px}
      #ms-track .t{color:#fff;font-weight:800;letter-spacing:.12em;font-size:13px;margin:2px 0 6px}
      #ms-track .o{background:rgba(6,14,26,.78);border:1px solid rgba(125,230,255,.35);border-left:3px solid #fbbf24;border-radius:3px;padding:7px 9px}
      #ms-track .s{color:#8fb7c9;margin-top:3px;white-space:pre-line}
      #ms-track .h{color:#fde68a;margin-top:5px;white-space:pre-line}
      #ms-track .x{color:#6b8796;margin-top:5px;font-size:10px;white-space:pre-line}
      #ms-comms{position:fixed;left:50%;bottom:118px;transform:translateX(-50%);width:min(620px,92vw);z-index:37;pointer-events:none;display:none;
        background:rgba(6,14,26,.84);border:1px solid rgba(125,230,255,.35);border-radius:4px;padding:9px 14px;font:12px/1.5 var(--font-tech,monospace);color:#e2f3fb;backdrop-filter:blur(6px)}
      #ms-comms .w{font-weight:800;letter-spacing:.14em;font-size:10px;margin-bottom:2px}
      #ms-comms .w small{color:#7f9aab;font-weight:400;letter-spacing:.06em;margin-left:8px}
      #ms-comms .sk{float:right;color:#56707f;font-size:9px;letter-spacing:.1em}
      #ms-banner{position:fixed;left:50%;top:30%;transform:translateX(-50%);z-index:41;pointer-events:none;text-align:center;opacity:0;transition:opacity .8s ease;font-family:var(--font-tech,monospace)}
      #ms-banner .b{font-size:28px;font-weight:800;letter-spacing:.32em;color:#fbbf24;text-shadow:0 0 18px rgba(0,0,0,.9)}
      #ms-banner .c{font-size:12px;letter-spacing:.18em;color:#e2f3fb;margin-top:8px;text-shadow:0 0 10px #000;white-space:pre-line}
      .ms-modal{position:fixed;inset:0;z-index:70;display:none;align-items:center;justify-content:center;background:rgba(2,6,14,.55);backdrop-filter:blur(3px);pointer-events:auto}
      .ms-modal.open{display:flex}
      .ms-box{width:min(560px,92vw);max-height:84vh;overflow:auto;background:rgba(6,14,26,.94);border:1px solid rgba(125,230,255,.45);border-radius:5px;padding:18px 20px;
        font:12px/1.55 var(--font-tech,monospace);color:#d7eef8;box-shadow:0 0 30px rgba(34,211,238,.14)}
      .ms-box h2{margin:2px 0 4px;font-size:18px;letter-spacing:.16em;color:#fff}
      .ms-box .k{color:#fbbf24;letter-spacing:.18em;font-size:10px;font-weight:700}
      .ms-box .who{color:#7dd3fc;font-size:11px;margin:8px 0}
      .ms-box p{margin:6px 0;color:#bcd6e2}
      .ms-box .dim{color:#7f9aab;font-size:11px}
      .ms-box .row{display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap}
      .ms-box button{font:700 11px var(--font-tech,monospace);letter-spacing:.14em;color:#e6f7ff;background:rgba(34,211,238,.1);border:1px solid rgba(125,230,255,.45);border-radius:3px;padding:8px 14px;cursor:pointer}
      .ms-box button.p{background:rgba(251,191,36,.16);border-color:#fbbf24;color:#fff}
      .ms-box button:disabled{opacity:.35;cursor:not-allowed}
      .ms-opt{display:block;width:100%;text-align:left;margin-top:8px;line-height:1.5}
      .ms-opt small{display:block;color:#9fbccb;font-weight:400;letter-spacing:.02em;margin-top:3px}
      .ms-list{display:flex;flex-direction:column;gap:6px;margin-top:10px}
      .ms-item{display:grid;grid-template-columns:28px 1fr auto;gap:8px;align-items:center;padding:7px 8px;border:1px solid rgba(125,230,255,.18);border-radius:3px;background:rgba(10,24,40,.6)}
      .ms-item b{color:#fff;letter-spacing:.1em}.ms-item small{display:block;color:#7f9aab}
      .ms-item.lock{opacity:.4}.ms-item .n{color:#fbbf24;font-weight:800}
      #ms-crawl{position:fixed;inset:0;z-index:80;display:none;overflow:hidden;background:radial-gradient(ellipse at 50% 120%,#0b1830 0%,#02040a 70%);perspective:420px;pointer-events:auto;cursor:pointer}
      #ms-crawl .stage{position:absolute;left:50%;bottom:0;width:min(640px,86vw);transform-origin:50% 100%;transform:translateX(-50%) rotateX(24deg)}
      #ms-crawl .txt{position:relative;top:100vh;animation:ms-crawl 52s linear forwards;color:#fbbf24;font:600 20px/1.65 var(--font-tech,monospace);text-align:justify;letter-spacing:.04em}
      #ms-crawl .txt h1{text-align:center;font-size:15px;letter-spacing:.5em;margin:0 0 6px;color:#fde68a}
      #ms-crawl .txt h3{text-align:center;font-size:26px;letter-spacing:.22em;margin:0 0 30px;color:#fbbf24}
      #ms-crawl .skip{position:absolute;right:18px;bottom:16px;font:11px var(--font-tech,monospace);color:#7f9aab;letter-spacing:.14em}
      @keyframes ms-crawl{to{top:-170vh}}
      @media (prefers-reduced-motion: reduce){#ms-crawl .txt{animation:none;top:8vh}#ms-crawl .stage{transform:translateX(-50%)}}
      @media(max-width:700px){#ms-track{top:auto;bottom:210px;width:230px}#ms-comms{bottom:170px}}
    `;
    document.head.appendChild(css);
    const el = (tag, attrs, html) => { const e = document.createElement(tag); Object.assign(e, attrs || {}); if (html != null) e.innerHTML = html; document.body.appendChild(e); return e; };
    const trackEl = el('div', { id: 'ms-track' });
    const commsEl = el('div', { id: 'ms-comms' });
    const bannerEl = el('div', { id: 'ms-banner' }, '<div class="b"></div><div class="c"></div>');
    const briefEl = el('div', { id: 'ms-brief', className: 'ms-modal' }, '<div class="ms-box" role="dialog" aria-modal="true"></div>');
    const logEl = el('div', { id: 'ms-log', className: 'ms-modal' }, '<div class="ms-box" role="dialog" aria-modal="true"></div>');
    const choiceEl = el('div', { id: 'ms-choice', className: 'ms-modal' }, '<div class="ms-box" role="dialog" aria-modal="true"></div>');
    const crawlEl = el('div', { id: 'ms-crawl' });
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

    // A "MISSIONS [M]" button beside the existing flight quick actions
    const quick = document.querySelector('.flight-center-bottom');
    if (quick) {
      const b = document.createElement('button');
      b.className = 'icon-btn'; b.id = 'btn-missions'; b.textContent = 'MISSIONS [M]';
      b.addEventListener('click', () => openLog());
      quick.insertBefore(b, quick.firstChild);
    }

    // ------------------------------------------------------------- comms (Enter skips the current line)
    const comms = { q: [], cur: null, t: 0 };
    function say(lines) { for (const [who, text] of lines || []) comms.q.push({ who, text }); }
    function updateComms(dt) {
      if (comms.cur) {
        comms.t -= dt;
        if (comms.t <= 0) comms.cur = null;
      }
      if (!comms.cur && comms.q.length) {
        comms.cur = comms.q.shift();
        comms.t = Math.max(4, comms.cur.text.length * 0.055);
        const c = CAST[comms.cur.who] || CAST.SHIP;
        commsEl.innerHTML = `<div class="w" style="color:${c.color}">${esc(c.name)}${c.role ? `<small>${esc(c.role)}</small>` : ''}${run.m ? '<span class="sk">ENTER SKIPS</span>' : ''}</div><div>${esc(comms.cur.text)}</div>`;
        S.audio.playBeep(1180, 0.05, 'sine', 0.025);
      }
      commsEl.style.display = comms.cur && (flying() || state.mode === 'galaxy') ? 'block' : 'none';
    }
    const commsIdle = () => !comms.cur && !comms.q.length;
    const skipComms = () => { if (comms.cur) { comms.t = 0; return true; } return false; };

    // ------------------------------------------------------------- banner
    let bannerT = 0;
    function banner(big, small, color, secs) {
      bannerEl.querySelector('.b').textContent = big;
      bannerEl.querySelector('.b').style.color = color || '#fbbf24';
      bannerEl.querySelector('.c').textContent = small || '';
      bannerEl.style.opacity = '1'; bannerT = secs || 4.5;
    }

    // ------------------------------------------------------------- meshes, authored in metres
    const mat = (o) => new THREE.Material(o);
    const MAT = {
      hull: mat({ color: 0x3b4757, metalness: 0.78, roughness: 0.34 }),
      dark: mat({ color: 0x1a222e, metalness: 0.6, roughness: 0.5 }),
      white: mat({ color: 0xd6dde6, metalness: 0.35, roughness: 0.4 }),
      panel: mat({ color: 0x1b3557, metalness: 0.3, roughness: 0.22, emissive: 0x0b2a4a, emissiveIntensity: 0.5 }),
      cyan: mat({ color: 0x7dd3fc, emissive: 0x22d3ee, emissiveIntensity: 1.3 }),
      amber: mat({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.5 }),
      red: mat({ color: 0xff6b6b, emissive: 0xff2a3a, emissiveIntensity: 1.5 }),
      violet: mat({ color: 0xc4b5fd, emissive: 0x8b5cf6, emissiveIntensity: 1.4 }),
      rust: mat({ color: 0x5b3a2a, metalness: 0.5, roughness: 0.8 }),
      raider: mat({ color: 0x2a2025, metalness: 0.7, roughness: 0.4 }),
      cargo: [mat({ color: 0x9a3412, metalness: 0.4, roughness: 0.6 }), mat({ color: 0x1d4ed8, metalness: 0.4, roughness: 0.6 }), mat({ color: 0x15803d, metalness: 0.4, roughness: 0.6 })],
      ringOn: mat({ color: 0x7dd3fc, emissive: 0x22d3ee, emissiveIntensity: 1.2 }),
      ringNext: mat({ color: 0x3b6d86, emissive: 0x0e7490, emissiveIntensity: 0.45 }),
      ringWarn: mat({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.3 }),
      boltP: mat({ color: 0x9ff3ff, emissive: 0x22d3ee, emissiveIntensity: 1.8 }),
      boltE: mat({ color: 0xff9a9a, emissive: 0xff3344, emissiveIntensity: 1.7 }),
      burst: mat({ color: 0xffb070, emissive: 0xff7a2a, emissiveIntensity: 1.3, transparent: true, opacity: 0.55, additive: true })
    };
    // Geometry is shared by shape and size, so bolts, bursts and rebuilt objects never upload new buffers.
    const geoCache = new Map();
    const memo = (key, make) => { let g = geoCache.get(key); if (!g) { g = make(); geoCache.set(key, g); } return g; };
    const G = {
      box: (x, y, z) => memo(`b${x},${y},${z}`, () => new THREE.BoxGeometry(x, y, z)),
      cyl: (a, b, h, s) => memo(`c${a},${b},${h},${s}`, () => new THREE.CylinderGeometry(a, b, h, s || 14)),
      sph: (r, s) => memo(`s${r},${s}`, () => new THREE.SphereGeometry(r, s || 12, s || 10)),
      torus: (r, t, a, b) => memo(`t${r},${t},${a},${b}`, () => new THREE.TorusGeometry(r, t, a || 10, b || 40)),
      cone: (r, h, s) => memo(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s))
    };
    const part = (parent, geo, m, p, r) => { const x = new THREE.Mesh(geo, m); if (p) x.position.set(p[0], p[1], p[2]); if (r) x.rotation.set(r[0], r[1], r[2]); parent.add(x); return x; };
    /** A group whose children are in metres; colliders are [x, y, z, r] in metres. */
    const metres = () => { const outer = new THREE.Group(), g = new THREE.Group(); g.scale.set(U, U, U); outer.add(g); return { outer, g }; };
    const finish = (o, ud) => { o.outer.userData = ud; return o.outer; };

    function buildFreighter() { // Ardent Wren: a 120 m bulk freighter with three cargo blocks
      const o = metres(), g = o.g;
      part(g, G.box(22, 18, 96), MAT.hull);
      part(g, G.box(14, 9, 18), MAT.white, [0, 13, -34]);
      part(g, G.box(11, 2.2, 4), MAT.cyan, [0, 15, -43.4]);
      for (let i = 0; i < 3; i++) part(g, G.box(20, 14, 18), MAT.cargo[i], [0, -15, -20 + i * 21]);
      for (const s of [-1, 1]) part(g, G.sph(6, 10), MAT.cyan, [s * 7, 0, 49]);
      return finish(o, { colliders: [[0, 0, -30, 20], [0, 0, 0, 20], [0, 0, 30, 20]] });
    }
    function buildRaider() { // a 14 m interceptor
      const o = metres(), g = o.g;
      part(g, G.cone(2.2, 12, 6), MAT.raider, [0, 0, 0], [-Math.PI / 2, 0, 0]);
      part(g, G.box(12, 0.4, 3.4), MAT.raider, [0, 0, 2.2]);
      for (const s of [-1, 1]) { part(g, G.box(0.4, 2.8, 3.6), MAT.raider, [s * 6, 1.1, 2.6]); part(g, G.box(0.8, 0.8, 2.4), MAT.red, [s * 6, 0, 0.6]); }
      part(g, G.sph(1.3, 8), MAT.red, [0, 0, 6]);
      return finish(o, {});
    }
    function buildWreck(kind) {
      const o = metres(), g = o.g;
      if (kind === 'wreck') { // the Marrow's broken forward hull, about 70 m
        part(g, G.box(22, 18, 40), MAT.rust, [0, 0, 0], [0.3, 0.5, 0.2]);
        part(g, G.box(18, 13, 26), MAT.dark, [14, -9, 34], [-0.6, 0.2, 0.9]);
        part(g, G.box(26, 2, 13), MAT.rust, [-26, 9, -9], [0.2, 0.9, 0.6]);
        part(g, G.box(2.6, 2.6, 13), MAT.amber, [2, 10, 2], [0.3, 0.5, 0.2]);
        return finish(o, { colliders: [[0, 0, 0, 24], [14, -9, 34, 14]] });
      }
      if (kind === 'pod') { // a 10 m cargo container
        part(g, G.box(10, 7, 8), MAT.cargo[1], [0, 0, 0], [0.4, 0.2, 0.7]);
        part(g, G.box(10.6, 1, 1), MAT.dark, [0, 3.8, 0], [0.4, 0.2, 0.7]);
        return finish(o, { colliders: [[0, 0, 0, 7]] });
      }
      part(g, G.box(1.6, 1.0, 2.2), MAT.white, [0, 0, 0], [0.2, 0.6, 0.1]); // flight recorder
      return finish(o, { blink: part(g, G.sph(0.5, 8), MAT.amber, [0, 0.9, 0]), colliders: [[0, 0, 0, 2]] });
    }
    function buildOutpost() { // a 90 m drum on a truss, with red patrol lights
      const o = metres(), g = o.g;
      part(g, G.cyl(40, 40, 60, 14), MAT.rust);
      part(g, G.cyl(8, 8, 180, 8), MAT.dark, [0, 0, 0], [0, 0, Math.PI / 2]);
      part(g, G.cyl(6, 6, 120, 8), MAT.dark, [0, 50, 0]);
      for (let i = 0; i < 4; i++) part(g, G.sph(2.5, 6), MAT.red, [Math.cos(i * 1.57) * 42, 32, Math.sin(i * 1.57) * 42]);
      return finish(o, { colliders: [[0, 0, 0, 45]] });
    }
    function buildModule(name) {
      const o = metres(), g = o.g;
      if (name === 'COMMS ARRAY') { part(g, G.cyl(4, 4, 34, 8), MAT.dark); part(g, G.torus(16, 1.6, 8, 24), MAT.hull, [0, 17, 0], [1.2, 0, 0]); part(g, G.sph(2, 6), MAT.red, [0, 22, 0]); }
      else if (name === 'FUEL DEPOT') { for (let i = 0; i < 3; i++) part(g, G.cyl(9, 9, 36, 12), MAT.cargo[0], [i * 20 - 20, 0, 0]); }
      else { part(g, G.box(60, 24, 40), MAT.rust); part(g, G.box(42, 16, 2), MAT.dark, [0, 0, -21]); }
      return finish(o, { colliders: [[0, 0, 0, 30]] });
    }
    function buildRelay(dark) { // a 120 m mining relay tower with a ring and solar wings
      const o = metres(), g = o.g;
      part(g, G.cyl(16, 24, 104, 12), MAT.hull);
      part(g, G.torus(44, 5, 8, 32), dark ? MAT.dark : MAT.white, [0, 32, 0], [Math.PI / 2, 0, 0]);
      part(g, G.cyl(1.6, 1.6, 56, 6), MAT.dark, [0, 80, 0]);
      const beacon = part(g, G.sph(3, 8), dark ? MAT.dark : MAT.amber, [0, 108, 0]);
      for (const s of [-1, 1]) part(g, G.box(72, 1.2, 24), MAT.panel, [s * 60, -16, 0]);
      return finish(o, { beacon, colliders: [[0, 0, 0, 30], [0, 40, 0, 30]] });
    }
    function buildGate() { // the Concord Gate: a 300 m ring of white stone and violet lights
      const o = metres(), g = o.g;
      part(g, G.torus(300, 18, 12, 72), MAT.white);
      for (let i = 0; i < 16; i++) part(g, G.box(16, 44, 26), i % 2 ? MAT.violet : MAT.hull, [Math.cos(i * Math.PI / 8) * 300, Math.sin(i * Math.PI / 8) * 300, 0], [0, 0, i * Math.PI / 8]);
      return finish(o, { colliders: [] });
    }
    function buildSanctum() { // a 240 m sphere with slow rings and a docking arm toward the gate (-Z)
      const o = metres(), g = o.g, spin = new THREE.Group();
      part(g, G.sph(120, 24), MAT.white);
      part(spin, G.torus(220, 8, 8, 56), MAT.violet);
      part(spin, G.torus(260, 4, 8, 56), MAT.white, [0, 0, 0], [0.5, 0, 0]);
      g.add(spin);
      part(g, G.cyl(14, 14, 80, 12), MAT.hull, [0, 0, -150], [Math.PI / 2, 0, 0]);
      part(g, G.torus(9, 1.2, 6, 28), MAT.violet, [0, 0, -190]);
      // dock point 40 m beyond the collar, on the arm's axis (metres -> render units for mission math)
      return finish(o, { spin, dockLocal: [0, 0, -230 * U], colliders: [[0, 0, 0, 125], [0, 0, -150, 16]] });
    }
    const BUILD = { freighter: buildFreighter, wreck: () => buildWreck('wreck'), pod: () => buildWreck('pod'), recorder: () => buildWreck('recorder'),
      outpost: buildOutpost, module: (e) => buildModule(e.name), relay: (e) => buildRelay(e.dark), gate: buildGate, sanctum: buildSanctum };

    // ------------------------------------------------------------- entities in the current system
    // Positions are kept in system coordinates (independent of the floating origin) and copied to meshes each frame.
    const live = { group: null, solidsRef: null, ents: {}, rings: [], raiders: [], bolts: [], fx: [] };
    const tmpQ = new THREE.Quaternion();

    function addSolids(owner, colliders, name) { // colliders in metres; the solids registry is in render units
      owner.solids = colliders.map(([x, y, z, r]) => ({ local: [x * U, y * U, z * U], s: { p: new THREE.Vector3(), r: r * U, k: 'ROCK', n: name, vx: 0, vy: 0, vz: 0 } }));
      const arr = S.solids();
      for (const c of owner.solids) arr.push(c.s);
    }
    function dropSolids(owner) {
      const arr = S.solids();
      for (const c of owner.solids || []) { const i = arr.indexOf(c.s); if (i >= 0) arr.splice(i, 1); }
      owner.solids = [];
    }
    function placeMesh(obj) { // obj: { mesh, p (sys), e (euler {x,y,z}), v? (units/s) }
      const w = toWorld(obj.p);
      obj.mesh.position.set(w.x, w.y, w.z);
      obj.mesh.rotation.set(obj.e.x, obj.e.y, obj.e.z || 0);
      if (obj.solids && obj.solids.length) {
        tmpQ.setFromEuler(obj.mesh.rotation);
        for (const c of obj.solids) {
          const o = new THREE.Vector3(c.local[0], c.local[1], c.local[2]).applyQuaternion(tmpQ);
          c.s.p.set(w.x + o.x, w.y + o.y, w.z + o.z);
          if (obj.v) { c.s.vx = obj.v.x; c.s.vy = obj.v.y; c.s.vz = obj.v.z; }
        }
      }
    }
    function entDefs() { return Object.assign({}, WORLD, run.m ? run.m.ents || {} : {}); }
    function worldStation(def) { const st = def.world && S.system && S.system.userData.stations; return st ? st[def.world] : null; }
    function spawnEnt(key, def) {
      const ws = worldStation(def);
      if (ws) { // the world's true-scale station (js/game/world.js) is already in the scene: the entity is a handle on it
        const mesh = new THREE.Group();
        mesh.userData = { station: ws, colliders: [] };
        const obj = { key, def, mesh, p: V.of(ws.home), e: { x: 0, y: 0, z: 0 }, hp: 100, maxHp: 100, visible: true, world: ws };
        live.group.add(mesh); placeMesh(obj); live.ents[key] = obj;
        return obj;
      }
      const mesh = BUILD[def.kind](def);
      const face = def.face ? V.of(def.face) : { x: 0, y: 0, z: -1 };
      const obj = { key, def, mesh, p: V.of(def.pos), e: Object.assign({ z: 0 }, Logic.faceEuler(face)), hp: 100, maxHp: 100, visible: true };
      live.group.add(mesh);
      addSolids(obj, mesh.userData.colliders || [], def.name);
      placeMesh(obj);
      live.ents[key] = obj;
      return obj;
    }
    function clearLive() {
      for (const o of Object.values(live.ents)) { dropSolids(o); if (o.mesh.parent) o.mesh.parent.remove(o.mesh); }
      for (const r of live.raiders) { dropSolids(r); if (r.mesh.parent) r.mesh.parent.remove(r.mesh); }
      for (const r of live.rings) if (r.mesh && r.mesh.parent) r.mesh.parent.remove(r.mesh);
      for (const b of live.bolts) if (b.mesh.parent) b.mesh.parent.remove(b.mesh);
      for (const f of live.fx) if (f.mesh.parent) f.mesh.parent.remove(f.mesh);
      live.ents = {}; live.rings = []; live.raiders = []; live.bolts = []; live.fx = [];
    }
    /** Rebuild what belongs in this star system when the system (or the mission) changes. */
    function syncWorld(force) {
      const grp = S.system;
      if (!grp) return;
      if (grp !== live.group || force) {
        if (grp !== live.group) { live.ents = {}; live.rings = []; live.raiders = []; live.bolts = []; live.fx = []; } // old meshes left with the old group
        else clearLive();
        live.group = grp;
        live.solidsRef = S.solids();
        for (const [k, d] of Object.entries(entDefs())) if (d.sys === state.currentSystemId) spawnEnt(k, d);
        if (run.m && run.st && (!run.st.sys || run.st.sys === state.currentSystemId)) { // a resumed checkpoint also puts the ship back where it was
          if (run.st.respawn) run.st.respawn(run.resume);
          run.resume = false;
        }
      } else if (S.solids() !== live.solidsRef) { // the simulator rebuilt its collision list: put ours back
        live.solidsRef = S.solids();
        for (const o of [...Object.values(live.ents), ...live.raiders]) for (const c of o.solids || []) live.solidsRef.push(c.s);
      }
    }
    /** Ports of an entity: world stations have D1/D2, the Sanctum one arm. Each { id, dock (sys units), facing, collar }. */
    function portsOf(obj) {
      const ws = obj.mesh.userData.station;
      if (ws) return ws.ports.map((pt) => ({ id: pt.id, dock: V.add(obj.p, V.of(pt.dockU)), collar: V.add(obj.p, V.of(pt.collarU)), facing: V.of(pt.facing) }));
      const l = obj.mesh.userData.dockLocal || [0, 0, -0.2];
      tmpQ.setFromEuler(obj.mesh.rotation);
      const o = new THREE.Vector3(l[0], l[1], l[2]).applyQuaternion(tmpQ), dock = V.add(obj.p, { x: o.x, y: o.y, z: o.z });
      const facing = V.norm(V.sub(dock, obj.p));
      return [{ id: 'A', dock, collar: V.add(dock, V.scale(facing, -40 * U)), facing }];
    }
    function nearestPort(obj, from) { let best = null; for (const pt of portsOf(obj)) if (!best || V.dist(pt.dock, from) < V.dist(best.dock, from)) best = pt; return best; }
    /** The dock point of an entity: the port the current dock step is using, else the nearest one. */
    function dockPoint(obj) {
      const st = run.st, id = st && st.step && st.step.do === 'dock' && st.step.at === obj.key && st.portId;
      const pts = portsOf(obj), pt = (id && pts.find((x) => x.id === id)) || nearestPort(obj, shipSys());
      return pt.dock;
    }

    // ------------------------------------------------------------- rings and gates
    function ringMesh(ring) {
      const tube = Math.min(4.5 * U, ring.r * 0.06);
      const mesh = new THREE.Mesh(G.torus(ring.r, tube, 8, 44), MAT.ringNext);
      live.group.add(mesh);
      if (ring.b) mesh.scale.set(1, ring.b / ring.r, 1); // slot: squash across, the roll below turns its long axis
      return mesh;
    }
    function ringEuler(ring) {
      const n = ring.n, e = { x: -Math.asin(Math.max(-1, Math.min(1, n.y))), y: Math.atan2(n.x, n.z), z: 0 };
      if (ring.u) { // roll about the normal so the torus' local +X lands on the slot's long axis
        tmpQ.setFromEuler(new THREE.Euler(e.x, e.y, 0));
        const x0 = new THREE.Vector3(1, 0, 0).applyQuaternion(tmpQ), y0 = new THREE.Vector3(0, 1, 0).applyQuaternion(tmpQ);
        e.z = Math.atan2(V.dot(ring.u, y0), V.dot(ring.u, x0));
      }
      return e;
    }
    function makeRings(points, radius, ringEnt) {
      const prev = shipSys();
      for (const r of live.rings) if (r.mesh && r.mesh.parent) r.mesh.parent.remove(r.mesh);
      live.rings = points.map((pt, i) => {
        const c = V.of(pt), from = i === 0 ? prev : V.of(points[i - 1]);
        const ring = { c, n: ringEnt ? { x: 0, y: 0, z: 1 } : V.norm(V.sub(c, from)), r: radius, done: false, p: c };
        ring.e = ringEuler(ring);
        ring.mesh = ringEnt ? null : ringMesh(ring);
        if (ring.mesh) placeMesh(ring);
        return ring;
      });
    }
    function makeGates(step) {
      for (const r of live.rings) if (r.mesh && r.mesh.parent) r.mesh.parent.remove(r.mesh);
      live.rings = Logic.gateRings(step, step.start).map((g) => { const ring = Object.assign(g, { done: false, p: g.c }); ring.e = ringEuler(ring); ring.mesh = ringMesh(ring); placeMesh(ring); return ring; });
    }

    /** Put the ship at p (sys units) with its nose along `face`, moving at velMS (m/s); roll level. */
    function setPose(p, face, vel) {
      const w = toWorld(p);
      state.shipPos.set(w.x, w.y, w.z);
      const v = V.scale(vel || { x: 0, y: 0, z: 0 }, U);
      state.shipVel.set(v.x, v.y, v.z);
      state.throttle = vel && V.len(vel) > 1 ? Math.min(1, V.len(vel) / 430) : 0;
      if (state.angVel) state.angVel.set(0, 0, 0);
      const fe = Logic.faceEuler(face);
      state.shipEuler.set(fe.x, fe.y, 0);
      state.shipQuat.setFromEuler(state.shipEuler);
    }
    function setAssist(on) { if (!!state.flightAssist !== !!on) S.toggleFlightAssist(); }

    // ------------------------------------------------------------- combat (true scale: metres and m/s)
    const BOLT_SPEED = 1400 * U, ENEMY_BOLT_SPEED = 800 * U, RAIDER_SPEED = 170 * U, RAIDER_HIT = 12 * U;
    let fireCd = 0, fireSide = 1, targetIdx = 0;
    const weaponsHot = () => !!(run.st && run.st.combat);
    function spawnRaider(near, mode, extra) {
      const a = Math.random() * Math.PI * 2, el2 = (Math.random() - 0.5) * 0.8, d = (extra && extra.distM || 2400) * U;
      const p = V.add(near, { x: Math.cos(a) * Math.cos(el2) * d, y: Math.sin(el2) * d * 0.5, z: Math.sin(a) * Math.cos(el2) * d });
      const mesh = buildRaider();
      live.group.add(mesh);
      const r = Object.assign({ mesh, p, v: { x: 0, y: 0, z: 0 }, e: { x: 0, y: 0, z: 0 }, hp: 5, cd: 2 + Math.random() * 2, mode, orbitA: a, orbitR: 1100 * U, orbitY: 0, jink: 0, target: 'player' }, extra || {});
      addSolids(r, [[0, 0, 0, 8]], 'RAIDER');
      placeMesh(r);
      live.raiders.push(r);
      return r;
    }
    function fireBolt(from, dir, baseVel, enemy) {
      const mesh = new THREE.Mesh(G.box(1.2 * U, 1.2 * U, (enemy ? 22 : 30) * U), enemy ? MAT.boltE : MAT.boltP);
      live.group.add(mesh);
      const sp = enemy ? ENEMY_BOLT_SPEED : BOLT_SPEED;
      const b = { mesh, p: from, v: V.add(V.scale(dir, sp), baseVel), life: enemy ? 2.4 : 1.6, enemy, e: Object.assign({ z: 0 }, Logic.faceEuler(dir)) };
      placeMesh(b);
      live.bolts.push(b);
    }
    function burst(p, big) {
      const mesh = new THREE.Mesh(G.sph(1, 12), MAT.burst);
      live.group.add(mesh);
      live.fx.push({ mesh, p, e: { x: 0, y: 0, z: 0 }, t: 0, life: big ? 1.1 : 0.45, size: (big ? 40 : 6) * U });
      if (big) for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(G.box(3 * U, 1.6 * U, 4 * U), MAT.raider);
        live.group.add(m);
        const dv = V.norm({ x: Math.random() - 0.5, y: Math.random() - 0.5, z: Math.random() - 0.5 });
        live.fx.push({ mesh: m, p, v: V.scale(dv, (30 + Math.random() * 40) * U), e: { x: Math.random() * 3, y: Math.random() * 3, z: 0 }, spin: Math.random() * 4, t: 0, life: 2.5, debris: true });
      }
    }
    function removeRaider(r) { dropSolids(r); if (r.mesh.parent) r.mesh.parent.remove(r.mesh); live.raiders.splice(live.raiders.indexOf(r), 1); }
    function killRaider(r) {
      burst(r.p, true);
      S.audio.impact(0.25);
      if (run.st) run.st.destroyed = (run.st.destroyed || 0) + 1;
      removeRaider(r);
    }
    /** A badly hit raider breaks off: it stops fighting and leaves, unless the pilot keeps shooting. */
    function disableRaider(r) {
      r.mode = 'disabled'; r.leaveT = 7; r.cd = 99;
      const away = V.norm(V.sub(r.p, shipSys()));
      r.v = V.scale(away, 60 * U);
      say([['SHIP', 'Raider disabled and breaking off. Hold fire and it leaves.']]);
    }
    const hostile = (r) => r.mode === 'attack';
    function targetFor(r) {
      if (r.target !== 'player' && live.ents[r.target] && live.ents[r.target].hp > 0) return { p: live.ents[r.target].p, v: { x: 0, y: 0, z: 0 }, ent: live.ents[r.target] };
      return { p: shipSys(), v: { x: state.shipVel.x, y: state.shipVel.y, z: state.shipVel.z }, ent: null };
    }
    function updateRaiders(dt) {
      for (const r of [...live.raiders]) {
        let desired;
        if (r.mode === 'disabled') {
          r.leaveT -= dt; desired = r.v;
          if (r.leaveT <= 0) { if (run.st) run.st.disabled = (run.st.disabled || 0) + 1; removeRaider(r); continue; }
        } else if (r.mode === 'patrol') {
          r.orbitA += dt * (r.orbitSpeed || 0.09);
          const c = r.center, goal = { x: c.x + Math.cos(r.orbitA) * r.orbitR, y: c.y + r.orbitY + Math.sin(r.orbitA * 2) * 80 * U, z: c.z + Math.sin(r.orbitA) * r.orbitR };
          desired = V.scale(V.norm(V.sub(goal, r.p)), Math.min(150 * U, V.dist(goal, r.p) * 0.8));
        } else {
          const T = targetFor(r), d = V.sub(T.p, r.p), dist = V.len(d) * M_PER_U, dn = V.norm(d);
          r.jink -= dt;
          if (r.jink <= 0) { r.jink = 1.5 + Math.random() * 2; r.side = V.norm({ x: Math.random() - 0.5, y: (Math.random() - 0.5) * 0.6, z: Math.random() - 0.5 }); }
          if (dist > 1500) desired = V.scale(V.norm(V.add(dn, V.scale(r.side, 0.25))), RAIDER_SPEED);
          else if (dist < 350) desired = V.scale(V.norm(V.add(V.scale(dn, -0.6), r.side)), RAIDER_SPEED * 1.2);
          else desired = V.scale(V.norm(V.add(V.scale(dn, 0.35), r.side)), RAIDER_SPEED * 0.85);
          // fire when roughly lined up and in range
          r.cd -= dt;
          const facing = V.norm(r.v.x || r.v.y || r.v.z ? r.v : dn);
          if (r.cd <= 0 && dist < 2000 && V.dot(facing, dn) > 0.55) {
            r.cd = 1.5 + Math.random() * 1.2;
            const aim = Logic.leadPoint(r.p, r.v, T.p, T.v, ENEMY_BOLT_SPEED);
            const spread = { x: (Math.random() - 0.5) * 0.04, y: (Math.random() - 0.5) * 0.04, z: (Math.random() - 0.5) * 0.04 };
            fireBolt(V.add(r.p, V.scale(dn, 10 * U)), V.norm(V.add(V.norm(V.sub(aim, r.p)), spread)), { x: 0, y: 0, z: 0 }, true);
            S.audio.playBeep(330, 0.05, 'sawtooth', 0.012);
          }
        }
        const k = 1 - Math.exp(-dt * 1.4);
        r.v = V.lerp(r.v, desired, k);
        r.p = V.add(r.p, V.scale(r.v, dt));
        const sp = V.len(r.v);
        if (sp > 5 * U) { const fe = Logic.faceEuler(r.v); r.e.x += Logic.angleTo(r.e.x, fe.x) * Math.min(1, dt * 4); const dy = Logic.angleTo(r.e.y, fe.y); r.e.y += dy * Math.min(1, dt * 4); r.e.z += (Math.max(-0.9, Math.min(0.9, -dy * 3)) - r.e.z) * Math.min(1, dt * 3); }
        placeMesh(r);
      }
    }
    function updateBolts(dt) {
      const me = shipSys(), meR = (shipHalfLength() + 3) * U;
      for (const b of [...live.bolts]) {
        const prev = b.p;
        b.p = V.add(b.p, V.scale(b.v, dt));
        b.life -= dt;
        let hit = false;
        if (b.enemy) {
          if (Logic.segmentHitsSphere(prev, b.p, me, meR)) { S.damage(5); hit = true; }
          else for (const o of Object.values(live.ents)) if (o.hp > 0 && run.st && run.st.protect === o.key && Logic.segmentHitsSphere(prev, b.p, o.p, ((o.mesh.userData.colliders || [])[0] || [0, 0, 0, 40])[3] * U + 5 * U)) { o.hp -= 4; hit = true; break; }
        } else {
          for (const r of live.raiders) if (Logic.segmentHitsSphere(prev, b.p, r.p, RAIDER_HIT)) {
            r.hp -= 1; hit = true; burst(b.p, false);
            if (r.mode === 'patrol') r.mode = 'attack';
            if (r.hp <= 0) killRaider(r);
            else if (r.hp <= 2 && r.mode === 'attack' && run.st && run.st.combat) disableRaider(r);
            break;
          }
        }
        if (hit || b.life <= 0) { if (b.mesh.parent) b.mesh.parent.remove(b.mesh); live.bolts.splice(live.bolts.indexOf(b), 1); }
        else placeMesh(b);
      }
      for (const f of [...live.fx]) {
        f.t += dt;
        if (f.debris) { f.p = V.add(f.p, V.scale(f.v, dt)); f.e.x += f.spin * dt; }
        else { const s = f.size * (0.4 + f.t / f.life); f.mesh.scale.set(s, s, s); }
        if (f.t >= f.life) { if (f.mesh.parent) f.mesh.parent.remove(f.mesh); live.fx.splice(live.fx.indexOf(f), 1); }
        else placeMesh(f);
      }
    }
    function currentTarget() {
      if (!live.raiders.length) return null;
      if (targetIdx >= live.raiders.length) targetIdx = 0;
      return live.raiders[targetIdx];
    }
    function updateGuns(dt) {
      fireCd -= dt;
      if (!state.keys.Space || !flying() || state.hsStage !== 0) return;
      if (!weaponsHot()) {
        if (fireCd <= -2) { say([['SHIP', 'Weapons locked. No hostiles, no shooting: this is a peaceful corridor.']]); fireCd = 0; }
        if (run.st && run.st.step.do === 'stealth' && live.raiders.length) run.st.fired = true; // opening fire on recon blows the cover
        return;
      }
      if (fireCd > 0) return;
      fireCd = 0.17;
      const q = state.shipQuat, f = fwd(), me = shipSys();
      fireSide = -fireSide;
      const off = new THREE.Vector3(fireSide * 4 * U, -0.6 * U, -8 * U).applyQuaternion(q);
      let dir = f;
      const t = currentTarget();
      if (t && hostile(t)) { // gentle aim assist: snap to the lead point when it is within ~3 degrees of the nose
        const lead = Logic.leadPoint(me, state.shipVel, t.p, t.v, BOLT_SPEED);
        if (Logic.aligned(f, me, lead, 3)) dir = V.norm(V.sub(lead, me));
      }
      fireBolt(V.add(me, { x: off.x, y: off.y, z: off.z }), dir, { x: state.shipVel.x, y: state.shipVel.y, z: state.shipVel.z }, false);
      S.audio.playBeep(980, 0.04, 'square', 0.012);
    }

    // ------------------------------------------------------------- mission runner
    // run.mx: per-run measurements for mastery and story choices (hints shown, autopilot used, max detection...)
    const run = { m: null, i: -1, st: null, t: 0, offerT: 3, offered: null, lastSys: null, mx: {}, choice: null, failed: null, elapsed: 0, cpHull: 100 };

    function stepSystem(step) { // which system a step happens in
      if (step.do === 'jump') return null;
      if (step.sys) return step.sys;
      const key = step.at || step.ship || step.protect || step.center || (step.targets && step.targets[0]);
      const d = key && entDefs()[key];
      if (d) return d.sys;
      if (step.do === 'talk' || step.do === 'finale' || step.do === 'choice') return null;
      return run.m.sys;
    }

    /** Repairs go through the career (paid, at a station) when it runs; without it the old free top-up stays. */
    function prepareShip() {
      if (S.hull >= 99.5) return;
      const c = career();
      if (c && typeof c.repair === 'function') {
        const r = c.repair();
        if (r.ok && r.cost) say([['SHIP', `Repairs before departure: ${r.cost} CR.`]]);
        else if (!r.ok) say([['SHIP', `Hull at ${Math.round(S.hull)}%. ${r.error ? r.error.charAt(0).toUpperCase() + r.error.slice(1) : 'Repairs unavailable'}.`]]);
      } else S.repair();
    }

    function startMission(m, cp) {
      clearLive();
      live.group = null; // force a rebuild of this system's objects with the mission's entities
      run.m = m; run.i = -1; run.t = 0; run.st = null; run.offered = null; run.failed = null; run.elapsed = 0;
      run.mx = cp ? Object.assign({}, cp.mx) : { hints: 0, startAt: Date.now() };
      run.choice = cp ? cp.choice : null;
      run.resume = !!cp;
      run.faWas = state.flightAssist;
      closeModals();
      if (state.mode !== 'flight' && state.mode !== 'hyperspace') S.setMode('flight');
      if (!cp) prepareShip();
      banner(m.title, (cp ? 'RESUMED FROM CHECKPOINT // ' : 'MISSION ' + (MISSIONS.indexOf(m) + 1) + ' // ') + m.kind, '#fbbf24');
      if (m.id === 'm1' && camp.data.stats.m1StartedAt == null) camp.setStat('m1StartedAt', Date.now(), true);
      if (cp) { run.i = cp.i - 1; nextStep(cp.k); }
      else nextStep();
    }
    function endMission(keepCheckpoint) {
      if (run.st && run.st.cleanup) run.st.cleanup();
      if (run.m && run.faWas != null) setAssist(run.faWas);
      run.m = null; run.i = -1; run.st = null; run.failed = null;
      clearLive(); live.group = null;
      trackEl.style.display = 'none';
      if (!keepCheckpoint) camp.clearCheckpoint();
    }
    function nextStep(restore) {
      if (run.st && run.st.cleanup) run.st.cleanup();
      do run.i++; while (run.m.steps[run.i] && run.m.steps[run.i].when && run.m.steps[run.i].when !== run.choice);
      const step = run.m.steps[run.i];
      if (!step) return completeMission();
      run.st = { step, t: 0, sys: stepSystem(step), ht: 0, tries: 0, hint: 0 };
      if (!restore) say(step.say);
      const h = HANDLERS[step.do];
      if (h.start) h.start(run.st, step);
      if (restore != null && h.restore) h.restore(run.st, step, restore);
      saveCheckpoint();
    }
    /** Every step is a checkpoint; sub-progress (a gate, a scan, a wave) updates it. Stored so it survives a refresh. */
    function saveCheckpoint() {
      if (!run.m || !run.st) return;
      const h = HANDLERS[run.st.step.do];
      run.cpHull = S.hull;
      camp.setCheckpoint({ m: run.m.id, i: run.i, k: h.save ? h.save(run.st, run.st.step) : null, hull: S.hull, choice: run.choice, mx: run.mx, t: run.elapsed });
    }
    function completeMission() {
      const m = run.m, c = career();
      const pay = Logic.payMission(m, { progress, career: c });
      const earned = [];
      for (const obj of m.mastery || []) if (masteryMet(m, obj)) { const r = Logic.payMastery(m, obj, { progress, career: c, camp }); if (r.granted) earned.push(`${obj.text}${obj.bonus ? ' +' + obj.bonus + ' CR' : ''}`); }
      if (m.id === 'm1' && camp.data.stats.m1StartedAt != null) camp.setStat('m1FirstSuccessSeconds', Math.round((Date.now() - camp.data.stats.m1StartedAt) / 1000), true);
      const credits = c ? c.state.credits : progress.data.credits;
      const head = pay.granted ? `+${pay.credits} CR${pay.xp ? '  +' + pay.xp + ' XP' : ''}` : 'REPLAY';
      banner('MISSION COMPLETE', `${head}  //  ${Logic.rankName(c, credits)}` + (earned.length ? '\nMASTERY: ' + earned.join('  //  ') : ''), '#fbbf24', 6);
      S.audio.playBeep(660, 0.12, 'sine', 0.04); setTimeout(() => S.audio.playBeep(990, 0.18, 'sine', 0.04), 140);
      if (m.outro) say([m.outro]);
      const last = m === MISSIONS[MISSIONS.length - 1];
      endMission();
      if (last) unlockFreeFlight();
      run.offerT = 12;
    }
    function masteryMet(m, obj) {
      const x = run.mx;
      switch (`${m.id}:${obj.id}`) {
        case 'm1:no-hints': return !x.hints;
        case 'm1:fast': return x.gatesS != null && x.gatesS <= 180;
        case 'm2:grade-a': return x.grade === 'S' || x.grade === 'A';
        case 'm2:no-assist': return !x.assisted;
        case 'm3:quick-jump': return x.jumpedS != null && x.jumpedS <= 30;
        case 'm3:quick-dock': return x.dockS != null && x.dockS <= 180;
        case 'm4:tight': return !x.strayed;
        case 'm4:pod': return !!x.pod4;
        case 'm5:wren80': return x.wrenHp != null && x.wrenHp >= 80;
        case 'm5:mercy': return !x.destroyed && !!x.disabled;
        case 'm6:sub75': return x.courseS != null && x.courseS < 75;
        case 'm6:no-boost': return x.courseS != null && !x.boosted;
        case 'm7:ghost': return x.maxSeen != null && x.maxSeen <= 0.5;
        case 'm8:relay60': return x.relayHp != null && x.relayHp >= 60;
        case 'm9:slow-gate': return x.gateMS != null && x.gateMS < 40;
        default: return false;
      }
    }
    function failMission(reason) {
      const m = run.m;
      if (!m || run.failed) return;
      banner('MISSION FAILED', reason, '#fb7185');
      run.failed = { reason, at: performance.now() };
      run.st.tries = (run.st.tries || 0) + 1;
      if (run.st.cleanup) run.st.cleanup();
      setTimeout(() => { if (run.failed && run.m === m) openFail(); }, 1200);
    }
    /** Retry from the checkpoint: the current step restarts with its saved progress, in about a second. */
    function retryCheckpoint() {
      if (!run.m) return;
      const cp = camp.data.cp && camp.data.cp.m === run.m.id ? camp.data.cp : null;
      const tries = run.st ? run.st.tries || 0 : 0, mx = run.mx;
      closeModals();
      run.failed = null;
      for (const r of [...live.raiders]) removeRaider(r);
      for (const b of live.bolts) if (b.mesh.parent) b.mesh.parent.remove(b.mesh);
      live.bolts = [];
      const sim = simOf(); // rewind hull loss since the checkpoint (this is a retry, not a repair)
      if (sim && cp && S.hull < cp.hull) sim.state.hull = Math.max(sim.state.hull, cp.hull / 100 * sim.state.hullMax);
      run.i = (cp ? cp.i : run.i) - 1;
      run.st = null;
      nextStep(cp ? cp.k : null);
      run.mx = mx; run.st.tries = tries;
      if (run.st.respawn && (!run.st.sys || run.st.sys === state.currentSystemId) && live.group) run.st.respawn(true);
      banner('AGAIN', 'FROM CHECKPOINT', '#7dd3fc', 1.5);
    }

    // ------------------------------------------------------------- hints
    /**
     * Adaptive hints for steps other than the gates: struggle = time on the step (hint.after) or failed tries
     * (hint.tries). Level 1 speaks the first hint, 2 and 3 also turn on the handler's HUD aid and its ghost.
     */
    function updateHint(st, step, dt) {
      if (!step.hint) return;
      st.ht += dt;
      const lv = Logic.hintLevel(st.ht, st.tries || 0, step.hint);
      raiseHint(st, lv, step.hints || []);
    }
    function raiseHint(st, lv, hints) {
      if (lv <= st.hint) return;
      for (let l = st.hint + 1; l <= lv; l++) { const h = hints[l - 1]; if (Array.isArray(h)) say([h]); }
      st.hint = lv; run.mx.hints = (run.mx.hints || 0) + 1;
    }
    const hintText = (st, hints) => { if (!st.hint) return ''; const h = hints[Math.min(st.hint, hints.length) - 1]; return 'HINT: ' + (Array.isArray(h) ? h[1] : h); };

    // ------------------------------------------------------------- step handlers
    // Each step type: start(st, step), update(dt, st, step) -> 'done' | 'fail:<reason>' | undefined,
    // text(st, step) -> objective lines, marks(st, step) -> HUD markers [{p (sys), label, color}],
    // save(st, step) -> checkpoint data, restore(st, step, data), respawn(retry) puts the scene (and on a retry the
    // ship) back, hud(g, w, h, st, step) draws aids, cleanup(st) undoes temporary changes (flight assist).
    const kmTxt = (m) => (m >= 10000 ? Math.round(m / 1000).toLocaleString() + ' km' : m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m');
    const distU = (u) => kmTxt(u * M_PER_U); // render units -> m / km
    const spd = (v) => (v < 10 ? v.toFixed(1) : Math.round(v)) + ' m/s';

    const HANDLERS = {
      gates: {
        start(st, step) {
          st.g = Logic.createGateRun(step.rings.length);
          st.prev = shipSys(); st.lastHull = S.hull;
          st.respawn = (retry) => { makeGates(step); for (let i = 0; i < st.g.k; i++) live.rings[i].done = true; if (retry) gateRespawn(st, step); st.prev = shipSys(); };
          st.cleanup = () => { if (run.faWas != null) setAssist(run.faWas); };
          if (live.group) st.respawn(false);
          gateAssist(st, step);
        },
        update(dt, st, step) {
          if (!live.rings.length) return;
          const cur = shipSys(), bumped = S.hull < st.lastHull - 1;
          const r = Logic.gateTick(st.g, step, live.rings, { prev: st.prev, cur, velMS: velMS(), right: rightV(), dt, bumped, boostAccel: boostAccel() });
          st.prev = cur; st.lastHull = S.hull;
          const cfg = step.gates[Math.min(st.g.k, step.gates.length - 1)];
          if (r.event === 'pass' || r.event === 'done') {
            live.rings[st.g.k - 1].done = true;
            S.audio.playBeep(880 + st.g.k * 40, 0.07, 'sine', 0.035);
            st.hint = 0;
            if (r.event === 'done') { run.mx.gatesS = Math.round(st.g.total); return 'done'; }
            say([['VARN', ['Good. Next lesson.', 'Clean.', 'Nicely done.', 'That is the hard one.'][st.g.k - 1] || 'Good.']]);
            gateAssist(st, step); saveCheckpoint();
          } else if (r.event === 'again') {
            banner('AGAIN', r.reason, '#7dd3fc', 1.4);
            gateRespawn(st, step); st.prev = shipSys(); st.lastHull = S.hull;
            raiseHint(st, r.hint, cfg.hints);
            saveCheckpoint();
          } else raiseHint(st, r.hint, cfg.hints);
          live.rings.forEach((x, i) => { if (x.mesh) { x.mesh.visible = !x.done && i <= st.g.k + 1; x.mesh.material = i === st.g.k ? MAT.ringOn : MAT.ringNext; } });
        },
        text(st, step) {
          const k = Math.min(st.g.k, step.gates.length - 1), cfg = step.gates[k], ring = live.rings[k];
          const tol = Logic.gateTolerance(cfg, st.g.tries[k]);
          let status = '';
          if (ring) {
            if (cfg.maxSpeedMS) status = `Speed ${spd(shipSpeedMS())}  (pass below ${Math.round(tol.maxSpeedMS)})`;
            else if (cfg.slot) status = `Wings vs slot: ${Math.round(Logic.rollError(rightV(), ring))} deg off  (within ${Math.round(tol.maxRollDeg)})`;
            else if (cfg.maxLateralMS) status = `Sideways drift ${spd(Logic.lateralMS(velMS(), ring.n))}  (pass below ${Math.round(tol.maxLateralMS)})`;
            else if (cfg.withinS) status = st.g.window != null ? `${Math.max(0, st.g.window).toFixed(1)} s left  //  heat ${heatPct()}%` : 'Clock starts at the last gate';
            else status = `Distance ${distU(V.dist(shipSys(), ring.c))}`;
          }
          return [`Gate ${k + 1} of ${step.rings.length}: ${cfg.teach}`, `${cfg.keys}\n${status}`, hintText(st, cfg.hints)];
        },
        marks(st, step) { const r = live.rings[st.g.k]; return r ? [{ p: r.c, label: 'GATE ' + (st.g.k + 1), color: '#22d3ee', big: st.hint >= 2 && st.g.k === 0 }] : []; },
        save(st) { return { k: st.g.k, tries: st.g.tries, total: Math.round(st.g.total) }; },
        restore(st, step, d) {
          if (!d) return;
          st.g.k = Math.min(step.rings.length - 1, Math.max(0, d.k | 0));
          if (Array.isArray(d.tries)) d.tries.forEach((n, i) => { if (i < st.g.tries.length) st.g.tries[i] = Math.max(0, n | 0); });
          st.g.total = Number(d.total) || 0;
          if (live.group) st.respawn(true);
          gateAssist(st, step);
        },
        hud(g, w, h, st, step) { gateHud(g, w, h, st, step); }
      },
      rings: {
        start(st, step) {
          st.k = 0; st.prev = shipSys(); st.courseT = 0;
          st.respawn = (retry) => {
            makeRings(step.rings, step.radius, step.ringEnt);
            for (let i = 0; i < st.k; i++) live.rings[i].done = true;
            if (retry) { const k = st.k, from = k > 0 ? live.rings[k - 1].c : V.sub(live.rings[0].c, V.scale(live.rings[0].n, 6)); setPose(from, V.sub(live.rings[k].c, from)); }
            st.prev = shipSys();
          };
          if (live.group) st.respawn(false);
          if (step.timer) st.clock = null;
        },
        update(dt, st, step) {
          const cur = shipSys(), r = live.rings[st.k];
          if (!r) return;
          if (st.clock != null) { st.courseT += dt; if (state.keys.ShiftLeft || state.keys.ShiftRight) run.mx.boosted = true; }
          if (Logic.ringPassed(st.prev, cur, r.c, r.n, r.r)) {
            const sp = shipSpeedMS();
            if (step.slowMS && sp > step.slowMS) { // the Concord Gate wants to be passed gently: no failure, just again
              banner('SLOWER', `${Math.round(sp)} m/s. The gate wants under ${step.slowMS}.`, '#c4b5fd', 2.5);
              st.prev = cur; st.again = true; return;
            }
            if (step.ringEnt) run.mx.gateMS = Math.min(run.mx.gateMS == null ? Infinity : run.mx.gateMS, sp);
            r.done = true; st.k++;
            S.audio.playBeep(880 + st.k * 40, 0.07, 'sine', 0.035);
            if (step.timer) st.clock = st.clock == null ? step.timer.start : st.clock + step.timer.bonus;
            if (st.k >= live.rings.length) { if (step.timer) run.mx.courseS = Math.round(st.courseT * 10) / 10; return 'done'; }
            saveCheckpoint();
          }
          st.prev = cur;
          if (st.clock != null) { st.clock -= dt; if (st.clock <= 0) return 'fail:Out of time'; }
          live.rings.forEach((x, i) => { if (x.mesh) { x.mesh.visible = !x.done && i <= st.k + 2; x.mesh.material = i === st.k ? MAT.ringOn : MAT.ringNext; } });
        },
        text(st, step) {
          const n = step.rings.length;
          const head = step.ringEnt ? step.text : step.text;
          const line = n > 1 ? `Gate ${Math.min(st.k + 1, n)} of ${n}` + (st.clock != null ? `   //   TIME ${Math.max(0, st.clock).toFixed(1)}s` : step.timer ? '   //   clock starts at the first gate' : '') : `Speed ${spd(shipSpeedMS())}` + (step.slowMS ? `  (under ${step.slowMS})` : '');
          return [head, line];
        },
        marks(st, step) { const r = live.rings[st.k]; return r ? [{ p: r.c, label: step.ringEnt ? entDefs()[step.ringEnt].name : 'GATE ' + (st.k + 1), color: '#22d3ee' }] : []; },
        save(st, step) { return { k: st.k, clock: st.clock == null ? null : Math.max(5, st.clock), courseT: st.courseT }; },
        restore(st, step, d) { if (!d) return; st.k = Math.max(0, Math.min(step.rings.length - 1, d.k | 0)); st.clock = d.clock == null ? null : Number(d.clock); st.courseT = Number(d.courseT) || 0; if (live.group) st.respawn(true); }
      },
      goto: {
        update(dt, st, step) { const o = live.ents[step.at]; if (o && V.dist(shipSys(), o.p) * M_PER_U < step.rM) return 'done'; },
        text(st, step) { const o = live.ents[step.at]; return [step.text, o ? `Distance ${distU(V.dist(shipSys(), o.p))}` : '']; },
        marks(st, step) { const o = live.ents[step.at]; return o ? [{ p: o.p, label: o.def.name, color: '#fbbf24' }] : []; }
      },
      hold: {
        start(st) { st.held = 0; },
        update(dt, st, step) {
          const o = live.ents[step.at]; if (!o) return;
          const near = V.dist(shipSys(), o.p) * M_PER_U < step.rM && shipSpeedMS() < 10;
          st.held = near ? st.held + dt : Math.max(0, st.held - dt * 0.5);
          if (o.mesh.userData.beacon) o.mesh.userData.beacon.material = st.held > step.time * 0.5 ? MAT.amber : MAT.dark;
          if (st.held >= step.time) { if (o.mesh.userData.beacon) o.mesh.userData.beacon.material = MAT.amber; return 'done'; }
        },
        text(st, step) { const o = live.ents[step.at]; if (!o) return [step.text]; const d = V.dist(shipSys(), o.p) * M_PER_U; return [step.text, d > step.rM ? `Distance ${kmTxt(d)}` : `Holding ${Math.round(st.held / step.time * 100)}%  //  stay slow and close`]; },
        marks(st, step) { const o = live.ents[step.at]; return o ? [{ p: o.p, label: o.def.name, color: '#c4b5fd' }] : []; }
      },
      dock: {
        start(st, step) { st.phase = 'approach'; st.hold = 0; st.t = 0; st.arrivedAt = null; },
        update(dt, st, step) {
          const o = live.ents[step.at]; if (!o) return;
          if (st.arrivedAt == null) st.arrivedAt = run.elapsed;
          if (!st.portId) st.portId = nearestPort(o, shipSys()).id;
          const port = portsOf(o).find((x) => x.id === st.portId) || portsOf(o)[0];
          const dp = port.dock, me = shipSys(), dM = V.dist(me, dp) * M_PER_U, sp = shipSpeedMS();
          if (st.phase === 'approach') {
            if (dM > 600) { const np = nearestPort(o, me); if (np.id !== st.portId && V.dist(np.dock, me) < V.dist(dp, me) * 0.7) st.portId = np.id; }
            updateHint(st, step, dt);
            st.hold = Logic.dockReady(dM, sp) && state.hsStage === 0 ? st.hold + dt : 0;
            if (st.hold > DOCK.holdS) {
              st.phase = 'clamp'; st.t = 0;
              if (run.m && run.m.id === 'm3') run.mx.dockS = Math.round(run.elapsed - st.arrivedAt);
              setAssist(true);
              say([['SHIP', 'Docking clamps engaged.']]);
              // nose to the collar, the ship's centre half a hull length plus 2 m out from it
              const f = port.facing, stand = (shipHalfLength() + 2) * U;
              st.goal = { p: V.add(port.collar, V.scale(f, stand)), e: Logic.faceEuler(V.scale(f, -1)) };
              S.audio.cue && S.audio.cue('dock');
            }
          } else {
            st.t += dt;
            const k = 1 - Math.exp(-dt * 2.2), goal = st.goal;
            const w = toWorld(V.lerp(me, goal.p, k));
            state.shipPos.set(w.x, w.y, w.z);
            state.shipVel.set(0, 0, 0); state.throttle = 0; if (state.angVel) state.angVel.set(0, 0, 0);
            state.shipEuler.x += Logic.angleTo(state.shipEuler.x, goal.e.x) * k;
            state.shipEuler.y += Logic.angleTo(state.shipEuler.y, goal.e.y) * k;
            state.shipEuler.z += -state.shipEuler.z * k;
            state.shipQuat.setFromEuler(state.shipEuler);
            if (st.phase === 'clamp' && st.t > 2.6) { st.phase = 'docked'; banner('DOCKED', o.def.name, '#7dd3fc'); }
            if (st.phase === 'docked' && st.t > 5.2) { // release: turn the ship to face out and give it room
              st.phase = 'release';
              st.goal = { p: V.add(dp, V.scale(port.facing, DOCK.releaseM * U)), e: Logic.faceEuler(port.facing) };
            }
            if (st.phase === 'release' && st.t > 7.6) return 'done';
          }
        },
        text(st, step) {
          const o = live.ents[step.at]; if (!o) return [step.text];
          const d = V.dist(shipSys(), dockPoint(o)), sp = shipSpeedMS();
          if (st.phase !== 'approach') return [step.text, st.phase === 'release' ? 'Clamps releasing' : 'Docked'];
          if (d * M_PER_U > 3000) return [step.text, `Distance ${distU(d)}`, hintText(st, step.hints || [])];
          return [step.text, `Port ${st.portId || ''} ${distU(d)}   //   speed ${spd(sp)} ${sp < DOCK.speedMS ? '(ok)' : '(slow below ' + DOCK.speedMS + ' m/s)'}`, hintText(st, step.hints || [])];
        },
        marks(st, step) { const o = live.ents[step.at]; return o && st.phase === 'approach' ? [{ p: dockPoint(o), label: 'DOCK // ' + o.def.name + (st.portId ? ' ' + st.portId : ''), color: '#fbbf24' }] : []; },
        hud(g, w, h, st, step) {
          if (st.hint < 2 || st.phase !== 'approach') return;
          const o = live.ents[step.at]; if (!o) return;
          const port = portsOf(o).find((x) => x.id === st.portId); if (!port) return;
          const pts = [V.add(port.dock, V.scale(port.facing, 900 * U)), V.add(port.dock, V.scale(port.facing, 300 * U)), port.dock];
          pathAid(g, w, h, [shipSys(), ...pts], st.hint >= 3);
        }
      },
      approach: {
        start(st, step) { st.bi = baseIndex(step.base); if (st.bi >= 0) { S.assignPad(st.bi, (S.BASES[st.bi].pads.find((p) => p.number === step.pad) || {}).number || S.BASES[st.bi].atcPad); if (state.currentSystemId === step.sys) S.pickBase(st.bi); } },
        update(dt, st, step) {
          if (S.ap && S.ap.on) run.mx.assisted = true;
          const pad = st.bi >= 0 && S.padForBase(st.bi), sim = simOf();
          if (!pad || !sim) return;
          const P = sim.body.pos, rel = V.sub(P, pad.pos), hgt = V.dot(rel, pad.normal), lat = Math.sqrt(Math.max(0, V.dot(rel, rel) - hgt * hgt));
          st.distM = V.len(rel);
          if (lat < step.withinM && hgt < step.heightM) {
            if (S.ap && S.ap.on) { abortAutopilot(); say([['ODUM', 'Harbour beacons are dark: your autopilot has nothing to lock onto. You have the stick, pilot.']]); }
            return 'done';
          }
        },
        text(st, step) { const b = S.BASES[st.bi]; return [step.text, st.distM != null ? `${b ? b.name : ''}  //  ${kmTxt(st.distM)}` + (S.ap && S.ap.on ? '  //  autopilot (hands over at 3 km)' : '  //  N: navigation  J: cruise') : 'Navigation panel: N']; },
        marks(st) { return baseMark(st); }
      },
      land: {
        start(st, step) {
          st.bi = baseIndex(step.base); st.touch = null; st.lastHull = S.hull;
          if (st.bi >= 0) st.padNo = S.assignPad(st.bi, step.pad || S.BASES[st.bi].atcPad);
          st.respawn = (retry) => { if (retry) landRespawn(st); };
        },
        update(dt, st, step) {
          if (S.ap && S.ap.on) run.mx.assisted = true;
          updateHint(st, step, dt);
          if (S.hull < (step.failHull || 15)) return 'fail:Hull below 15%: the medical crates are ruined';
          const sim = simOf(); if (!sim) return;
          const n = sim.state.touchdowns;
          if (st.touch == null) st.touch = n;
          if (n !== st.touch) { // a touchdown happened: a crash is a failed try, anything else is graded
            st.touch = n;
            const rep = sim.landingReport;
            if (rep && rep.outcome === 'CRASH') { st.tries++; return 'fail:Crashed on landing'; }
            if (rep) st.lastGrade = rep.grade;
          }
          const lp = S.landedPad();
          if (lp && lp.baseIndex === st.bi && sim.state.landed) {
            run.mx.grade = st.lastGrade || (sim.landingReport && sim.landingReport.grade) || null;
            if (lp.number !== st.padNo) say([['ODUM', `That is pad ${lp.id}. Close enough, pilot. We will carry the crates over.`]]);
            return 'done';
          }
        },
        text(st, step) {
          const b = S.BASES[st.bi], pad = st.bi >= 0 && S.padForBase(st.bi), sim = simOf();
          if (!pad || !sim) return [step.text, b ? b.name : ''];
          const rel = V.sub(sim.body.pos, pad.pos), hgt = V.dot(rel, pad.normal), lat = Math.sqrt(Math.max(0, V.dot(rel, rel) - hgt * hgt));
          const T = state.flight.telemetry, vs = T ? T.verticalSpeed : 0;
          return [step.text, `Pad ${pad.id}  //  ${kmTxt(lat)} out, ${Math.round(hgt)} m up  //  V/S ${vs.toFixed(1)} m/s` + (sim.gear && !sim.gear.deployed ? '\nGear is up: G' : ''), hintText(st, step.hints || [])];
        },
        marks(st) { return baseMark(st); },
        hud(g, w, h, st) {
          if (st.hint < 2) return;
          const T = state.flight.telemetry; if (!T) return;
          const target = T.altitude > 200 ? -20 : T.altitude > 40 ? -6 : -1.5;
          g.font = '700 13px Consolas, monospace'; g.fillStyle = T.verticalSpeed < target * 1.4 ? '#fb7185' : '#86efac';
          g.fillText(`V/S ${T.verticalSpeed.toFixed(1)}  TARGET ${target.toFixed(1)} m/s`, w / 2 - 110, h / 2 + 70);
        }
      },
      liftoff: {
        start(st) { st.respawn = null; },
        update() { const sim = simOf(), T = state.flight && state.flight.telemetry; if (S.nav2.s === 'SPACEFLIGHT' || S.nav2.s === 'AUTOPILOT_ABORTED') { if (!sim || !sim.state.landed) return 'done'; } if (sim && !sim.state.landed && T && T.altitude > 30) return 'done'; },
        text(st, step) { return [step.text, 'Hold R for vertical thrust  //  or LIFT OFF in the navigation panel']; }
      },
      climb: {
        update(dt, st, step) { const c = S.thalassa(); if (!c) return 'done'; const alt = Math.hypot(state.shipPos.x - c.position.x, state.shipPos.y - c.position.y, state.shipPos.z - c.position.z) - c.userData.radius; st.alt = alt; if (alt > step.alt) return 'done'; },
        text(st, step) { return [step.text, `Altitude ${distU(st.alt || 0)} of ${distU(step.alt)}`]; }
      },
      jump: {
        start(st, step) { st.lock = 0; },
        update(dt, st, step) {
          if (state.hsStage > 0 && run.m && run.m.id === 'm3' && run.mx.jumpedS == null) run.mx.jumpedS = Math.round(run.elapsed);
          if (state.currentSystemId === step.to && state.hsStage === 0) return 'done';
          st.lock -= dt;
          if (state.hsStage === 0 && state.targetSystemId !== step.to && st.lock <= 0) { S.setTarget(step.to); st.lock = 2; }
        },
        text(st, step) { return [step.text, state.hsStage > 0 ? 'Hyperspace transit in progress' : `Destination locked: ${SYS(step.to).name}   //   press H`]; }
      },
      scan: {
        start(st, step) { st.prog = {}; for (const k of [...step.targets, ...(step.extra || [])]) st.prog[k] = 0; st.cur = null; },
        update(dt, st, step) {
          if (step.failHull && S.hull < step.failHull) return 'fail:Hull below 15% in the burning debris';
          updateHint(st, step, dt);
          if (step.tightM && live.ents.hull && V.dist(shipSys(), live.ents.hull.p) * M_PER_U > step.tightM) run.mx.strayed = true;
          return scanUpdate(dt, st, step);
        },
        text(st, step) { const n = step.targets.filter((k) => st.prog[k] >= 1).length; return [step.text, `Scanned ${n} of ${step.targets.length}` + (st.cur ? `   //   ${live.ents[st.cur].def.name} ${Math.round(st.prog[st.cur] * 100)}%` : ''), hintText(st, step.hints || [])]; },
        marks(st, step) { return step.targets.filter((k) => st.prog[k] < 1 && live.ents[k]).map((k) => ({ p: live.ents[k].p, label: 'SCAN // ' + live.ents[k].def.name, color: '#a5f3fc' })); },
        save(st) { return { prog: st.prog }; },
        restore(st, step, d) { if (d && isPlain(d.prog)) for (const k of Object.keys(st.prog)) st.prog[k] = clampN(d.prog[k], 0, 1, 0); },
        hud(g, w, h, st) { if (st.hint >= 2) { g.strokeStyle = 'rgba(165,243,252,.5)'; g.setLineDash([4, 6]); g.beginPath(); g.arc(w / 2, h / 2, Math.min(w, h) * 0.08, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); } }
      },
      escort: {
        start(st, step) {
          st.u = 0; st.away = 0; st.ambushed = false; st.protect = step.ship; st.destroyed = 0; st.disabled = 0;
          st.respawn = (retry) => {
            const w = live.ents[step.ship]; if (!w) return;
            w.hp = st.hp == null ? 100 : st.hp;
            const at = Logic.alongPath(step.path, st.u); w.p = at.p;
            if (st.ambushed && st.combat && !live.raiders.length) st.ambushed = false; // the ambush comes again on a retry
            if (retry) { const side = V.norm(V.cross(at.dir, { x: 0, y: 1, z: 0 })); setPose(V.add(at.p, V.scale(side, 400 * U)), at.dir, V.scale(at.dir, step.speedMS)); }
          };
        },
        update(dt, st, step) {
          const w = live.ents[step.ship]; if (!w) return;
          const path = Logic.alongPath(step.path, st.u), me = shipSys(), speedU = step.speedMS * U;
          if (w.hp <= 0) return 'fail:The Ardent Wren was destroyed';
          st.hp = w.hp; run.mx.wrenHp = Math.round(w.hp);
          if (!st.ambushed && st.u >= step.ambush.at) {
            st.ambushed = true; st.combat = true; say(step.ambush.say);
            for (let i = 0; i < step.ambush.count; i++) spawnRaider(V.add(w.p, V.scale(path.dir, 1200 * U)), 'attack', { target: i % 2 ? 'player' : step.ship, distM: 1500 + i * 300 });
            saveCheckpoint();
          }
          const fighting = live.raiders.some(hostile), holding = st.ambushed && fighting;
          if (!holding) st.u = Math.min(1, st.u + speedU * dt / path.total);
          if (st.ambushed && !fighting && st.combat) {
            st.combat = false; run.mx.destroyed = st.destroyed; run.mx.disabled = st.disabled;
            camp.setChoice('m5', st.destroyed ? 'force' : 'mercy');
            say([['KADE', st.destroyed ? 'They are gone. Thank you, Kestrel. Resuming course.' : 'You let them run. Kinder than they would have been. Resuming course.']]);
            saveCheckpoint();
          }
          const at = Logic.alongPath(step.path, st.u);
          w.p = at.p; w.v = holding ? { x: 0, y: 0, z: 0 } : V.scale(at.dir, speedU);
          const fe = Logic.faceEuler(at.dir); w.e.x = fe.x; w.e.y = fe.y;
          const d = V.dist(me, w.p) * M_PER_U;
          st.away = d > step.keepM ? st.away + dt : 0;
          if (st.away > 12) return 'fail:You left the convoy';
          if (st.u >= 1) return 'done';
        },
        text(st, step) { const w = live.ents[step.ship]; if (!w) return [step.text]; const d = V.dist(shipSys(), w.p) * M_PER_U; return [step.text, `${w.def.name} hull ${Math.max(0, Math.round(w.hp))}%   //   route ${Math.round(st.u * 100)}%   //   ${kmTxt(d)}` + (d > step.keepM ? `\nToo far: close in (${(12 - st.away).toFixed(0)}s)` : '') + (live.raiders.some((r) => r.mode === 'disabled') ? '\nRaider disabled: hold fire' : '')]; },
        marks(st, step) { const w = live.ents[step.ship]; const m = w ? [{ p: w.p, label: w.def.name, color: '#86efac' }] : []; const end = V.of(step.path[step.path.length - 1]); m.push({ p: end, label: 'JUMP POINT', color: '#7dd3fc', faint: true }); return m; },
        save(st) { return { u: st.u, hp: st.hp == null ? 100 : st.hp, ambushed: st.ambushed && !st.combat }; },
        restore(st, step, d) { if (!d) return; st.u = clampN(d.u, 0, 1, 0); st.hp = clampN(d.hp, 1, 100, 100); st.ambushed = !!d.ambushed; }
      },
      fight: {
        start(st, step) { st.wave = 0; st.gap = 1.5; st.protect = step.protect; st.combat = true; st.destroyed = 0; st.disabled = 0; st.respawn = (retry) => { st.gap = 1.5; const o = live.ents[step.protect]; if (o && st.hp != null) o.hp = st.hp; if (retry && o) setPose(V.add(o.p, { x: 0, y: 2, z: -8 }), V.sub(o.p, V.add(o.p, { x: 0, y: 2, z: -8 }))); }; },
        update(dt, st, step) {
          const o = live.ents[step.protect];
          if (o && o.hp <= 0) return 'fail:The mining relay was destroyed';
          if (o) run.mx.relayHp = Math.round(o.hp);
          if (!live.raiders.some(hostile)) {
            if (st.wave >= step.waves.length) return 'done';
            st.gap -= dt;
            if (st.gap <= 0) {
              if (st.wave > 0) { st.hp = o ? o.hp : null; saveCheckpoint(); }
              if (st.wave === 1) say(step.wave2);
              const n = step.waves[st.wave];
              for (let i = 0; i < n; i++) spawnRaider(o ? o.p : shipSys(), 'attack', { target: i % 2 === 0 && o ? step.protect : 'player', distM: 2600 + i * 250 });
              st.wave++; st.gap = 4;
            }
          }
        },
        text(st, step) { const o = live.ents[step.protect]; return [step.text, `Wave ${Math.max(1, st.wave)} of ${step.waves.length}   //   hostiles ${live.raiders.filter(hostile).length}` + (o ? `   //   relay ${Math.max(0, Math.round(o.hp))}%` : '')]; },
        marks(st, step) { const o = live.ents[step.protect]; return o ? [{ p: o.p, label: o.def.name, color: '#86efac', faint: true }] : []; },
        save(st, step) { const o = live.ents[step.protect]; return { wave: Math.max(0, st.wave - (live.raiders.some(hostile) ? 1 : 0)), hp: o ? o.hp : st.hp }; },
        restore(st, step, d) { if (!d) return; st.wave = Math.max(0, Math.min(step.waves.length, d.wave | 0)); st.hp = clampN(d.hp, 1, 100, 100); }
      },
      stealth: {
        start(st, step) {
          st.prog = {}; for (const k of step.targets) st.prog[k] = 0; st.seen = 0; st.cur = null; st.fired = false;
          st.respawn = (retry) => {
            const c = live.ents[step.center]; if (!c) return;
            for (const r of [...live.raiders]) removeRaider(r);
            const R = step.patrols.radiusM * U;
            for (let i = 0; i < step.patrols.count; i++) spawnRaider(c.p, 'patrol', { center: c.p, orbitA: i * Math.PI * 2 / step.patrols.count, orbitR: R, orbitY: (i - 1) * 150 * U, orbitSpeed: 0.05 + i * 0.008, distM: step.patrols.radiusM });
            if (retry) { const from = V.add(c.p, { x: 0, y: 6, z: -(step.patrols.radiusM + step.patrols.detectM + 900) * U }); setPose(from, V.sub(c.p, from)); }
            st.seen = 0;
          };
          if (live.group) st.respawn(false);
        },
        update(dt, st, step) {
          const me = shipSys();
          let near = false;
          updateHint(st, step, dt);
          for (const r of live.raiders) if (r.mode === 'patrol' && V.dist(me, r.p) * M_PER_U < step.patrols.detectM) near = true;
          if (st.fired || live.raiders.some((r) => r.mode === 'attack')) return 'fail:You opened fire. The outpost is on alert';
          st.seen = near ? st.seen + dt : Math.max(0, st.seen - dt * 0.4);
          run.mx.maxSeen = Math.max(run.mx.maxSeen || 0, st.seen / 2.5);
          if (st.seen > 2.5) { st.tries++; return 'fail:Spotted by an outpost patrol'; }
          const r = scanUpdate(dt, st, step);
          if (r === 'done') camp.setChoice('m7', run.mx.maxSeen <= 0.5 ? 'ghost' : 'seen');
          return r;
        },
        text(st, step) { const n = step.targets.filter((k) => st.prog[k] >= 1).length; return [step.text, `Scanned ${n} of ${step.targets.length}   //   detection ${Math.round(st.seen / 2.5 * 100)}%` + (st.cur ? `\n${live.ents[st.cur].def.name} ${Math.round(st.prog[st.cur] * 100)}%` : ''), hintText(st, step.hints || [])]; },
        marks(st, step) { return step.targets.filter((k) => st.prog[k] < 1 && live.ents[k]).map((k) => ({ p: live.ents[k].p, label: 'SCAN // ' + live.ents[k].def.name, color: '#a5f3fc' })); },
        save(st) { return { prog: st.prog }; },
        restore(st, step, d) { if (d && isPlain(d.prog)) for (const k of step.targets) st.prog[k] = clampN(d.prog[k], 0, 1, 0); }
      },
      talk: {
        start(st) { st.t = 0; },
        update(dt, st) { st.t += dt; if (st.t > 1.5 && commsIdle()) return 'done'; },
        text() { return ['Incoming transmission', 'ENTER skips a line'] ; }
      },
      choice: {
        start(st, step) {
          st.picked = camp.data.finale; st.shown = false;
          if (st.picked) { run.choice = st.picked; say([['SHIP', `The choice is made: ${step.options.find((o) => o.id === st.picked).label.toLowerCase()}.`]]); }
        },
        update(dt, st, step) {
          if (st.picked) { run.choice = st.picked; return 'done'; }
          if (!st.shown && commsIdle()) { st.shown = true; openChoice(step, (id) => { st.picked = id; applyFinale(id); }); }
        },
        text(st, step) { return [step.text, st.picked ? '' : 'Your decision']; }
      },
      finale: {
        start() { setTimeout(() => showCrawl(true), 1800); },
        update(dt, st) { st.t += dt; if (st.t > 1) return 'done'; },
        text() { return ['', '']; }
      }
    };
    function scanUpdate(dt, st, step) {
      const me = shipSys(), f = fwd(), range = (step.rangeM || 1500) * U;
      st.cur = null;
      for (const k of [...step.targets, ...(step.extra || [])]) {
        const o = live.ents[k]; if (!o || st.prog[k] >= 1) continue;
        if (V.dist(me, o.p) < range && Logic.aligned(f, me, o.p, 9)) {
          st.cur = k; st.prog[k] = Math.min(1, st.prog[k] + dt / step.time);
          if (st.prog[k] >= 1) {
            say([o.def.scanned || ['SHIP', o.def.name + ' scanned.']]); S.audio.playBeep(1320, 0.08, 'sine', 0.03);
            if (k === 'pod4') { run.mx.pod4 = true; camp.setChoice('m4', 'pod'); }
            saveCheckpoint();
          }
          break;
        }
      }
      if (step.targets.every((k) => st.prog[k] >= 1)) return 'done';
    }

    // ---------------------------------------------------------- gate helpers (First Light)
    function gateAssist(st, step) { const cfg = step.gates[Math.min(st.g.k, step.gates.length - 1)]; setAssist(cfg.fa === false ? false : true); }
    function gateRespawn(st, step) {
      const pose = Logic.gateRespawn(step, live.rings, st.g.k, step.start);
      setPose(pose.p, pose.face, pose.velMS);
      gateAssist(st, step);
    }
    const heatPct = () => { const T = state.flight && state.flight.telemetry; return T ? Math.round(T.heat) : 0; };
    function gateHud(g, w, h, st, step) {
      const k = st.g.k, cfg = step.gates[k], ring = live.rings[k]; if (!cfg || !ring) return;
      const cx = w / 2, cy = h / 2, me = shipSys();
      g.lineWidth = 2;
      if (cfg.slot) { // roll guide: the slot's long axis (cyan) against your wings (white)
        const sr = ringScreenAngle(ring, w, h), wr = wingScreenAngle(), L = 70, a = st.hint >= 2 ? 1 : 0.45;
        g.globalAlpha = a; g.strokeStyle = '#22d3ee';
        g.beginPath(); g.moveTo(cx - Math.cos(sr) * L, cy - Math.sin(sr) * L); g.lineTo(cx + Math.cos(sr) * L, cy + Math.sin(sr) * L); g.stroke();
        g.strokeStyle = '#e2f3fb'; g.beginPath(); g.moveTo(cx - Math.cos(wr) * 50, cy - Math.sin(wr) * 50); g.lineTo(cx + Math.cos(wr) * 50, cy + Math.sin(wr) * 50); g.stroke();
        g.globalAlpha = 1;
      }
      if (cfg.withinS) { // heat gauge (the drive heats while boosting)
        const heat = Math.min(1, heatPct() / 100), flash = st.hint >= 2 && (performance.now() % 600) < 300;
        g.fillStyle = 'rgba(6,14,26,.7)'; g.fillRect(cx - 80, h - 170, 160, 8);
        g.fillStyle = heat > 0.8 ? '#fb7185' : flash ? '#fde68a' : '#fbbf24'; g.fillRect(cx - 80, h - 170, 160 * heat, 8);
        g.font = '600 10px Consolas, monospace'; g.fillText('DRIVE HEAT', cx - 30, h - 176);
      }
      if (cfg.maxLateralMS) { // where the ship is really going (velocity marker) and the opposite point to burn toward
        const v = V.of(state.shipVel); if (V.len(v) > 0.05) {
          const pro = project(V.add(me, V.scale(V.norm(v), 30)), w, h), retro = project(V.sub(me, V.scale(V.norm(v), 30)), w, h);
          g.globalAlpha = st.hint >= 2 ? 1 : 0.55;
          if (!pro.behind) { g.strokeStyle = '#86efac'; g.beginPath(); g.arc(pro.x, pro.y, 9, 0, Math.PI * 2); g.moveTo(pro.x, pro.y - 9); g.lineTo(pro.x, pro.y - 16); g.stroke(); g.fillStyle = '#86efac'; g.font = '600 10px Consolas, monospace'; g.fillText('DRIFT', pro.x + 12, pro.y + 4); }
          if (st.hint >= 2 && !retro.behind) { g.strokeStyle = '#fbbf24'; g.beginPath(); g.arc(retro.x, retro.y, 9, 0, Math.PI * 2); g.moveTo(retro.x - 6, retro.y - 6); g.lineTo(retro.x + 6, retro.y + 6); g.moveTo(retro.x + 6, retro.y - 6); g.lineTo(retro.x - 6, retro.y + 6); g.stroke(); g.fillStyle = '#fbbf24'; g.fillText('BURN', retro.x + 12, retro.y + 4); }
          g.globalAlpha = 1;
        }
      }
      if (cfg.maxSpeedMS && st.hint >= 2) {
        const sp = shipSpeedMS(), lim = Logic.gateTolerance(cfg, st.g.tries[k]).maxSpeedMS;
        g.font = '700 14px Consolas, monospace'; g.fillStyle = sp > lim ? '#fb7185' : '#86efac';
        g.fillText(`${Math.round(sp)} / ${Math.round(lim)} m/s`, cx - 46, cy + 64);
      }
      if (st.hint >= 3) pathAid(g, w, h, [me, V.sub(ring.c, V.scale(ring.n, 150 * U)), ring.c, V.add(ring.c, V.scale(ring.n, 100 * U))], true);
    }
    function ringScreenAngle(ring, w, h) { const a = project(ring.c, w, h), b = project(V.add(ring.c, V.scale(ring.u, ring.r)), w, h); return Math.atan2(b.y - a.y, b.x - a.x); }
    function wingScreenAngle() { const me = shipSys(), r = rightV(), w = 1000, h = 1000, a = project(V.add(me, V.scale(fwd(), 5)), w, h), b = project(V.add(V.add(me, V.scale(fwd(), 5)), r), w, h); return Math.atan2(b.y - a.y, b.x - a.x); }
    /** A dotted route through points (sys units); with ghost, a chevron flies along it every 2.5 s. */
    function pathAid(g, w, h, pts, ghost) {
      const sp = pts.map((p) => project(p, w, h));
      g.strokeStyle = 'rgba(253,230,138,.7)'; g.lineWidth = 1.5; g.setLineDash([5, 7]); g.beginPath();
      let moved = false;
      for (const s of sp) { if (s.behind) { moved = false; continue; } if (!moved) { g.moveTo(s.x, s.y); moved = true; } else g.lineTo(s.x, s.y); }
      g.stroke(); g.setLineDash([]);
      if (!ghost) return;
      const u = (performance.now() % 2500) / 2500, at = Logic.alongPath(pts.map((p) => [p.x, p.y, p.z]), u), s = project(at.p, w, h);
      if (s.behind) return;
      g.fillStyle = 'rgba(253,230,138,.85)'; g.beginPath(); g.moveTo(s.x, s.y - 8); g.lineTo(s.x + 7, s.y + 6); g.lineTo(s.x, s.y + 2); g.lineTo(s.x - 7, s.y + 6); g.closePath(); g.fill();
      g.font = '600 9px Consolas, monospace'; g.fillText('GHOST', s.x + 10, s.y);
    }

    // ---------------------------------------------------------- landing helpers (The Nerath Run)
    function abortAutopilot() {
      if (typeof S.abortAutopilot === 'function') return S.abortAutopilot();
      const b = document.getElementById('np-abort'); // the navigation panel's own ABORT control
      if (b && S.nav2.s !== 'LANDED') b.click();
    }
    function baseMark(st) {
      const c = S.thalassa(); if (!c || (S.ap && S.ap.on) || st.bi < 0) return [];
      const pad = S.padForBase(st.bi); if (!pad) return [];
      return [{ p: V.scale(pad.pos, U), label: `${pad.id} ${S.BASES[st.bi].name}`, color: '#fbbf24' }];
    }
    /** Retry a landing three kilometres out on the approach, level, moving with the spinning surface. */
    function landRespawn(st) {
      const pad = st.bi >= 0 && S.padForBase(st.bi); if (!pad) return;
      const p = V.add(V.add(pad.pos, V.scale(pad.normal, 900)), V.scale(pad.heading, -2600));
      const w = toWorld(V.scale(p, U));
      state.shipPos.set(w.x, w.y, w.z);
      state.shipVel.set(pad.velocity.x * U, pad.velocity.y * U, pad.velocity.z * U);
      state.throttle = 0; if (state.angVel) state.angVel.set(0, 0, 0);
      state.shipQuat.set(pad.q.x, pad.q.y, pad.q.z, pad.q.w);
      if (typeof S.setGear === 'function') S.setGear(true);
    }

    // ---------------------------------------------------------- finale and free flight
    function applyFinale(id) {
      const out = Logic.finaleOutcome(id, camp.data.choices), c = career();
      if (camp.setFinale(id)) {
        if (c && typeof c.claim === 'function') c.claim(`finale:${id}`, { credits: 0, xp: 0, rep: out.rep }, id === 'charts' ? 'Charts to Kestrel' : 'Truce with the Reach');
        if (c && typeof c.setFinale === 'function') c.setFinale(id);
      }
      run.choice = id; run.mx.finale = id;
      say(out.lines);
      saveCheckpoint();
    }
    function unlockFreeFlight() {
      const first = !camp.data.free;
      camp.setFree();
      try { root.dispatchEvent(new CustomEvent('stellaris:campaign', { detail: { type: 'complete', finale: camp.data.finale, choices: Object.assign({}, camp.data.choices) } })); } catch (e) { /* no CustomEvent */ }
      if (first) {
        setTimeout(() => { banner('THE CORRIDOR IS OPEN', 'FREE FLIGHT // EVERY SYSTEM // ANY MISSION REPLAYS', '#7dd3fc', 7); say([['VARN', 'No more jobs from me today, pilot. The corridor is yours: contract boards at every station, and the dark between them.']]); }, 54000);
      }
    }

    // ------------------------------------------------------------- per-frame mission update
    function updateMission(dt) {
      if (!run.m || !run.st || run.failed) return;
      const st = run.st, step = st.step;
      run.elapsed += dt;
      // wrong system: point the player at the jump (combat-type steps fail instead)
      if (st.sys && st.sys !== state.currentSystemId) {
        if (['escort', 'fight', 'stealth', 'rings', 'gates'].includes(step.do) && st.started) return failMission('You left the area');
        if (state.hsStage === 0 && state.targetSystemId !== st.sys && !(st.lock > 0)) { S.setTarget(st.sys); st.lock = 2; }
        st.lock = (st.lock || 0) - dt;
        return;
      }
      if (!live.group || live.group !== S.system) return;
      st.started = true;
      if (state.mode === 'flight' || state.mode === 'hyperspace') {
        const r = HANDLERS[step.do].update(dt, st, step);
        if (r === 'done') nextStep();
        else if (r && r.startsWith('fail:')) failMission(r.slice(5));
      }
      if (run.m && !run.failed && S.hull <= 10 && run.st && run.st.combat) failMission('Hull critical');
    }

    function objective() {
      if (!run.m || !run.st) return null;
      const st = run.st, step = st.step;
      if (run.failed) return ['Mission failed: ' + run.failed.reason, 'ENTER: retry from checkpoint'];
      if (st.sys && st.sys !== state.currentSystemId) return [`Travel to ${SYS(st.sys).name}`, state.hsStage > 0 ? 'Hyperspace transit in progress' : 'Destination locked   //   press H to jump'];
      return HANDLERS[step.do].text(st, step);
    }
    function updateTracker() {
      const o = objective();
      const show = !!(run.m && o && o[0] && (flying() || state.mode === 'galaxy'));
      trackEl.style.display = show ? 'block' : 'none';
      if (!show) return;
      const replay = progress.isDone(run.m.id), mastery = replay ? (run.m.mastery || []).filter((x) => !camp.hasMastery(`mastery:${run.m.id}:${x.id}`)) : [];
      const html = `<div class="k">MISSION ${MISSIONS.indexOf(run.m) + 1} // ${esc(run.m.kind)}</div><div class="t">${esc(run.m.title)}</div><div class="o"><div>${esc(o[0])}</div>${o[1] ? `<div class="s">${esc(o[1])}</div>` : ''}${o[2] ? `<div class="h">${esc(o[2])}</div>` : ''}${mastery.length ? `<div class="x">MASTERY: ${mastery.map((x) => esc(x.text)).join('  //  ')}</div>` : ''}<div class="x">U twice: back to checkpoint</div></div>`;
      if (trackEl._h !== html) { trackEl.innerHTML = html; trackEl._h = html; }
    }

    // ------------------------------------------------------------- offers, briefing, failure, choice, log, crawl
    function updateOffers(dt) {
      // the Azure Approach is its own flight: no job offers or prologue while it runs
      if (run.m || !flying() || state.hsStage !== 0 || anyModal() || (S.journey && S.journey.active)) return;
      if (!progress.data.seenCrawl) { showCrawl(false); return; }
      run.offerT -= dt;
      if (run.offerT > 0) return;
      const cp = camp.data.cp, cm = cp && MISSIONS.find((x) => x.id === cp.m);
      if (cm && Logic.unlocked(MISSIONS, progress.isDone, cm.id)) {
        if (run.offered === 'cp:' + cm.id) return;
        run.offered = 'cp:' + cm.id;
        say([[cm.giver, `${titleCase(cm.title)} is still open, pilot. Press ENTER to pick it up from your checkpoint.`]]);
        return;
      }
      const m = Logic.nextMission(MISSIONS, progress.isDone);
      if (!m || run.offered === m.id) return;
      run.offered = m.id;
      say([[m.giver, `Pilot, I have a job for you: ${titleCase(m.title)}. Press ENTER for the briefing.`]]);
    }
    const titleCase = (t) => t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    const anyModal = () => briefEl.classList.contains('open') || logEl.classList.contains('open') || choiceEl.classList.contains('open') || crawlEl.style.display === 'block';
    function closeModals() { briefEl.classList.remove('open'); logEl.classList.remove('open'); }
    let briefFor = null, briefMode = 'brief';
    function failLine(m) { return m.fails && m.fails.length ? `Fails if: ${m.fails.join('; ')}.` : 'Nothing on this one can fail.'; }
    function masteryHtml(m) {
      if (!progress.isDone(m.id) || !(m.mastery || []).length) return '';
      return `<p class="dim">MASTERY ${m.mastery.map((x) => `${camp.hasMastery(`mastery:${m.id}:${x.id}`) ? '&#10003;' : '&#9675;'} ${esc(x.text)}${x.bonus ? ' (+' + x.bonus + ')' : ''}`).join(' &middot; ')}</p>`;
    }
    function openBrief(m) {
      if (!m) return;
      briefFor = m; briefMode = 'brief';
      const c = CAST[m.giver], idx = MISSIONS.indexOf(m) + 1, done = progress.isDone(m.id);
      const cp = camp.data.cp && camp.data.cp.m === m.id ? camp.data.cp : null;
      briefEl.querySelector('.ms-box').innerHTML = `
        <div class="k">MISSION ${idx} // ${esc(m.kind)}${cp ? ' // CHECKPOINT SAVED' : ''}</div>
        <h2>${esc(m.title)}</h2>
        <div class="who">${esc(c.name)} &middot; ${esc(c.role)} &middot; ${esc(SYS(m.sys).name)}</div>
        ${m.brief.map((p) => `<p>${esc(p)}</p>`).join('')}
        <p class="dim">${esc(failLine(m))} ${esc(m.recovery || '')}</p>
        ${masteryHtml(m)}
        <p style="color:#fbbf24">REWARD ${m.reward} CR${done ? ' (already earned: replays pay mastery only)' : ''}</p>
        <div class="row"><button id="ms-later">LATER [ESC]</button>${cp ? '<button id="ms-restart">START OVER</button>' : ''}<button class="p" id="ms-accept">${cp ? 'RESUME' : 'ACCEPT'} [ENTER]</button></div>`;
      briefEl.querySelector('#ms-later').onclick = () => closeModals();
      briefEl.querySelector('#ms-accept').onclick = () => acceptBrief();
      const rs = briefEl.querySelector('#ms-restart'); if (rs) rs.onclick = () => { camp.clearCheckpoint(); briefFor = null; startMission(m); };
      logEl.classList.remove('open');
      briefEl.classList.add('open');
    }
    function acceptBrief() {
      if (briefMode === 'fail') return retryCheckpoint();
      if (!briefFor) return;
      const m = briefFor; briefFor = null;
      const cp = camp.data.cp && camp.data.cp.m === m.id ? camp.data.cp : null;
      startMission(m, cp);
    }
    function openFail() {
      const m = run.m; if (!m || !run.failed) return;
      briefMode = 'fail'; briefFor = m;
      briefEl.querySelector('.ms-box').innerHTML = `
        <div class="k">MISSION FAILED // ${esc(run.failed.reason)}</div>
        <h2>${esc(m.title)}</h2>
        <p>${esc(m.recovery || 'Retry from the last checkpoint.')}</p>
        <div class="row"><button id="ms-later">LATER [ESC]</button><button id="ms-restart">RESTART MISSION</button><button class="p" id="ms-accept">RETRY FROM CHECKPOINT [ENTER]</button></div>`;
      briefEl.querySelector('#ms-later').onclick = () => { closeModals(); briefMode = 'brief'; endMission(true); run.offerT = 30; };
      briefEl.querySelector('#ms-accept').onclick = () => retryCheckpoint();
      briefEl.querySelector('#ms-restart').onclick = () => { camp.clearCheckpoint(); const mm = run.m; endMission(); startMission(mm); };
      briefEl.classList.add('open');
    }
    let choiceCb = null;
    function openChoice(step, cb) {
      choiceCb = cb;
      choiceEl.querySelector('.ms-box').innerHTML = `
        <div class="k">THE LONG QUIET // DECISION</div><h2>WHAT THE QUIET MEANS</h2>
        <p>The charts show every Reach hideout, and who the Reach really are. Whatever you choose stays chosen.</p>
        ${step.options.map((o, i) => `<button class="ms-opt${i === 0 ? ' p' : ''}" data-o="${esc(o.id)}">[${i + 1}] ${esc(o.label.toUpperCase())}<small>${esc(o.detail)}</small></button>`).join('')}`;
      choiceEl.querySelectorAll('button[data-o]').forEach((b) => { b.onclick = () => pickChoice(b.dataset.o); });
      choiceEl.classList.add('open');
    }
    function pickChoice(id) { if (!choiceCb) return; const cb = choiceCb; choiceCb = null; choiceEl.classList.remove('open'); cb(id); }
    function openLog() {
      const d = progress.data, c = career(), credits = c ? c.state.credits : d.credits;
      const rows = MISSIONS.map((m, i) => {
        const done = progress.isDone(m.id), open = Logic.unlocked(MISSIONS, progress.isDone, m.id), active = run.m === m;
        const mk = (m.mastery || []).length, mg = (m.mastery || []).filter((x) => camp.hasMastery(`mastery:${m.id}:${x.id}`)).length;
        const cp = camp.data.cp && camp.data.cp.m === m.id && !active;
        return `<div class="ms-item${open ? '' : ' lock'}"><span class="n">${done ? '&#10003;' : i + 1}</span><div><b>${esc(m.title)}</b><small>${esc(m.kind)} &middot; ${esc(SYS(m.sys).name)} &middot; ${m.reward} CR${done && mk ? ` &middot; mastery ${mg}/${mk}` : ''}${cp ? ' &middot; checkpoint saved' : ''}</small>${done && m.outro ? `<small>${esc(CAST[m.outro[0]].name)}: "${esc(m.outro[1])}"</small>` : ''}</div>
          <button data-m="${m.id}" ${open ? '' : 'disabled'}>${active ? 'ACTIVE' : cp ? 'RESUME' : done ? 'REPLAY' : open ? 'BRIEFING' : 'LOCKED'}</button></div>`;
      }).join('');
      const fin = camp.data.finale ? ` &middot; ${camp.data.finale === 'charts' ? 'charts given to Kestrel' : 'truce with the Reach'}` : '';
      logEl.querySelector('.ms-box').innerHTML = `
        <div class="k">MISSION LOG // ${esc(Logic.rankName(c, credits))}${camp.data.free ? ' // FREE FLIGHT' : ''}</div>
        <h2>THE QUIET ROUTE</h2>
        <div class="who">${Number(credits).toLocaleString()} CR &middot; ${d.done.length} of ${MISSIONS.length} missions complete${fin}</div>
        <div class="ms-list">${rows}</div>
        <div class="row">${run.m ? '<button id="ms-cp">BACK TO CHECKPOINT</button><button id="ms-abandon">ABANDON MISSION</button>' : ''}<button id="ms-prologue">PROLOGUE</button><button class="p" id="ms-close">CLOSE [M]</button></div>`;
      logEl.querySelectorAll('button[data-m]').forEach((b) => { b.onclick = () => { const m = MISSIONS.find((x) => x.id === b.dataset.m); if (run.m !== m) openBrief(m); }; });
      logEl.querySelector('#ms-close').onclick = () => logEl.classList.remove('open');
      logEl.querySelector('#ms-prologue').onclick = () => { logEl.classList.remove('open'); showCrawl(false); };
      const ab = logEl.querySelector('#ms-abandon'); if (ab) ab.onclick = () => { endMission(); comms.q.length = 0; logEl.classList.remove('open'); run.offerT = 30; };
      const cpb = logEl.querySelector('#ms-cp'); if (cpb) cpb.onclick = () => { logEl.classList.remove('open'); retryCheckpoint(); };
      briefEl.classList.remove('open');
      logEl.classList.add('open');
    }
    function showCrawl(ending) {
      const body = ending ? Logic.finaleOutcome(camp.data.finale || 'charts', camp.data.choices).epilogue.concat(['THE END']) : CRAWL.body;
      crawlEl.innerHTML = `<div class="stage"><div class="txt"><h1>${ending ? 'EPILOGUE' : esc(CRAWL.kicker)}</h1><h3>${ending ? 'THE GOOD KIND OF QUIET' : esc(CRAWL.title)}</h3>${body.map((p) => `<p>${esc(p)}</p>`).join('')}</div></div><div class="skip">PRESS ENTER OR CLICK TO CONTINUE</div>`;
      crawlEl.style.display = 'block';
      crawlEl.onclick = closeCrawl;
      clearTimeout(showCrawl.t);
      showCrawl.t = setTimeout(closeCrawl, 52000);
    }
    function closeCrawl() {
      if (crawlEl.style.display !== 'block') return;
      crawlEl.style.display = 'none';
      if (!progress.data.seenCrawl) { progress.seeCrawl(); run.offerT = 1.5; }
    }

    // ------------------------------------------------------------- input (capture phase, before the simulator's own keys)
    let lastU = -1e9;
    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      // Space fires (or does nothing) in flight: never let it press whichever button was clicked last.
      if (e.code === 'Space' && flying() && document.activeElement && document.activeElement !== document.body) { document.activeElement.blur(); e.preventDefault(); }
      if (crawlEl.style.display === 'block') { if (e.code === 'Enter' || e.code === 'Escape' || e.code === 'Space') { stop(); closeCrawl(); } return; }
      if (choiceEl.classList.contains('open')) {
        const step = run.st && run.st.step, opts = step && step.options || [];
        const n = e.code === 'Digit1' ? 0 : e.code === 'Digit2' ? 1 : -1;
        if (n >= 0 && opts[n]) { stop(); pickChoice(opts[n].id); } else if (e.code === 'Enter' || e.code === 'Escape') stop();
        return;
      }
      if (briefEl.classList.contains('open')) {
        if (e.code === 'Enter') { stop(); acceptBrief(); }
        else if (e.code === 'Escape') { stop(); if (briefMode === 'fail') briefEl.querySelector('#ms-later').click(); else closeModals(); }
        return;
      }
      if (logEl.classList.contains('open')) { if (e.code === 'Escape' || e.code === 'KeyM') { stop(); closeModals(); } return; }
      if (e.code === 'KeyM' && !e.repeat) { stop(); openLog(); return; }
      if (e.code === 'Enter') {
        if (run.m) { if (run.failed) { stop(); retryCheckpoint(); } else if (skipComms()) stop(); return; }
        const cp = camp.data.cp, m = (cp && MISSIONS.find((x) => x.id === cp.m && Logic.unlocked(MISSIONS, progress.isDone, x.id))) || Logic.nextMission(MISSIONS, progress.isDone);
        if (m) { stop(); openBrief(m); }
        return;
      }
      if (e.code === 'KeyU' && run.m && flying() && !e.repeat) { // twice within 1.5 s: back to the checkpoint
        const now = performance.now();
        if (now - lastU < 1500) { lastU = -1e9; retryCheckpoint(); } else { lastU = now; banner('CHECKPOINT?', 'PRESS U AGAIN', '#7dd3fc', 1.4); }
        return;
      }
      if (e.code === 'KeyT' && live.raiders.length) { targetIdx = (targetIdx + 1) % live.raiders.length; S.audio.playBeep(720, 0.04); }
    }, true);

    // ------------------------------------------------------------- HUD overlay (drawn on the simulator's HUD canvas)
    const vtmp = new THREE.Vector3();
    function project(p, w, h) { // p in system coords -> screen
      const q = toWorld(p);
      vtmp.set(q.x, q.y, q.z).applyMatrix4(S.camera.viewMatrix);
      const behind = vtmp.z > -0.002;
      vtmp.applyMatrix4(S.camera.projectionMatrix);
      let x = (vtmp.x * 0.5 + 0.5) * w, y = (-vtmp.y * 0.5 + 0.5) * h;
      if (behind) { x = w - x; y = h - y; }
      return { x, y, behind };
    }
    function drawMarker(g, w, h, m, me) {
      const s = project(m.p, w, h), pad = 46, d = V.dist(me, m.p), sz = m.big ? 15 : 9;
      const on = !s.behind && s.x > pad && s.x < w - pad && s.y > pad && s.y < h - pad;
      g.strokeStyle = m.color; g.fillStyle = m.color; g.globalAlpha = m.faint ? 0.55 : 0.95; g.lineWidth = m.big ? 2.4 : 1.6;
      if (on) {
        g.beginPath(); g.moveTo(s.x, s.y - sz); g.lineTo(s.x + sz, s.y); g.lineTo(s.x, s.y + sz); g.lineTo(s.x - sz, s.y); g.closePath(); g.stroke();
        g.font = '600 10px Consolas, monospace'; g.fillText(m.label, s.x + 14, s.y - 3); g.fillStyle = '#e2f3fb'; g.fillText(distU(d), s.x + 14, s.y + 10);
      } else { // edge arrow toward an off-screen objective
        const cx = w / 2, cy = h / 2; let dx = s.x - cx, dy = s.y - cy; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        const k = Math.min((w / 2 - pad) / Math.abs(dx || 1e-6), (h / 2 - pad) / Math.abs(dy || 1e-6)), ax = cx + dx * k, ay = cy + dy * k, a = Math.atan2(dy, dx), A = m.big ? 1.6 : 1;
        g.beginPath(); g.moveTo(ax + Math.cos(a) * 12 * A, ay + Math.sin(a) * 12 * A); g.lineTo(ax + Math.cos(a + 2.5) * 9 * A, ay + Math.sin(a + 2.5) * 9 * A); g.lineTo(ax + Math.cos(a - 2.5) * 9 * A, ay + Math.sin(a - 2.5) * 9 * A); g.closePath(); g.fill();
        g.font = '600 10px Consolas, monospace'; g.fillText(m.label + '  ' + distU(d), ax - Math.cos(a) * 20 - (dx > 0 ? 110 : 0), ay - Math.sin(a) * 20 + 4);
      }
      g.globalAlpha = 1;
    }
    S.hooks.hud.push((g, w, h) => {
      if (!run.m || !run.st || state.hsStage !== 0) return;
      const me = shipSys(), st = run.st, step = st.step, H = HANDLERS[step.do];
      if (!(st.sys && st.sys !== state.currentSystemId)) {
        if (H.marks) for (const m of H.marks(st, step)) drawMarker(g, w, h, m, me);
        if (H.hud && !run.failed) H.hud(g, w, h, st, step);
      }
      // raiders: red brackets; selected target gets a lead pip; a disabled raider is grey
      const t = currentTarget();
      for (const r of live.raiders) {
        const s = project(r.p, w, h); if (s.behind) continue;
        const patrol = r.mode === 'patrol', off = r.mode === 'disabled';
        g.strokeStyle = off ? 'rgba(148,163,184,.7)' : patrol ? 'rgba(251,113,133,.6)' : r === t ? '#fb7185' : 'rgba(251,113,133,.75)'; g.lineWidth = r === t ? 1.8 : 1.2;
        const b = r === t ? 16 : 12;
        g.beginPath(); g.moveTo(s.x - b, s.y - b + 5); g.lineTo(s.x - b, s.y - b); g.lineTo(s.x - b + 5, s.y - b); g.moveTo(s.x + b - 5, s.y - b); g.lineTo(s.x + b, s.y - b); g.lineTo(s.x + b, s.y - b + 5);
        g.moveTo(s.x - b, s.y + b - 5); g.lineTo(s.x - b, s.y + b); g.lineTo(s.x - b + 5, s.y + b); g.moveTo(s.x + b - 5, s.y + b); g.lineTo(s.x + b, s.y + b); g.lineTo(s.x + b, s.y + b - 5); g.stroke();
        if (patrol && step.patrols) { // sensor reach, drawn as the ring the player must stay out of
          const rim = project(V.add(r.p, { x: step.patrols.detectM * U, y: 0, z: 0 }), w, h), rad = Math.min(400, Math.hypot(rim.x - s.x, rim.y - s.y));
          g.strokeStyle = 'rgba(251,113,133,.25)'; g.beginPath(); g.arc(s.x, s.y, rad, 0, Math.PI * 2); g.stroke();
        } else {
          g.fillStyle = off ? '#94a3b8' : '#fb7185'; g.fillRect(s.x - b, s.y + b + 3, 2 * b * Math.max(0, r.hp / 5), 2);
        }
        if (r === t && !patrol) {
          if (!off) { const lead = project(Logic.leadPoint(me, state.shipVel, r.p, r.v, BOLT_SPEED), w, h); if (!lead.behind) { g.strokeStyle = '#fbbf24'; g.lineWidth = 1.3; g.beginPath(); g.arc(lead.x, lead.y, 5, 0, Math.PI * 2); g.stroke(); } }
          g.fillStyle = off ? '#94a3b8' : '#fb7185'; g.font = '600 10px Consolas, monospace'; g.fillText((off ? 'DISABLED ' : 'RAIDER ') + distU(V.dist(me, r.p)), s.x + b + 6, s.y - b + 8);
        }
      }
      // scan progress arc around the reticle
      if (st.cur && st.prog) {
        const cx = w / 2, cy = h / 2;
        g.strokeStyle = '#a5f3fc'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, 26, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * st.prog[st.cur]); g.stroke();
        g.fillStyle = '#a5f3fc'; g.font = '600 10px Consolas, monospace'; g.fillText('SCANNING', cx - 24, cy + 44);
      }
      if (step.do === 'stealth' && st.seen > 0.05) {
        const cx = w / 2, k = Math.min(1, st.seen / 2.5);
        g.fillStyle = 'rgba(6,14,26,.7)'; g.fillRect(cx - 80, 128, 160, 8);
        g.fillStyle = k > 0.6 ? '#fb7185' : '#fbbf24'; g.fillRect(cx - 80, 128, 160 * k, 8);
        g.font = '600 10px Consolas, monospace'; g.fillText('DETECTION', cx - 28, 122);
      }
      g.lineWidth = 1;
    });

    // ------------------------------------------------------------- per-frame update
    // New pilots land in a busy hangar, so until First Light is done the main button says where the game starts.
    let guideNew = null;
    function updateHangarGuide() {
      const isNew = !progress.isDone('m1') && !run.m;
      if (isNew === guideNew) return;
      guideNew = isNew;
      const btn = document.getElementById('btn-launch-flight'), jump = document.getElementById('btn-launch-hyperspace');
      if (!btn) return;
      btn.innerHTML = isNew ? 'START THE STORY<small class="ms-sub">First mission: learn to fly in five minutes</small>' : 'LAUNCH INTO ORBIT';
      if (jump) jump.style.display = isNew ? 'none' : '';
    }

    S.hooks.update.push((dt) => {
      syncWorld(false);
      updateHangarGuide();
      document.documentElement.classList.toggle('ms-training', !!(run.m && run.m.id === 'm1') || !!(S.journey && S.journey.active));
      if (!live.group) return;
      const paused = !flying();
      updateComms(paused && state.mode !== 'galaxy' ? 0 : dt);
      if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) bannerEl.style.opacity = '0'; }
      if (!paused) {
        updateMission(dt);
        updateOffers(dt);
        updateRaiders(dt);
        updateBolts(dt);
        updateGuns(dt);
      }
      for (const o of Object.values(live.ents)) {
        if (o.mesh.userData.spin) o.mesh.userData.spin.rotation.z += dt * 0.08;
        if (o.mesh.userData.blink) o.mesh.userData.blink.visible = (performance.now() % 1400) < 700;
        if (o.def.faint) o.mesh.visible = !!(run.st && run.st.step.do === 'scan');
        placeMesh(o);
      }
      updateTracker();
    });

    // Handle for the career UI, tests and debugging. start() and skipStep() work from the console as cheats.
    S.missions = {
      Logic, progress, campaign: camp, run, live, HANDLERS,
      start: (id) => startMission(MISSIONS.find((m) => m.id === id)),
      skipStep: () => { if (run.m) nextStep(); },
      abandon: () => endMission(),
      retry: () => retryCheckpoint(),
      openLog, openBrief: (id) => openBrief(MISSIONS.find((m) => m.id === id)),
      closeCrawl, showCrawl, dockPoint,
      get freeFlight() { return camp.data.free; },
      get finale() { return camp.data.finale; }
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
