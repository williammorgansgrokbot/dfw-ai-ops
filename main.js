import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { buildWorld, L, checkSkylinkBillboardClearance, checkAirfieldClearance, SKYLINK, BILLBOARD_RING } from './world.js';
import { buildEnvironment } from './field.js';
import { sideRunways, RUNWAYS, POI } from './geo.js';
import { Airliner, loadBiplanes, protoCount, protoIndex, protoList, protoIsJet } from './plane.js';
import { createFlightSim } from './flight.js';

const Q = new URLSearchParams(location.search);
const DEMO = Q.get('demo') === '1';
const PUBLIC = !DEMO;
if (PUBLIC) {
  const sub = document.querySelector('.brand .sub');
  if (sub) sub.textContent = 'DALLAS / FORT WORTH INTL · PUBLIC · 5 MIN UPDATES';
  const bs = document.getElementById('board-sub');
  if (bs) bs.textContent = 'JOBS · 5 MIN';
}
const LOW = Q.get('q') === 'low';
const NIGHT = Q.get('night') === '1';
const DUSK = Q.get('dusk') === '1' && !NIGHT;
const TOD = NIGHT ? 'night' : DUSK ? 'dusk' : 'day';
const SHOT = Q.get('shot');
if (TOD === 'day') document.body.classList.add('day');
document.body.dataset.tod = TOD;
const bootMsg = document.getElementById('boot-msg');
const say = (m) => { bootMsg.textContent = m; };

// ------------------------------------------------------------------ renderer
const renderer = new THREE.WebGLRenderer({ antialias: !LOW, powerPreference: 'high-performance', preserveDrawingBuffer: !!SHOT });
renderer.setPixelRatio(Math.min(devicePixelRatio, LOW ? 1 : 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = NIGHT ? 1.22 : 0.98;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = !LOW; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.getElementById('scene').appendChild(renderer.domElement);
const labelsEl = document.getElementById('labels');

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 10000);
camera.position.set(Math.sin(0.92) * 400, 145, Math.cos(0.92) * 400);

say('BUILDING ENVIRONMENT…');
const enviro = buildEnvironment(renderer, scene, { tod: TOD, low: LOW });
const env = enviro.envMap;
const sun = enviro.dir;

say('PAVING RUNWAYS…');
const world = buildWorld(scene, env, { low: LOW, night: NIGHT, tod: TOD, skipSky: true, anisotropy: renderer.capabilities.getMaxAnisotropy(), maxTextureSize: renderer.capabilities.maxTextureSize });
const T = world.terminals;
// ------------------------------------------------------------------ controls + camera director
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.06; controls.maxPolarAngle = 1.38; controls.minDistance = 18; controls.maxDistance = 1400;
controls.target.set(0, 0, 0);
let cinematic = true, userHold = 0, focus = null, fly = null;
controls.addEventListener('start', () => { userHold = 30; fly = null; });
const OVER = { pos: new THREE.Vector3(0, 0, 0), r: 400, h: 145 };
function easeIO(x) { return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
function flyTo(key) {
  focus = key === 'overview' ? null : key;
  document.querySelectorAll('#nav button[data-go]').forEach(b => b.classList.toggle('on', b.dataset.go === key));
  let tgt, pos;
  if (!focus) { tgt = new THREE.Vector3(0, 0, 10); pos = new THREE.Vector3(Math.sin(camAng) * OVER.r, OVER.h, Math.cos(camAng) * OVER.r); }
  else { const t = T[focus]; tgt = t.focusPoint(); tgt.y = 4; const s = t.side; pos = new THREE.Vector3(tgt.x + s * 70, 42, tgt.z + 58); }
  fly = { t: 0, dur: 2.4, p0: camera.position.clone(), p1: pos, t0: controls.target.clone(), t1: tgt };
  userHold = 0;
}
let camAng = 0.92;
document.querySelectorAll('#nav button[data-go]').forEach(b => b.onclick = () => flyTo(b.dataset.go));
document.getElementById('cine').onclick = (e) => { cinematic = !cinematic; e.target.classList.toggle('on', cinematic); };
if (DEMO) { document.getElementById('demo-badge').style.display = 'block'; const d = document.getElementById('demo'); d.textContent = 'LIVE'; d.href = location.pathname; }

const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
renderer.domElement.addEventListener('click', (e) => {
  if (window.__dfw && window.__dfw.flight && window.__dfw.flight.handleClick(e, camera)) return;
  mouse.set(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1); ray.setFromCamera(mouse, camera);
  const objs = []; for (const k in T) T[k].pick.forEach(o => { o.userData.key = k; objs.push(o); });
  const hit = ray.intersectObjects(objs, false)[0]; if (hit) flyTo(hit.object.userData.key);
});

let followF = null;   // screenshot helper: camera trails one flight
function updateCamera(t, dt) {
  if (window.__dfw && window.__dfw.flight && window.__dfw.flight.active) return;
  if (followF && followF.alive) { const p = followF.p.obj.position, sd = Math.sign(p.x) || 1; camera.position.set(p.x + sd * 16, p.y + 4, p.z + 20); controls.target.set(p.x, p.y + 1.5, p.z - 2); return; }
  if (fly) {
    fly.t += dt / fly.dur; const k = easeIO(Math.min(1, fly.t));
    camera.position.lerpVectors(fly.p0, fly.p1, k); camera.position.y += Math.sin(k * Math.PI) * 30;
    controls.target.lerpVectors(fly.t0, fly.t1, k);
    if (fly.t >= 1) fly = null;
    return;
  }
  if (userHold > 0) { userHold -= dt; return; }
  if (!cinematic) return;
  camAng += dt * (focus ? 0.06 : 0.022);
  if (!focus) {
    const r = OVER.r + Math.sin(t * 0.05) * 40;
    const want = new THREE.Vector3(Math.sin(camAng) * r, OVER.h + Math.sin(t * 0.07) * 30, Math.cos(camAng) * r);
    camera.position.lerp(want, 1 - Math.exp(-dt * 0.8)); controls.target.lerp(new THREE.Vector3(0, 0, 10), 1 - Math.exp(-dt));
  } else {
    const c = T[focus].focusPoint(); c.y = 4;
    const want = new THREE.Vector3(c.x + Math.sin(camAng) * 80, 40 + Math.sin(t * 0.2) * 8, c.z + Math.cos(camAng) * 80);
    camera.position.lerp(want, 1 - Math.exp(-dt * 0.8)); controls.target.lerp(c, 1 - Math.exp(-dt * 1.5));
  }
}

// ------------------------------------------------------------------ flights
const PS = 1.0, Y0 = 0.02;
const V = (x, z, y = Y0) => new THREE.Vector3(x, y, z);
const cr = (pts) => new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.5);
const seg = (curve, v0, v1, o = {}) => ({ curve, len: curve.getLength(), v0, v1, ...o });
const planes = [];       // all Airliner objects in scene
const flights = [];

class Flight {
  constructor(plane, segs, o = {}) { this.p = plane; this.segs = segs; this.i = 0; this.d = 0; this.wait = o.wait || 0; this.release = !!o.release; this.onEnd = o.onEnd; this.id = o.id; this.term = o.term; this.kind = o.kind; this.fade = 0; this.alive = true; this.speed = o.speed != null ? o.speed : 1; }
  get holding() { const s = this.segs[this.i]; return s && s.hold && this.d >= s.len - 0.01 && !this.release; }
  update(dt, t) {
    if (this.wait > 0) { this.wait -= dt; return; }
    const s = this.segs[this.i]; if (!s) return;
    const u0 = this.d / s.len, v = s.v0 + (s.v1 - s.v0) * u0;
    if (!(s.hold && !this.release && this.d >= s.len - 0.01)) this.d = Math.min(s.len, this.d + Math.max(0.6, v) * this.speed * dt);
    const u = Math.min(1, this.d / s.len);
    const P = s.curve.getPointAt(u), Tn = s.curve.getTangentAt(u);
    const o = this.p.obj; o.position.copy(P);
    const look = s.reverse ? P.clone().sub(Tn) : P.clone().add(Tn);
    if (s.flat) look.y = P.y;
    o.lookAt(look);
    if (s.bank) o.rotateZ(s.bank * Math.sin(u * Math.PI));
    this.p.taxiLight = s.light ?? 0; this.p.lights = s.navs ?? 1;
    if (s.fadeOut) { const f = Math.max(0, 1 - Math.max(0, u - 0.55) / 0.45); o.scale.setScalar(PS * Math.max(0.001, f)); }
    if (s.fadeIn) { o.scale.setScalar(PS * Math.min(1, 0.001 + u * 3)); }
    if (this.d >= s.len - 0.01 && !(s.hold && !this.release)) {
      if (s.onEnd) s.onEnd(this);
      this.i++; this.d = 0;
      if (this.i >= this.segs.length) { this.alive = false; this.onEnd && this.onEnd(this); }
    }
  }
}

function termCenter(k) { const t = L.terms[k]; return new THREE.Vector3(t.x != null ? t.x : t.side * L.cx, Y0, t.z); }
function onCircle(k, a, r) { const c = termCenter(k), s = L.terms[k].side; return V(c.x + s * Math.cos(a) * r, c.z + Math.sin(a) * r); }
function arcPts(k, a0, a1, r, n = 8) { const out = []; for (let i = 0; i <= n; i++) out.push(onCircle(k, a0 + (a1 - a0) * i / n, r)); return out; }

function depInfo(side) {
  const r = sideRunways(side).dep;
  const inner = side > 0 ? -1 : 1;
  const taxiX = r.xN + r.px * (400 / 30) * inner;
  return { r, x: r.xN, zN: r.zN, zS: r.zS, taxiX };
}

function departureSegs(k, gate, opts = {}) {
  const s = L.terms[k].side, z0 = L.terms[k].z, a = gate.a;
  const d = depInfo(s);
  const dirSign = a > 0.02 ? -1 : 1;
  const aP = a - dirSign * 0.16;
  const push = seg(cr([gate.pos.clone(), onCircle(k, a, L.gateR + 3), onCircle(k, aP, 39.5)]), 1.6, 1.2, { reverse: true, flat: true, navs: 1, light: 0 });
  const apron = arcPts(k, aP, 0, 39.5, Math.max(2, Math.ceil(Math.abs(aP) * 8)));
  const taxi = seg(cr([...apron, V(d.taxiX, z0), V(d.taxiX, d.zN + 10), V(d.taxiX, d.zN - 6)]), 13, 6, { hold: !!opts.hold, flat: true, light: 1 });
  const lineup = seg(cr([V(d.taxiX, d.zN - 6), V((d.taxiX + d.x) / 2, d.zN - 3), V(d.x, d.zN + 6)]), 3, 3, { flat: true, light: 1 });
  const roll = seg(new THREE.LineCurve3(V(d.x, d.zN + 6), V(d.x, d.zN + d.r.len * 0.42)), 3, 26, { light: 1, flat: true });
  return { push, taxi, lineup, roll };
}

// Visible racetrack around the field at a chosen altitude, then land on the
// departure runway (x = side*90) so 17L stays clear for the player.
function circuitSegs(s, alt, laps) {
  const d = depInfo(s);
  const land = sideRunways(s).land;
  const rx = 360 + Math.random() * 50;
  const zS = 310 + Math.random() * 30;
  const zN = -330 - Math.random() * 30;
  const x = d.x, zLift = d.zN + d.r.len * 0.42;
  const climb = seg(cr([
    V(x, zLift, Y0), V(x, zLift + 80, alt * 0.28), V(x + s * 80, zLift + 140, alt * 0.62),
    V(s * rx, 200, alt * 0.92), V(s * rx, zS, alt),
  ]), 24, 22, { light: 0.7, bank: -0.35 * s });
  const lapPts = [];
  const n = Math.max(1, laps | 0);
  for (let i = 0; i < n; i++) {
    lapPts.push(
      V(s * rx, zS, alt), V(s * rx, 0, alt), V(s * rx, zN, alt),
      V(0, zN, alt), V(-s * rx, zN, alt), V(-s * rx, 0, alt), V(-s * rx, zS, alt),
      V(0, zS, alt), V(s * rx, zS, alt),
    );
  }
  const lap = seg(cr(lapPts), 22, 22, { light: 0.7, bank: 0.22 * s });
  const lx = land.xN, lz = land.zN;
  const desc = seg(cr([
    V(s * rx, zS, alt), V(s * rx, 40, alt), V(s * rx, zN, alt * 0.9),
    V(lx + s * 20, zN - 20, alt * 0.55), V(lx, lz - 80, alt * 0.32),
    V(lx, lz - 40, 6), V(lx, lz - 8, 2.2), V(lx, lz + 10, Y0),
  ]), 22, 16, { light: 1 });
  return { climb, lap, desc, landX: lx, landZ: lz, rx, zS, zN, alt };
}

function taxiToGate(k, gate, landX, landZ) {
  const s = L.terms[k].side, z0 = L.terms[k].z, a = gate.a;
  const d = depInfo(s);
  const lz = landZ != null ? landZ : d.zN;
  const roll = seg(new THREE.LineCurve3(V(landX, lz + 10), V(landX, lz + d.r.len * 0.35)), 16, 7, { light: 1, flat: true });
  const taxiPts = [V(landX, lz + d.r.len * 0.35), V(d.taxiX, lz + d.r.len * 0.35), V(d.taxiX, z0), V((d.taxiX + termCenter(k).x) / 2, z0)];
  const aR = Math.abs(a) < 0.05 ? 0.0 : a;
  const apr = arcPts(k, 0.0001, aR, 39.5, Math.max(2, Math.ceil(Math.abs(aR) * 8)));
  const taxi = seg(cr([...taxiPts, ...(apr.slice(1).length ? apr : [onCircle(k, 0, 39.5)])]), 13, 6, { flat: true, light: 1 });
  const park = seg(cr([onCircle(k, aR, 39.5), onCircle(k, a, 36), gate.pos.clone()]), 3, 0.8, { flat: true, light: 0.5 });
  return [roll, taxi, park];
}

function arrivalSegs(k, gate) {
  // long inbound used only as a rare extra; default traffic uses circuit landings
  const land = sideRunways(L.terms[k].side).land;
  const x = land.xN, lz = land.zN;
  const app = seg(cr([V(x, lz - 400, 90), V(x, lz - 180, 40), V(x, lz - 24, 3), V(x, lz + 10, Y0)]), 28, 18, { light: 1 });
  return [app, ...taxiToGate(k, gate, x, lz)];
}

function findParkGate(preferK, span) {
  const keys = preferK ? [preferK, ...Object.keys(T).filter(x => x !== preferK)] : Object.keys(T);
  for (const k of keys) {
    const term = T[k];
    const free = term.gates.filter(g => canParkSpan(term, g, span || 8.2));
    if (free.length) return { k, gate: free[Math.floor(Math.random() * free.length)] };
  }
  return null;
}

function finishAtGate(p, preferK) {
  const slot = findParkGate(preferK, p.span || 8.2);
  if (!slot) { removePlane(p); return; }
  slot.gate.incoming = false;
  parkAt(slot.k, slot.gate, p);
}

let liveryTick = 0;
function jetIndices() { return protoList().map((p, i) => p.jet ? i : -1).filter(i => i >= 0); }
function biplaneIndices() { return protoList().map((p, i) => !p.jet ? i : -1).filter(i => i >= 0); }
function pickIndex(prefer) {
  const jets = jetIndices(), bps = biplaneIndices();
  if (prefer === 'biplane' && bps.length) return bps[(liveryTick++) % bps.length];
  if (prefer === 'jet' && jets.length) return jets[(liveryTick++) % jets.length];
  if (bps.length && Math.random() < 1 / 3) return bps[(liveryTick++) % bps.length];
  if (jets.length) return jets[(liveryTick++) % jets.length];
  return (liveryTick++) % Math.max(1, protoCount());
}
function newPlane(idx, prefer) {
  if (idx == null) idx = pickIndex(prefer);
  const p = new Airliner(env, idx); p.obj.scale.setScalar(PS); scene.add(p.obj); planes.push(p); return p;
}
function removePlane(p) { scene.remove(p.obj); const i = planes.indexOf(p); if (i >= 0) planes.splice(i, 1); }

function neighborsOf(term, gate) {
  return term.gates.filter(g => Math.abs(g.i - gate.i) === 1);
}
function gateClear(gate) { return gate && !gate.plane && !gate.incoming && !gate.leaving; }
function canParkSpan(term, gate, span) {
  if (!gateClear(gate)) return false;
  if ((span || 8) <= 10.2) return true;
  return neighborsOf(term, gate).every(gateClear);
}
function pickJetNameForGate(term, gate) {
  const wide = canParkSpan(term, gate, 13.73);
  const names = wide ? ['737 MAX 8', 'A321NEO', 'E175', '787-9'] : ['737 MAX 8', 'A321NEO', 'E175'];
  return names[(liveryTick++) % names.length];
}

function parkAt(k, gate, p) {
  if (!p) {
    const name = pickJetNameForGate(T[k], gate);
    p = newPlane(protoIndex(name));
  }
  p.obj.position.copy(gate.pos); p.obj.position.y = Y0; p.obj.lookAt(termCenter(k)); p.obj.scale.setScalar(PS);
  p.taxiLight = 0; p.lights = 0.35; gate.plane = p; gate.lenT = 2.0; return p;
}
say('ROLLING OUT THE FLEET…');
const BP = await loadBiplanes(); window.__dfwPlanes = { ...BP, list: protoList() }; if (BP.errors.length) console.warn('aircraft GLB load issues', BP.errors);
// Park jets at the gates (787s only where a neighbor stand is free). Biplanes stay in the air.
const GATE_FILL = LOW ? 0.45 : 0.68;
for (const k in T) {
  const term = T[k];
  term.gates.forEach((g) => {
    if (Math.random() > GATE_FILL) return;
    const name = pickJetNameForGate(term, g);
    if (name === '787-9' && !canParkSpan(term, g, 13.73)) return;
    parkAt(k, g, newPlane(protoIndex(name)));
  });
}

// per-terminal job → flight controller
const ctl = {}; for (const k in T) ctl[k] = { flights: new Map(), pendingTakeoffs: 0, seenEvents: new Set(), lastActive: new Set() };

const ALTS = [28, 36, 44, 52, 62, 72];
const BIPLANE_ALTS = [11, 14, 17, 21];
function pickAlt() { return ALTS[Math.floor(Math.random() * ALTS.length)]; }
function pickBiplaneAlt() { return BIPLANE_ALTS[Math.floor(Math.random() * BIPLANE_ALTS.length)]; }
function pickLaps() { return LOW ? 1 : (1 + (Math.random() < 0.55 ? 1 : 0) + (Math.random() < 0.25 ? 1 : 0)); }

function landAfter(p, termK) {
  const slot = findParkGate(termK, p.span || 8.2);
  if (!slot) { removePlane(p); return null; }
  slot.gate.incoming = true;
  const land = sideRunways(L.terms[slot.k].side).land;
  const f = new Flight(p, taxiToGate(slot.k, slot.gate, land.xN, land.zN), { term: slot.k, kind: 'arr', release: true });
  // already on the runway at landX, -zEnd+10 if we chained; if not, taxiToGate still starts there
  f.onEnd = () => { slot.gate.incoming = false; parkAt(slot.k, slot.gate, p); };
  flights.push(f);
  return f;
}

function launchCircuit(k, gate, opts = {}) {
  const term = T[k];
  if (!gate) {
    const occupied = term.gates.filter(g => g.plane && !g.leaving && !g.incoming);
    if (!occupied.length) return null;
    gate = occupied[Math.floor(Math.random() * occupied.length)];
  }
  if (!gate.plane || gate.leaving) return null;
  const p = gate.plane;
  const s = L.terms[k].side;
  const alt = opts.alt || pickAlt();
  const laps = opts.laps != null ? opts.laps : pickLaps();
  const d = departureSegs(k, gate, { hold: !!opts.hold });
  const cir = circuitSegs(s, alt, laps);
  const dest = findParkGate(k, p.span || 8.2);
  const destK = dest ? dest.k : k;
  const destG = dest ? dest.gate : gate;
  if (dest && dest.gate !== gate) dest.gate.incoming = true;
  gate.leaving = true; gate.lenT = 2.0;
  d.push.onEnd = () => { if (gate.plane === p) gate.plane = null; gate.leaving = false; };
  const segs = [d.push, d.taxi, d.lineup, d.roll, cir.climb, cir.lap, cir.desc, ...taxiToGate(destK, destG, cir.landX, cir.landZ)];
  const f = new Flight(p, segs, { wait: opts.wait != null ? opts.wait : 1.2, id: opts.id, term: k, kind: opts.kind || 'circuit', release: !opts.hold });
  f.alt = alt;
  f.onEnd = () => {
    if (dest) dest.gate.incoming = false;
    parkAt(destK, destG, p);
    if (opts.id && ctl[k]) ctl[k].flights.delete(opts.id);
  };
  flights.push(f);
  if (opts.id && ctl[k]) ctl[k].flights.set(opts.id, f);
  return f;
}

function launchDeparture(k, jobId) {
  const term = T[k];
  const busyNow = [...ctl[k].flights.values()].filter(f => f.alive).length;
  if (busyNow >= 5) return null;
  const occupied = term.gates.filter(g => g.plane && !g.leaving && !g.incoming);
  let gate = occupied[Math.floor(Math.random() * occupied.length)];
  if (!gate) { const empty = term.gates.find(g => canParkSpan(term, g, 8.2)); if (!empty) return null; parkAt(k, empty); gate = empty; }
  return launchCircuit(k, gate, { id: jobId, kind: 'dep', hold: true, wait: 1.8 });
}
function quickTakeoff(k, id) {
  const s = L.terms[k].side; const p = newPlane();
  const alt = pickAlt();
  const cir = circuitSegs(s, alt, pickLaps());
  const dest = findParkGate(k, p.span || 8.2);
  const destK = dest ? dest.k : k;
  const destG = dest ? dest.gate : T[k].gates[0];
  if (dest) dest.gate.incoming = true;
  const dinf = depInfo(s);
  const lineup = seg(cr([V(dinf.taxiX, dinf.zN - 6), V(dinf.x, dinf.zN + 6)]), 6, 8, { flat: true, light: 1 });
  const roll = seg(new THREE.LineCurve3(V(dinf.x, dinf.zN + 6), V(dinf.x, dinf.zN + dinf.r.len * 0.42)), 8, 26, { light: 1, flat: true });
  const segs = [lineup, roll, cir.climb, cir.lap, cir.desc, ...taxiToGate(destK, destG, cir.landX, cir.landZ)];
  const f = new Flight(p, segs, { id, term: k, kind: 'quick', release: true });
  f.alt = alt;
  f.onEnd = () => { if (dest) dest.gate.incoming = false; parkAt(destK, destG, p); };
  flights.push(f);
}
function scheduleArrival(k, gate) {
  if (gate.incoming || gate.plane) return; gate.incoming = true;
  setTimeout(() => {
    const p = newPlane(null, 'jet'); const segs = arrivalSegs(k, gate);
    const f = new Flight(p, segs, { term: k, kind: 'arr', release: true });
    f.onEnd = () => { gate.incoming = false; parkAt(k, gate, p); };
    flights.push(f);
  }, 4000 + Math.random() * 9000);
}

const amb = { t: 2.0, interval: LOW ? 6.5 : 3.4, target: LOW ? 3 : 7, maxAir: LOW ? 4 : 9 };
function airborneFlights() { return flights.filter(f => f.alive && f.p && f.p.obj.position.y > 2); }
function tickAmbient(dt) {
  amb.t += dt;
  if (amb.t < amb.interval) return;
  amb.t = 0;
  const air = flights.filter(f => f.alive && (f.kind === 'circuit' || f.kind === 'dep' || f.kind === 'quick')).length;
  if (air >= amb.target || air >= amb.maxAir) return;
  const cands = [];
  for (const key in T) for (const g of T[key].gates) if (g.plane && !g.leaving && !g.incoming) cands.push([key, g]);
  if (!cands.length) return;
  const [key, g] = cands[Math.floor(Math.random() * cands.length)];
  launchCircuit(key, g, { kind: 'circuit', hold: false, wait: 0.4 + Math.random() * 1.2 });
}

function seedAirborne() {
  const n = LOW ? 6 : 9;
  const nBi = Math.round(n / 3);
  for (let i = 0; i < n; i++) {
    const isBi = i < nBi;
    const p = newPlane(null, isBi ? 'biplane' : 'jet');
    const s = i % 2 ? 1 : -1;
    const alt = isBi ? BIPLANE_ALTS[i % BIPLANE_ALTS.length] : ALTS[i % ALTS.length];
    const laps = isBi ? (LOW ? 2 : 3 + (i % 2)) : (LOW ? 1 : 1 + (i % 2));
    const cir = circuitSegs(s, alt, laps);
    const prefer = s > 0 ? 'C' : 'D';
    const dest = findParkGate(prefer, p.span || 8.2);
    if (!dest) { removePlane(p); continue; }
    const destK = dest.k, destG = dest.gate;
    dest.gate.incoming = true;
    // Biplanes start already on the racetrack (lower, slower) and land on 17C/18L, never 17L.
    const segs = isBi
      ? [cir.lap, cir.desc, ...taxiToGate(destK, destG, cir.landX)]
      : [cir.climb, cir.lap, cir.desc, ...taxiToGate(destK, destG, cir.landX)];
    const f = new Flight(p, segs, { term: destK, kind: 'circuit', release: true, speed: isBi ? 0.48 : 1 });
    f.alt = alt;
    if (isBi) { f.i = 0; f.d = cir.lap.len * (0.08 + 0.28 * (i % 3)); }
    else if (i % 3 === 0) { f.i = 1; f.d = cir.lap.len * (0.12 + 0.2 * (i % 4)); }
    else { f.i = 0; f.d = cir.climb.len * (0.35 + 0.15 * (i % 3)); }
    f.update(0.001, 0);
    f.onEnd = () => { if (dest) dest.gate.incoming = false; parkAt(destK, destG, p); };
    flights.push(f);
  }
}
seedAirborne();

function syncJobs(k, activeIds, events) {
  const c = ctl[k];
  for (const id of activeIds) if (!c.flights.has(id) && !c.lastActive.has(id)) launchDeparture(k, id);
  for (const ev of events) {
    if (c.seenEvents.has(ev.id)) continue; c.seenEvents.add(ev.id);
    let f = c.flights.get(ev.id);
    if (!f) f = [...c.flights.values()].find(x => !x.release && x.alive);
    if (f) f.release = true; else quickTakeoff(k, ev.id);
  }
  // jobs that vanished without a completion event (cancelled) -> release after a grace period
  for (const [id, f] of c.flights) if (!activeIds.has(id) && !f.release) { f.goneAt = f.goneAt || performance.now(); if (performance.now() - f.goneAt > 6000) f.release = true; }
  c.lastActive = new Set(activeIds);
}

// ------------------------------------------------------------------ rooftop asset billboards (ComfyUI terminals D + E)
// Last ~6 ComfyUI outputs, shown as framed matte billboards on the roof.
const texLoader = new THREE.TextureLoader();
const texCache = new Map();
function getTex(url) {
  if (texCache.has(url)) return texCache.get(url);
  const t = texLoader.load(url, (tx) => { tx.userData.aspect = tx.image.width / tx.image.height; tx.needsUpdate = true; boardsDirty = true; });
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; texCache.set(url, t);
  if (texCache.size > 40) { const [k, v] = texCache.entries().next().value; v.dispose(); texCache.delete(k); }
  return t;
}
let boardsDirty = false;
const boards = {};
const frameMat = new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: 0.85, metalness: 0.05 });
const postMat = new THREE.MeshStandardMaterial({ color: 0x4a4f58, roughness: 0.8 });
const emptyMat = new THREE.MeshBasicMaterial({ color: 0x14171d });
for (const k of ['E', 'D']) {
  const t = T[k], sd = t.side, list = [];
  const trim = new THREE.MeshBasicMaterial({ color: new THREE.Color(L.theme[k]).multiplyScalar(0.75) });
  const { N, R, W, Hh } = BILLBOARD_RING;
  for (let i = 0; i < N; i++) {
    const a = (-62.5 + 25 * i) * Math.PI / 180;
    const g = new THREE.Group();
    g.position.set(t.cx + sd * Math.cos(a) * R, L.h, t.z + Math.sin(a) * R);
    g.rotation.y = Math.atan2(sd * Math.cos(a), Math.sin(a));       // face outward toward the apron
    for (const px of [-W * 0.32, W * 0.32]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.4, 0.16), postMat); post.position.set(px, 0.7, -0.1); g.add(post); }
    const frame = new THREE.Mesh(new THREE.BoxGeometry(W + 0.36, Hh + 0.36, 0.22), frameMat); frame.position.set(0, 1.4 + Hh / 2, -0.12); frame.castShadow = true; g.add(frame);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(W + 0.36, 0.12, 0.24), trim); bar.position.set(0, 1.4 - 0.02, -0.1); g.add(bar);
    const pic = new THREE.Mesh(new THREE.PlaneGeometry(W, Hh), emptyMat); pic.position.set(0, 1.4 + Hh / 2, 0.005); g.add(pic);
    scene.add(g); list.push({ g, pic, url: null, W, Hh });
  }
  boards[k] = list;
}
function updateBoards(k, assets) {
  const list = boards[k]; if (!list) return;
  list.forEach((b, i) => {
    const a = (assets || [])[i]; const url = a ? a.url : null;
    if (url !== b.url) {
      b.url = url;
      if (url) { const tx = getTex(url); b.pic.material = new THREE.MeshBasicMaterial({ map: tx, color: 0xd8d8d8 }); }
      else b.pic.material = emptyMat;
    }
    // letterbox to the image aspect ratio inside the frame
    const tx = b.pic.material.map; const asp = tx && tx.userData.aspect ? tx.userData.aspect : b.W / b.Hh;
    if (asp > b.W / b.Hh) b.pic.scale.set(1, (b.W / asp) / b.Hh, 1); else b.pic.scale.set((b.Hh * asp) / b.W, 1, 1);
  });
}
let lastAssets = { E: [], D: [] };

// ------------------------------------------------------------------ HUD panels
const panels = {};
for (const k of ['E', 'D', 'C', 'B', 'A']) {
  const div = document.createElement('div'); div.className = 'holo'; div.style.setProperty('--hc', '#' + new THREE.Color(L.theme[k]).getHexString());
  div.innerHTML = `<div class="hd"><div class="letter">${k}</div><div class="nm"><div class="t1">TERMINAL ${k}</div><div class="t2">…</div></div><div class="chip">…</div></div><div class="mini"></div><div class="stack"></div><div class="comfy-side" style="display:none"></div>`;
  div.onclick = () => flyTo(k);
  const t = T[k]; const o = { position: new THREE.Vector3(t.cx + t.side * 6, L.h + 14, t.z), visible: true, sx: null, sy: null };
  labelsEl.appendChild(div); panels[k] = { div, o, t2: div.querySelector('.t2'), chip: div.querySelector('.chip'), stack: div.querySelector('.stack'), mini: div.querySelector('.mini'), side: div.querySelector('.comfy-side') };
}
const GB = (b) => b == null ? '—' : (b / 2 ** 30).toFixed(1);
const fmtS = (s) => s == null ? '—' : s < 60 ? s.toFixed(0) + 's' : Math.floor(s / 60) + 'm' + String(Math.round(s % 60)).padStart(2, '0') + 's';
const ago = (t) => t ? fmtS(Date.now() / 1000 - t) + ' ago' : '—';
const kv = (a, b) => `<div class="kv"><span>${a}</span><b>${b}</b></div>`;
const bar = (f) => `<div class="bar"><i style="width:${Math.max(0, Math.min(100, (f || 0) * 100)).toFixed(1)}%"></i></div>`;
const noTel = (why) => `<div class="nt">NO TELEMETRY · ${why}</div>`;
function renderPanel(k, st) {
  const P = panels[k]; if (!P) return;
  const M = (st.machines || {})[k] || {};
  const title = M.role || ('TERMINAL ' + k);
  const unassigned = M.role === 'unassigned';
  let chip = 'IDLE', cls = 'dim';
  if (unassigned) { chip = 'UNASSIGNED'; cls = 'dim'; }
  else if (M.online === false) { chip = 'OFFLINE'; cls = 'off'; }
  else if ((M.services || []).some(s => s.busy)) { chip = 'ACTIVE'; cls = 'busy'; }
  else if (M.online) { chip = 'ONLINE'; cls = 'dim'; }
  else { chip = 'NO SIGNAL'; cls = 'off'; }

  const cards = [];
  const host = M.hostname || (unassigned ? 'no PC assigned' : '—');
  const ip = M.ip || '';
  cards.push(`<div class="pc-card"><div class="ph">HOST</div><div class="hostline">${host}</div>${ip ? `<div class="ipline">${ip}</div>` : ''}${M.note && !unassigned ? `<div class="nt">${M.note}</div>` : ''}</div>`);

  if (!unassigned) {
    const cpu = M.cpu_pct == null
      ? `<div class="need">CPU · needs stats agent</div>`
      : kv('CPU', `${Number(M.cpu_pct).toFixed(0)}%${M.cpu_source === 'loadavg' ? ' (load)' : ''}`) + bar(M.cpu_pct / 100);
    const ram = M.ram_total == null
      ? `<div class="need">RAM · needs stats agent</div>`
      : kv('RAM', `${GB(M.ram_used)} / ${GB(M.ram_total)} GB`) + bar((M.ram_used || 0) / M.ram_total);
    cards.push(`<div class="pc-card"><div class="ph">CPU / MEM</div>${cpu}${ram}</div>`);

    const gpus = M.gpus || [];
    let ghtml = '';
    if (!gpus.length) ghtml = `<div class="need">GPU · needs stats agent</div>`;
    else {
      for (const g of gpus) {
        ghtml += kv('GPU', (g.name || '—').replace('NVIDIA GeForce ', ''));
        if (g.vram_total) ghtml += kv('VRAM', `${GB(g.vram_used)} / ${GB(g.vram_total)} GB`) + bar((g.vram_used || 0) / g.vram_total);
        else if (g.vram_used) ghtml += kv('PEAK MEM', `${GB(g.vram_used)} GB`);
        if (g.util_pct != null) ghtml += kv('UTIL' + (g.temp_c != null ? ' · TEMP' : ''), `${Number(g.util_pct).toFixed(0)}%${g.temp_c != null ? ' · ' + g.temp_c + '°C' : ''}`) + bar(g.util_pct / 100);
        else ghtml += `<div class="need">GPU util · needs stats agent</div>`;
        if (g.power_w != null) ghtml += kv('POWER', `${Number(g.power_w).toFixed(0)} W${g.power_limit_w != null ? ' / ' + Number(g.power_limit_w).toFixed(0) + ' W' : ''}`);
      }
    }
    cards.push(`<div class="pc-card"><div class="ph">GPU</div>${ghtml}</div>`);

    const svcs = M.services || [];
    let shtml = '';
    for (const s of svcs) {
      const label = s.online === true ? (s.busy ? 'BUSY' : 'UP') : s.online === false ? 'DOWN' : 'N/A';
      const clsS = s.online === true ? 'up' : s.online === false ? 'dn' : '';
      const models = (s.models || []).filter(Boolean).join(', ');
      shtml += `<div class="svc"><span>${s.name}${s.port ? ' :' + s.port : ''}</span><b class="${clsS}">${label}</b></div>`;
      if (models) shtml += kv('MODEL', models);
      if (s.queue_running || s.queue_pending) shtml += kv('QUEUE', `${s.queue_running || 0} run · ${s.queue_pending || 0} wait`);
      if (s.current) shtml += kv('JOB', `${s.current.model} · ${fmtS(s.current.elapsed)}`) + bar(s.current.progress);
      if (s.decode_tok_s != null) shtml += kv('DECODE', `${Number(s.decode_tok_s).toFixed(1)} tok/s`);
      if (s.note) shtml += `<div class="nt">${s.note}</div>`;
    }
    if (!shtml) shtml = `<div class="nt">no services</div>`;
    cards.push(`<div class="pc-card"><div class="ph">SERVICES</div>${shtml}</div>`);
  } else {
    cards.push(`<div class="pc-card"><div class="ph">WAITING</div><div class="nt">${M.note || 'Assign a LAN PC to this terminal.'}</div></div>`);
  }

  P.t2.textContent = title;
  P.chip.textContent = chip;
  P.stack.innerHTML = cards.join('');
  P.mini.textContent = miniLine(k, M);
  P.div.classList.toggle('busy', cls === 'busy');
  P.div.classList.toggle('dim', cls === 'dim');
  P.div.classList.toggle('off', cls === 'off');
  P.div.classList.toggle('unassigned', unassigned);

  const assets = ((M.services || []).find(s => (s.assets || []).length) || {}).assets || [];
  if (assets.length) {
    P.side.innerHTML = `<div class="cs-hd">COMFYUI PREVIEWS</div><div class="cs-thumbs">${assets.slice(0, 6).map((a) =>
      `<img src="${a.url}" alt="${a.model || 'preview'}">`).join('')}</div>`;
    P.side.style.display = '';
    P.div.classList.add('has-previews');
  } else {
    P.side.innerHTML = '';
    P.side.style.display = 'none';
    P.div.classList.remove('has-previews');
  }
}

function miniLine(k, M) {
  if (!M || M.role === 'unassigned') return 'unassigned';
  if (M.online === false) return (M.hostname || 'host') + ' · OFFLINE';
  const ram = M.ram_total ? `RAM ${GB(M.ram_used)}/${GB(M.ram_total)}G` : 'RAM n/a';
  const cpu = M.cpu_pct != null ? `CPU ${Number(M.cpu_pct).toFixed(0)}%` : 'CPU n/a';
  const g = (M.gpus || []).find(x => x.vram_total) || (M.gpus || [])[0];
  const vram = g && g.vram_total ? ` · VRAM ${GB(g.vram_used)}/${GB(g.vram_total)}G` : '';
  return `${M.hostname || k} · ${cpu} · ${ram}${vram}`;
}
// ------------------------------------------------------------------ state ingestion
let state = null, lastFetch = 0, linkMs = null, departedCount = 0;
function applyState(st) {
  state = st; const S = st.sources || {};
  const comfy = { E: S.comfy3d, D: S.zimage };
  for (const k of ['E', 'D']) {
    const s = comfy[k] || {}; const term = T[k];
    term.online = s.online !== false;
    const qwenBusy = k === 'D' && !!(S.qwen4b || {}).busy; term.target = (s.online === false && !qwenBusy) ? 0 : (s.queue_running || qwenBusy ? 1 : s.queue_pending ? 0.45 : 0.08);
    const active = new Set(); if (s.current && s.current.prompt_id) active.add(s.current.prompt_id);
    syncJobs(k, active, (st.events || []).filter(e => e.terminal === k));
  }
  const ink = S.inkling || {}; const mC = (st.machines || {}).C || {};
  T.C.online = mC.online === true || ink.online === true; T.C.target = ink.busy ? 0.9 : (T.C.online ? 0.05 : 0);
  if (ink.busy) { ctl.C.epoch = ctl.C.epoch || ('ink-' + Date.now()); } else ctl.C.epoch = null;
  syncJobs('C', new Set(ctl.C.epoch ? [ctl.C.epoch] : []), (st.events || []).filter(e => e.terminal === 'C'));
  const qw = S.qwen4b || {};
  // Bonsai (formerly qwen4b) lives on Terminal D with Z-Image.
  if (qw.busy) { ctl.D = ctl.D || {}; ctl.D.epoch = ctl.D.epoch || ('qw-' + Date.now()); }
  else if (ctl.D && ctl.D.epoch) { (st.events = st.events || []).push({ id: ctl.D.epoch + '-done', terminal: 'D' }); ctl.D.epoch = null; }
  const mB = (st.machines || {}).B || {};
  T.B.online = mB.online === true; T.B.target = T.B.online ? ((mB.services || []).some(s => s.busy) ? 0.85 : 0.12) : 0;
  const mA = (st.machines || {}).A || {};
  T.A.online = mA.online !== false; T.A.target = (mA.services || []).some(s => s.busy) ? 0.45 : 0.12;
  lastAssets = { E: (S.comfy3d || {}).assets || [], D: (S.zimage || {}).assets || [] };
  updateBoards('E', lastAssets.E); updateBoards('D', lastAssets.D);
  for (const k in panels) renderPanel(k, st);
  renderBoard(st); renderTop(st);
}

function flight(d) { const code = { 'TRELLIS.2': 'TR', 'HUNYUAN3D': 'HY', 'Z-IMAGE': 'ZI', 'INKLING-2': 'IK', 'INKLING': 'IK' }[d.model] || 'AI'; return `${d.terminal}${code} ${String(d.id).replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`; }
const tzFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hour12: false });
function renderBoard(st) {
  const rows = (st.departures || []).slice().reverse().slice(0, 6);
  const dest = { 'TRELLIS.2': 'TRELLIS.2 → GLB', 'HUNYUAN3D': 'HUNYUAN3D → GLB', 'Z-IMAGE': 'Z-IMAGE → PNG', 'INKLING-2': 'INKLING → TOKENS' };
  document.getElementById('rows').innerHTML = rows.map(d => {
    const gate = d.terminal + (1 + (parseInt(String(d.id).replace(/[^0-9a-f]/gi, '').slice(-2) || '0', 16) % 8));
    const stt = d.status === 'DEPARTED' ? `DEPARTED ${d.dur ? fmtS(d.dur) : ''}` : d.status;
    return `<div class="row"><span><span class="flap">${tzFmt.format(new Date((d.end || d.t) * 1000))}</span></span><span><span class="flap">${flight(d)}</span></span><span>${dest[d.model] || d.model}</span><span>${gate}</span><span class="st-${d.status}">${stt}</span></div>`;
  }).join('') || '<div class="row"><span>—</span><span>NO RECENT</span><span>WAITING FOR JOBS</span><span>—</span><span>—</span></div>';
}
function renderTop(st) {
  const S = st.sources || {};
  const active = ['comfy3d', 'zimage'].reduce((a, k) => a + ((S[k] || {}).queue_running || 0), 0) + ((S.inkling || {}).busy ? 1 : 0) + ((S.qwen4b || {}).busy ? 1 : 0);
  const queue = ['comfy3d', 'zimage'].reduce((a, k) => a + ((S[k] || {}).queue_pending || 0), 0);
  document.getElementById('f-active').textContent = active;
  document.getElementById('f-queue').textContent = queue;
  document.getElementById('f-dep').textContent = (st.departures || []).filter(d => d.status === 'DEPARTED').length;
  document.getElementById('f-link').textContent = DEMO ? 'DEMO' : (snapAt != null ? 'FB' : 'WAIT');
  const MS = st.machines || {};
  const line = (k) => {
    const m = MS[k] || {};
    if (m.role === 'unassigned') return `TERMINAL ${k} · UNASSIGNED`;
    const ram = m.ram_total ? `RAM ${GB(m.ram_used)}/${GB(m.ram_total)} GB` : 'RAM n/a';
    const cpu = m.cpu_pct != null ? `CPU ${Number(m.cpu_pct).toFixed(0)}%` : 'CPU n/a';
    const busy = (m.services || []).filter(s => s.busy).map(s => s.name.split('·')[0].trim()).join(' + ');
    return `TERMINAL ${k} · ${m.hostname || '—'} · ${m.online === false ? 'OFFLINE' : (busy || 'IDLE')} · ${cpu} · ${ram}`;
  };
  const parts = [
    line('E'), line('D'), line('C'), line('A'), line('B'),
    `RUNWAYS 17R/35L · 17C/35C · 17L/35R · 18L/36R · 18R/36L · 13R/31L · 13L/31R · SOUTH FLOW`,
    `${TOD.toUpperCase()} OPS · GRAND HYATT DFW AT TERMINAL D`,
  ];
  const ti = document.getElementById('tick-inner'); const txt = parts.join('   ◆   ');
  if (ti.dataset.t !== txt) { ti.dataset.t = txt; ti.textContent = txt + '   ◆   ' + txt; }
}

let snapAt = null;
function setWaiting(on, msg) {
  const card = document.getElementById('wait-card');
  if (!card) return;
  card.hidden = !on;
  card.style.display = on ? 'block' : 'none';
  const m = card.querySelector('.wc-msg');
  if (m && msg) m.textContent = msg;
}
function freshnessText() {
  if (snapAt == null) return 'waiting for data';
  const sec = Math.max(0, Date.now() / 1000 - snapAt);
  if (sec < 45) return 'updated just now';
  const min = Math.round(sec / 60);
  if (min < 60) return 'updated ' + min + ' min ago';
  const hr = Math.round(min / 60);
  return 'updated ' + hr + ' hr' + (hr === 1 ? '' : 's') + ' ago';
}
function tickFresh() {
  const el = document.getElementById('fresh-badge');
  if (!el) return;
  if (DEMO) { el.hidden = true; el.style.display = 'none'; return; }
  el.hidden = false;
  el.style.display = 'block';
  el.textContent = freshnessText();
  el.classList.toggle('wait', snapAt == null);
  el.classList.toggle('stale', snapAt != null && (Date.now() / 1000 - snapAt) > 900);
}
function acceptSnapshot(st) {
  if (!st || typeof st !== 'object') {
    if (PUBLIC) { snapAt = null; setWaiting(true, 'waiting for data'); tickFresh(); }
    return;
  }
  setWaiting(false);
  snapAt = st.published_at || st.now || (Date.now() / 1000);
  applyState(st);
  tickFresh();
}
async function poll() {
  if (DEMO) applyState(demoState());
}
function startFirebase() {
  const fb = window.firebase, cfg = window.FIREBASE_CONFIG;
  const link = document.getElementById('f-link');
  setWaiting(true, 'waiting for data');
  tickFresh();
  if (!fb || !cfg) { if (link) link.textContent = 'NO CFG'; return; }
  try {
    const app = (fb.apps && fb.apps.length) ? fb.app() : fb.initializeApp(cfg);
    app.database().ref('dfwAiOps/snapshot').on('value', (snap) => {
      const st = snap.val();
      if (!st) {
        snapAt = null;
        setWaiting(true, 'waiting for data');
        tickFresh();
        if (link) link.textContent = 'WAIT';
        return;
      }
      if (link) link.textContent = 'FB';
      acceptSnapshot(st);
    }, () => {
      snapAt = null;
      setWaiting(true, 'waiting for data');
      tickFresh();
      if (link) link.textContent = 'DENIED';
    });
  } catch (e) {
    setWaiting(true, 'waiting for data');
    tickFresh();
    if (link) link.textContent = 'ERR';
  }
}

// ------------------------------------------------------------------ demo simulator
const demo = { t0: Date.now() / 1000, deps: [], events: [], cur: {}, n: 0 };
function demoState() {
  const now = Date.now() / 1000, el = now - demo.t0;
  const job = (key, term, model, period, dur, offset) => {
    const ph = (el + offset) % period, cyc = Math.floor((el + offset) / period);
    const id = `${key}-${cyc}-${(cyc * 2654435761 >>> 0).toString(16)}`;
    const running = ph < dur;
    if (running && !demo.cur[key + cyc]) { demo.cur[key + cyc] = 1; demo.deps.push({ id, terminal: term, model, t: now - ph, status: 'TAXIING' }); }
    if (!running && demo.cur[key + cyc] === 1) { demo.cur[key + cyc] = 2; const d = demo.deps.find(x => x.id === id); if (d) { d.status = 'DEPARTED'; d.dur = dur; d.end = now; } demo.events.push({ id, terminal: term, t: now, model }); }
    return running ? { prompt_id: id, model, start: now - ph, elapsed: ph, expected: dur, progress: Math.min(0.97, ph / dur) } : null;
  };
  const r = (a, b) => a + Math.random() * (b - a);
  const eCur = job('e', 'E', el % 120 < 60 ? 'TRELLIS.2' : 'HUNYUAN3D', 34, 26, 2);
  const dCur = job('d', 'D', 'Z-IMAGE', 9, 5.5, 0);
  const cCur = job('c', 'C', 'INKLING-2', 28, 17, 5);
  const bBusy = (el % 40) < 14;
  const tel = (name, busy, mem) => ({ gpus: [{ name, temp_c: Math.round(busy ? r(68, 77) : r(41, 46)), util_pct: Math.round(busy ? r(91, 99) : r(0, 4)), power_w: busy ? r(150, 178) : r(12, 20), power_limit_w: 180, mem_used_mib: mem }] });
  const deps = demo.deps.slice(-14), events = demo.events.slice(-30);
  const rot = (arr, n) => arr.slice(n % arr.length).concat(arr.slice(0, n % arr.length));
  const dDone = demo.events.filter(e => e.terminal === 'D').length, eDone = demo.events.filter(e => e.terminal === 'E').length;
  const demoA = (k, files, n) => rot(files, n).slice(0, 6).map((f, i) => ({ id: k + i, model: k === 'E' ? 'TRELLIS.2' : 'Z-IMAGE', url: 'demo/' + f }));
  const eAssets = demoA('E', ['e_fokker.jpg', 'e_stearman.jpg', 'e_jenny.jpg', 'e_camel.jpg', 'e_fokker2.jpg', 'e_stearman2.jpg'], eDone);
  const dAssets = demoA('D', ['d_fokker0.jpg', 'd_stearman0.jpg', 'd_jenny0.jpg', 'd_camel1.jpg', 'd_fokker1.jpg', 'd_jenny1.jpg'], dDone);
  const macA = { total: 25769803776, used: r(10, 14) * 2 ** 30 };
  return {
    now, sources: {
      comfy3d: { online: true, device: 'NVIDIA GeForce RTX 5060 Ti', gpu_hint: 'RTX 5060 Ti', queue_running: eCur ? 1 : 0, queue_pending: eCur && el % 60 < 30 ? 1 : 0, current: eCur,
        vram_total: 16712990720, vram_used: eCur ? r(9.5, 11.5) * 2 ** 30 : 1.4 * 2 ** 30, ram_total: 67315859456, ram_used: r(28, 36) * 2 ** 30, telemetry: tel('NVIDIA GeForce RTX 5060 Ti', !!eCur, 9800), assets: eAssets,
        last_job: deps.filter(d => d.terminal === 'E' && d.end).slice(-1)[0] },
      zimage: { online: true, device: 'NVIDIA GeForce RTX 3050', queue_running: dCur ? 1 : 0, queue_pending: 0, current: dCur,
        vram_total: 8589934592, vram_used: dCur ? 7.4 * 2 ** 30 : 6.9 * 2 ** 30, ram_total: 50401153024, ram_used: r(18, 24) * 2 ** 30, telemetry: tel('NVIDIA GeForce RTX 3050', !!dCur, 7400), assets: dAssets, last_job: deps.filter(d => d.terminal === 'D' && d.end).slice(-1)[0] },
      inkling: { online: true, busy: !!cCur, in_flight: cCur ? 1 : 0, decode_tok_s: r(20, 23), prefill_tok_s: r(30000, 46000), ctx_tokens: 148000 + (el % 100) * 200, ctx_limit: 262144, requests: 388 + demo.events.filter(e => e.terminal === 'C').length, peak_mem_gb: r(27, 31) },
      qwen4b: { online: true, busy: bBusy, in_flight: bBusy ? 1 : 0, slots: 1, ctx_tokens: 158185, ctx_limit: 262144, models: ['bonsai-2.5-27b'], model: 'bonsai-2.5-27b' },
      dsh: { online: false, note: 'not probed' },
      ollama: { online: null, note: 'no telemetry' },
    },
    machines: {
      A: { terminal: 'A', hostname: 'Mac mini', role: 'Mac mini · DFW hub', online: true, cpu_pct: r(18, 42), cpu_source: 'loadavg', ram_used: macA.used, ram_total: macA.total, gpus: [{ name: 'Apple M4', util_pct: null, vram_used: null, vram_total: null }], services: [{ name: 'DFW monitor hub', online: true }, { name: 'Inkling dashboard', online: true }], needs_agent: true, missing: ['cpu_pct_accurate', 'gpu_util'] },
      B: { terminal: 'B', hostname: 'Linux box', role: 'Linux box', online: true, cpu_pct: null, ram_used: null, ram_total: null, gpus: [], services: [], needs_agent: true, missing: ['cpu_pct', 'ram', 'gpu'], note: 'Reachable · stats agent pending' },
      C: { terminal: 'C', hostname: 'MacBook Pro', role: 'MacBook Pro · Inkling', online: true, cpu_pct: null, ram_used: null, ram_total: null, gpus: [{ name: 'Apple M5 Pro', util_pct: null, vram_used: r(27, 31) * 2 ** 30, vram_total: null }], services: [{ name: 'INKLING-2-MINI · MLX', online: true, busy: !!cCur, models: ['inkling-2-mini'], decode_tok_s: r(20, 23) }], needs_agent: true, missing: ['cpu_pct', 'ram', 'gpu_util'] },
      D: { terminal: 'D', hostname: 'Omarchy', role: 'Omarchy · Z-Image / Bonsai', online: true, cpu_pct: null, ram_used: r(18, 24) * 2 ** 30, ram_total: 50401153024, gpus: [{ name: 'NVIDIA GeForce RTX 3050', util_pct: dCur ? r(91, 99) : r(0, 4), vram_used: dCur ? 7.4 * 2 ** 30 : 6.9 * 2 ** 30, vram_total: 8589934592, temp_c: dCur ? 72 : 44 }], services: [{ name: 'COMFYUI · Z-IMAGE', online: true, busy: !!dCur, current: dCur, assets: dAssets, queue_running: dCur ? 1 : 0 }, { name: 'BONSAI-2.5-27B · llama.cpp', online: true, busy: bBusy, models: ['bonsai-2.5-27b'] }], needs_agent: true, missing: ['cpu_pct'] },
      E: { terminal: 'E', hostname: 'CachyOS', role: 'CachyOS · Comfy3D', online: true, cpu_pct: null, ram_used: r(28, 36) * 2 ** 30, ram_total: 67315859456, gpus: [{ name: 'NVIDIA GeForce RTX 5060 Ti', util_pct: eCur ? r(91, 99) : r(0, 4), vram_used: eCur ? r(9.5, 11.5) * 2 ** 30 : 1.4 * 2 ** 30, vram_total: 16712990720, temp_c: eCur ? 70 : 42 }], services: [{ name: 'COMFY3D · TRELLIS.2 / HUNYUAN3D', online: true, busy: !!eCur, current: eCur, assets: eAssets, queue_running: eCur ? 1 : 0 }], needs_agent: true, missing: ['cpu_pct'] },
    },
    departures: deps, events,
  };

}

// ------------------------------------------------------------------ clock
const clkFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const dateFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: '2-digit', timeZoneName: 'short' });
function tickClock() { const d = new Date(); document.getElementById('clk').textContent = clkFmt.format(d); document.getElementById('clkd').textContent = dateFmt.format(d).toUpperCase() + ' · KDFW'; tickFresh(); }

// screen-space holo layout with de-cluttering (panels stack upward instead of overlapping)
const _v = new THREE.Vector3();
function layoutPanels(dt) {
  const items = [];
  for (const k in panels) {
    const P = panels[k]; _v.copy(P.o.position).project(camera);
    const on = P.o.visible && _v.z < 1 && Math.abs(_v.x) < 1.3 && Math.abs(_v.y) < 1.3;
    P.div.style.display = on ? 'block' : 'none'; if (!on) continue;
    const x = (_v.x + 1) / 2 * innerWidth, y = (1 - _v.y) / 2 * innerHeight;
    const sideW = P.div.classList.contains('has-previews') ? (P.div.classList.contains('compact') ? 128 : 184) : 0;
    items.push({ P, x, y, w: (P.div.offsetWidth || 225) + sideW, h: P.div.offsetHeight || 64 });
  }
  items.sort((a, b) => b.y - a.y);
  const placed = [];
  for (const it of items) {
    let left = it.x - it.w / 2, top = it.y - it.h - 34;
    left = Math.max(8, Math.min(innerWidth - it.w - 8, left));
    for (let guard = 0; guard < 8; guard++) {
      const hit = placed.find(r => left < r.l + r.w + 6 && left + it.w + 6 > r.l && top < r.t + r.h + 6 && top + it.h + 6 > r.t);
      if (!hit) break; top = hit.t - it.h - 8;
    }
    top = Math.max(76, top);
    placed.push({ l: left, t: top, w: it.w, h: it.h });
    const P = it.P, a = 1 - Math.exp(-dt * 10);
    P.o.sx = P.o.sx == null ? left : P.o.sx + (left - P.o.sx) * a; P.o.sy = P.o.sy == null ? top : P.o.sy + (top - P.o.sy) * a;
    P.div.style.left = P.o.sx.toFixed(1) + 'px'; P.div.style.top = P.o.sy.toFixed(1) + 'px';
    P.div.style.setProperty('--lead', Math.max(10, it.y - (P.o.sy + it.h)).toFixed(0) + 'px');
    P.div.style.setProperty('--lx', (it.x - P.o.sx).toFixed(0) + 'px');
  }
}
// ------------------------------------------------------------------ bloom + SSAO + light color grade (?q=low skips all of this)
const ColorGradeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      col = pow(col, vec3(0.96));
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadow = vec3(0.90, 0.94, 1.04);
      vec3 high = vec3(1.04, 1.01, 0.97);
      col *= mix(shadow, high, smoothstep(0.12, 0.78, l));
      col = mix(vec3(l), col, 1.05);
      float sat = distance(col, vec3(l));
      float skyish = smoothstep(0.62, 0.88, l) * (1.0 - smoothstep(0.035, 0.14, sat));
      col = mix(col, vec3(0.18, 0.38, 0.72), skyish * 0.72);
      gl_FragColor = vec4(col, c.a);
    }`,
};
let composer = null;
if (!LOW) {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  if (TOD === 'day') {
    const ssao = new SSAOPass(scene, camera, innerWidth, innerHeight);
    ssao.kernelRadius = 12;
    ssao.minDistance = 0.005;
    ssao.maxDistance = 0.12;
    composer.addPass(ssao);
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight),
    TOD === 'night' ? 0.38 : TOD === 'dusk' ? 0.18 : 0.07,
    TOD === 'night' ? 0.55 : TOD === 'dusk' ? 0.4 : 0.28,
    TOD === 'night' ? 0.48 : TOD === 'dusk' ? 0.82 : 0.96);
  composer.addPass(bloom);
  if (TOD === 'day') composer.addPass(new ShaderPass(ColorGradeShader));
  composer.addPass(new OutputPass());
}

// ------------------------------------------------------------------ loop
const clock = new THREE.Clock(); let tAcc = 0, pollT = 0, frames = 0, fps = 0, fpsN = 0, fpsT = 0;
window.__dfw = { ready: false, frames: 0, night: NIGHT, tod: TOD };
window.__dfw.skylinkClearance = checkSkylinkBillboardClearance(world.road.skylink);
if (!window.__dfw.skylinkClearance.ok) console.warn('skylink intersects billboards', window.__dfw.skylinkClearance);
else console.info('skylink billboard clearance', window.__dfw.skylinkClearance);
window.__dfw.airfieldClearance = world.clearance || checkAirfieldClearance(world.terminals, world.field && world.field.layout && world.field.layout.taxi || []);
if (!window.__dfw.airfieldClearance.ok) console.warn('terminal footprint overlaps runway/taxi', window.__dfw.airfieldClearance);
else console.info('terminal runway clearance', window.__dfw.airfieldClearance);
function frame() {
  const dt = Math.min(0.05, clock.getDelta()); tAcc += dt; pollT -= dt;
  fpsN++; fpsT += dt; if (fpsT >= 0.5) { fps = fpsN / fpsT; fpsN = 0; fpsT = 0; window.__dfw.fps = Math.round(fps); }
  if (pollT <= 0) { pollT = DEMO ? 1.0 : 1.5; if (DEMO) poll(); }
  if (boardsDirty) { boardsDirty = false; updateBoards('E', lastAssets.E); updateBoards('D', lastAssets.D); }
  world.setTx(0, tAcc);
  world.update(tAcc, dt);
  tickAmbient(dt);
  for (let i = flights.length - 1; i >= 0; i--) { flights[i].update(dt, tAcc); if (!flights[i].alive) flights.splice(i, 1); }
  for (const p of planes) p.update(tAcc, dt);
  if (flightSim) flightSim.update(dt);
  updateCamera(tAcc, dt); controls.update();
  // HUD compact/full by distance
  const flying = !!(flightSim && flightSim.active);
  const hasFocus = !!(focus && focus !== 'none' && focus !== 'overview');
  document.body.classList.toggle('overview-cards', !hasFocus && !flying);
  for (const k in panels) { const t = T[k]; const d = camera.position.distanceTo(t.focusPoint()); const full = focus === k || d < 160; panels[k].div.classList.toggle('compact', !full); panels[k].o.visible = !focus || focus === k; }
  if (composer) composer.render(); else renderer.render(scene, camera); layoutPanels(dt);
  frames++; window.__dfw.frames = frames;
  if (frames === 3) {
    { const boot = document.getElementById('boot'); if (boot) { boot.style.opacity = '0'; boot.style.pointerEvents = 'none'; setTimeout(() => boot.remove(), 1300); } window.__dfw.ready = true; }
    if (SHOT) {
      cinematic = false;
      if (SHOT === 'skylink') {
        window.__dfw.warp(12);
        const list = world.road.skylink.trains;
        const tr = list.find(t => t.dwell > 0.4) || list[0];
        const p = tr.obj.position;
        window.__dfw.setCam(p.x + 11, p.y + 3.4, p.z + 15, p.x, p.y + 0.7, p.z, 'none');
      } else if (SHOT === 'hero' || SHOT === 'oblique' || SHOT === 'oblique2') {
        const r = RUNWAYS['17C'];
        window.__dfw.setCam(r.xN - 95, 32, r.zN + 55, r.xN + 10, 2, r.zN + 150, 'none');
      } else if (SHOT === 'marks') {
        const r = RUNWAYS['17L'];
        window.__dfw.setCam(r.xN + 18, 12, r.zN + 28, r.xN, 0.05, r.zN + 14, 'none');
      } else if (SHOT === 'hotel') {
        const h = POI.hotel;
        window.__dfw.setCam(h.x + 26, 11, h.z + 24, h.x - 10, 6, h.z - 2, 'none');
      } else if (SHOT === 'top') {
        document.body.classList.add('shot-clean');
        camera.fov = 50; camera.updateProjectionMatrix();
        const px = POI.parkwayX;
        window.__dfw.setCam(px, 680, 2, px, 0, 0, 'none');
      } else if (SHOT === 'glass' || SHOT === 'terminal' || SHOT === 'term') {
        const a = L.terms.A;
        // low-angle close-up of the curtain wall, jet bridges and interior
        window.__dfw.setCam(a.x + a.side * 34, 2.8, a.z + 16, a.x + a.side * 22, 2.0, a.z - 1, 'A');
      } else if (SHOT === 'parkway') {
        const px = POI.parkwayX, c = L.terms.C, d = L.terms.D;
        window.__dfw.setCam(px + 6, 7.5, c.z + 62, px, 3, (c.z + d.z) / 2, 'none');
      } else if (SHOT === 'pcs' || SHOT === 'stacks') {
        // slightly lower overview so the five terminal card stacks read clearly
        window.__dfw.setCam(Math.sin(0.92) * 340, 120, Math.cos(0.92) * 340, 0, 4, 8, 'overview');
      } else if (SHOT === 'termE' || SHOT === 'comfy') {
        const e = L.terms.E;
        window.__dfw.setCam(e.x + e.side * 28, 18, e.z + 36, e.x + e.side * 4, 8, e.z, 'E');
      } else if (SHOT === 'termD') {
        const d = L.terms.D;
        window.__dfw.setCam(d.x + d.side * 28, 18, d.z + 36, d.x + d.side * 4, 8, d.z, 'D');
      } else if (SHOT === 'termC') {
        const c = L.terms.C;
        window.__dfw.setCam(c.x + c.side * 28, 18, c.z + 36, c.x + c.side * 4, 8, c.z, 'C');
      } else if (SHOT === 'termB') {
        const b = L.terms.B;
        window.__dfw.setCam(b.x + b.side * 28, 18, b.z + 36, b.x + b.side * 4, 8, b.z, 'B');
      } else if (SHOT === 'takeoff') {
        const help = document.getElementById('fly-help');
        if (help) help.style.display = 'none';
        flightSim.start({ name: '737 MAX 8', air: false, cam: 'chase', script: 'takeoff' });
        flightSim.setControls({ throttle: 1, script: 'takeoff' });
        flightSim.warp(4.2);
        flightSim.setCamera('chase');
      } else if (SHOT === 'night' || SHOT === 'als') {
        const r = RUNWAYS['17C'];
        window.__dfw.setCam(r.xN - 30, 14, r.zN - 90, r.xN, 1, r.zN + 10, 'none');
      } else if (SHOT === 'track-clear') {
        window.__dfw.warp(8);
        const d = L.terms.D;
        window.__dfw.setCam(d.x + 22, 10.8, d.z + 18, d.x, 8.6, d.z, 'none');
      } else {
        window.__dfw.setCam(40, 420, 640, 0, 0, 20, 'overview');
      }
      if (SHOT === 'fly-picker') {
        flightSim.openPicker();
      } else if (SHOT === 'fly-roll' || SHOT === 'fly-jet') {
        flightSim.start({ name: '737 MAX 8', air: false, cam: 'chase', script: 'takeoff' });
        flightSim.setControls({ throttle: 1, script: 'takeoff' });
        flightSim.warp(SHOT === 'fly-roll' ? 4.2 : 14);
        flightSim.setCamera('chase');
      } else if (SHOT === 'fly-chase') {
        flightSim.start({ name: 'A321NEO', air: false, cam: 'chase', script: 'takeoff' });
        flightSim.warp(12);
        flightSim.setCamera('chase');
      } else if (SHOT === 'fly-cockpit') {
        flightSim.start({ name: 'E175', air: false, cam: 'cockpit', script: 'takeoff' });
        flightSim.warp(11);
        flightSim.setCamera('cockpit');
      } else if (SHOT === 'jet-livery' || SHOT === 'gates') {
        window.__dfw.setCam(-36, 14, 28, -18, 2, 4, 'none');
      } else if (SHOT === 'jets-air') {
        window.__dfw.warp(22);
        window.__dfw.setCam(215, 40, 90, -10, 24, -15, 'none');
      }
    }
  }
  requestAnimationFrame(frame);
}
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); if (composer) composer.setSize(innerWidth, innerHeight); });
setInterval(tickClock, 1000); tickClock();
// screenshot helpers
window.__dfw.focus = (k) => { flyTo(k); };
window.__dfw.ui = () => ({
  atc: !!document.getElementById('atc'),
  atcCards: document.querySelectorAll('.atc-card, .atc-stack, #atc-play').length,
  stacks: Object.fromEntries(Object.keys(panels).map(k => [k, {
    role: panels[k].t2.textContent, chip: panels[k].chip.textContent, mini: panels[k].mini.textContent,
    cards: panels[k].stack.querySelectorAll('.pc-card').length,
    previews: panels[k].side.style.display !== 'none' && panels[k].side.querySelectorAll('img').length,
  }])),
  machines: (state && state.machines) || {},
});

window.__dfw.chase = (seg = 3, dmin = 40, dmax = 1e9) => { const f = flights.find(f => f.kind === 'dep' && f.i === seg && f.d > dmin && f.d < dmax); if (!f) return false; followF = f; focus = 'none'; const p = f.p.obj.position, sd = Math.sign(p.x); window.__dfw.setCam(p.x + sd * 16, p.y + 4, p.z + 20, p.x, p.y + 1.5, p.z - 2, 'none'); return true; };
window.__dfw.releaseAll = () => flights.forEach(f => f.release = true);
window.__dfw.air = () => planes.filter(p => p.obj && p.obj.position.y > 2).map(p => ({ kind: p.kind, jet: !!p.jet, x: +p.obj.position.x.toFixed(1), y: +p.obj.position.y.toFixed(1), z: +p.obj.position.z.toFixed(1) }));
window.__dfw.stats = () => ({ fps: window.__dfw.fps, flights: flights.map(f => f.kind + ':' + f.term + ':' + f.i + (f.holding ? 'H' : '') + (f.p && f.p.jet ? '' : 'B')), planes: planes.length, jets: planes.filter(p => p.jet).length, biplanes: planes.filter(p => !p.jet).length, airborne: flights.filter(f => f.alive && f.p && f.p.obj.position.y > 2).length, airborneJets: flights.filter(f => f.alive && f.p && f.p.jet && f.p.obj.position.y > 2).length, airborneBiplanes: flights.filter(f => f.alive && f.p && !f.p.jet && f.p.obj.position.y > 2).length, parked: Object.keys(T).reduce((n, k) => n + T[k].gates.filter(g => g.plane).length, 0), kinds: planes.reduce((m, p) => { m[p.kind] = (m[p.kind] || 0) + 1; return m; }, {}), vehicles: world.road && world.road.traffic ? world.road.traffic.count : 0, trains: world.road && world.road.skylink ? world.road.skylink.trains.length : 0 });
window.__dfw.trains = () => (world.road.skylink.trains || []).map(tr => ({ u: +tr.u.toFixed(3), dwell: +tr.dwell.toFixed(2), v: +tr.v.toFixed(2), x: +tr.obj.position.x.toFixed(1), y: +tr.obj.position.y.toFixed(1), z: +tr.obj.position.z.toFixed(1) }));
window.__dfw.setCam = (px, py, pz, tx, ty, tz, fk) => { cinematic = false; followF = null; fly = null; focus = fk || null; controls.maxPolarAngle = Math.PI / 2; camera.position.set(px, py, pz); controls.target.set(tx, ty, tz); controls.update(); };
window.__dfw.warp = (sec) => { for (let i = 0; i < sec * 30; i++) { const dt = 1 / 30; tAcc += dt; world.update(tAcc, dt); tickAmbient(dt); for (let j = flights.length - 1; j >= 0; j--) { flights[j].update(dt, tAcc); if (!flights[j].alive) flights.splice(j, 1); } } };
const flightSim = createFlightSim({
  scene, camera, controls, renderer, planes, L, world,
  newPlane, removePlane, protoIndex, protoCount,
});
window.__dfw.flight = flightSim;

window.__dfw.applyPublic = acceptSnapshot;
window.__dfw.setWaiting = setWaiting;
say('CLEARED FOR TAKEOFF');
frame();
if (PUBLIC && Q.get('nfb') !== '1') startFirebase();
else if (PUBLIC) { setWaiting(true, 'waiting for data'); tickFresh(); }
