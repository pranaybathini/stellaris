// Fixed-timestep accumulator. The render loop passes real elapsed time; the simulation always advances in exact
// steps of `dt`, so behaviour does not depend on frame rate. Long gaps (tab suspended, debugger) are clamped, and at
// most `maxSubsteps` steps run per frame; time beyond that is dropped (the game slows down instead of spiralling).
// `alpha` (0..1) tells the renderer how far it is between the last two steps, for interpolation.

export function createStepper({ dt = 1 / 120, maxSubsteps = 8, maxFrameTime = 0.25 } = {}) {
  return { dt, maxSubsteps, maxFrameTime, acc: 0, alpha: 0, steps: 0, totalSteps: 0, time: 0, dropped: 0 };
}

/**
 * Advance by `frameSeconds` of real time, calling step(dt) zero or more times.
 * Returns the number of steps taken this frame. Allocation-free if `step` is.
 */
export function advance(st, frameSeconds, step) {
  let f = frameSeconds;
  if (!(f > 0)) f = 0;                       // NaN / negative clock jumps
  if (f > st.maxFrameTime) { st.dropped += f - st.maxFrameTime; f = st.maxFrameTime; }
  st.acc += f;
  let n = 0;
  // the small epsilon keeps 1/30 s frames from accumulating to 3.9999 steps through rounding
  const eps = st.dt * 1e-9;
  while (st.acc + eps >= st.dt && n < st.maxSubsteps) { step(st.dt); st.acc -= st.dt; n++; }
  if (st.acc < 0) st.acc = 0;
  if (n === st.maxSubsteps && st.acc >= st.dt) { st.dropped += st.acc - (st.acc % st.dt); st.acc %= st.dt; }
  st.steps = n; st.totalSteps += n; st.time = st.totalSteps * st.dt;
  st.alpha = st.acc / st.dt;
  return n;
}

export function resetStepper(st) { st.acc = 0; st.alpha = 0; st.steps = 0; st.totalSteps = 0; st.time = 0; st.dropped = 0; }
