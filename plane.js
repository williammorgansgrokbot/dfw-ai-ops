// Ambient mix: barnstorming-era biplanes and current-day jets for the DFW monitor.
// Models: TRELLIS.2 GLBs from Z-Image refs (static/models/bp_*_game.glb and jt_*_game.glb).
// Normalised at load: nose -> +Z, up -> +Y, wheels on y = 0, wingspan = per-type span.
// Jet spans are compressed to the old biplane scale (~8.2 for a 737) so they fit the
// shortened terminals and gates, while keeping real-world relative sizes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Flight params are scaled down with the models: still a bit jet-like vs the old biplanes.
const JET_NARROW = { stall: 20, vr: 24, thrust: 40, pitchRate: 0.24, rollRate: 0.50, gThrust: 8.8, vlift: 30, cd: 0.0078 };
const JET_WIDE   = { stall: 21, vr: 25, thrust: 42, pitchRate: 0.20, rollRate: 0.42, gThrust: 8.2, vlift: 32, cd: 0.0074 };
const JET_REGIONAL = { stall: 19, vr: 23, thrust: 38, pitchRate: 0.26, rollRate: 0.55, gThrust: 9.0, vlift: 29, cd: 0.0080 };
const BIPLANE_FLIGHT = { stall: 12, vr: 16, thrust: 22, pitchRate: 0.32, rollRate: 0.62, gThrust: 11, vlift: 22, cd: 0.012 };
// 737 MAX 8 real span 117.8 ft → 8.2 units (Stearman biplane span is 8.5).
export const SPAN_737 = 8.2;
export const SPAN_BIPLANE = 8.5;
const MODELS = [
  { name: 'FOKKER', file: 'models/bp_fokker_1_game.glb', hint: [-1, 1], span: 8.5, jet: false, flight: BIPLANE_FLIGHT },
  { name: 'STEARMAN', file: 'models/bp_stearman_1_game.glb', hint: [0, 1], aligned: true, span: 8.5, jet: false, flight: BIPLANE_FLIGHT },
  { name: 'JENNY', file: 'models/bp_jenny_1_game.glb', hint: [0, 1], aligned: true, span: 8.5, jet: false, flight: BIPLANE_FLIGHT },
  { name: 'CAMEL', file: 'models/bp_camel_0_game.glb', hint: [-1, 1], span: 8.5, jet: false, flight: BIPLANE_FLIGHT },
  { name: '737 MAX 8', file: 'models/jt_737max8_game.glb', hint: [0, 1], aligned: true, span: 8.20, jet: true, livery: 'American', flight: JET_NARROW },
  { name: 'A321NEO', file: 'models/jt_a321neo_game.glb', hint: [-1, 0], aligned: true, span: 8.18, jet: true, livery: 'Solar Air', flight: JET_NARROW },
  { name: '787-9', file: 'models/jt_789_game.glb', hint: [-1, 0], aligned: true, span: 13.73, jet: true, livery: 'Nightbird', flight: JET_WIDE },
  { name: 'E175', file: 'models/jt_e175_game.glb', hint: [-1, 0], aligned: true, span: 6.55, jet: true, livery: 'Citrus Air', flight: JET_REGIONAL },
];
const PROTOS = [];   // { name, root (normalised Group), prop: Vector3 nose position, propR }

function allVerts(root) {
  const out = []; root.updateMatrixWorld(true); const v = new THREE.Vector3();
  root.traverse(o => { if (!o.isMesh) return; const p = o.geometry.attributes.position; const step = Math.max(1, Math.floor(p.count / 6000));
    for (let i = 0; i < p.count; i += step) { v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld); out.push(v.clone()); } });
  return out;
}

// rotate so the fuselage points +Z: wingspan = major horizontal PCA axis, fuselage = perpendicular, sign from hint
function normalise(scene, hint, aligned, spanTarget) {
  const root = new THREE.Group(); const inner = new THREE.Group(); root.add(inner); inner.add(scene);
  const want = spanTarget || SPAN_737;
  let vs = allVerts(scene);
  let mx = 0, mz = 0; vs.forEach(p => { mx += p.x; mz += p.z; }); mx /= vs.length; mz /= vs.length;
  let sxx = 0, szz = 0, sxz = 0; vs.forEach(p => { const x = p.x - mx, z = p.z - mz; sxx += x * x; szz += z * z; sxz += x * z; });
  const spanAng = 0.5 * Math.atan2(2 * sxz, sxx - szz);             // angle of the major axis from +X
  let nose = new THREE.Vector2(-Math.sin(spanAng), Math.cos(spanAng)); // perpendicular to span
  if (nose.x * hint[0] + nose.y * hint[1] < 0) nose.multiplyScalar(-1);
  if (aligned) nose.set(hint[0], hint[1]);                            // raw GLB already axis-aligned (verified visually)
  inner.rotation.y = -Math.atan2(nose.x, nose.y);                    // yaw of the nose -> 0, i.e. nose on +Z
  inner.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const span = box.max.x - box.min.x, k = want / Math.max(0.001, span);
  inner.scale.setScalar(k); inner.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(inner);
  inner.position.set(-(b2.min.x + b2.max.x) / 2, -b2.min.y, -(b2.min.z + b2.max.z) / 2);
  inner.updateMatrixWorld(true);
  // propeller / nose hub = verts within 4% of the nose, near the centreline
  vs = allVerts(inner); const b3 = new THREE.Box3().setFromObject(inner); const len = b3.max.z - b3.min.z;
  const near = vs.filter(p => p.z > b3.max.z - len * 0.06 && Math.abs(p.x) < want * 0.12);
  const hub = new THREE.Vector3(0, 0, b3.max.z);
  if (near.length) { hub.y = near.reduce((a, p) => a + p.y, 0) / near.length; }
  else hub.y = (b3.max.y - b3.min.y) * 0.45;
  const hgt = b3.max.y - b3.min.y;
  return { root, hub, propR: Math.min(hgt * 0.42, want * 0.16), len, span: want };
}

function matteify(root) {
  root.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = false;
    const m = o.material; if (m && m.isMeshStandardMaterial) { m.metalness = 0; m.roughness = 0.82; m.envMapIntensity = 0; m.needsUpdate = true; } });
}

// ------------------------------------------------------------------ procedural fallback jet (only if every GLB fails)
function proceduralJet(colors) {
  const g = new THREE.Group();
  const M = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0.05 });
  const body = M(colors.body), wing = M(colors.wing), dark = M(0x1a1a1a);
  const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.32, 7.2, 12), body); fus.rotation.x = Math.PI / 2; fus.position.set(0, 1.05, -0.2); g.add(fus);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), body); nose.scale.set(1, 1, 1.4); nose.position.set(0, 1.0, 3.4); g.add(nose);
  const w = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.08, 1.35), wing); w.position.set(0, 0.95, 0.2); g.add(w);
  for (const x of [-2.2, 2.2]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 1.1, 10), dark); e.rotation.x = Math.PI / 2; e.position.set(x, 0.55, 0.15); g.add(e); }
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.3, 0.9), colors.tail || wing); fin.position.set(0, 1.85, -3.2); g.add(fin);
  const stab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 0.7), wing); stab.position.set(0, 1.55, -3.15); g.add(stab);
  for (const x of [-0.85, 0.85]) { const wh = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 12), dark); wh.rotation.z = Math.PI / 2; wh.position.set(x, 0.22, 0.7); g.add(wh); }
  const nw = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 10), dark); nw.rotation.z = Math.PI / 2; nw.position.set(0, 0.16, 2.6); g.add(nw);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  const root = new THREE.Group(); root.add(g);
  return { root, hub: new THREE.Vector3(0, 1.0, 3.55), propR: 0, len: 7.4, span: 8.2, jet: true };
}

export async function loadBiplanes() {
  const loader = new GLTFLoader(); const errors = [];
  await Promise.all(MODELS.map(async (m) => {
    try { const g = await loader.loadAsync(m.file); matteify(g.scene); const n = normalise(g.scene, m.hint, m.aligned, m.span); PROTOS.push({ name: m.name, jet: !!m.jet, livery: m.livery || '', flight: m.flight || null, ...n }); }
    catch (e) { errors.push(m.name + ': ' + e.message); }
  }));
  if (!PROTOS.some(p => p.jet)) {
    PROTOS.push({ name: '737 MAX 8', jet: true, livery: 'American', flight: JET_NARROW, ...proceduralJet({ body: 0xc0c4c8, wing: 0xc8ccd0, tail: 0xb3121b }) });
  }
  const ORDER = ['737 MAX 8', 'A321NEO', '787-9', 'E175', 'FOKKER', 'STEARMAN', 'JENNY', 'CAMEL'];
  PROTOS.sort((a, b) => (ORDER.indexOf(a.name) + 99) - (ORDER.indexOf(b.name) + 99));
  return { count: PROTOS.length, names: PROTOS.map(p => p.name), errors };
}

const bladeMat = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.75 });
const discMat = new THREE.MeshBasicMaterial({ color: 0x3a2a1a, transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide });
const hubMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.6 });

export class Airliner {           // name kept so main.js does not change
  constructor(_env, idx) {
    const P = PROTOS[idx % PROTOS.length];
    this.kind = P.name;
    this.jet = !!P.jet;
    this.livery = P.livery || '';
    this.flight = P.flight || null;
    this.span = P.span || SPAN_737;
    this.len = P.len || 6;
    this.obj = new THREE.Group();
    this.body = P.root.clone(true); this.obj.add(this.body);   // shares geometry + materials
    this.phase = Math.random() * 10; this.lights = 0.35; this.taxiLight = 0; this.rpm = 0;
    this.prop = null; this.disc = null;
    if (!this.jet) {
      this.prop = new THREE.Group(); this.prop.position.copy(P.hub).add(new THREE.Vector3(0, 0, 0.08)); this.obj.add(this.prop);
      const r = P.propR;
      for (const a of [0, Math.PI]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.16, r, 0.05), bladeMat); b.position.y = r / 2; const piv = new THREE.Group(); piv.rotation.z = a; piv.add(b); this.prop.add(piv); }
      this.prop.add(new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 8), hubMat));
      this.disc = new THREE.Mesh(new THREE.CircleGeometry(r, 28), discMat.clone()); this.prop.add(this.disc);
    }
  }
  update(t, dt = 1 / 60) {
    if (!this.prop) return;
    const on = this.taxiLight > 0.05 || this.lights > 0.6;
    this.rpm += ((on ? 1 : 0) - this.rpm) * Math.min(1, dt * 1.5);
    this.prop.rotation.z += this.rpm * 38 * dt;
    this.disc.material.opacity = 0.3 * Math.min(1, Math.max(0, this.rpm - 0.4) * 2.5);
    this.prop.children.forEach(c => { if (c !== this.disc && c.children.length) c.visible = this.rpm < 0.55; });   // fast: show only the blur disc
  }
}

export const LIVERY_COUNT = 4;
export function protoCount() { return PROTOS.length; }
export function protoIndex(name) {
  const u = String(name).toUpperCase();
  const i = PROTOS.findIndex(p => p.name.toUpperCase() === u);
  return i >= 0 ? i : 0;
}
export function protoNames() { return PROTOS.map(p => p.name); }
export function protoList() { return PROTOS.map(p => ({ name: p.name, jet: !!p.jet, livery: p.livery || '', span: p.span || SPAN_737 })); }
export function protoIsJet(i) { return !!(PROTOS[i] && PROTOS[i].jet); }
export function biplaneCount() { return PROTOS.filter(p => !p.jet).length; }
export const loadAircraft = loadBiplanes;
