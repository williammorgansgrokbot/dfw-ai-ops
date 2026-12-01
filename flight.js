// Arcade-but-plausible player flight for the DFW biplane monitor.
// Nose convention matches plane.js: local +Z is forward, +Y up, wheels on y = 0.
// Three.js Object3D.lookAt aims +Z at the target, so identity yaw = nose south (+Z).
import * as THREE from 'three';
import { RUNWAYS } from './geo.js';

const Y0 = 0.02;
const PS = 1.0;
const STALL = 18;          // units / s  (~40 kt)
const VR = 22;             // rotate speed
const G = 20;
const THRUST_MAX = 36;
const CD = 0.0084;
const VLIFT = 28;          // level-flight trim speed at trim AoA
const TRIM_AOA = 0.12;
const KT = 2.2;            // display knots per unit/s
const FT = 10;             // display feet per unit of altitude
const SOFT_R = 900;
const HARD_R = 1600;
const CAMS = ['chase', 'cockpit', 'orbit'];

function hdgFromNorth(heading) {
  // heading is aviation radians, 0 = north (−Z), clockwise
  return (heading + Math.PI * 2) % (Math.PI * 2);
}
function headingDeg(heading) {
  return Math.round((hdgFromNorth(heading) * 180 / Math.PI) + 360) % 360;
}

function setAttitude(obj, heading, pitch, bank) {
  // YXZ: yaw so +Z faces the heading, then pitch (nose up = −X), then bank (right-wing-down = −Z)
  obj.rotation.order = 'YXZ';
  obj.rotation.set(-pitch, Math.PI - heading, -bank);
}

class EngineSound {
  constructor() {
    this.ctx = null;
    this.muted = (typeof localStorage !== 'undefined' && localStorage.getItem('dfw-eng-mute') === '1');
  }
  ensure() {
    if (this.ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = new AC();
    this.ctx = ctx;
    this.osc = ctx.createOscillator();
    this.osc.type = 'sawtooth';
    this.osc.frequency.value = 42;
    this.filt = ctx.createBiquadFilter();
    this.filt.type = 'lowpass';
    this.filt.frequency.value = 420;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = ctx.createBufferSource();
    this.noise.buffer = buf;
    this.noise.loop = true;
    this.nf = ctx.createBiquadFilter();
    this.nf.type = 'bandpass';
    this.nf.frequency.value = 780;
    this.ng = ctx.createGain();
    this.ng.gain.value = 0;
    this.osc.connect(this.filt).connect(this.gain).connect(ctx.destination);
    this.noise.connect(this.nf).connect(this.ng).connect(ctx.destination);
    this.osc.start();
    this.noise.start();
    return true;
  }
  set(throttle, running, jet = false) {
    if (!running || this.muted) {
      if (this.gain) {
        this.gain.gain.value = 0;
        this.ng.gain.value = 0;
      }
      return;
    }
    if (!this.ensure()) return;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    const t = Math.max(0, Math.min(1, throttle));
    if (jet) {
      this.osc.type = 'sine';
      this.osc.frequency.value = 52 + t * 140;
      this.filt.frequency.value = 480 + t * 1800;
      this.gain.gain.value = 0.012 + t * 0.04;
      this.ng.gain.value = 0.016 + t * 0.055;
      this.nf.frequency.value = 900 + t * 1100;
    } else {
      this.osc.type = 'sawtooth';
      this.osc.frequency.value = 36 + t * 78;
      this.filt.frequency.value = 280 + t * 980;
      this.gain.gain.value = 0.018 + t * 0.055;
      this.ng.gain.value = 0.012 + t * 0.045;
      this.nf.frequency.value = 520 + t * 700;
    }
  }
  stop() { this.set(0, false); }
  toggle() {
    this.muted = !this.muted;
    try { localStorage.setItem('dfw-eng-mute', this.muted ? '1' : '0'); } catch (e) { /* private */ }
    if (this.muted) this.stop();
    return this.muted;
  }
}

export function createFlightSim(ctx) {
  const {
    scene, camera, controls, renderer, planes, L, world,
    newPlane, removePlane, protoIndex, protoCount,
  } = ctx;

  const keys = Object.create(null);
  const inp = { pitch: 0, roll: 0, yaw: 0, thrDir: 0, brakes: false, mouseP: 0, mouseR: 0 };
  const engine = new EngineSound();

  let active = false;
  let plane = null;
  let spawned = false;
  let camMode = 0;
  let autoLevel = false;
  let scriptName = null;
  let tFly = 0;
  let throttle = 0;
  let heading = Math.PI;     // south, runway 17
  let pitch = 0, bank = 0;
  let vel = new THREE.Vector3();
  let onGround = true;
  let stall = false;
  let crashT = 0;
  let warn = '';
  let warnT = 0;
  let turnBack = false;
  let mouseLook = false;
  let savedCam = null;
  const puffs = [];
  const _fwd = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _look = new THREE.Vector3();
  const _want = new THREE.Vector3();
  const _tmp = new THREE.Vector3();
  const _q = new THREE.Quaternion();

  const els = {
    picker: document.getElementById('fly-picker'),
    grid: document.getElementById('fp-grid'),
    hud: document.getElementById('fly-hud'),
    help: document.getElementById('fly-help'),
    msg: document.getElementById('fly-msg'),
    stall: document.getElementById('fly-stall'),
    warn: document.getElementById('fly-warn'),
    as: document.getElementById('fly-as-v'),
    alt: document.getElementById('fly-alt-v'),
    hdg: document.getElementById('fly-hdg-v'),
    vs: document.getElementById('fly-vs-v'),
    thr: document.getElementById('fly-thr-fill'),
    thrN: document.getElementById('fly-thr-n'),
    adi: document.getElementById('fly-adi-ball'),
    camL: document.getElementById('fly-cam-lbl'),
    type: document.getElementById('fly-type'),
    mute: document.getElementById('fly-mute'),
    auto: document.getElementById('fly-auto'),
    inv: document.getElementById('fly-inv'),
    pad: document.getElementById('fly-pad'),
    btn: document.getElementById('btn-fly'),
  };

  function toast(text, dur = 2.4) {
    warn = text; warnT = dur;
    if (els.msg) { els.msg.textContent = text; els.msg.classList.add('on'); }
  }
  function clearToast() {
    warn = ''; warnT = 0;
    if (els.msg) els.msg.classList.remove('on');
  }

  function spawnPos(air) {
    const r = RUNWAYS['17L'];
    const x = r.xN, zN = r.zN;
    if (air) return { x: (r.xN + r.xS) / 2, y: 80, z: (r.zN + r.zS) / 2 - 40, heading: Math.PI, speed: 48, throttle: 0.72, air: true };
    return { x, y: Y0, z: zN + 8, heading: Math.PI, speed: 0, throttle: 0.9, air: false };
  }

  function applyPose() {
    if (!plane) return;
    plane.obj.scale.setScalar(PS);
    setAttitude(plane.obj, heading, pitch, bank);
    plane.obj.position.y = Math.max(onGround ? Y0 : -20, plane.obj.position.y);
  }

  function fwdUp() {
    // +Z local (nose) after attitude
    _fwd.set(Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), -Math.cos(heading) * Math.cos(pitch));
    _right.set(Math.cos(heading) * Math.cos(bank) + Math.sin(heading) * Math.sin(pitch) * Math.sin(bank),
      Math.cos(pitch) * Math.sin(bank),
      Math.sin(heading) * Math.cos(bank) - Math.cos(heading) * Math.sin(pitch) * Math.sin(bank));
    _up.crossVectors(_right, _fwd).normalize();
    _right.crossVectors(_fwd, _up).normalize();
    _fwd.normalize();
  }

  function puffAt(pos, n = 14) {
    const g = new THREE.Group();
    g.position.copy(pos);
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x8a7a68, transparent: true, opacity: 0.7, depthWrite: false });
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.55 + Math.random() * 1.3, 8, 6), mat);
      s.position.set((Math.random() - 0.5) * 3.2, Math.random() * 1.2, (Math.random() - 0.5) * 3.2);
      s.userData.v = new THREE.Vector3((Math.random() - 0.5) * 5, 3 + Math.random() * 6, (Math.random() - 0.5) * 5);
      g.add(s);
    }
    scene.add(g);
    puffs.push({ g, t: 0, life: 1.25 });
  }

  function tickPuffs(dt) {
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i];
      p.t += dt;
      const u = p.t / p.life;
      p.g.children.forEach((s) => {
        s.position.addScaledVector(s.userData.v, dt);
        s.userData.v.y -= 8 * dt;
        s.scale.setScalar(1 + u * 1.8);
        s.material.opacity = 0.7 * (1 - u);
      });
      if (p.t >= p.life) {
        p.g.children.forEach((s) => { s.geometry.dispose(); s.material.dispose(); });
        scene.remove(p.g);
        puffs.splice(i, 1);
      }
    }
  }

  function resetToRunway(reason) {
    const sp = spawnPos(false);
    if (plane) {
      puffAt(plane.obj.position.clone());
      plane.obj.position.set(sp.x, sp.y, sp.z);
    }
    heading = sp.heading; pitch = 0; bank = 0;
    vel.set(0, 0, 0);
    throttle = 0; onGround = true; stall = false; crashT = 0;
    applyPose();
    toast(reason || 'RESET — RUNWAY 17L');
  }

  function softHit(pos) {
    // towers (cylinder) and terminal horseshoes
    const hits = [];
    const towers = (world && world.towers) || {};
    for (const k of ['E', 'W', 'C']) {
      const tw = towers[k];
      if (!tw || !tw.spec) continue;
      const dx = pos.x - tw.spec.x, dz = pos.z - tw.spec.z;
      const r = 7.5, h = (tw.spec.h || 50) + 12;
      const d = Math.hypot(dx, dz);
      if (d < r + 4 && pos.y < h) hits.push({ dx, dz, d, r: r + 4, kind: 'TOWER' });
    }
    const terms = L.terms;
    for (const k in terms) {
      const t = terms[k];
      const cx = t.x != null ? t.x : t.side * L.cx, cz = t.z;
      const dx = pos.x - cx, dz = pos.z - cz;
      const d = Math.hypot(dx, dz);
      if (d < 26 && pos.y < 16) hits.push({ dx, dz, d, r: 26, kind: 'TERMINAL ' + k });
    }
    return hits[0] || null;
  }

  // ------------------------------------------------------------------ gamepad (Xbox / standard mapping)
  // Standard: axes[0]/[1] left stick, axes[2]/[3] right stick, buttons[6]/[7] LT/RT analog.
  // Safari / some macOS Xbox drivers leave trigger values at 0 on the buttons and put
  // them on axes[4]/[5] (or 2/5 when mapping is not "standard"). Always re-fetch
  // getGamepads() each frame. Stick back (axes[1] > 0) = nose up; INV flips that.
  const DEAD = 0.15;
  const axisMode = Object.create(null);
  const padHeld = Object.create(null);
  let stickInvert = false;
  try { stickInvert = localStorage.getItem('dfw-stick-invert') === '1'; } catch (e) { /* private */ }
  let pickerIndex = 0;
  let padCache = { connected: false, pitch: 0, roll: 0, yaw: 0, brakes: false, rt: 0, lt: 0, name: '' };

  function deadz(v) {
    const a = Number(v) || 0;
    return Math.abs(a) < DEAD ? 0 : a;
  }
  function btnVal(buttons, i) {
    const b = buttons && buttons[i];
    if (!b) return 0;
    if (typeof b.value === 'number' && b.value > 0) return Math.max(0, Math.min(1, b.value));
    return b.pressed ? 1 : 0;
  }
  function btnOn(buttons, i) {
    const b = buttons && buttons[i];
    return !!(b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5)));
  }
  function axisTrigger(axes, i) {
    if (!axes || axes[i] == null || !Number.isFinite(axes[i])) return 0;
    const a = axes[i];
    if (a < -0.02) axisMode[i] = 'signed';
    if (axisMode[i] === 'signed') return Math.max(0, Math.min(1, (a + 1) / 2));
    return Math.max(0, Math.min(1, a));
  }
  function padEdge(id, pressed) {
    const was = !!padHeld[id];
    padHeld[id] = !!pressed;
    return !!pressed && !was;
  }
  function pickerIsOpen() { return !!(els.picker && !els.picker.hidden); }
  function helpIsOpen() { return !!(els.help && !els.help.hidden); }

  function setPadBadge(on, name) {
    padCache.connected = !!on;
    padCache.name = name || padCache.name;
    if (els.pad) {
      els.pad.hidden = !on;
      els.pad.classList.toggle('on', !!on);
      els.pad.textContent = on ? 'CONTROLLER CONNECTED' : '';
    }
  }

  function highlightPicker(i) {
    if (!els.grid) return;
    const btns = pickerButtons();
    if (!btns.length) return;
    pickerIndex = ((i % btns.length) + btns.length) % btns.length;
    btns.forEach((b, j) => b.classList.toggle('sel', j === pickerIndex));
    const b = btns[pickerIndex];
    if (b && b.scrollIntoView) b.scrollIntoView({ block: 'nearest' });
  }

  function isAirStart() {
    const el = document.querySelector('input[name="fp-start"]:checked');
    return !!(el && el.value === 'air');
  }

  function confirmPicker() {
    if (!els.grid) return;
    const btns = pickerButtons();
    const b = btns[pickerIndex] || btns[0];
    if (!b) return;
    const name = b.dataset.name;
    const air = isAirStart();
    closePicker();
    start({ name, air });
  }

  function cycleStartMode() {
    const boxes = [...document.querySelectorAll('input[name="fp-start"]')];
    if (boxes.length < 2) return;
    const i = boxes.findIndex((x) => x.checked);
    const n = boxes[(i + 1) % boxes.length];
    if (n) n.checked = true;
  }

  function handlePadMenu(pad) {
    const B = pad.buttons || [];
    // A or Start dismisses help
    if (helpIsOpen() && (padEdge('helpA', btnOn(B, 0)) || padEdge('helpS', btnOn(B, 9)))) {
      closeHelp();
      return;
    }
    if (pickerIsOpen()) {
      if (padEdge('du', btnOn(B, 12)) || padEdge('dl', btnOn(B, 14))) highlightPicker(pickerIndex - 1);
      if (padEdge('dd', btnOn(B, 13)) || padEdge('dr', btnOn(B, 15))) highlightPicker(pickerIndex + 1);
      // left stick as a coarse selector
      const ax0 = deadz(pad.axes && pad.axes[0]), ax1 = deadz(pad.axes && pad.axes[1]);
      if (padEdge('su', ax1 < -0.6)) highlightPicker(pickerIndex - 2);
      if (padEdge('sd', ax1 > 0.6)) highlightPicker(pickerIndex + 2);
      if (padEdge('sl', ax0 < -0.6)) highlightPicker(pickerIndex - 1);
      if (padEdge('sr', ax0 > 0.6)) highlightPicker(pickerIndex + 1);
      if (padEdge('air', btnOn(B, 3))) cycleStartMode(); // Y toggles 17L / air start
      if (padEdge('ok', btnOn(B, 0)) || padEdge('okS', btnOn(B, 9))) { confirmPicker(); return; }
      if (padEdge('cancelB', btnOn(B, 1)) || padEdge('cancelV', btnOn(B, 8))) { closePicker(); return; }
      return;
    }
    // View/Back exits flight, or closes help/picker (already handled)
    if (active && padEdge('back', btnOn(B, 8))) { exit(); return; }
    // X or Start opens the picker when not flying
    if (!active && (padEdge('openX', btnOn(B, 2)) || padEdge('openS', btnOn(B, 9)))) {
      openPicker();
      return;
    }
    if (!active) return;
    if (padEdge('cam', btnOn(B, 3))) cycleCam();
    if (padEdge('al', btnOn(B, 1))) autoLevel = !autoLevel;
  }

  function pollPad(dt, edges) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad = null;
    for (let i = 0; i < pads.length; i++) if (pads[i] && pads[i].connected) { pad = pads[i]; break; }
    if (!pad) {
      setPadBadge(false);
      padCache.pitch = padCache.roll = padCache.yaw = 0;
      padCache.brakes = false; padCache.rt = padCache.lt = 0;
      return null;
    }
    setPadBadge(true, pad.id || 'Gamepad');
    const ax = pad.axes || [];
    const B = pad.buttons || [];
    // sticks: standard mapping, deadzone 0.15
    const roll = deadz(ax[0]);
    // axes[1] positive = stick back = nose up (flight-sim). Invert option flips it.
    const rawP = deadz(ax[1]);
    const pitch = stickInvert ? -rawP : rawP;
    let yaw = deadz(ax[2]);
    if (btnOn(B, 4)) yaw -= 1;
    if (btnOn(B, 5)) yaw += 1;
    yaw = Math.max(-1, Math.min(1, yaw));
    // Triggers: standard buttons[6]/[7].value, plus axes 4/5 for Safari / macOS Xbox
    let lt = Math.max(btnVal(B, 6), axisTrigger(ax, 4));
    let rt = Math.max(btnVal(B, 7), axisTrigger(ax, 5));
    if ((pad.mapping || '') !== 'standard' && lt < 0.05 && rt < 0.05) {
      lt = Math.max(lt, axisTrigger(ax, 2));
      rt = Math.max(rt, axisTrigger(ax, 5));
    }
    padCache = { connected: true, pitch, roll, yaw, brakes: btnOn(B, 0), rt, lt, name: pad.id || 'Gamepad' };
    // RT is a gas pedal: sets throttle to the trigger value (does not snap to 0 on release).
    // LT cuts throttle toward zero.
    if (rt > 0.04) throttle = Math.max(throttle, Math.min(1, rt));
    if (lt > 0.04) throttle = Math.min(throttle, Math.max(0, 1 - lt));
    if (edges) handlePadMenu(pad);
    return pad;
  }

  addEventListener('gamepadconnected', (e) => { setPadBadge(true, e.gamepad && e.gamepad.id); pollPad(0, false); });
  addEventListener('gamepaddisconnected', () => { pollPad(0, false); });

  function controlAxes(dt) {
    let pitchI = (keys.KeyS ? -1 : 0) + (keys.KeyW ? 1 : 0) + (keys.ArrowDown ? -1 : 0) + (keys.ArrowUp ? 1 : 0);
    let rollI = (keys.KeyA ? -1 : 0) + (keys.KeyD ? 1 : 0);
    let yawI = (keys.KeyQ ? -1 : 0) + (keys.KeyE ? 1 : 0) + (keys.ArrowLeft ? -1 : 0) + (keys.ArrowRight ? 1 : 0);
    pitchI += padCache.pitch; rollI += padCache.roll; yawI += padCache.yaw;
    pitchI += inp.mouseP; rollI += inp.mouseR;
    pitchI = Math.max(-1, Math.min(1, pitchI));
    rollI = Math.max(-1, Math.min(1, rollI));
    yawI = Math.max(-1, Math.min(1, yawI));
    let thrDir = 0;
    if (keys.ShiftLeft || keys.ShiftRight || keys.Equal || keys.NumpadAdd || keys.KeyR || keys.KeyT || keys.PageUp) thrDir += 1;
    if (keys.ControlLeft || keys.ControlRight || keys.KeyZ || keys.Minus || keys.NumpadSubtract || keys.PageDown) thrDir -= 1;
    const brakes = !!(keys.KeyB || padCache.brakes);
    return { pitchI, rollI, yawI, thrDir, brakes };
  }

  function runScript() {
    if (scriptName !== 'takeoff') return null;
    const y = plane ? plane.obj.position.y : 0;
    const spd = vel.length();
    const out = { pitchI: 0, rollI: 0, yawI: 0, thrDir: 0, brakes: false, throttle: 1 };
    // hold a shallow target pitch so the demo stays around the field
    const hold = (want) => Math.max(-1, Math.min(1, (want - pitch) / 0.10));
    const F = fp();
    if (onGround) {
      out.pitchI = spd > F.vr ? 0.50 : 0;
    } else if (y < 8) {
      out.pitchI = hold(0.12);
    } else if (y < 30) {
      out.pitchI = hold(0.10);
      out.rollI = (bank > -0.26) ? -0.16 : 0;
    } else {
      out.pitchI = hold(0.08);
      out.rollI = (bank > -0.26) ? -0.14 : 0;
    }
    return out;
  }

  function fp() {
    const f = (plane && plane.flight) || {};
    return {
      stall: f.stall ?? STALL,
      vr: f.vr ?? VR,
      thrust: f.thrust ?? THRUST_MAX,
      pitchRate: f.pitchRate ?? 0.32,
      rollRate: f.rollRate ?? 0.70,
      gThrust: f.gThrust ?? 9.6,
      vlift: f.vlift ?? VLIFT,
      cd: f.cd ?? CD,
    };
  }

  function physics(dt) {
    if (!plane) return;
    const F = fp();
    const scripted = runScript();
    const c = scripted || controlAxes(dt);
    if (scripted && scripted.throttle != null) throttle = scripted.throttle;
    else throttle = Math.max(0, Math.min(1, throttle + c.thrDir * dt * 1.15));
    // first back-pressure / W on the runway punches the throttle so a takeoff does not stall at idle
    if (onGround && !scripted && c.pitchI > 0.2 && throttle < 0.45) throttle = 1;

    if (crashT > 0) {
      crashT -= dt;
      vel.multiplyScalar(Math.max(0, 1 - dt * 2));
      if (crashT <= 0) resetToRunway('HARD LANDING — RESET 17L');
      applyPose();
      return;
    }

    fwdUp();
    const pos = plane.obj.position;
    const spd = vel.length();
    const horiz = Math.hypot(vel.x, vel.z);
    const gamma = Math.atan2(vel.y, Math.max(0.1, horiz));
    let aoa = pitch - gamma;
    if (onGround) aoa = pitch;

    // auto-level: gentle, only when the stick is mostly released
    if (autoLevel && !scripted && Math.abs(c.pitchI) < 0.15 && Math.abs(c.rollI) < 0.15) {
      bank += -bank * Math.min(1, dt * 1.5);
      const want = onGround ? 0 : 0.06;
      pitch += (want - pitch) * Math.min(1, dt * 0.8);
    }

    // control authority grows with airspeed
    const auth = onGround ? 0.45 : (0.35 + 0.65 * Math.min(1, spd / 40));
    pitch += c.pitchI * F.pitchRate * auth * dt;
    if (onGround) {
      // rotate after Vr; squat otherwise
      const maxP = spd > F.vr - 4 ? 0.22 : 0.05;
      pitch = Math.max(0, Math.min(maxP, pitch));
      bank += -bank * Math.min(1, dt * 6);
      heading += c.yawI * (1.5 / (1 + spd * 0.1)) * dt;
    } else {
      bank += c.rollI * F.rollRate * auth * dt;
      bank = Math.max(-0.70, Math.min(0.70, bank));
      pitch = Math.max(-0.32, Math.min(0.32, pitch));
      // coordinated bank-to-turn + rudder
      const vTurn = Math.max(spd, 8);
      heading += (Math.sin(bank) * Math.min(0.9, vTurn / 40) + c.yawI * 0.45) * dt;
    }

    stall = !onGround && (spd < F.stall || aoa > 0.28);
    if (stall) {
      // nose drops, lift collapses
      pitch -= 0.55 * dt * (spd < F.stall ? (1 - spd / F.stall) : 1);
      aoa = pitch - gamma;
    }

    // forces
    const thrust = throttle * F.thrust;
    let clMul = 1;
    if (spd < F.stall) clMul *= Math.max(0.12, (spd / F.stall) * (spd / F.stall));
    if (aoa > 0.26) clMul *= Math.max(0.12, 1 - (aoa - 0.26) / 0.28);
    if (aoa < -0.12) clMul *= 0.65;
    const lift = onGround
      ? 0
      : (G / (F.vlift * F.vlift)) * spd * spd * ((aoa + TRIM_AOA) / TRIM_AOA) * clMul;
    const drag = F.cd * spd * spd * (1 + Math.abs(aoa) * 1.8);

    if (!onGround) {
      vel.addScaledVector(_fwd, thrust * dt);
      if (spd > 0.05) vel.addScaledVector(vel, -drag * dt / Math.max(spd, 0.2));
      // lift perpendicular to the flight path, in the wing plane (banks the lift vector)
      if (spd > 1) {
        _tmp.copy(vel).normalize();
        _tmp.crossVectors(_right, _tmp).normalize();
        vel.addScaledVector(_tmp, lift * dt);
      }
      vel.y -= G * dt;
    } else {
      // ground roll is along the heading, not the pitched nose, so holding
      // back-pressure (W / stick back) during the roll does not bleed speed.
      const hx = Math.sin(heading), hz = -Math.cos(heading);
      const along = vel.x * hx + vel.z * hz;
      const gThrust = throttle * F.gThrust;
      const acc = gThrust - (c.brakes ? 18 : 2.6) - (throttle < 0.05 ? 1.2 : 0);
      const vNew = Math.max(0, along + acc * dt);
      vel.set(hx * vNew, 0, hz * vNew);
      pos.y = Y0;
    }

    pos.addScaledVector(vel, dt);

    // takeoff: at rotate speed, any gentle back pressure lifts off
    if (onGround && spd > F.vr && (pitch > 0.04 || c.pitchI > 0.2)) {
      onGround = false;
      vel.y = Math.max(vel.y, 2.4);
      pos.y = Y0 + 0.25;
    }

    // landing / crash
    if (!onGround && pos.y <= Y0) {
      const vs = vel.y;
      const hard = vs < -13 || Math.abs(bank) > 0.42 || pitch < -0.15;
      const firm = vs < -8;
      pos.y = Y0;
      if (hard) {
        crashT = 0.85;
        puffAt(pos.clone());
        toast('CRASH');
        vel.multiplyScalar(0.3);
        vel.y = 0;
      } else {
        onGround = true;
        vel.y = 0;
        pitch = Math.max(0, pitch * 0.4);
        bank = 0;
        vel.multiplyScalar(firm ? 0.72 : 0.88);
        puffAt(pos.clone(), firm ? 10 : 5);
        toast(firm ? 'FIRM LANDING' : 'TOUCHDOWN', 1.6);
      }
    }

    // bounds
    const r = Math.hypot(pos.x, pos.z * 0.75);
    turnBack = r > SOFT_R || Math.abs(pos.x) > 720 || Math.abs(pos.z) > 1100;
    if (turnBack && warnT <= 0) toast('TURN BACK — FIELD BOUNDARY', 2.2);
    if (r > HARD_R || Math.abs(pos.x) > 1400 || Math.abs(pos.z) > 2000 || pos.y > 600) {
      // gentle push toward the field, or reset if hopeless
      if (r > HARD_R + 400 || pos.y > 700) {
        resetToRunway('OUT OF BOUNDS — RESET 17L');
      } else {
        const home = Math.atan2(-pos.x, pos.z); // heading toward origin? pos south of 0, want north
        const want = Math.atan2(-pos.x, pos.z); // 0 north is atan2(0, +something)?
        // vector toward origin from pos is (-x, -z). Aviation heading of that: atan2(-x, z)? 
        // forward = (sin h, 0, -cos h) should be (-x, -z) normalized
        // sin h = -x/r, -cos h = -z/r => cos h = z/r, h = atan2(-x, z)
        const wantH = Math.atan2(-pos.x, pos.z);
        let dH = wantH - heading;
        while (dH > Math.PI) dH -= Math.PI * 2;
        while (dH < -Math.PI) dH += Math.PI * 2;
        heading += Math.max(-0.7, Math.min(0.7, dH)) * dt * 0.8;
        if (pos.y > 400) vel.y = Math.min(vel.y, -4);
      }
    }

    // soft building collisions
    const hit = softHit(pos);
    if (hit && hit.d < hit.r) {
      const nx = hit.dx / Math.max(hit.d, 0.01), nz = hit.dz / Math.max(hit.d, 0.01);
      pos.x = (pos.x - hit.dx) + nx * (hit.r + 0.4);
      pos.z = (pos.z - hit.dz) + nz * (hit.r + 0.4);
      const vn = vel.x * nx + vel.z * nz;
      if (vn < 0) { vel.x -= vn * nx * 1.4; vel.z -= vn * nz * 1.4; }
      vel.multiplyScalar(0.55);
      if (spd > 36 && !onGround) {
        crashT = 0.85;
        puffAt(pos.clone());
        toast('STRUCK ' + hit.kind);
      } else if (warnT <= 0) toast('NEAR ' + hit.kind, 1.4);
    }

    applyPose();
    // prop / taxi light follows throttle (engine always running in the air or with throttle)
    const running = !onGround || throttle > 0.02 || spd > 1;
    plane.taxiLight = running ? Math.max(0.2, throttle) : 0;
    plane.lights = 1;
    engine.set(Math.max(throttle, running ? 0.15 : 0), running && active, !!plane.jet);
  }

  function placeCamera(dt) {
    if (!plane) return;
    fwdUp();
    const p = plane.obj.position;
    const mode = CAMS[camMode];
    if (els.camL) els.camL.textContent = mode.toUpperCase();
    if (mode === 'orbit') {
      camera.near = 1; camera.fov = 42; camera.updateProjectionMatrix();
      controls.enabled = true;
      controls.minDistance = 10; controls.maxDistance = 140;
      controls.maxPolarAngle = Math.PI / 2;
      controls.target.lerp(_tmp.copy(p).add(new THREE.Vector3(0, 1.6, 0)), 1 - Math.exp(-dt * 4));
      return;
    }
    controls.enabled = false;
    const spanK = Math.max(1, (plane.span || 8.5) / 8.5);
    const len = plane.len || 6;
    if (mode === 'cockpit') {
      camera.near = 0.2; camera.fov = 58; camera.updateProjectionMatrix();
      const cUp = plane.jet ? Math.max(1.6, plane.span * 0.055) : 1.55;
      const cFwd = plane.jet ? len * 0.30 : -1.15;
      _want.copy(p).addScaledVector(_up, cUp).addScaledVector(_fwd, cFwd);
      camera.position.lerp(_want, 1 - Math.exp(-dt * 14));
      _look.copy(p).addScaledVector(_fwd, 14 * spanK).addScaledVector(_up, cUp * 0.7);
      camera.lookAt(_look);
      controls.target.copy(_look);
    } else {
      camera.near = 0.6; camera.fov = 50; camera.updateProjectionMatrix();
      _want.copy(p).addScaledVector(_fwd, -16 * spanK).addScaledVector(_up, 5.2 * Math.sqrt(spanK));
      if (_want.y < p.y + 1.2 * spanK) _want.y = p.y + 1.2 * spanK;
      camera.position.lerp(_want, 1 - Math.exp(-dt * 3.6));
      _look.copy(p).addScaledVector(_up, 1.5 * spanK).addScaledVector(_fwd, 3 * spanK);
      camera.lookAt(_look);
      controls.target.copy(_look);
    }
  }

  function updateHud() {
    if (!els.hud || !plane) return;
    const spd = vel.length();
    const alt = Math.max(0, (plane.obj.position.y - Y0) * FT);
    const vs = vel.y * FT * 60;
    if (els.as) els.as.textContent = Math.round(spd * KT).toString();
    if (els.alt) els.alt.textContent = Math.round(alt).toString();
    if (els.hdg) els.hdg.textContent = String(headingDeg(heading)).padStart(3, '0');
    if (els.vs) {
      const sign = vs > 20 ? '+' : '';
      els.vs.textContent = sign + Math.round(vs / 10) * 10;
    }
    if (els.thr) els.thr.style.height = Math.round(throttle * 100) + '%';
    if (els.thrN) els.thrN.textContent = Math.round(throttle * 100) + '%';
    if (els.stall) els.stall.classList.toggle('on', stall && !onGround);
    if (els.warn) {
      els.warn.textContent = turnBack ? 'TURN BACK' : (warnT > 0 ? warn : '');
      els.warn.classList.toggle('on', turnBack || warnT > 0);
    }
    if (els.adi) {
      const py = Math.max(-42, Math.min(42, pitch * 90));
      els.adi.style.transform = 'rotate(' + (bank * 180 / Math.PI) + 'deg) translateY(' + py + 'px)';
    }
    if (els.type) els.type.textContent = plane.kind || '';
    if (els.mute) els.mute.classList.toggle('off', engine.muted);
    if (els.auto) els.auto.classList.toggle('on', autoLevel);
    if (els.inv) els.inv.classList.toggle('on', stickInvert);
    if (els.msg) {
      if (warnT > 0 && !els.msg.classList.contains('on')) els.msg.classList.add('on');
      if (warnT <= 0) els.msg.classList.remove('on');
    }
  }

  function saveCam() {
    savedCam = {
      pos: camera.position.clone(),
      tgt: controls.target.clone(),
      near: camera.near,
      fov: camera.fov,
      minD: controls.minDistance,
      maxD: controls.maxDistance,
      pol: controls.maxPolarAngle,
      enabled: controls.enabled,
    };
  }
  function restoreCam() {
    camera.near = savedCam ? savedCam.near : 1;
    camera.fov = savedCam ? savedCam.fov : 42;
    camera.updateProjectionMatrix();
    controls.enabled = true;
    controls.minDistance = savedCam ? savedCam.minD : 18;
    controls.maxDistance = savedCam ? savedCam.maxD : 1400;
    controls.maxPolarAngle = savedCam ? savedCam.pol : 1.38;
    if (savedCam) {
      camera.position.copy(savedCam.pos);
      controls.target.copy(savedCam.tgt);
    }
    controls.update();
  }

  function setBody(on) {
    document.body.classList.toggle('flying', on);
    if (els.hud) els.hud.hidden = !on;
    if (els.btn) {
      els.btn.classList.toggle('on', on);
      els.btn.textContent = on ? 'EXIT' : 'FLY';
    }
  }

  function pickerButtons() {
    return [...document.querySelectorAll('#fly-picker .fp-plane')];
  }
  function fillPicker() {
    if (!els.grid || els.grid.childElementCount) return;
    const list = (window.__dfwPlanes && window.__dfwPlanes.list) || (window.__dfwPlanes && window.__dfwPlanes.names || []).map(name => ({ name, jet: true, livery: '' }));
    function addBtn(item) {
      const it = typeof item === 'string' ? { name: item } : item;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fp-plane jet';
      b.dataset.name = it.name;
      const sub = it.livery ? '<span class="fp-sub">' + it.livery + '</span>' : '';
      b.innerHTML = '<span class="fp-nm">' + it.name + '</span>' + sub + '<span class="fp-go">TAKE OFF</span>';
      b.addEventListener('click', () => {
        closePicker();
        start({ name: it.name, air: isAirStart() });
      });
      els.grid.appendChild(b);
    }
    list.forEach(addBtn);
    const btns = pickerButtons();
    const pref = btns.findIndex(b => b.dataset.name === '737 MAX 8');
    highlightPicker(pref >= 0 ? pref : 0);
  }

  function openPicker() {
    if (active) return;
    fillPicker();
    if (els.picker) { els.picker.hidden = false; els.picker.classList.add('on'); }
    highlightPicker(pickerIndex);
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) { /* headless */ }
  }
  function closePicker() {
    if (els.picker) { els.picker.hidden = true; els.picker.classList.remove('on'); }
  }

  function maybeHelp() {
    if (new URLSearchParams(location.search).get('shot')) return;
    try { if (sessionStorage.getItem('dfw-fly-help') === '1') return; } catch (e) { /* ignore */ }
    if (els.help) { els.help.hidden = false; els.help.classList.add('on'); }
  }
  function closeHelp() {
    if (els.help) { els.help.hidden = true; els.help.classList.remove('on'); }
    try { sessionStorage.setItem('dfw-fly-help', '1'); } catch (e) { /* ignore */ }
  }

  function start(opts = {}) {
    closePicker();
    const name = opts.name || opts.kind || '737 MAX 8';
    const idx = protoIndex(name);
    const air = !!opts.air;
    const pose = opts.pose || spawnPos(air);
    if (!active) saveCam();
    if (plane && spawned) { removePlane(plane); plane = null; spawned = false; }
    plane = newPlane(idx);
    spawned = true;
    plane.obj.position.set(pose.x, pose.y, pose.z);
    heading = pose.heading != null ? pose.heading : Math.PI;
    pitch = pose.pitch || 0;
    bank = pose.bank || 0;
    let spd0 = pose.speed || 0;
    if (air && plane.flight && plane.flight.vlift) spd0 = Math.max(spd0, plane.flight.vlift * 1.2);
    onGround = !air && pose.y <= Y0 + 0.5;
    fwdUp();
    vel.copy(_fwd).multiplyScalar(spd0);
    if (!onGround) vel.y = pose.vy || 0;
    throttle = pose.throttle != null ? pose.throttle : (air ? 0.72 : 0.9);
    stall = false; crashT = 0; tFly = 0; scriptName = opts.script || null;
    autoLevel = !!opts.autoLevel;
    applyPose();
    plane.taxiLight = Math.max(0.2, throttle);
    plane.lights = 1;
    active = true;
    setBody(true);
    camMode = opts.cam != null ? Math.max(0, CAMS.indexOf(opts.cam)) : 0;
    if (camMode < 0) camMode = 0;
    engine.ensure();
    engine.set(throttle, true, !!(plane && plane.jet));
    try {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      renderer.domElement.tabIndex = 0;
      renderer.domElement.focus({ preventScroll: true });
    } catch (e) { /* headless */ }
    maybeHelp();
    placeCamera(1);
    return true;
  }

  function exit() {
    if (!active) { closePicker(); closeHelp(); return; }
    closeHelp();
    engine.stop();
    if (plane) {
      plane.taxiLight = 0;
      plane.lights = 0.35;
      if (spawned) { removePlane(plane); spawned = false; }
    }
    plane = null;
    active = false;
    scriptName = null;
    setBody(false);
    restoreCam();
  }

  function cycleCam() {
    camMode = (camMode + 1) % CAMS.length;
  }

  function setCamera(name) {
    const i = CAMS.indexOf(name);
    if (i >= 0) camMode = i;
  }

  function setControls(o = {}) {
    if (o.throttle != null) throttle = Math.max(0, Math.min(1, o.throttle));
    if (o.autoLevel != null) autoLevel = !!o.autoLevel;
    if (o.script != null) scriptName = o.script;
    if (o.brakes != null) keys.KeyB = !!o.brakes;
    if (o.pitch != null) inp.mouseP = o.pitch;
    if (o.roll != null) inp.mouseR = o.roll;
  }

  function warp(sec) {
    const n = Math.max(0, Math.round(sec * 30));
    pollPad(1 / 30, false);
    for (let i = 0; i < n; i++) {
      tFly += 1 / 30;
      if (warnT > 0) warnT -= 1 / 30;
      physics(1 / 30);
    }
    placeCamera(1);
    updateHud();
  }

  function update(dt) {
    tickPuffs(dt);
    pollPad(dt, true);
    if (!active) return;
    // cap + substep so 60 Hz, 120 Hz ProMotion, and a hitchy first frame all behave the same
    let left = Math.min(0.05, Math.max(0, dt));
    tFly += left;
    if (warnT > 0) warnT -= left;
    const STEP = 1 / 60;
    if (left <= STEP + 0.0005) {
      physics(left);
    } else {
      while (left > 0.0001) {
        const s = Math.min(STEP, left);
        physics(s);
        left -= s;
      }
    }
    placeCamera(dt);
    updateHud();
  }

  function typing(e) {
    const t = e.target;
    if (!t) return false;
    if (t.isContentEditable) return true;
    const tag = (t.tagName || '').toLowerCase();
    if (tag === 'textarea') return true;
    if (tag === 'input') {
      const typ = (t.type || 'text').toLowerCase();
      return typ === 'text' || typ === 'search' || typ === 'password' || typ === 'email' || typ === 'number';
    }
    if (tag === 'select' && (active || pickerIsOpen())) {
      try { t.blur(); } catch (err) { /* ignore */ }
      return false;
    }
    return false;
  }

  function onKeyDown(e) {
    if (typing(e)) return;
    if (e.code === 'KeyF' && !active) {
      e.preventDefault();
      if (pickerIsOpen()) closePicker();
      else openPicker();
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      if (helpIsOpen()) { closeHelp(); return; }
      if (pickerIsOpen()) { closePicker(); return; }
      if (active) exit();
      return;
    }
    if (!active) return;
    keys[e.code] = true;
    if (e.code === 'KeyC') { e.preventDefault(); cycleCam(); }
    if (e.code === 'KeyX') { e.preventDefault(); autoLevel = !autoLevel; }
    if (e.code === 'KeyM') { e.preventDefault(); engine.toggle(); if (els.mute) els.mute.classList.toggle('off', engine.muted); }
    if (e.code === 'KeyI') { e.preventDefault(); toggleInvert(); }
    if (e.code === 'KeyH' || e.key === '?') { e.preventDefault(); if (els.help) { els.help.hidden = false; els.help.classList.add('on'); } }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'PageUp' || e.code === 'PageDown') e.preventDefault();
  }
  function onKeyUp(e) { keys[e.code] = false; }

  function toggleInvert() {
    stickInvert = !stickInvert;
    try { localStorage.setItem('dfw-stick-invert', stickInvert ? '1' : '0'); } catch (e) { /* private */ }
    if (els.inv) els.inv.classList.toggle('on', stickInvert);
    toast(stickInvert ? 'STICK INVERTED' : 'STICK: BACK = NOSE UP', 1.6);
  }

  function onClickCanvas(e, cam) {
    if (active) return false;
    const mouse = new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(mouse, cam);
    const objs = planes.map((p) => p.obj);
    const hit = ray.intersectObjects(objs, true)[0];
    if (!hit) return false;
    let obj = hit.object;
    let chosen = null;
    while (obj) {
      chosen = planes.find((p) => p.obj === obj);
      if (chosen) break;
      obj = obj.parent;
    }
    if (!chosen) return false;
    // Take the type: if the AI plane is clearly airborne, air-start at its pose; otherwise 17L.
    const airborne = chosen.obj.position.y > 3;
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(chosen.obj.quaternion);
    const hdg = Math.atan2(fwd.x, -fwd.z);
    if (airborne) {
      start({
        name: chosen.kind,
        air: true,
        pose: {
          x: chosen.obj.position.x, y: chosen.obj.position.y, z: chosen.obj.position.z,
          heading: hdg, pitch: 0.05, bank: 0, speed: 46, throttle: 0.7, air: true,
        },
      });
    } else {
      start({ name: chosen.kind, air: false });
    }
    toast('TOOK ' + chosen.kind, 1.8);
    return true;
  }

  // mouse look → pitch / roll while LMB is held in chase/cockpit
  renderer.domElement.addEventListener('mousedown', (e) => {
    if (!active || CAMS[camMode] === 'orbit' || e.button !== 0) return;
    mouseLook = true;
  });
  addEventListener('mouseup', () => { mouseLook = false; inp.mouseP = 0; inp.mouseR = 0; });
  addEventListener('mousemove', (e) => {
    if (!mouseLook || !active) return;
    inp.mouseR += e.movementX * 0.003;
    inp.mouseP += -e.movementY * 0.003;
    inp.mouseR = Math.max(-1, Math.min(1, inp.mouseR));
    inp.mouseP = Math.max(-1, Math.min(1, inp.mouseP));
  });

  addEventListener('keydown', onKeyDown, true);
  addEventListener('keyup', onKeyUp, true);

  if (els.btn) els.btn.addEventListener('click', () => { if (active) exit(); else openPicker(); });
  const cancel = document.getElementById('fp-cancel');
  if (cancel) cancel.addEventListener('click', closePicker);
  const helpOk = document.getElementById('fly-help-ok');
  if (helpOk) helpOk.addEventListener('click', closeHelp);
  const exitBtn = document.getElementById('fly-exit');
  if (exitBtn) exitBtn.addEventListener('click', exit);
  if (els.mute) els.mute.addEventListener('click', () => { engine.toggle(); els.mute.classList.toggle('off', engine.muted); });
  if (els.auto) els.auto.addEventListener('click', () => { autoLevel = !autoLevel; els.auto.classList.toggle('on', autoLevel); });
  if (els.inv) { els.inv.classList.toggle('on', stickInvert); els.inv.addEventListener('click', toggleInvert); }
  const camBtn = document.getElementById('fly-cam');
  if (camBtn) camBtn.addEventListener('click', cycleCam);

  return {
    get active() { return active; },
    get camMode() { return CAMS[camMode]; },
    get plane() { return plane; },
    openPicker, closePicker, start, exit, update, warp,
    setControls, setCamera, cycleCam,
    handleClick: onClickCanvas,
    state() {
      if (!plane) return { active };
      return {
        active, kind: plane.kind, cam: CAMS[camMode],
        x: +plane.obj.position.x.toFixed(2), y: +plane.obj.position.y.toFixed(2), z: +plane.obj.position.z.toFixed(2),
        spd: +vel.length().toFixed(2), kt: Math.round(vel.length() * KT),
        alt: Math.round(Math.max(0, (plane.obj.position.y - Y0) * FT)),
        vs: Math.round(vel.y * FT * 60), heading: headingDeg(heading),
        pitch: +(pitch * 180 / Math.PI).toFixed(1), bank: +(bank * 180 / Math.PI).toFixed(1),
        throttle: +throttle.toFixed(2), onGround, stall, autoLevel, turnBack, tFly: +tFly.toFixed(2),
        pad: padCache.connected, stickInvert, rt: +padCache.rt.toFixed(2), pitchIn: +padCache.pitch.toFixed(2),
      };
    },
  };
}
