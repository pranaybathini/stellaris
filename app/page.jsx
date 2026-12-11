// The game's page. The markup is static; the game itself is plain DOM and three.js code
// in src/, which GameBoot starts in the browser once React has hydrated this page.
import GameBoot from './GameBoot';

export default function Page() {
  return (
    <>
      <canvas id="gl"></canvas>
      <div id="vignette"></div>
      <div id="flash"></div>
      <div id="damage-flash"></div>

      {/* ============ COMBAT HUD ============ */}
      <div id="hud" className="hidden">
        <div className="hud-top-left">
          <div className="hud-sector" id="hud-sector">SOLARIS PRIME</div>
          <div className="hud-wave"><span id="hud-wave">WAVE 1/3</span><span className="dot">//</span><span id="hud-hostiles">0 HOSTILES</span></div>
        </div>
        <div className="hud-top-right">
          <div className="hud-score" id="hud-score">0</div>
          <div className="hud-combo" id="hud-combo"></div>
          <div id="killfeed"></div>
        </div>

        <div id="markers"></div>
        <div id="target-box" className="hidden">
          <div className="tb-corners"></div>
          <svg className="tb-lock" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" pathLength="100" id="tb-lock-arc"/></svg>
          <div className="tb-info"><span id="tb-name">RAIDER</span> <span id="tb-dist">0m</span>
            <div className="tb-bars"><div className="tb-shield"><i id="tb-shield"></i></div><div className="tb-hull"><i id="tb-hull"></i></div></div>
          </div>
        </div>
        <div id="lead-pip" className="hidden"></div>
        <div id="converge"></div>
        <div id="crosshair"><i></i><i></i><i></i><i></i></div>
        <div id="aim-cursor"></div>

        <div id="warnings">
          <div id="warn-missile" className="warn hidden">MISSILE INBOUND</div>
          <div id="warn-bounds" className="warn hidden">LEAVING COMBAT ZONE</div>
          <div id="warn-heat" className="warn hidden">GUNS OVERHEATED</div>
          <div id="warn-hull" className="warn hidden">HULL CRITICAL</div>
        </div>
        <div id="hud-banner" className="hidden"><div className="bn-title" id="bn-title"></div><div className="bn-sub" id="bn-sub"></div></div>
        <div id="click-hint" className="hidden">CLICK TO TAKE THE STICK</div>

        <div className="hud-bottom-left glass">
          <div className="gauge"><label>SHIELD</label><div className="bar shield"><i id="g-shield"></i></div><span id="v-shield">100</span></div>
          <div className="gauge"><label>HULL</label><div className="bar hull"><i id="g-hull"></i></div><span id="v-hull">100</span></div>
          <div className="gauge"><label>BOOST</label><div className="bar boost"><i id="g-boost"></i></div><span id="v-boost">100</span></div>
        </div>
        <canvas id="radar" width="200" height="200"></canvas>
        <div className="hud-bottom-right glass">
          <div className="speed"><span id="v-speed">000</span><small>M/S</small></div>
          <div className="gauge"><label>THROTTLE</label><div className="bar thr"><i id="g-thr"></i></div></div>
          <div className="gauge"><label>GUN HEAT</label><div className="bar heat"><i id="g-heat"></i></div></div>
          <div className="gauge"><label>MISSILES</label><div id="missile-pips"></div></div>
          <div className="lock-state" id="lock-state">NO TARGET</div>
        </div>
        <div id="perf" className="hidden"></div>
      </div>

      {/* ============ TOUCH CONTROLS ============ */}
      <div id="touch" className="hidden">
        <div id="stick"><div id="nub"></div></div>
        <div className="touch-buttons">
          <button id="t-fire" className="t-btn big">FIRE</button>
          <button id="t-missile" className="t-btn">MSL</button>
          <button id="t-boost" className="t-btn">BOOST</button>
          <button id="t-target" className="t-btn">TGT</button>
          <button id="t-pause" className="t-btn">II</button>
        </div>
      </div>

      {/* ============ HYPERSPACE BANNER ============ */}
      <div id="hyper-banner" className="hidden">
        <div className="hs-title" id="hs-title">STAGE 1 // DESTINATION LOCK</div>
        <div className="hs-sub" id="hs-sub"></div>
        <div className="hs-track"><i id="hs-bar"></i></div>
        <div className="hs-foot"><span id="hs-dest"></span><span className="hs-keys"><b id="hs-abort">ESC</b> ABORT {"\u00a0"} <b id="hs-skip">ENTER</b> SKIP</span></div>
      </div>

      {/* ============ SCREENS ============ */}
      <div id="screens">
        <section id="scr-title" className="screen">
          <div className="title-wrap">
            <div className="logo">STELLARIS</div>
            <div className="tagline">BUILD YOUR FIGHTER. JUMP. FIGHT ACROSS EIGHT STAR SYSTEMS.</div>
            <div className="menu">
              <button className="cta" id="btn-play">LAUNCH CAMPAIGN</button>
              <button className="btn" id="btn-hangar">HANGAR</button>
              <button className="btn" id="btn-settings">SETTINGS</button>
              <button className="btn" id="btn-controls">CONTROLS</button>
            </div>
            <div className="title-progress" id="title-progress"></div>
          </div>
        </section>

        <section id="scr-hangar" className="screen">
          <div className="hangar-left glass">
            <div className="panel-head"><span>SHIP CLASS</span><span className="badge" id="h-mass">MASS</span></div>
            <div className="class-grid" id="h-classes"></div>
            <input id="h-name" maxLength="24" spellCheck="false" />
            <p className="lore" id="h-lore"></p>
            <div className="panel-head"><span>COMBAT PROFILE</span></div>
            <div id="h-ratings"></div>
            <div className="panel-head"><span>FLIGHT TELEMETRY</span></div>
            <div id="h-stats" className="stat-table"></div>
          </div>
          <div className="hangar-right glass">
            <div className="tabs" id="h-tabs">
              <button data-tab="hull" className="active">HULL</button><button data-tab="paint">PAINT</button><button data-tab="engines">ENGINES</button>
            </div>
            <div className="tab-body" id="h-tab-hull"></div>
            <div className="tab-body hidden" id="h-tab-paint"></div>
            <div className="tab-body hidden" id="h-tab-engines"></div>
          </div>
          <div className="hangar-bottom">
            <button className="btn" id="h-back">BACK</button>
            <button className="btn toggle on" id="h-spin">AUTO-SPIN</button>
            <button className="btn toggle on" id="h-lights">BAY LIGHTS</button>
            <button className="btn toggle" id="h-thrust">TEST THRUST</button>
            <button className="btn" id="h-random">RANDOM</button>
            <button className="btn" id="h-default">DEFAULT</button>
            <button className="cta" id="h-launch">TO GALAXY MAP</button>
          </div>
        </section>

        <section id="scr-map" className="screen">
          <canvas id="map-canvas"></canvas>
          <div className="map-head"><div className="logo small">GALAXY MAP</div><div className="map-sub" id="map-progress"></div></div>
          <div className="map-panel glass">
            <div className="panel-head"><span id="m-code">SYS-01</span><span className="badge" id="m-state">UNLOCKED</span></div>
            <div className="m-name" id="m-name"></div>
            <div className="m-star" id="m-star"></div>
            <p className="m-desc" id="m-desc"></p>
            <div className="stat-table" id="m-stats"></div>
            <div className="m-stars" id="m-stars"></div>
            <button className="cta" id="m-jump">ENGAGE HYPERDRIVE</button>
            <button className="btn" id="m-hangar">HANGAR</button>
            <button className="btn" id="m-back">MAIN MENU</button>
          </div>
        </section>

        <section id="scr-pause" className="screen dim">
          <div className="modal glass">
            <div className="logo small">PAUSED</div>
            <button className="cta" id="p-resume">RESUME</button>
            <button className="btn" id="p-restart">RESTART SECTOR</button>
            <button className="btn" id="p-settings">SETTINGS</button>
            <button className="btn" id="p-controls">CONTROLS</button>
            <button className="btn" id="p-map">ABANDON TO MAP</button>
          </div>
        </section>

        <section id="scr-debrief" className="screen dim">
          <div className="modal glass wide">
            <div className="logo small" id="d-title">SECTOR CLEARED</div>
            <div className="d-stars" id="d-stars"></div>
            <div className="stat-table" id="d-stats"></div>
            <div className="d-unlock" id="d-unlock"></div>
            <div className="row">
              <button className="btn" id="d-replay">REPLAY SECTOR</button>
              <button className="cta" id="d-map">GALAXY MAP</button>
            </div>
          </div>
        </section>

        <section id="scr-gameover" className="screen dim red">
          <div className="modal glass">
            <div className="logo small danger">SHIP DESTROYED</div>
            <div className="stat-table" id="go-stats"></div>
            <button className="cta" id="go-retry">RETRY SECTOR</button>
            <button className="btn" id="go-hangar">REFIT IN HANGAR</button>
            <button className="btn" id="go-map">GALAXY MAP</button>
          </div>
        </section>

        <section id="scr-settings" className="screen dim overlay">
          <div className="modal glass">
            <div className="logo small">SETTINGS</div>
            <div className="setting"><span>AUDIO</span><button className="btn toggle" id="s-audio">ON</button></div>
            <div className="setting"><span>GRAPHICS</span><div className="seg" id="s-quality"><button data-q="auto">AUTO</button><button data-q="high">HIGH</button><button data-q="medium">MED</button><button data-q="low">LOW</button></div></div>
            <div className="setting"><span>MOUSE SENSITIVITY</span><input type="range" id="s-sens" min="0.4" max="2" step="0.05" /></div>
            <div className="setting"><span>INVERT PITCH</span><button className="btn toggle" id="s-invert">OFF</button></div>
            <div className="setting"><span>SHOW FPS</span><button className="btn toggle" id="s-fps">OFF</button></div>
            <button className="cta" id="s-close">DONE</button>
          </div>
        </section>

        <section id="scr-controls" className="screen dim overlay">
          <div className="modal glass wide">
            <div className="logo small">FLIGHT CONTROLS</div>
            <div className="keys">
              <div><b>MOUSE</b> steer (aim where you want to fly)</div>
              <div><b>LEFT CLICK / SPACE</b> fire lasers</div>
              <div><b>RIGHT CLICK / F</b> fire missile (lock on first)</div>
              <div><b>W / S</b> throttle up / down</div>
              <div><b>SHIFT</b> boost</div>
              <div><b>A / D</b> or <b>ARROWS</b> turn without the mouse</div>
              <div><b>Q / E</b> roll</div>
              <div><b>T / MIDDLE CLICK</b> cycle target</div>
              <div><b>C</b> chase / cockpit camera</div>
              <div><b>ESC</b> pause</div>
            </div>
            <p className="hint">Keep the target in front of you to lock missiles. Guns overheat if you hold the trigger, and shields recharge after a few seconds out of fire. Green crystals repair the hull, amber ones reload missiles.</p>
            <button className="cta" id="c-close">GOT IT</button>
          </div>
        </section>
      </div>

      <div id="boot"><div className="logo">STELLARIS</div><div className="boot-sub">INITIALISING FLIGHT SYSTEMS</div></div>
      <GameBoot />
    </>
  );
}
