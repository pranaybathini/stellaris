// Shared singletons: canvases, renderer, scene, camera,
// audio, state, hooks, scene roots, originShift/sky, DOM helper $. Objects here are mutated in place, never reassigned.
import { THREE } from '../engine/three.js';
import { buildHangarEnvironment } from './hangar.js';
import { buildStarfield } from './universe.js';
import { buildHyperspaceTunnel, buildStreakSystem } from './hyperspace.js';
import { CockpitAudio } from './audio.js';
import { resolveShipConfig } from './ships.js';
import { createFlightState } from './flight.js';
import { CAMERA_MODES } from './camera.js';

export const glCanvas = document.getElementById('gl-canvas');
export const hudCanvas = document.getElementById('hud-canvas');
export const hudCtx = hudCanvas.getContext('2d');
export const galCanvas = document.getElementById('galaxy-canvas');
export const galCtx = galCanvas.getContext('2d');

export const renderer = new THREE.WebGLRenderer(glCanvas);
export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.002, 8e6) // near 0.002 = 20 cm: true-scale ships (log depth);

export const audio = new CockpitAudio();

// Application State
export const state = {
  mode: 'hangar', // 'hangar' | 'flight' | 'hyperspace' | 'galaxy' | 'systems'
  reducedMotion: false,
  hangarAutoRotate: true,
  hangarLightsOn: true,
  hangarEngineTest: false,
  hangarCamPreset: 'orbit',
  orbitYaw: 0.55,
  orbitPitch: 0.28,
  orbitDist: 10.5,
  hangarZoom: { min: 5.2, max: 22 }, // hangar zoom limits for the shown ship (loop.js, from its framing)
  flightOrbitDist: 10.5, // flight ORBIT camera distance, in 0.4 ship radii (camera.js)
  isDraggingOrbit: false,
  dragStart: { x: 0, y: 0 },

  // Current & Target Star Systems
  currentSystemId: 'SOLARIS',
  targetSystemId: 'HELIOS',

  // Ship Configuration
  // Ship Configuration: the Nova's art-spec livery (ships.js defaults); loadSavedState replaces it with a validated save
  shipConfig: { ...resolveShipConfig({ shipClass: 'NOVA' }), shipName: 'ASTRAL VANGUARD' },
  undoStack: [],
  savedBuilds: [],

  // Power Routing
  power: { engines: 100, shields: 100, hyper: 100, avionics: 100 },
  focusedModuleIndex: 0,

  // 6DOF Flight State
  shipPos: new THREE.Vector3(0, 0, 0),
  shipVel: new THREE.Vector3(0, 0, 0),
  shipQuat: new THREE.Quaternion(),
  shipEuler: new THREE.Euler(0, 0, 0),
  angVel: new THREE.Vector3(0, 0, 0), // pitch, yaw, roll rates
  throttle: 0, // launch with the lever at zero
  boostEnergy: 100,
  isBoosting: false,
  flightAssist: true,
  mouseSteer: false,
  mouseNorm: { x: 0, y: 0 },
  cameraModeIndex: 0, // index into cameraModes (camera.js); C cycles
  cameraModes: CAMERA_MODES.slice(),
  flight: createFlightState(), // ARCHITECTURE.md state.flight, written by the loop each flight frame

  // Keyboard & Touch Input
  keys: {},
  touchStick: { x: 0, y: 0, active: false },
  touchBrake: false,

  // 8-Stage Hyperspace State Machine
  hsStage: 0, // 0=IDLE, 1=LOCK, 2=IGNITION, 3=ACCEL, 4=THRESHOLD, 5=TUNNEL, 6=ARRIVAL_PREP, 7=EXIT_FLASH, 8=EXPLORATION
  hsElapsed: 0,
  hsTotalDuration: 17.8,
  hsAborted: false,
  hyperIntensity: 0
};

// Extension points for the mission layer (missions.js): per-frame update and HUD overlay
export const hooks = { update: [], hud: [] };

// 3D Scene Roots
export const hangarGroup = buildHangarEnvironment();
scene.add(hangarGroup);

export const spaceGroup = new THREE.Group();
scene.add(spaceGroup);

export const starfield = buildStarfield(7500, 900);
spaceGroup.add(starfield);

export const streakSystem = buildStreakSystem(950);
spaceGroup.add(streakSystem);

export const hyperTunnel = buildHyperspaceTunnel();
spaceGroup.add(hyperTunnel);
export const originShift = { x: 0, y: 0, z: 0 }, sky = { x: 0, y: 0, z: 0 };
export const $ = id => document.getElementById(id);
