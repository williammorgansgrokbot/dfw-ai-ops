// Procedural DFW airport world: sky, ground, runways, taxiways, lights, roads, skylink, tower, skyline, terminals.
import * as THREE from 'three';
import { POI, RUNWAYS, RWY_LIST, applyLayout, RSA_FT, FT, rwyWidth } from './geo.js';
import { buildField, buildHotel, addWindsock, addBeacon, contactBlob } from './field.js';

export const L = {
  cx: 5, rin: 15, rout: 23, h: 3.8, gateR: 32.5, apronR: 47,
  taxi: [55, 63], rwyDep: 90, rwyArr: 120, zEnd: 225,
  terms: { A: { side: 1, z: -95 }, B: { side: -1, z: -95 }, C: { side: 1, z: 0 }, D: { side: -1, z: 0 }, E: { side: 1, z: 95 } },
  theme: { E: 0xff2bd6, D: 0x3ff4ff, C: 0xffb020, B: 0x3dff8c, A: 0x9b7bff },
};
applyLayout(L);

// Set at the start of buildWorld. Day is the default; ?night=1 keeps the original dusk look.
let IS_NIGHT = false;

// Skylink guideway is raised above the rooftop billboard ring so beams and
// train cars clear the image panels at every terminal (board tops ~ L.h+5.58).
export const SKYLINK = {
  Y: 11.2,
  trackOff: 1.42,
  beamW: 2.05,
  beamT: 0.22,
  bodyW: 1.85,
  bodyL: 4.7,
  SH: 1.30,
  carGap: 2.55,
};

// Same rooftop billboard ring used in main.js, applied to every terminal.
export const BILLBOARD_RING = {
  N: 6, R: 20.2, W: 5.6, Hh: 4.0, postH: 1.4, framePad: 0.18, frameT: 0.22, frameZ: -0.12,
  a0Deg: -62.5, daDeg: 25,
};

function _dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

function _obbOverlap(A, B) {
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], Abs = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], EPS = 1e-6;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    R[i][j] = _dot(A.axes[i], B.axes[j]); Abs[i][j] = Math.abs(R[i][j]) + EPS;
  }
  const t = [B.c[0] - A.c[0], B.c[1] - A.c[1], B.c[2] - A.c[2]];
  const tA = [_dot(t, A.axes[0]), _dot(t, A.axes[1]), _dot(t, A.axes[2])];
  for (let i = 0; i < 3; i++) {
    const ra = A.e[i], rb = B.e[0] * Abs[i][0] + B.e[1] * Abs[i][1] + B.e[2] * Abs[i][2];
    if (Math.abs(tA[i]) > ra + rb) return false;
  }
  for (let j = 0; j < 3; j++) {
    const ra = A.e[0] * Abs[0][j] + A.e[1] * Abs[1][j] + A.e[2] * Abs[2][j], rb = B.e[j];
    const tB = tA[0] * R[0][j] + tA[1] * R[1][j] + tA[2] * R[2][j];
    if (Math.abs(tB) > ra + rb) return false;
  }
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const ia = (i + 1) % 3, ib = (i + 2) % 3, ja = (j + 1) % 3, jb = (j + 2) % 3;
    const ra = A.e[ia] * Abs[ib][j] + A.e[ib] * Abs[ia][j];
    const rb = B.e[ja] * Abs[i][jb] + B.e[jb] * Abs[i][ja];
    const tC = tA[ib] * R[ia][j] - tA[ia] * R[ib][j];
    if (Math.abs(tC) > ra + rb) return false;
  }
  return true;
}

export function billboardRingBoxes() {
  const { N, R, W, Hh, postH, framePad, frameT, frameZ, a0Deg, daDeg } = BILLBOARD_RING;
  const halfW = (W + framePad * 2) / 2, halfT = frameT / 2 + 0.10, totalH = postH + Hh + framePad;
  const boxes = [];
  for (const key of Object.keys(L.terms)) {
    const t = L.terms[key], sd = t.side, cx = t.x != null ? t.x : sd * L.cx;
    for (let i = 0; i < N; i++) {
      const a = (a0Deg + daDeg * i) * Math.PI / 180;
      const gx = cx + sd * Math.cos(a) * R, gz = t.z + Math.sin(a) * R, gy = L.h;
      const rotY = Math.atan2(sd * Math.cos(a), Math.sin(a));
      const c = Math.cos(rotY), s = Math.sin(rotY);
      // conservative volume: posts + frame (Ry maps local (0, ly, frameZ) into world)
      const ly = totalH / 2;
      boxes.push({
        key, i,
        c: [gx + frameZ * s, gy + ly, gz + frameZ * c],
        axes: [[c, 0, -s], [0, 1, 0], [s, 0, c]],
        e: [halfW, totalH / 2, halfT],
      });
    }
  }
  return boxes;
}

export function checkSkylinkBillboardClearance(skylink) {
  const boxes = billboardRingBoxes();
  const { beamW, beamT, bodyW, Y, SH, bodyL, carGap } = SKYLINK;
  const beamTop = beamT / 2;
  const bodyH = 1.28 * SH;
  const carYMin = Y + beamTop + 0.04;
  const carYMax = Y + beamTop + 0.04 + 0.05 + bodyH + 0.12;
  const trainHalf = carGap + bodyL / 2 + 0.4;
  const boardTop = L.h + BILLBOARD_RING.postH + BILLBOARD_RING.Hh + BILLBOARD_RING.framePad;
  const beamClear = (Y - beamT / 2) - boardTop;
  const carClear = carYMin - boardTop;
  const p = new THREE.Vector3(), tg = new THREE.Vector3();
  const n = 280, hits = [];
  function sweep(curve, kind) {
    const step = curve.getLength() / n;
    for (let i = 0; i < n; i++) {
      curve.getPointAt((i + 0.5) / n, p);
      curve.getTangentAt((i + 0.5) / n, tg);
      const tl = Math.hypot(tg.x, tg.y, tg.z) || 1;
      const tx = tg.x / tl, ty = tg.y / tl, tz = tg.z / tl;
      const bx = -tz, bz = tx, bl = Math.hypot(bx, bz) || 1;
      const axes = [[bx / bl, 0, bz / bl], [0, 1, 0], [tx, ty, tz]];
      const beam = { c: [p.x, Y, p.z], axes, e: [beamW / 2 + 0.05, beamT / 2 + 0.02, step * 0.6] };
      const car = { c: [p.x, (carYMin + carYMax) / 2, p.z], axes, e: [bodyW / 2 + 0.08, (carYMax - carYMin) / 2, trainHalf] };
      for (const box of boxes) {
        if (_obbOverlap(beam, box)) hits.push({ kind: kind + ':beam', term: box.key, i: box.i, x: +p.x.toFixed(2), z: +p.z.toFixed(2), u: +((i + 0.5) / n).toFixed(3) });
        if (_obbOverlap(car, box)) hits.push({ kind: kind + ':car', term: box.key, i: box.i, x: +p.x.toFixed(2), z: +p.z.toFixed(2), u: +((i + 0.5) / n).toFixed(3) });
      }
    }
  }
  sweep(skylink.inner, 'inner');
  sweep(skylink.outer, 'outer');
  const seen = new Set(), uniq = [];
  for (const h of hits) { const k = h.kind + '|' + h.term + '|' + h.i; if (!seen.has(k)) { seen.add(k); uniq.push(h); } }
  return {
    ok: hits.length === 0,
    hits: uniq, hitSamples: hits.length, boardCount: boxes.length,
    Y, boardTop: +boardTop.toFixed(3), beamClear: +beamClear.toFixed(3), carClear: +carClear.toFixed(3),
    carYMin: +carYMin.toFixed(3), carYMax: +carYMax.toFixed(3),
  };
}



function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// ----------------------------------------------------------------- light points helper
function dotTex() {
  if (dotTex._t) return dotTex._t;
  const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d');
  x.beginPath(); x.arc(16, 16, 13, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; dotTex._t = t; return t;
}
class LightField {
  constructor(scene, size = 0.7, opacity = 1) {
    this.pos = []; this.col = []; this.scene = scene; this.size = size; this.opacity = opacity;
  }
  add(x, y, z, c) { this.pos.push(x, y, z); this.col.push(c.r, c.g, c.b); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    this.colors = new THREE.Float32BufferAttribute(this.col, 3); g.setAttribute('color', this.colors);
    this.base = Float32Array.from(this.col);
    this.mat = new THREE.PointsMaterial({ size: this.size, map: dotTex(), vertexColors: true, transparent: true, opacity: this.opacity, sizeAttenuation: true, fog: true, alphaTest: 0.4, depthWrite: false });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.scene.add(this.points); return this;
  }
}

// ----------------------------------------------------------------- sky
function makeSky(scene) {
  const geo = new THREE.SphereGeometry(2400, 48, 24);
  const night = IS_NIGHT;
  const sunDir = night
    ? new THREE.Vector3(-0.9, 0.035, 0.42).normalize()
    : new THREE.Vector3(-0.32, 0.88, 0.35).normalize();
  const nightFrag = `varying vec3 vDir; uniform float uTime; uniform vec3 uSun;
      float hash(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      void main(){
        float y = vDir.y;
        vec3 zen = vec3(0.025,0.03,0.11), mid = vec3(0.20,0.07,0.30), hor = vec3(1.0,0.36,0.16), low = vec3(0.10,0.04,0.09);
        vec3 c = mix(mid, zen, smoothstep(0.05,0.55,y));
        c = mix(hor, c, smoothstep(-0.02,0.16,y));
        c = mix(low, c, smoothstep(-0.25,-0.01,y));
        float sd = max(dot(vDir,uSun),0.0);
        c += vec3(1.0,0.45,0.18)*pow(sd,8.0)*0.9 + vec3(1.0,0.75,0.4)*pow(sd,180.0)*3.0;
        c += vec3(0.9,0.2,0.5)*pow(max(0.0,1.0-abs(y-0.03)*9.0),2.0)*0.35*(0.4+0.6*sd);
        float band = sin(vDir.x*9.0+vDir.z*5.0)*sin(vDir.z*13.0-vDir.x*4.0);
        float cl = smoothstep(0.35,0.9,band)*smoothstep(0.02,0.08,y)*(1.0-smoothstep(0.12,0.3,y));
        c = mix(c, vec3(0.55,0.2,0.32)*(0.6+sd), cl*0.45);
        vec3 sp = floor(vDir*420.0); float h = hash(sp);
        float tw = 0.6+0.4*sin(uTime*2.0+h*50.0);
        c += vec3(step(0.9975,h))*smoothstep(0.18,0.6,y)*tw*1.4;
        gl_FragColor = vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;
  const dayFrag = `varying vec3 vDir; uniform float uTime; uniform vec3 uSun;
      void main(){
        float y = vDir.y;
        vec3 zen = vec3(0.16,0.38,0.78), mid = vec3(0.30,0.54,0.86), hor = vec3(0.58,0.76,0.92), low = vec3(0.46,0.60,0.72);
        vec3 c = mix(mid, zen, smoothstep(0.08,0.72,y));
        c = mix(hor, c, smoothstep(-0.02,0.24,y));
        c = mix(low, c, smoothstep(-0.35,-0.02,y));
        float sd = max(dot(vDir,uSun),0.0);
        // tight warm-white sun + modest aureole; no bloom halo
        c += vec3(1.0,0.96,0.88)*pow(sd,14.0)*0.18;
        c += vec3(1.0,0.98,0.92)*pow(sd,240.0)*1.2;
        // a few light mid-level clouds
        float band = sin(vDir.x*6.0+vDir.z*3.5)*sin(vDir.z*8.0-vDir.x*2.5+0.8);
        float cl = smoothstep(0.58,0.96,band)*smoothstep(0.06,0.16,y)*(1.0-smoothstep(0.48,0.74,y));
        c = mix(c, vec3(0.86,0.89,0.93), cl*0.7);
        float band2 = sin(vDir.x*3.2-vDir.z*5.5+2.0)*sin(vDir.z*4.0+vDir.x*2.0);
        float cl2 = smoothstep(0.66,0.98,band2)*smoothstep(0.12,0.22,y)*(1.0-smoothstep(0.40,0.62,y));
        c = mix(c, vec3(0.84,0.87,0.92), cl2*0.5);
        gl_FragColor = vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`;
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 }, uSun: { value: sunDir } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position.z = gl_Position.w; }`,
    fragmentShader: night ? nightFrag : dayFrag,
  });
  // Day sky is authored for display after the sRGB output transform only;
  // ACES would wash the blues to white. Night keeps the original ACES path.
  mat.toneMapped = night;
  const m = new THREE.Mesh(geo, mat); m.renderOrder = -10; scene.add(m);
  const hzFragNight = `varying float vY; varying vec3 vD; uniform vec3 uSun; void main(){ float sd = max(dot(normalize(vec3(vD.x,0.0,vD.z)), normalize(vec3(uSun.x,0.0,uSun.z))),0.0);
      vec3 c = mix(vec3(0.42,0.13,0.26), vec3(1.0,0.38,0.17), pow(sd,3.0));
      float a = pow(1.0 - vY, 2.2) * 0.85; gl_FragColor = vec4(c, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  const hzFragDay = `varying float vY; varying vec3 vD; uniform vec3 uSun; void main(){
      vec3 c = vec3(0.62,0.78,0.92);
      float a = pow(1.0 - vY, 2.6) * 0.22; gl_FragColor = vec4(c, a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  const hzMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false, fog: false, uniforms: { uSun: mat.uniforms.uSun },
    vertexShader: `varying float vY; varying vec3 vD; void main(){ vY = uv.y; vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
    fragmentShader: night ? hzFragNight : hzFragDay,
  });
  hzMat.toneMapped = night;
  const hz = new THREE.Mesh(new THREE.CylinderGeometry(2100, 2100, night ? 260 : 200, 96, 1, true), hzMat);
  hz.position.y = night ? 125 : 90; hz.renderOrder = 5; scene.add(hz);
  return mat;
}

// ----------------------------------------------------------------- airfield layout (shared by bake + lights)
function airfieldLayout() {
  const zE = L.zEnd, wT = 4.2;
  const runways = [
    { x:  L.rwyDep, z0: -zE,     z1:  zE,     w: 6.5, n: "17C", s: "35C" },
    { x:  L.rwyArr, z0: -zE - 20, z1:  zE + 20, w: 6.5, n: "17L", s: "35R" },
    { x: -L.rwyDep, z0: -zE,     z1:  zE,     w: 6.5, n: "18R", s: "36L" },
    { x: -L.rwyArr, z0: -zE - 20, z1:  zE + 20, w: 6.5, n: "18L", s: "36R" },
  ];
  // 13/31 diagonals (heading 13 ≈ 130°) sit north of the terminals
  const ux = Math.sin(130 * Math.PI / 180), uz = -Math.cos(130 * Math.PI / 180);
  const px = -uz, pz = ux;
  const diags = [];
  for (const [off, n, s] of [[16, "13L", "31R"], [-16, "13R", "31L"]]) {
    const cx = off * px, cz = -300 + off * pz, half = 185;
    diags.push({ x0: cx - ux * half, z0: cz - uz * half, x1: cx + ux * half, z1: cz + uz * half, w: 6.5, n, s });
  }
  const taxi = [];
  const sds = [1, -1];
  for (const sd of sds) {
    for (const x of L.taxi) taxi.push({ pts: [[sd * x, -zE - 8], [sd * x, zE + 8]], w: wT });
    for (const zz of [-zE - 8, zE + 8]) taxi.push({ pts: [[sd * 55, zz], [sd * L.rwyArr, zz]], w: wT });
    for (const zz of [-150, -40, 60, 150]) taxi.push({ pts: [[sd * 63, zz], [sd * L.rwyDep, zz]], w: wT });
    for (const zz of [-20, 40, 110]) taxi.push({ pts: [[sd * L.rwyArr, zz], [sd * 104, zz - 10], [sd * L.rwyDep, zz - 22]], w: wT });
  }
  for (const k of Object.keys(L.terms)) {
    const t = L.terms[k];
    taxi.push({ pts: [[t.side * (L.cx + L.apronR - 2), t.z], [t.side * 55, t.z]], w: 5 });
  }
  for (const zz of [-170, 170]) {
    taxi.push({ pts: [[-55, zz], [-14, zz]], w: 5 });
    taxi.push({ pts: [[14, zz], [55, zz]], w: 5 });
  }
  return { runways, diags, taxi };
}

// Atlas covers the whole airfield + International Parkway. One mesh, no stacked planes.
const ATLAS = { x0: -175, x1: 175, z0: -500, z1: 500 };

function fillSeg(ctx, x0, z0, x1, z1, width, color) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
  if (len < 1e-6) return;
  ctx.save();
  ctx.fillStyle = color;
  ctx.translate((x0 + x1) / 2, (z0 + z1) / 2);
  ctx.rotate(Math.atan2(dx, dz));
  ctx.fillRect(-width / 2, -len / 2, width, len);
  ctx.restore();
}

function fillPoly(ctx, pts, color) {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function fillRing(ctx, cx, cz, r0, r1, a0, a1, color, n = 64) {
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n;
    ctx.lineTo(cx + Math.cos(a) * r1, cz - Math.sin(a) * r1);
  }
  for (let i = n; i >= 0; i--) {
    const a = a0 + (a1 - a0) * i / n;
    ctx.lineTo(cx + Math.cos(a) * r0, cz - Math.sin(a) * r0);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function paintDash(ctx, x0, z0, x1, z1, width, dash, gap, color) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
  if (len < 1e-6) return;
  const ux = dx / len, uz = dz / len, step = dash + gap;
  for (let d = 0; d < len; d += step) {
    const a = d, b = Math.min(len, d + dash);
    fillSeg(ctx, x0 + ux * a, z0 + uz * a, x0 + ux * b, z0 + uz * b, width, color);
  }
}

function paintHoldShort(ctx, x, z, hx, hz, taxiW, yellow) {
  // hx,hz = heading along the taxiway (unit). Marks lie across the taxi, runway side = solid.
  const px = -hz, pz = hx; // across
  const lines = [
    { solid: true,  off: 0.00 },
    { solid: true,  off: 0.16 },
    { solid: false, off: 0.32 },
    { solid: false, off: 0.48 },
  ];
  const half = taxiW / 2 + 0.15;
  for (const ln of lines) {
    const cx = x + hx * ln.off, cz = z + hz * ln.off;
    const xa = cx - px * half, za = cz - pz * half, xb = cx + px * half, zb = cz + pz * half;
    if (ln.solid) fillSeg(ctx, xa, za, xb, zb, 0.08, yellow);
    else paintDash(ctx, xa, za, xb, zb, 0.08, 0.45, 0.35, yellow);
  }
}

function paintDesignator(ctx, x, z, rot, text, white) {
  // text e.g. "17L" / "17C" / "35R" — letter goes under the number per FAA
  const num = text.replace(/[A-Z]+$/i, "");
  const lettr = text.slice(num.length);
  ctx.save();
  ctx.translate(x, z);
  ctx.rotate(rot);
  ctx.fillStyle = white;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 2.4px Helvetica, Arial, sans-serif";
  ctx.fillText(num, 0, lettr ? -0.85 : 0);
  if (lettr) {
    ctx.font = "bold 2.15px Helvetica, Arial, sans-serif";
    ctx.fillText(lettr, 0, 1.35);
  }
  ctx.restore();
}

function paintRunwayOn(ctx, x0, z0, x1, z1, width, nameA, nameB, pal) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
  const ang = Math.atan2(dx, dz);
  ctx.save();
  ctx.translate(x0, z0);
  ctx.rotate(ang);
  // local: y = 0 at start threshold, y = len at far end; x = left/right
  const { asphalt, shoulder, white, chevron } = pal;
  ctx.fillStyle = shoulder;
  ctx.fillRect(-width / 2 - 1.4, -12, width + 2.8, len + 24);
  ctx.fillStyle = asphalt;
  ctx.fillRect(-width / 2, -8, width, len + 16);
  // grain
  ctx.fillStyle = pal.grain;
  for (let i = 0; i < Math.floor(len * 1.2); i++) {
    const rx = (Math.random() - 0.5) * width * 0.96;
    const ry = Math.random() * (len + 16) - 8;
    ctx.fillRect(rx, ry, 0.25, 0.4);
  }
  // blast-pad chevrons beyond each threshold
  const chev = (y0, dir) => {
    ctx.fillStyle = chevron;
    for (let k = 0; k < 5; k++) {
      const y = y0 + dir * (1.2 + k * 2.0);
      const tip = y + dir * 1.5;
      fillPoly(ctx, [[0, tip], [-width * 0.42, y], [-width * 0.18, y], [0, tip - dir * 0.55], [width * 0.18, y], [width * 0.42, y]], chevron);
    }
  };
  chev(-1.0, -1);
  chev(len + 1.0, 1);

  const edge = 0.16;
  ctx.fillStyle = white;
  ctx.fillRect(-width / 2 + 0.04, 0, edge, len);
  ctx.fillRect(width / 2 - edge - 0.04, 0, edge, len);

  // piano keys — 12 bars (6 per side), ~runway-width long
  const barW = 0.38, barGap = 0.18, barL = Math.min(7.2, width * 1.05);
  const keys = (yMid) => {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        const x = side * (0.32 + i * (barW + barGap) + barW / 2);
        if (Math.abs(x) + barW / 2 > width / 2 - 0.25) continue;
        ctx.fillRect(x - barW / 2, yMid - barL / 2, barW, barL);
      }
    }
  };
  keys(4.0);
  keys(len - 4.0);

  // designators just inboard of the keys
  ctx.restore();
  const ux = dx / len, uz = dz / len;
  const at = (t, ox, oz) => [x0 + ux * t + ox, z0 + uz * t + oz];
  let p = at(11.2, 0, 0);
  paintDesignator(ctx, p[0], p[1], ang + Math.PI, nameA, white);
  p = at(len - 11.2, 0, 0);
  paintDesignator(ctx, p[0], p[1], ang, nameB, white);

  ctx.save();
  ctx.translate(x0, z0);
  ctx.rotate(ang);
  ctx.fillStyle = white;
  // aiming point (≈1000 ft) and TDZ bars
  const aimY = [34, len - 34];
  for (const y of aimY) {
    for (const s of [-1, 1]) ctx.fillRect(s * 1.15 - 0.95, y - 3.4, 1.9, 6.8);
  }
  // TDZ: 500, 1500, 2000, 2500, 3000 ft each end (skip the aiming-point station)
  const tdz = [17, 52, 69, 86, 103];
  for (const d of tdz) {
    for (const [y, flip] of [[d, 1], [len - d, -1]]) {
      if (Math.abs(y - 34) < 8 || Math.abs(y - (len - 34)) < 8) continue;
      if (y < 14 || y > len - 14) continue;
      const nPair = d < 20 ? 1 : d < 60 ? 2 : 3;
      for (let k = 0; k < nPair; k++) {
        const yy = y + flip * k * 1.3;
        for (const s of [-1, 1]) ctx.fillRect(s * 1.55 - 0.55, yy - 1.7, 1.1, 3.4);
      }
    }
  }
  // centerline dashes — start after the designator, stop before the other
  const dash = 5.2, gap = 3.6, cw = 0.28, y0 = 16, y1 = len - 16;
  for (let y = y0; y < y1; y += dash + gap) {
    const h = Math.min(dash, y1 - y);
    if (h > 0.6) ctx.fillRect(-cw / 2, y, cw, h);
  }
  ctx.restore();
}

function bakeAirfieldAtlas(size) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d", { alpha: false });
  const { x0, x1, z0, z1 } = ATLAS;
  const sx = size / (x1 - x0), sz = size / (z1 - z0);
  const pal = {
    grass: "#4a6a36",
    infield: "#5a7348",
    asphalt: "#3a3d44",
    taxi: "#464a50",
    apron: "#6a6e76",
    road: "#3f4248",
    shoulder: "#32353a",
    white: "#e8eaee",
    yellow: "#d8b02a",
    chevron: "#d8b02a",
    grain: "rgba(255,255,255,0.035)",
    roadLine: "#d8d6ce",
    roadYellow: "#d4a82a",
  };
  // grass in pixel space so it tiles evenly
  const gp = document.createElement("canvas"); gp.width = gp.height = 256;
  const gx = gp.getContext("2d");
  gx.fillStyle = pal.grass; gx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4000; i++) {
    const v = 62 + Math.random() * 28;
    gx.fillStyle = `rgb(${v * 0.72 | 0},${v | 0},${v * 0.55 | 0})`;
    gx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = ctx.createPattern(gp, "repeat");
  ctx.fillRect(0, 0, size, size);

  // world-space drawing
  ctx.setTransform(sx, 0, 0, sz, -x0 * sx, -z0 * sz);
  // infield
  ctx.fillStyle = pal.infield;
  ctx.fillRect(-150, -260, 300, 520);
  for (let i = 0; i < 8000; i++) {
    const v = 78 + Math.random() * 22;
    ctx.fillStyle = `rgb(${v * 0.72 | 0},${v | 0},${v * 0.55 | 0})`;
    ctx.fillRect(-150 + Math.random() * 300, -260 + Math.random() * 520, 1.2, 1.2);
  }

  const layout = airfieldLayout();

  // aprons + landside curb loops
  for (const [k, t] of Object.entries(L.terms)) {
    const cx = t.side * L.cx, cz = t.z, s = t.side;
    const rs = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    fillRing(ctx, cx, cz, L.rout, L.apronR, rs, rs + Math.PI, pal.apron, 72);
    // light apron grain
    // curb loop (horseshoe, open to the parkway)
    const th0 = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    fillRing(ctx, cx, cz, 9.0, 12.4, th0, th0 + Math.PI, pal.road, 48);
    // apron service lane
    fillRing(ctx, cx, cz, L.gateR - 1.2, L.gateR + 2.2, th0, th0 + Math.PI, pal.taxi, 48);
    // parkway connectors
    fillSeg(ctx, s * 6.2, cz - 6, s * (L.cx + 2), cz - 6, 5.5, pal.road);
    fillSeg(ctx, s * 6.2, cz + 6, s * (L.cx + 2), cz + 6, 5.5, pal.road);
  }

  // taxiway pavement
  for (const tw of layout.taxi) {
    for (let i = 0; i < tw.pts.length - 1; i++) {
      const [ax, az] = tw.pts[i], [bx, bz] = tw.pts[i + 1];
      fillSeg(ctx, ax, az, bx, bz, tw.w, pal.taxi);
    }
  }

  // International Parkway
  fillSeg(ctx, 0, -900, 0, 900, 11, pal.road);

  // runways (parallels + diagonals)
  for (const r of layout.runways) paintRunwayOn(ctx, r.x, r.z0, r.x, r.z1, r.w, r.n, r.s, pal);
  for (const r of layout.diags) paintRunwayOn(ctx, r.x0, r.z0, r.x1, r.z1, r.w, r.n, r.s, pal);

  // taxi markings (on top of pavement, under? actually after runways so yellow reads at crossings; hold-short after)
  // Recoat yellow centerlines; hold-shorts sit on top at runway edges
  for (const tw of layout.taxi) {
    for (let i = 0; i < tw.pts.length - 1; i++) {
      const [ax, az] = tw.pts[i], [bx, bz] = tw.pts[i + 1];
      fillSeg(ctx, ax, az, bx, bz, 0.16, pal.yellow);
    }
  }
  // hold-short bars where a taxi segment crosses a N-S runway
  for (const tw of layout.taxi) {
    for (let i = 0; i < tw.pts.length - 1; i++) {
      const [ax, az] = tw.pts[i], [bx, bz] = tw.pts[i + 1];
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
      const ux = dx / len, uz = dz / len;
      for (const r of layout.runways) {
        // vertical runway at r.x, segment must straddle it
        if (Math.abs(dx) < 0.8) continue;
        const t = (r.x - ax) / dx;
        if (t <= 0.02 || t >= 0.98) continue;
        const zc = az + t * dz;
        if (zc < r.z0 - 2 || zc > r.z1 + 2) continue;
        const edge = r.w / 2 + 2.4;
        // two holding positions, one each side of the runway, facing the runway
        for (const side of [-1, 1]) {
          const hx = r.x + side * edge, hz = zc;
          // taxi heading toward the runway
          const dir = side < 0 ? (dx > 0 ? 1 : -1) : (dx > 0 ? -1 : 1);
          // unit along taxi pointing toward runway
          const tx = Math.sign(r.x - hx) * Math.abs(ux) || ux;
          const tz = uz * 0; // E-W segments
          const uxx = dx / len, uzz = dz / len;
          const towardX = Math.sign(r.x - hx);
          const sign = Math.sign(uxx) === towardX || Math.abs(uxx) < 0.01 ? 1 : -1;
          paintHoldShort(ctx, hx, hz, uxx * sign, uzz * sign, tw.w, pal.yellow);
        }
      }
    }
  }

  // apron lead-in lines + stand ticks
  for (const [k, t] of Object.entries(L.terms)) {
    const cx = t.side * L.cx, cz = t.z, s = t.side;
    const ng = k === "D" ? 9 : 8;
    for (let i = 0; i < ng; i++) {
      const a = (-70 + 140 * i / (ng - 1)) * Math.PI / 180;
      const dirx = s * Math.cos(a), dirz = Math.sin(a);
      const mid = L.gateR + 2;
      fillSeg(ctx, cx + dirx * (L.rout + 0.5), cz + dirz * (L.rout + 0.5),
                   cx + dirx * (mid + 6), cz + dirz * (mid + 6), 0.14, pal.yellow);
      // stand T at the parking spot
      const sx_ = cx + dirx * L.gateR, sz_ = cz + dirz * L.gateR;
      const px = -dirz, pz = dirx;
      fillSeg(ctx, sx_ - px * 1.4, sz_ - pz * 1.4, sx_ + px * 1.4, sz_ + pz * 1.4, 0.12, pal.yellow);
    }
  }

  // parkway markings
  fillSeg(ctx, -0.15, -900, -0.15, 900, 0.12, pal.roadYellow);
  fillSeg(ctx,  0.15, -900,  0.15, 900, 0.12, pal.roadYellow);
  for (const x of [-2.7, 2.7]) paintDash(ctx, x, -900, x, 900, 0.12, 3.0, 4.0, pal.roadLine);
  // edge lines
  fillSeg(ctx, -5.2, -900, -5.2, 900, 0.1, pal.roadLine);
  fillSeg(ctx,  5.2, -900,  5.2, 900, 0.1, pal.roadLine);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

function makeGround(scene, opts = {}) {
  const night = IS_NIGHT;
  const ani = Math.max(1, opts.anisotropy || 16);
  const maxT = opts.maxTextureSize || 4096;
  const size = Math.min(opts.low ? 2048 : 4096, maxT);
  const atlas = bakeAirfieldAtlas(size);
  atlas.anisotropy = ani;

  const tint = night ? 0x8a868c : 0xffffff;
  const fieldMat = new THREE.MeshStandardMaterial({
    map: atlas, color: tint, roughness: 0.95, metalness: 0,
  });
  const aw = ATLAS.x1 - ATLAS.x0, ad = ATLAS.z1 - ATLAS.z0;
  const field = new THREE.Mesh(new THREE.PlaneGeometry(aw, ad), fieldMat);
  field.rotation.x = -Math.PI / 2;
  field.position.set((ATLAS.x0 + ATLAS.x1) / 2, 0, (ATLAS.z0 + ATLAS.z1) / 2);
  field.receiveShadow = true;
  field.castShadow = false;
  field.name = "airfield";
  scene.add(field);

  // Grass sits slightly below the airfield so the two never share a plane (no z-fight).
  const grass = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = night ? "#11170f" : "#3a5428"; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const v = night ? (14 + Math.random() * 22) : (48 + Math.random() * 36);
      x.fillStyle = `rgb(${v * 0.8},${v},${v * 0.7})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
  }, true);
  grass.wrapS = grass.wrapT = THREE.RepeatWrapping; grass.repeat.set(60, 60);
  grass.anisotropy = ani;
  grass.minFilter = THREE.LinearMipmapLinearFilter;
  grass.generateMipmaps = true;
  const grassMat = new THREE.MeshStandardMaterial({
    map: grass, color: night ? 0x6a7a62 : 0x6e8a52, roughness: 0.95, metalness: 0,
  });
  const land = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), grassMat);
  land.rotation.x = -Math.PI / 2;
  land.position.y = -0.4;
  land.receiveShadow = true;
  land.castShadow = false;
  land.name = "grass";
  scene.add(land);

  // Parkway continuation beyond the atlas, same height as the airfield, no overlap
  const roadTex = canvasTex(64, 512, (x, w, h) => {
    x.fillStyle = "#3f4248"; x.fillRect(0, 0, w, h);
    x.fillStyle = "#d4a82a"; x.fillRect(30, 0, 2, h); x.fillRect(32, 0, 2, h);
    x.fillStyle = "#d8d6ce";
    for (const col of [10, 54]) for (let y = 0; y < h; y += 28) x.fillRect(col, y, 2, 12);
    x.fillRect(2, 0, 2, h); x.fillRect(w - 4, 0, 2, h);
  }, true);
  roadTex.wrapS = THREE.ClampToEdgeWrapping;
  roadTex.wrapT = THREE.RepeatWrapping;
  roadTex.repeat.set(1, 36);
  roadTex.anisotropy = ani;
  const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, color: tint, roughness: 0.95, metalness: 0 });
  for (const [cz, d] of [[(ATLAS.z1 + 900) / 2, 900 - ATLAS.z1], [(-900 + ATLAS.z0) / 2, ATLAS.z0 + 900]]) {
    if (d <= 1) continue;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(11, d), roadMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(0, 0, cz);
    m.receiveShadow = true;
    m.castShadow = false;
    scene.add(m);
  }
  return { mesh: field, atlas };
}

// ----------------------------------------------------------------- materials
function asphalt(env, tone = 0x1b1d22, rough = 0.55) {
  const t = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#5a5d66'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 6000; i++) { const v = 70 + Math.random() * 60; x.fillStyle = `rgba(${v},${v},${v + 6},.5)`; x.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 30);
  return new THREE.MeshStandardMaterial({ color: tone, map: t, roughness: Math.max(rough, 0.82), metalness: 0.02 });
}

function strip(scene, mat, x0, z0, x1, z1, width, y = 0.02) {
  const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(width, len), mat);
  m.rotation.x = -Math.PI / 2; m.rotation.z = Math.atan2(dx, dz); // align plane's local Y with segment
  m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); m.receiveShadow = true; scene.add(m); return m;
}

function textDecal(text, color = '#e8ecf2', w = 256, h = 128, font = 'bold 96px Helvetica, Arial') {
  return canvasTex(w, h, (x) => { x.clearRect(0, 0, w, h); x.fillStyle = color; x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, w / 2, h / 2 + 4); });
}

// ----------------------------------------------------------------- runways
function runwayLights(scene, x, z0, z1, width, lights, approach) {
  // Pavement and markings are baked into the ground atlas; only lights remain as geometry.
  for (let zz = z0; zz <= z1; zz += 7) for (const sx of [-width / 2 - 0.4, width / 2 + 0.4]) lights.white.add(x + sx, 0.3, zz, new THREE.Color(0xfff0d0));
  for (let i = -5; i <= 5; i++) { lights.green.add(x + i * 0.55, 0.3, z0 - 0.6, new THREE.Color(0x2ecc71)); lights.red.add(x + i * 0.55, 0.3, z1 + 0.6, new THREE.Color(0xe74c3c)); }
  // approach lights north of z0 (south flow arrivals) and south of z1
  for (const [zs, dir] of [[z0, -1], [z1, 1]]) {
    for (let r = 1; r <= 18; r++) {
      const zz = zs + dir * r * 3.2;
      for (let i = -2; i <= 2; i++) lights.white.add(x + i * 0.5, 0.4, zz, new THREE.Color(0xf4f4f4));
      approach.push({ x, y: 0.6, z: zz, order: r, dir, rw: x });
    }
    lights.red.add(x - 3, 0.4, zs + dir * 10, new THREE.Color(0xe74c3c)); lights.red.add(x + 3, 0.4, zs + dir * 10, new THREE.Color(0xe74c3c));
  }
}

// ----------------------------------------------------------------- taxiway helper
function taxiLights(scene, lights, pts, width = 4.2) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0), nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
    for (let d = 0; d <= len; d += 3.2) {
      const t = d / len, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      lights.green.add(x, 0.12, z, new THREE.Color(0x27ae60));
      if (Math.round(d / 3.2) % 2 === 0) for (const s of [-1, 1]) lights.blue.add(x + nx * s * (width / 2 + 0.4), 0.25, z + nz * s * (width / 2 + 0.4), new THREE.Color(0x3a6adf));
    }
  }
}

// ----------------------------------------------------------------- terminals

function makeTerminalGlass(night, low) {
  if (low) {
    return new THREE.MeshPhysicalMaterial({
      color: night ? 0x1a2830 : 0x86a8b2,
      metalness: 0.14,
      roughness: night ? 0.28 : 0.10,
      clearcoat: night ? 0.25 : 0.7,
      clearcoatRoughness: 0.22,
      envMapIntensity: night ? 0.35 : 1.05,
      transparent: true,
      opacity: 0.84,
      emissive: 0xffd8a0,
      emissiveIntensity: night ? 0.18 : 0.0,
    });
  }
  return new THREE.MeshPhysicalMaterial({
    color: night ? 0x141c24 : 0x7aa3ac, // slight blue-green tint
    metalness: 0.05,
    roughness: night ? 0.10 : 0.035,
    transmission: night ? 0.18 : 0.58,
    thickness: 0.55,
    ior: 1.46,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: night ? 0.5 : 1.45,
    transparent: true,
    opacity: 0.96,
    attenuationColor: new THREE.Color(0x8fbfc4),
    attenuationDistance: 5,
  });
}

function addMullions(group, radius, side, h, y0, low) {
  const mull = new THREE.MeshStandardMaterial({
    color: 0x1a2026, roughness: 0.45, metalness: 0.35,
  });
  const n = low ? 18 : 32;
  const a0 = -Math.PI / 2, a1 = Math.PI / 2;
  const vGeo = new THREE.BoxGeometry(0.07, h + 0.08, 0.09);
  const vIm = new THREE.InstancedMesh(vGeo, mull, n);
  const d = new THREE.Object3D();
  for (let i = 0; i < n; i++) {
    const a = a0 + (a1 - a0) * i / (n - 1);
    d.position.set(side * Math.cos(a) * (radius + 0.05), y0 + h / 2, Math.sin(a) * (radius + 0.05));
    d.rotation.set(0, -a * side, 0);
    d.updateMatrix();
    vIm.setMatrixAt(i, d.matrix);
  }
  vIm.castShadow = true; vIm.frustumCulled = false; group.add(vIm);
  // horizontal floor rails
  const floors = 4;
  const hGeo = new THREE.TorusGeometry(radius + 0.05, 0.04, 5, low ? 24 : 48, Math.PI);
  hGeo.rotateX(Math.PI / 2);
  hGeo.rotateY(side > 0 ? 0 : Math.PI);
  for (let f = 0; f <= floors; f++) {
    const rail = new THREE.Mesh(hGeo, mull);
    rail.position.y = y0 + (h * f) / floors;
    group.add(rail);
  }
}

function addInteriorHints(group, side, rin, rout, h, night, low) {
  // Warm ceiling coves visible through the glass, plus a few dark silhouettes.
  const ceil = new THREE.MeshStandardMaterial({
    color: 0x20180e, roughness: 0.8,
    emissive: 0xffcc88, emissiveIntensity: night ? 1.15 : 0.55,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.9 });
  const midR = (rin + rout) / 2;
  const n = low ? 6 : 10;
  for (let i = 0; i < n; i++) {
    const a = -1.15 + i * (2.3 / Math.max(1, n - 1));
    const strip = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.05, 0.18), ceil);
    strip.position.set(side * Math.cos(a) * midR, h - 0.15, Math.sin(a) * midR);
    strip.rotation.y = -a * side;
    group.add(strip);
    if (i % 2 === 0) {
      const sil = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.3, 0.25), dark);
      sil.position.set(side * Math.cos(a) * (midR - 0.4), 0.85, Math.sin(a) * (midR - 0.4));
      group.add(sil);
    }
  }
  // inner walkway slab so the glass has something to sit in front of
  const floor = new THREE.Mesh(
    new THREE.RingGeometry(rin + 0.2, rout - 0.2, 32, 1, side > 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI),
    new THREE.MeshStandardMaterial({ color: night ? 0x2a241c : 0x6a6660, roughness: 0.9, emissive: night ? 0x3a2a14 : 0x000000, emissiveIntensity: night ? 0.25 : 0 })
  );
  floor.rotation.x = -Math.PI / 2; floor.position.y = 0.12; group.add(floor);
}

function addRectU(group, side, rin, rout, h, glass, night) {
  // Squarer Terminal D: rectangular U opening toward the parkway (local +X for west? side=-1 means west, airside is -X).
  // Local +X is east. For side=-1, airside spine is at -rout.
  const thick = rout - rin;
  const spineX = side * (rout - thick / 2);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(thick, h, rout * 2 + thick), glass);
  spine.position.set(spineX, h / 2, 0); spine.castShadow = true; spine.receiveShadow = true; group.add(spine);
  for (const sgn of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(rout, h, thick), glass);
    wing.position.set(side * (rout / 2), h / 2, sgn * (rout - thick / 2));
    wing.castShadow = true; wing.receiveShadow = true; group.add(wing);
  }
  const roofM = new THREE.MeshStandardMaterial({ color: night ? 0x3a3f4a : 0x6a727c, roughness: 0.9, metalness: 0.04 });
  const roofS = new THREE.Mesh(new THREE.BoxGeometry(thick + 0.4, 0.18, rout * 2 + thick + 0.4), roofM);
  roofS.position.set(spineX, h + 0.09, 0); roofS.castShadow = true; group.add(roofS);
  for (const sgn of [-1, 1]) {
    const wr = new THREE.Mesh(new THREE.BoxGeometry(rout + 0.2, 0.18, thick + 0.4), roofM);
    wr.position.set(side * (rout / 2), h + 0.09, sgn * (rout - thick / 2));
    group.add(wr);
  }
  // courtyard garage slab (rectangular)
  const stripe = new THREE.MeshStandardMaterial({ color: night ? 0x4a5058 : 0x8a9098, roughness: 0.86 });
  for (let lv = 0; lv < 4; lv++) {
    const g = new THREE.Mesh(new THREE.BoxGeometry(rin - 1, 0.12, (rin - 1) * 2), stripe);
    g.position.set(side * (rin / 2), 0.3 + lv * 0.75, 0);
    g.castShadow = true; g.receiveShadow = true; group.add(g);
  }
}

export class Terminal {
  constructor(scene, key, env, lights, opts = {}) {
    const t = L.terms[key], s = t.side, theme = L.theme[key];
    this.key = key; this.side = s; this.z = t.z; this.cx = t.x != null ? t.x : s * L.cx; this.theme = new THREE.Color(theme);
    this.group = new THREE.Group(); this.group.position.set(this.cx, 0, this.z); scene.add(this.group);
    this.level = 0; this.target = 0; this.online = true; this.offline = 0;
    const low = !!opts.low;
    const thStart = s > 0 ? 0 : Math.PI;
    this.night = IS_NIGHT;
    this.wallMat = makeTerminalGlass(this.night, low);
    this.innerMat = this.wallMat.clone();
    this.innerMat.side = THREE.BackSide;
    this.innerMat.transmission = 0;
    this.innerMat.opacity = 0.7;
    const isD = key === 'D';
    let outer;
    if (isD) {
      addRectU(this.group, s, L.rin, L.rout, L.h, this.wallMat, this.night);
      outer = this.group.children[0];
    } else {
      outer = new THREE.Mesh(new THREE.CylinderGeometry(L.rout, L.rout, L.h, 96, 1, true, thStart, Math.PI), this.wallMat);
      outer.position.y = L.h / 2; outer.castShadow = true; outer.receiveShadow = true; this.group.add(outer);
      const inner = new THREE.Mesh(new THREE.CylinderGeometry(L.rin, L.rin, L.h, 64, 1, true, thStart, Math.PI), this.innerMat);
      inner.position.y = L.h / 2; this.group.add(inner);
    }
    addMullions(this.group, L.rout, s, L.h, 0, low);
    addInteriorHints(this.group, s, L.rin, L.rout, L.h, this.night, low);
    const rs = s > 0 ? -Math.PI / 2 : Math.PI / 2;
    let roof, ridge;
    if (!isD) {
      const roofG = new THREE.RingGeometry(L.rin, L.rout, 96, 1, rs, Math.PI); roofG.rotateX(-Math.PI / 2);
      roof = new THREE.Mesh(roofG, new THREE.MeshStandardMaterial({ color: IS_NIGHT ? 0x3a3f4a : 0x6a727c, roughness: 0.9, metalness: 0.04 }));
      roof.position.y = L.h; roof.castShadow = true; roof.receiveShadow = true; this.group.add(roof);
      const ridgeG = new THREE.RingGeometry(L.rin + 3, L.rout - 3, 96, 1, rs, Math.PI); ridgeG.rotateX(-Math.PI / 2);
      ridge = new THREE.Mesh(ridgeG, new THREE.MeshStandardMaterial({ color: IS_NIGHT ? 0x8c96a6 : 0x8a929c, roughness: 0.82, metalness: 0.05 }));
      ridge.position.y = L.h + 0.5; this.group.add(ridge);
    } else {
      roof = outer; ridge = outer;
    }
    // skylights along the ridge
    const skyM = new THREE.MeshPhysicalMaterial({
      color: 0x1a3040, roughness: 0.08, metalness: 0.15, transmission: IS_NIGHT ? 0 : 0.25,
      thickness: 0.15, envMapIntensity: 1.1, transparent: true, opacity: 0.92,
    });
    for (let i = 0; i < 8; i++) {
      const a = -1.15 + i * 0.29, rr = (L.rin + L.rout) / 2;
      const sl = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 2.2), skyM);
      sl.position.set(s * Math.cos(a) * rr, L.h + 0.58, Math.sin(a) * rr);
      this.group.add(sl);
    }
    contactBlob(this.group, 0, 0, L.rout * 0.95, L.rout * 0.7, 0.26);
    // neon edges
    this.neonMat = new THREE.MeshBasicMaterial({ color: theme, toneMapped: true });
    for (const [a, b, y] of [[L.rout - 0.18, L.rout + 0.05, L.h + 0.03], [L.rin - 0.05, L.rin + 0.18, L.h + 0.03], [L.rout - 0.12, L.rout + 0.02, 0.6]]) {
      const g = new THREE.RingGeometry(a, b, 128, 1, rs, Math.PI); g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, this.neonMat); m.position.y = y; this.group.add(m);
    }
    // end caps
    for (const e of [-1, 1]) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.6, L.h, L.rout - L.rin), new THREE.MeshStandardMaterial({ color: IS_NIGHT ? 0x2a3140 : 0x6a7380, roughness: 0.84, metalness: 0.05 }));
      cap.rotation.y = Math.PI / 2; cap.position.set(0, L.h / 2, e * (L.rin + L.rout) / 2); cap.castShadow = true; this.group.add(cap);
    }
    // HVAC clutter + a few cooling towers
    const hv = new THREE.MeshStandardMaterial({ color: 0x5b6270, roughness: 0.8, metalness: 0.12 });
    const hv2 = new THREE.MeshStandardMaterial({ color: 0x6a6460, roughness: 0.7, metalness: 0.18 });
    for (let i = 0; i < 12; i++) {
      const a = -1.2 + i * 0.22, r = L.rin + 1.6 + (i % 3) * 1.1;
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.55 + (i % 3) * 0.2, 1.3), hv);
      b.position.set(s * Math.cos(a) * r, L.h + 0.35, Math.sin(a) * r); b.castShadow = true; this.group.add(b);
    }
    for (let i = 0; i < 4; i++) {
      const a = -0.9 + i * 0.55, r = L.rin + 4.2;
      const tw = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 0.9, 8), hv2);
      tw.position.set(s * Math.cos(a) * r, L.h + 0.95, Math.sin(a) * r); tw.castShadow = true; this.group.add(tw);
    }
    // apron pavement is baked into the ground atlas (avoids z-fight with the field)
    // landside garage (stacked slabs) + inner road
    const stripeC = document.createElement('canvas'); stripeC.width = 512; stripeC.height = 256;
    const scx = stripeC.getContext('2d');
    scx.fillStyle = IS_NIGHT ? '#3a3f48' : '#6e747c'; scx.fillRect(0, 0, 512, 256);
    scx.fillStyle = '#d8c860';
    for (let i = 0; i < 16; i++) scx.fillRect(i * 32, 10, 2, 236);
    scx.fillStyle = '#e4e4dc'; scx.fillRect(0, 126, 512, 3);
    const stripeTex = new THREE.CanvasTexture(stripeC);
    stripeTex.colorSpace = THREE.SRGBColorSpace;
    stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping;
    stripeTex.repeat.set(18, 2);
    const gm = new THREE.MeshStandardMaterial({ map: stripeTex, color: IS_NIGHT ? 0x9aa0a8 : 0xc8cdd2, roughness: 0.86 });
    if (!isD) {
      for (let lv = 0; lv < 4; lv++) { const g = new THREE.RingGeometry(6.5, L.rin - 1.4, 64, 1, rs, Math.PI); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, gm); m.position.y = 0.3 + lv * 0.75; m.castShadow = true; m.receiveShadow = true; this.group.add(m); }
    }
    this.garageLights = new LightField(this.group, 0.4);
    for (let lv = 0; lv < 4; lv++) for (let i = 0; i < 30; i++) { const a = -Math.PI / 2 + Math.PI * (i + 0.5) / 30, r = 6.5 + Math.random() * 7; this.garageLights.add(s * Math.cos(a) * r, 0.5 + lv * 0.75, Math.sin(a) * r, new THREE.Color(0xffc070)); }
    this.garageLights.build();
    // gates
    this.gates = [];
    const ng = key === 'D' ? 9 : 8;
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0x8e949c, metalness: 0.18, roughness: 0.62 });
    const cabMat = new THREE.MeshStandardMaterial({ color: 0x6a7078, metalness: 0.2, roughness: 0.45 });
    this.gateLightMat = new THREE.MeshBasicMaterial({ color: 0xffb020 });
    const standMat = new THREE.MeshBasicMaterial({
      color: 0xe8c230, depthWrite: false, transparent: true, opacity: 0.92,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    const standWhite = new THREE.MeshBasicMaterial({
      color: 0xe8e6dc, depthWrite: false, transparent: true, opacity: 0.9,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    for (let i = 0; i < ng; i++) {
      const a = (-70 + 140 * i / (ng - 1)) * Math.PI / 180;
      const dir = new THREE.Vector3(s * Math.cos(a), 0, Math.sin(a));
      const pos = dir.clone().multiplyScalar(L.gateR);
      const pivot = new THREE.Group(); pivot.position.copy(dir.clone().multiplyScalar(L.rout)); pivot.position.y = 2.2;
      pivot.lookAt(dir.clone().multiplyScalar(L.rout + 10).setY(2.2)); this.group.add(pivot);
      const br = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.95, 1), bridgeMat); br.position.z = 0.5; br.castShadow = true;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.15, 1.15), cabMat);
      cab.position.z = 1.05; cab.castShadow = true;
      const brs = new THREE.Group(); brs.add(br); brs.add(cab); pivot.add(brs);
      const rot = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 1.2, 12), bridgeMat); rot.position.set(0, -0.4, 0); pivot.add(rot);
      const gl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.25, 0.1), this.gateLightMat); gl.position.set(0, 1.0, 0.1); pivot.add(gl);
      // world-space parking position + heading (nose toward terminal)
      const wp = pos.clone().add(this.group.position); wp.y = 0.5;
      this.gates.push({ i, a, dir, pos: wp, bridge: brs, len: 3.4, lenT: 3.4, plane: null });

      // gate stand markings on the apron (lead-in + T-bar + side rails)
      const yaw = Math.atan2(dir.x, dir.z);
      const midR = (L.rout + 0.6 + L.gateR) / 2;
      const leadLen = L.gateR - L.rout - 0.6;
      const lead = new THREE.Mesh(new THREE.PlaneGeometry(0.16, leadLen), standMat);
      lead.rotation.x = -Math.PI / 2; lead.rotation.z = -yaw;
      lead.position.set(dir.x * midR, 0.055, dir.z * midR);
      lead.renderOrder = 3; this.group.add(lead);
      const tbar = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.16), standMat);
      tbar.rotation.x = -Math.PI / 2; tbar.rotation.z = -yaw;
      tbar.position.set(dir.x * L.gateR, 0.055, dir.z * L.gateR);
      tbar.renderOrder = 3; this.group.add(tbar);
      for (const side of [-1.15, 1.15]) {
        const rail = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 4.2), standWhite);
        rail.rotation.x = -Math.PI / 2; rail.rotation.z = -yaw;
        const px = dir.x * (L.gateR - 1.4) + (-dir.z) * side;
        const pz = dir.z * (L.gateR - 1.4) + dir.x * side;
        rail.position.set(px, 0.055, pz);
        rail.renderOrder = 3; this.group.add(rail);
      }
    }
    // flood light poles on apron edge
    this.poleGlow = new LightField(this.group, 0.7);
    for (let i = 0; i < 7; i++) { const a = (-75 + 150 * i / 6) * Math.PI / 180, r = L.apronR - 1.5; const x = s * Math.cos(a) * r, z = Math.sin(a) * r;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6, 6), hv); p.position.set(x, 3, z); this.group.add(p); this.poleGlow.add(x, 6.1, z, new THREE.Color(0xffe8b0)); }
    this.poleGlow.build();
    // point light for terminal glow
    this.light = new THREE.PointLight(theme, 0, 90, 1.6); this.light.position.set(s * 30, 9, 0); this.group.add(this.light);
    // big letter sprite
    const lt = textDecal(key, '#ffffff', 256, 256, 'italic 900 200px Helvetica, Arial');
    this.letter = new THREE.Sprite(new THREE.SpriteMaterial({ map: lt, color: new THREE.Color(theme), transparent: true, depthWrite: false }));
    this.letter.scale.set(5.6, 5.6, 1); this.letter.position.set(s * 7, L.h + 4.2, 0); this.group.add(this.letter);
    // offline hazard ring (solid, no glow halo)
    const hz = new THREE.RingGeometry(L.rout + 0.5, L.rout + 2.5, 96, 1, rs, Math.PI); hz.rotateX(-Math.PI / 2);
    this.hazMat = new THREE.MeshBasicMaterial({ color: 0xc0392b, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const hzm = new THREE.Mesh(hz, this.hazMat); hzm.position.y = 0.04; hzm.renderOrder = 2; this.group.add(hzm);
    // vehicles
    this.vehicles = [];
    const vcols = [0xffd21a, 0xf2f2f2, 0x1d8cff, 0xffd21a, 0xff6a00];
    for (let i = 0; i < 6; i++) {
      const v = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.55, 1.4), new THREE.MeshStandardMaterial({ color: vcols[i % 5], roughness: 0.75, metalness: 0.12 }));
      body.position.y = 0.35; body.castShadow = true; v.add(body);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffaa00 }));
      beacon.position.y = 0.72; v.add(beacon);
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe8c0 }));
      hl.position.set(0, 0.32, 0.72); v.add(hl);
      const ang = -1.2 + i * 0.48;
      v.userData = { ang, r: 27 + (i % 2) * 1.6, speed: (0.035 + Math.random() * 0.03) * (i % 2 ? 1 : -1), beacon, hl };
      this.group.add(v); this.vehicles.push(v);
    }
    this.pick = [outer, roof, ridge];
  }
  focusPoint() { return new THREE.Vector3(this.cx + this.side * 18, 0, this.z); }
  update(t, dt) {
    const k = 1 - Math.exp(-dt * 2.5);
    this.level += (this.target - this.level) * k;
    this.offline += ((this.online ? 0 : 1) - this.offline) * k;
    const lv = this.level, off = this.offline;
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.0);
    if (this.night) {
      this.wallMat.emissiveIntensity = (0.35 + lv * 1.25) * (1 - off * 0.95);
      this.innerMat.emissiveIntensity = (0.2 + lv * 0.9) * (1 - off * 0.95);
      this.neonMat.color.copy(this.theme).multiplyScalar(0.55 + lv * 1.35).lerp(new THREE.Color(0.85, 0.12, 0.12), off);
      this.gateLightMat.color.setRGB(1, 0.7 + lv * 0.25, 0.1).multiplyScalar(0.55 + lv * 0.45 * (1 - off));
      this.light.intensity = (lv * 60 + 10) * (1 - off);
      this.letter.material.color.copy(this.theme).multiplyScalar(0.75 + lv * 0.9).lerp(new THREE.Color(0.9, 0.15, 0.15), off);
      this.poleGlow.mat.opacity = 0.45 + 0.55 * lv;
      this.garageLights.mat.opacity = 0.45 + 0.55 * lv;
    } else {
      // daylight: keep theme colors readable, kill glow / point-light bloom
      this.wallMat.emissiveIntensity = (0.06 + lv * 0.10) * (1 - off * 0.8);
      this.innerMat.emissiveIntensity = (0.04 + lv * 0.08) * (1 - off * 0.8);
      this.neonMat.color.copy(this.theme).multiplyScalar(0.92 + lv * 0.12).lerp(new THREE.Color(0.85, 0.12, 0.12), off);
      this.gateLightMat.color.setRGB(1, 0.7 + lv * 0.25, 0.1).multiplyScalar(0.7 + lv * 0.2 * (1 - off));
      this.light.intensity = (lv * 3 + 0.4) * (1 - off);
      this.letter.material.color.copy(this.theme).multiplyScalar(1.05).lerp(new THREE.Color(0.9, 0.15, 0.15), off);
      this.poleGlow.mat.opacity = 0.08;
      this.garageLights.mat.opacity = 0.05;
    }
    this.light.color.copy(this.theme).lerp(new THREE.Color(0.7, 0.1, 0.1), off);
    this.hazMat.opacity = off * (0.45 + 0.4 * pulse);
    for (const g of this.gates) { g.len += (g.lenT - g.len) * k; g.bridge.scale.z = g.len; }
    this.vehicles.forEach((v, i) => {
      const u = v.userData; if (lv > 0.15) u.ang += u.speed * dt * (0.5 + lv) * 6;
      const a = Math.max(-1.45, Math.min(1.45, u.ang)); if (Math.abs(u.ang) > 1.45) u.speed *= -1, u.ang = Math.sign(u.ang) * 1.45;
      const x = this.side * Math.cos(a) * u.r, z = Math.sin(a) * u.r;
      const nx = this.side * Math.cos(a + 0.01 * Math.sign(u.speed)) * u.r, nz = Math.sin(a + 0.01 * Math.sign(u.speed)) * u.r;
      v.position.set(x, 0.02, z); v.rotation.y = Math.atan2(nx - x, nz - z);
      u.beacon.visible = lv > 0.15 && Math.sin(t * 9 + i) > 0.25;
      u.hl.visible = lv > 0.15;
    });
  }
}

// ----------------------------------------------------------------- tower
export const TOWERS = {
  E: { x: POI.twrE.x, z: POI.twrE.z, h: POI.twrE.h, kind: "modern", name: "EAST" },
  W: { x: POI.twrW.x, z: POI.twrW.z, h: POI.twrW.h, kind: "modern", name: "WEST" },
  C: { x: POI.twrC.x, z: POI.twrC.z, h: POI.twrC.h, kind: "center", name: "CENTER" },
};

function matteConc(hex) {
  return new THREE.MeshStandardMaterial({ color: hex, roughness: 0.88, metalness: 0.03 });
}

function atcTower(scene, env, spec, lights) {
  const { x, z, h, kind } = spec;
  const modern = kind === "modern";
  const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
  const conc = matteConc(modern ? 0xb9b4a8 : 0xada8a0);
  // lathe shaft + trumpet flare (1994 east/west) or milder 1973 center profile
  const pts = [];
  const add = (r, y) => pts.push(new THREE.Vector2(r, y));
  if (modern) {
    add(2.7, 0); add(2.55, 0.5); add(2.15, h * 0.12); add(1.8, h * 0.4);
    add(1.55, h * 0.7); add(1.5, h * 0.78); add(1.7, h * 0.84);
    add(2.5, h * 0.89); add(3.8, h * 0.93); add(5.5, h * 0.965); add(5.85, h * 0.985);
  } else {
    add(2.4, 0); add(2.3, 0.4); add(1.9, h * 0.2); add(1.55, h * 0.65);
    add(1.7, h * 0.82); add(2.6, h * 0.9); add(3.5, h * 0.96); add(3.7, h);
  }
  const shaft = new THREE.Mesh(new THREE.LatheGeometry(pts, modern ? 28 : 16), conc);
  shaft.castShadow = true; shaft.receiveShadow = true; g.add(shaft);
  // small equipment plinth
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(modern ? 4.2 : 3.4, modern ? 4.6 : 3.7, 1.1, 12), conc);
  plinth.position.y = 0.55; plinth.castShadow = true; g.add(plinth);

  const cabR = modern ? 4.7 : 3.3, cabH = modern ? 4.2 : 3.2, cabY = h + (modern ? 1.15 : 0.7);
  const glass = new THREE.MeshStandardMaterial({
    color: IS_NIGHT ? 0x1a2c2a : 0x3a4e52, roughness: IS_NIGHT ? 0.52 : 0.7, metalness: 0.06,
    emissive: 0x0c1c18, emissiveIntensity: IS_NIGHT ? 0.22 : 0.04, flatShading: true,
  });
  const cab = new THREE.Mesh(new THREE.CylinderGeometry(cabR, cabR * 0.96, cabH, 12), glass);
  cab.position.y = cabY; cab.castShadow = true; g.add(cab);
  // matte mullions — edges only, no shine
  const mull = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.CylinderGeometry(cabR + 0.01, cabR * 0.96 + 0.01, cabH, 12)),
    new THREE.LineBasicMaterial({ color: 0x2a322e }));
  mull.position.y = cabY; g.add(mull);
  // wide overhanging cap
  const capR = modern ? 6.4 : 4.4;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(capR * 0.82, capR, modern ? 0.7 : 0.55, 12), conc);
  cap.position.y = cabY + cabH / 2 + (modern ? 0.28 : 0.22); cap.castShadow = true; g.add(cap);
  const lip = new THREE.Mesh(new THREE.CylinderGeometry(capR, capR * 0.98, 0.18, 12), conc);
  lip.position.y = cap.position.y - 0.35; g.add(lip);
  // antenna farm
  const mastH = modern ? 8.5 : 6;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, mastH, 6), conc);
  mast.position.y = cap.position.y + mastH / 2 + 0.2; g.add(mast);
  for (const [ang, hh, len] of [[0.2, 0.55, 1.6], [1.1, 0.7, 1.3], [2.3, 0.45, 1.8], [3.5, 0.8, 1.1]]) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(len, 0.05, 0.05), conc);
    bar.position.set(0, cap.position.y + 1.2 + hh * mastH, 0); bar.rotation.y = ang; g.add(bar);
  }
  const obs = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: 0xe74c3c }));
  obs.position.y = cap.position.y + mastH + 0.5; g.add(obs);
  // TX lamp on the cab of the working (east/west) towers only — matte, no bloom
  let txMat = null, txUntil = 0;
  if (modern) {
    txMat = new THREE.MeshBasicMaterial({ color: 0x2a1210 });
    const tx = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), txMat);
    tx.position.set(0, cabY, cabR + 0.15); g.add(tx);
  }
  const anchor = new THREE.Vector3(x, cap.position.y + 5.2, z);
  return {
    group: g, spec, anchor, cabY,
    setTx(v, t) { if (txMat && v > 0.09) txUntil = t + 0.35; },
    update(t) {
      obs.visible = (t % 1.5) < 0.6;
      if (txMat) txMat.color.setHex(t < txUntil ? 0xff2a22 : 0x2a1210);
    },
  };
}

// ----------------------------------------------------------------- skylink + roads + traffic
function offsetCurve(center, off, y) {
  const n = 96, pts = [], p = new THREE.Vector3(), t = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    center.getPointAt(i / n, p); center.getTangentAt(i / n, t);
    const nx = -t.z, nz = t.x, nl = Math.hypot(nx, nz) || 1;
    pts.push(new THREE.Vector3(p.x + off * nx / nl, y, p.z + off * nz / nl));
  }
  return new THREE.CatmullRomCurve3(pts, true, "centripetal");
}

function pathPlanks(scene, curve, segs, width, thick, mat) {
  const geo = new THREE.BoxGeometry(width, thick, 1);
  const im = new THREE.InstancedMesh(geo, mat, segs);
  im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true;
  const d = new THREE.Object3D(), p = new THREE.Vector3(), t = new THREE.Vector3();
  const step = curve.getLength() / segs;
  for (let i = 0; i < segs; i++) {
    const u = (i + 0.5) / segs;
    curve.getPointAt(u, p); curve.getTangentAt(u, t);
    d.position.copy(p); d.lookAt(p.x + t.x, p.y + t.y, p.z + t.z);
    d.scale.set(1, 1, step * 1.08); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
  }
  scene.add(im); return im;
}

function makeSkylinkCar(bodyMat, bandMat, winMat, darkMat, beamTop = 0.11) {
  const g = new THREE.Group();
  const SH = 1.30; // ~30% taller body, still sitting on the beam
  const bodyH = 1.28 * SH, bodyW = 1.85, bodyL = 4.7;
  const skirtH = 0.16, skirtBottom = beamTop + 0.04;
  const skirtY = skirtBottom + skirtH / 2;
  const bodyBottom = skirtBottom + 0.05;
  const bodyY = bodyBottom + bodyH / 2;
  const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyL), bodyMat);
  body.position.y = bodyY; body.castShadow = true; g.add(body);
  const noseH = 1.05 * SH;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.7, noseH, 0.7), bodyMat);
  nose.position.set(0, bodyY - (bodyH - noseH) * 0.28, 2.55);
  nose.rotation.x = -0.18; nose.castShadow = true; g.add(nose);
  const nose2 = nose.clone(); nose2.position.z = -2.55; nose2.rotation.x = 0.18; g.add(nose2);
  const band = new THREE.Mesh(new THREE.BoxGeometry(bodyW + 0.04, 0.42 * SH, 4.55), bandMat);
  band.position.y = bodyY - bodyH * 0.08; g.add(band);
  const win = new THREE.Mesh(new THREE.BoxGeometry(bodyW + 0.06, 0.36 * SH, 4.15), winMat);
  win.position.y = bodyY + bodyH * 0.12; g.add(win);
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(bodyW + 0.04, skirtH, 4.6), bandMat);
  skirt.position.y = skirtY; g.add(skirt);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 4.0), darkMat);
  roof.position.y = bodyY + bodyH / 2 + 0.04; g.add(roof);
  g.userData.bodyY = bodyY;
  return g;
}

function makeSkylinkTrain(scene, mats, beamTop = 0.11) {
  const root = new THREE.Group(); scene.add(root);
  const a = makeSkylinkCar(mats.body, mats.band, mats.win, mats.dark, beamTop);
  const b = makeSkylinkCar(mats.body, mats.band, mats.win, mats.dark, beamTop);
  a.position.z = 2.55; b.position.z = -2.55; root.add(a, b);
  const coupler = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.18, 0.5), mats.dark);
  coupler.position.y = a.userData.bodyY - 0.15; root.add(coupler);
  return root;
}

function skylinkSystem(scene, env, lights, low) {
  const Y = SKYLINK.Y;
  // loop inside the terminal ring, with slight outward jogs at each terminal station
  const A = L.terms.A, B = L.terms.B, C = L.terms.C, D = L.terms.D, E = L.terms.E;
  // Stations sit just inside each landside mouth; the loop crosses the parkway
  // between A–B and C–D and swings south of E.
  const station = (t, d = 6) => new THREE.Vector3(t.x + t.side * d, Y, t.z);
  const px = L.parkwayX || 0;
  const center = new THREE.CatmullRomCurve3([
    station(A),
    new THREE.Vector3((A.x + C.x) / 2 + 6, Y, (A.z + C.z) / 2),
    station(C),
    new THREE.Vector3((C.x + E.x) / 2 + 6, Y, (C.z + E.z) / 2),
    station(E),
    new THREE.Vector3(px, Y, E.z + 32),
    station(D),
    new THREE.Vector3((D.x + B.x) / 2 - 6, Y, (D.z + B.z) / 2),
    station(B),
    new THREE.Vector3(px, Y, Math.min(A.z, B.z) - 32),
  ], true, "centripetal");
  const trackOff = SKYLINK.trackOff;
  const beamW = SKYLINK.beamW, beamT = SKYLINK.beamT, beamTop = beamT / 2;
  const inner = offsetCurve(center, -trackOff, Y);  // clockwise
  const outer = offsetCurve(center,  trackOff, Y);  // counter-clockwise
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x4a5058, roughness: 0.86, metalness: 0.03 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.84, metalness: 0.04 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x5a6068, roughness: 0.88, metalness: 0.03 });
  // two slim box beams (no wide shared deck)
  pathPlanks(scene, inner, 260, beamW, beamT, deckMat);
  pathPlanks(scene, outer, 260, beamW, beamT, deckMat);
  const capY = Y + beamTop + 0.025;
  pathPlanks(scene, offsetCurve(center, -trackOff, capY), 260, beamW * 0.7, 0.05, capMat);
  pathPlanks(scene, offsetCurve(center,  trackOff, capY), 260, beamW * 0.7, 0.05, capMat);
  for (const off of [-trackOff, trackOff]) {
    pathPlanks(scene, offsetCurve(center, off + 0.92, capY + 0.04), 200, 0.07, 0.08, railMat);
    pathPlanks(scene, offsetCurve(center, off - 0.92, capY + 0.04), 200, 0.07, 0.08, railMat);
  }
  // slim columns + a short crosshead under both beams
  const pylN = low ? 36 : 56;
  const colH = Y - beamTop;
  const pylGeo = new THREE.CylinderGeometry(0.13, 0.20, colH, 8);
  const pylMat = new THREE.MeshStandardMaterial({ color: 0x4a5056, roughness: 0.84, metalness: 0.04 });
  const pyl = new THREE.InstancedMesh(pylGeo, pylMat, pylN);
  pyl.castShadow = true; pyl.frustumCulled = false;
  const headGeo = new THREE.BoxGeometry(trackOff * 2 + beamW + 0.1, 0.14, 0.32);
  const head = new THREE.InstancedMesh(headGeo, pylMat, pylN);
  head.castShadow = true; head.frustumCulled = false;
  const d = new THREE.Object3D(), p = new THREE.Vector3(), tng = new THREE.Vector3();
  for (let i = 0; i < pylN; i++) {
    const u = (i + 0.5) / pylN;
    center.getPointAt(u, p); center.getTangentAt(u, tng);
    d.position.set(p.x, colH / 2, p.z); d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); d.updateMatrix();
    pyl.setMatrixAt(i, d.matrix);
    d.position.set(p.x, Y - beamTop - 0.07, p.z);
    d.lookAt(p.x + tng.x, d.position.y, p.z + tng.z);
    d.scale.set(1, 1, 1); d.updateMatrix();
    head.setMatrixAt(i, d.matrix);
  }
  scene.add(pyl, head);
  // stations — proportionate to the slim guideway and two-car train
  const stops = [A, C, E, D, B].map(t => ({ key: t === A ? 'A' : t === C ? 'C' : t === E ? 'E' : t === D ? 'D' : 'B', x: t.x + t.side * 6, z: t.z }));
  const platMat = new THREE.MeshStandardMaterial({ color: 0x6a7078, roughness: 0.86, metalness: 0.03 });
  const canMat = new THREE.MeshStandardMaterial({ color: 0x7a8088, roughness: 0.84, metalness: 0.03 });
  const stopU = { inner: [], outer: [] };
  const q = new THREE.Vector3();
  for (const s of stops) {
    const plat = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.14, 8.2), platMat);
    plat.position.set(s.x, Y - 0.02, s.z); plat.castShadow = true; scene.add(plat);
    const can = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.08, 6.6), canMat);
    can.position.set(s.x, Y + 2.05, s.z); can.castShadow = true; scene.add(can);
    for (const sz of [-2.6, 2.6]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.0, 0.09), platMat);
      post.position.set(s.x + (s.x > 0 ? 1.7 : -1.7), Y + 1.0, s.z + sz);
      scene.add(post);
    }
    // nearest u on each track
    let bi = 0, bo = 0, di = 1e9, ddo = 1e9;
    for (let i = 0; i < 200; i++) {
      const u = i / 200;
      inner.getPointAt(u, q); const d1 = (q.x - s.x) ** 2 + (q.z - s.z) ** 2; if (d1 < di) { di = d1; bi = u; }
      outer.getPointAt(u, q); const d2 = (q.x - s.x) ** 2 + (q.z - s.z) ** 2; if (d2 < ddo) { ddo = d2; bo = u; }
    }
    stopU.inner.push(bi); stopU.outer.push(bo);
  }
  stopU.inner.sort(); stopU.outer.sort();

  const mats = {
    body: new THREE.MeshStandardMaterial({ color: 0xeef2f6, roughness: 0.78, metalness: 0.06 }),
    band: new THREE.MeshStandardMaterial({ color: 0x1e6ab8, roughness: 0.68, metalness: 0.08 }),
    win: new THREE.MeshStandardMaterial({ color: 0x1a2830, roughness: 0.55, metalness: 0.1, emissive: 0x0a1418, emissiveIntensity: 0.2 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.8, metalness: 0.08 }),
  };
  const nPer = low ? 1 : 2;
  const trains = [];
  const P = new THREE.Vector3(), T = new THREE.Vector3();
  function spawn(curve, stopsArr, dir, u0) {
    const tr = makeSkylinkTrain(scene, mats, beamTop);
    const len = curve.getLength();
    trains.push({ obj: tr, curve, stops: stopsArr, dir, u: u0, v: 0, dwell: 0, len, vmax: 18 });
  }
  for (let i = 0; i < nPer; i++) {
    spawn(inner, stopU.inner, 1, (i / nPer) % 1);
    spawn(outer, stopU.outer, 1, ((i + 0.5) / nPer) % 1);
  }
  function nextStop(u, stopsArr) {
    for (const s of stopsArr) if (((s - u + 1) % 1) > 0.001 && ((s - u + 1) % 1) < 0.999) return s;
    return stopsArr[0];
  }
  return {
    trains, Y, beamW, beamT, beamTop, trackOff, inner, outer, center,
    update(t, dt) {
      for (const tr of trains) {
        if (tr.dwell > 0) { tr.dwell -= dt; tr.v = 0; }
        else {
          const ns = nextStop(tr.u, tr.stops);
          const du = (ns - tr.u + 1) % 1;
          const dist = du * tr.len;
          const vWant = dist < 16 ? Math.max(1.2, tr.vmax * (dist / 16)) : tr.vmax;
          tr.v += Math.sign(vWant - tr.v) * 9 * dt;
          if (Math.abs(tr.v) > Math.abs(vWant)) tr.v = vWant;
          tr.u = (tr.u + tr.dir * (tr.v * dt) / tr.len + 1) % 1;
          if (dist < 1.0 && tr.v < 2.2) { tr.u = ns; tr.dwell = 2.6; tr.v = 0; }
        }
        tr.curve.getPointAt(tr.u, P); tr.curve.getTangentAt(tr.u, T);
        tr.obj.position.copy(P);
        tr.obj.lookAt(P.x + T.x * tr.dir, P.y, P.z + T.z * tr.dir);
      }
    },
  };
}

function addLoopRoad(scene, mat, cx, cz, r0, r1, th0, thLen, y = 0.03) {
  const g = new THREE.RingGeometry(r0, r1, 48, 1, th0, thLen);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat); m.position.set(cx, y, cz); m.receiveShadow = true; scene.add(m);
}

function trafficSystem(scene, env, lights, low) {
  // Parkway, connectors, curb loops and apron lanes are baked into the ground atlas.
  const kinds = {
    car:  { geo: new THREE.BoxGeometry(1.25, 0.55, 2.7), h: 0.35, y: 0.35 },
    taxi: { geo: new THREE.BoxGeometry(1.25, 0.58, 2.75), h: 0.38, y: 0.38 },
    bus:  { geo: new THREE.BoxGeometry(1.45, 0.9, 5.4),   h: 0.55, y: 0.55 },
    tug:  { geo: new THREE.BoxGeometry(0.95, 0.5, 1.6),   h: 0.28, y: 0.28 },
    fuel: { geo: new THREE.BoxGeometry(1.3, 0.8, 4.2),    h: 0.48, y: 0.5 },
  };
  const palettes = {
    car:  [0xe8e0d0, 0xd0c8b4, 0xd45a4a, 0x5a8ac0, 0xe8ece8, 0xc8d4a8, 0xe0b050, 0x8a9aaa],
    taxi: [0xe0b000, 0xd4a000],
    bus:  [0xe8ece8, 0xd0d6dc, 0x2a4a7a],
    tug:  [0xc45a18, 0xffffff, 0x2a4a8a],
    fuel: [0xc8c4b8, 0x6a7a4a, 0xffffff],
  };
  const nPark = low ? 40 : 110;
  const nLoop = low ? 24 : 56;
  const nApron = low ? 10 : 28;
  const batches = { car: [], taxi: [], bus: [], tug: [], fuel: [] };

  function pushVeh(kind, path, u, dir, v, parked) {
    batches[kind].push({ path, u, dir, v, parked: !!parked, kind });
  }
  // parkway paths: x = lane, z wraps
  const px = L.parkwayX || 0;
  const parkLanes = [
    { x: px - 4.0, dir: 1 }, { x: px - 1.5, dir: 1 },
    { x: px + 1.5, dir: -1 }, { x: px + 4.0, dir: -1 },
  ];
  for (let i = 0; i < nPark; i++) {
    const ln = parkLanes[i % parkLanes.length];
    const kind = i % 17 === 0 ? "bus" : i % 7 === 0 ? "taxi" : "car";
    const z0 = (Math.random() * 2 - 1) * 850;
    pushVeh(kind, { typ: "park", x: ln.x, z0 }, 0, ln.dir, (kind === "bus" ? 14 : 18) + Math.random() * 10);
  }
  // terminal curb loops — parameter u 0..1 along a semicircle in the horseshoe
  const terms = Object.values(L.terms);
  for (let i = 0; i < nLoop; i++) {
    const t = terms[i % terms.length];
    const kind = i % 11 === 0 ? "bus" : i % 5 === 0 ? "taxi" : "car";
    pushVeh(kind, { typ: "loop", side: t.side, cx: t.x != null ? t.x : t.side * L.cx, z: t.z, r: 10.6 + (i % 3) * 0.5 }, Math.random(), 1, 7 + Math.random() * 5);
  }
  // apron service
  for (let i = 0; i < nApron; i++) {
    const t = terms[i % terms.length];
    const kind = i % 3 === 0 ? "fuel" : "tug";
    const parked = i % 4 === 0;
    pushVeh(kind, { typ: "apron", side: t.side, cx: t.x != null ? t.x : t.side * L.cx, z: t.z, r: L.gateR + (i % 2) * 1.2 }, Math.random(), i % 2 ? 1 : -1, parked ? 0 : 3.5 + Math.random() * 3, parked);
  }

  const dummy = new THREE.Object3D();
  const meshes = {};
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.06 });
  for (const [kind, list] of Object.entries(batches)) {
    if (!list.length) { meshes[kind] = null; continue; }
    const im = new THREE.InstancedMesh(kinds[kind].geo, mat, list.length);
    im.frustumCulled = false; im.castShadow = !low; im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3);
    const pal = palettes[kind];
    list.forEach((v, i) => {
      const c = new THREE.Color(pal[i % pal.length]);
      im.setColorAt(i, c);
    });
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    scene.add(im); meshes[kind] = im;
  }

  const P = new THREE.Vector3(), T = new THREE.Vector3();
  function placeOn(path, u, dir, outP, outT) {
    if (path.typ === "park") {
      // u unused; z stored on vehicle itself — handled in update
      return;
    }
    // semicircle: u in [0,1], theta covers the outward horseshoe
    // east (side +1): theta from +Z (mouth N) through +X (gates) to -Z (mouth S) = -PI/2 .. +PI/2 in standard?
    // Use the same thStart as the terminal: open toward parkway.
    const s = path.side;
    const uu = ((u % 1) + 1) % 1;
    let theta, r = path.r;
    // east: -PI/2 -> +PI/2 through 0 (+X, gates). west: +PI/2 -> +3PI/2 through PI (-X, gates).
    const thA = (s > 0 ? -Math.PI / 2 : Math.PI / 2);
    if (uu < 0.8) {
      const a = uu / 0.8;
      theta = thA + a * Math.PI;
    } else {
      const a = (uu - 0.8) / 0.2;
      const thB = thA + Math.PI;
      const cx0 = path.cx != null ? path.cx : path.side * L.cx;
      const x0 = cx0 + Math.cos(thB) * r, z0 = path.z + Math.sin(thB) * r;
      const x1 = cx0 + Math.cos(thA) * r, z1 = path.z + Math.sin(thA) * r;
      outP.set(x0 + (x1 - x0) * a, 0, z0 + (z1 - z0) * a);
      outT.set(x1 - x0, 0, z1 - z0).normalize();
      return;
    }
    const cx = path.cx != null ? path.cx : path.side * L.cx, cz = path.z;
    outP.set(cx + Math.cos(theta) * r, 0, cz + Math.sin(theta) * r);
    // tangent: derivative of (cos,sin) * r, plus dir
    outT.set(-Math.sin(theta), 0, Math.cos(theta)).normalize();
  }

  let count = 0;
  for (const list of Object.values(batches)) count += list.length;

  return {
    count,
    update(t, dt) {
      for (const [kind, list] of Object.entries(batches)) {
        const im = meshes[kind]; if (!im) continue;
        const y = kinds[kind].y;
        for (let i = 0; i < list.length; i++) {
          const v = list[i];
          if (v.path.typ === "park") {
            v._z = (v._z == null ? (Math.random() * 2 - 1) * 850 : v._z) + v.dir * v.v * dt;
            if (v._z > 900) v._z = -900; if (v._z < -900) v._z = 900;
            dummy.position.set(v.path.x, y, v._z);
            dummy.rotation.set(0, v.dir > 0 ? 0 : Math.PI, 0);
          } else {
            if (!v.parked) v.u = (v.u + (v.v * dt) / (Math.PI * v.path.r * 1.25 + 8) * v.dir + 1) % 1;
            placeOn(v.path, v.u, v.dir, P, T);
            dummy.position.set(P.x, y, P.z);
            dummy.lookAt(P.x + T.x, y, P.z + T.z);
          }
          dummy.updateMatrix();
          im.setMatrixAt(i, dummy.matrix);
        }
        im.instanceMatrix.needsUpdate = true;
      }
    },
  };
}

function roads(scene, env, lights, low) {
  // parkway lamps are placed in field.js
  const sk = skylinkSystem(scene, env, lights, low);
  const traf = trafficSystem(scene, env, lights, low);
  return {
    skylink: sk, traffic: traf,
    update(t, dt) { traf.update(t, dt); sk.update(t, dt); },
  };
}

// ----------------------------------------------------------------- skyline
function skyline(scene) {
  const winTex = canvasTex(128, 256, (x, w, h) => {
    x.fillStyle = '#05060a'; x.fillRect(0, 0, w, h);
    for (let yy = 2; yy < h; yy += 8) { const rowOn = Math.random() < 0.75; for (let xx = 2; xx < w; xx += 12) if (rowOn && Math.random() < 0.55) { const c = Math.random(); x.fillStyle = c < 0.65 ? '#ffcf8a' : c < 0.9 ? '#8fd0ff' : '#ffffff'; x.fillRect(xx, yy, 9, 5); } }
  });
  winTex.anisotropy = 8;
  winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.MeshStandardMaterial({ color: IS_NIGHT ? 0x10131c : 0x2e3640, roughness: IS_NIGHT ? 0.78 : 0.92, metalness: IS_NIGHT ? 0.12 : 0.02, emissive: 0xffffff, emissiveIntensity: IS_NIGHT ? 0.85 : 0.03, fog: true });
  // procedural, world-space, anti-aliased office windows (no texture shimmer at distance)
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        mat4 bm = modelMatrix;
        #ifdef USE_INSTANCING
          bm = modelMatrix * instanceMatrix;
        #endif
        vWP = (bm * vec4(transformed, 1.0)).xyz; vWN = normalize(mat3(bm) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN; float wh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }')
      .replace('#include <emissivemap_fragment>', `
        vec3 an = abs(vWN); float uu = an.x > an.z ? vWP.z : vWP.x;
        vec2 g = vec2(uu / 2.4, vWP.y / 2.1); vec2 id = floor(g); vec2 f = fract(g);
        float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.28, f.y) * step(f.y, 0.78);
        float h = wh(id + floor(vWP.xz / 23.0) * 7.0); float on = step(0.6, h);
        vec3 wc = mix(vec3(1.0, 0.72, 0.42), vec3(0.55, 0.8, 1.0), step(0.86, h));
        float aa = clamp(max(fwidth(g.x), fwidth(g.y)) * 1.2, 0.0, 1.0);
        float lit = mix(win * on * (0.6 + 0.4 * h), 0.16, aa) * (1.0 - step(0.9, an.y));
        totalEmissiveRadiance *= wc * lit;`);
  };
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  // Dallas is ~18 mi SE of DFW (~2800 units). Keep it a distant, fogged silhouette.
  const clusters = [
    [2100, 1950, 220, 48, 42],
    [2350, 1750, 160, 28, 36],
    [1900, 2200, 140, 18, 28],
    [-2200, -400, 120, 16, 22],
    [800, 2400, 80, 10, 16],
  ];
  const total = clusters.reduce((a, c) => a + c[3], 0);
  const im = new THREE.InstancedMesh(box, mat, total); let k = 0; const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
  for (const [cx, cz, spread, n, hmax] of clusters) for (let i = 0; i < n; i++) {
    const hgt = 10 + Math.pow(Math.random(), 1.6) * hmax, w = 7 + Math.random() * 10;
    P.set(cx + (Math.random() - 0.5) * spread * 2, 0, cz + (Math.random() - 0.5) * spread); S.set(w, hgt, w * (0.7 + Math.random() * 0.6)); Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random());
    M.compose(P, Q, S); im.setMatrixAt(k++, M);
  }
  scene.add(im);
  // Reunion Tower + BoA Plaza as far SE silhouettes (real proportions, fogged).
  const rg = new THREE.Group(); rg.position.set(2180, 0, 1880); scene.add(rg);
  const sh = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, 20, 8), new THREE.MeshStandardMaterial({ color: 0x3a424a, roughness: 0.7, fog: true })); sh.position.y = 10; rg.add(sh);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(3.2, 16, 12), new THREE.MeshStandardMaterial({ color: IS_NIGHT ? 0x1a1d24 : 0x2a3238, roughness: 0.8, metalness: 0.08, emissive: 0x2a6a72, emissiveIntensity: IS_NIGHT ? 0.35 : 0.02, fog: true })); ball.position.y = 22; rg.add(ball);
  const bp = new THREE.BoxGeometry(8, 32, 8); bp.translate(0, 16, 0);
  const bpm = new THREE.Mesh(bp, mat); bpm.position.set(2260, 0, 1820); scene.add(bpm);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(bp), new THREE.LineBasicMaterial({ color: 0x1a5a32, fog: true })); edges.position.copy(bpm.position); scene.add(edges);
  // suburban light carpet (night only — would read as fireflies in daylight)
  if (IS_NIGHT) {
    const lf = new LightField(scene, 1.8, 1);
    for (let i = 0; i < 9000; i++) { const a = Math.random() * Math.PI * 2, r = 330 + Math.pow(Math.random(), 0.8) * 1500; const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.9; if (Math.abs(x) < 300 && Math.abs(z) < 320) continue;
      lf.add(x, 0.5, z, Math.random() < 0.8 ? new THREE.Color(0xe09040) : new THREE.Color(0xc8d4e8)); }
    lf.build();
  }
  return { update(t) {} };
}

// ----------------------------------------------------------------- build all
function buildAprons(scene) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x686c72, roughness: 0.9, metalness: 0.02 });
  for (const t of Object.values(L.terms)) {
    const g = new THREE.RingGeometry(L.rin - 1, L.apronR, 64, 1, t.side > 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.set(t.x != null ? t.x : t.side * L.cx, 0.025, t.z);
    m.receiveShadow = true; scene.add(m);
  }
}


export function checkAirfieldClearance(terminals, taxi = []) {
  // RSA is 250 ft from the runway centerline (FAA). Taxi overlaps use half-width + 15 ft.
  const rsa = RSA_FT / FT;
  const hits = [];
  function pointVsRunway(x, z, rad, label) {
    for (const r of RWY_LIST) {
      const dx = x - r.xN, dz = z - r.zN;
      const t = Math.max(0, Math.min(r.len, dx * r.ux + dz * r.uz));
      const px = r.xN + r.ux * t, pz = r.zN + r.uz * t;
      const dist = Math.hypot(x - px, z - pz);
      const half = rwyWidth(r) / 2 + rsa;
      if (dist < half + rad) hits.push({ label, kind: 'runway', id: r.pair, dist, half, x, z });
    }
  }
  function pointVsTaxi(x, z, rad, label) {
    for (const tw of taxi) {
      const pts = tw.pts || [];
      const hw = (tw.w || 3) / 2 + 15 / FT;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
        const vx = bx - ax, vz = bz - az, len2 = vx * vx + vz * vz || 1;
        let t = ((x - ax) * vx + (z - az) * vz) / len2; t = Math.max(0, Math.min(1, t));
        const dist = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
        if (dist < hw + rad) hits.push({ label, kind: 'taxi', id: tw.bridge ? 'bridge' : 'taxi', dist, half: hw, x, z });
      }
    }
  }
  function test(x, z, rad, label) {
    pointVsRunway(x, z, rad, label);
    pointVsTaxi(x, z, rad, label);
  }
  for (const term of Object.values(terminals)) {
    const cx = term.cx, cz = term.z, s = term.side, key = term.key;
    // outer wall / spine samples
    for (let i = 0; i <= 16; i++) {
      const a = (-90 + 180 * i / 16) * Math.PI / 180;
      test(cx + s * Math.cos(a) * L.rout, cz + Math.sin(a) * L.rout, 0.8, `term-${key}-wall`);
    }
    for (const g of term.gates || []) {
      const p = g.pos;
      test(p.x, p.z, 1.2, `term-${key}-stand-${g.i}`);
      const bx = cx + g.dir.x * (L.rout + (g.len || 3.4) / 2);
      const bz = cz + g.dir.z * (L.rout + (g.len || 3.4) / 2);
      test(bx, bz, 0.8, `term-${key}-bridge-${g.i}`);
    }
  }
  const ok = hits.length === 0;
  return { ok, hits, rsaFt: RSA_FT };
}

export function buildWorld(scene, env, opts = {}) {
  const low = !!opts.low;
  const tod = opts.tod || (opts.night ? 'night' : 'day');
  IS_NIGHT = tod === 'night';
  const sky = opts.skipSky ? { uniforms: { uTime: { value: 0 } } } : makeSky(scene);
  const field = buildField(scene, env, { low, tod, night: IS_NIGHT, anisotropy: opts.anisotropy });
  const lights = field.lights;
  const approach = field.approach;
  buildAprons(scene);
  const hotel = buildHotel(scene, env, lights, tod, low);
  const socks = [
    addWindsock(scene, RUNWAYS['17L'].xN + RUNWAYS['17L'].px * 8, RUNWAYS['17L'].zN - 6, lights),
    addWindsock(scene, RUNWAYS['17C'].xN + RUNWAYS['17C'].px * 8, RUNWAYS['17C'].zN - 8, lights),
    addWindsock(scene, RUNWAYS['18R'].xN + RUNWAYS['18R'].px * -8, RUNWAYS['18R'].zN - 8, lights),
    addWindsock(scene, RUNWAYS['17L'].xS + RUNWAYS['17L'].px * 8, RUNWAYS['17L'].zS + 6, lights),
    addWindsock(scene, RUNWAYS['18L'].xS + RUNWAYS['18L'].px * -8, RUNWAYS['18L'].zS + 8, lights),
  ];
  const beacon = addBeacon(scene, lights);
  const road = roads(scene, env, lights, low);
  Object.values(lights).forEach(l => l.build());
  const ag = new LightField(scene, 0.85);
  approach.forEach(a => ag.add(a.x, a.y, a.z, new THREE.Color(0, 0, 0)));
  ag.build();
  const towers = {
    E: atcTower(scene, env, TOWERS.E, lights),
    W: atcTower(scene, env, TOWERS.W, lights),
    C: atcTower(scene, env, TOWERS.C, lights),
  };
  const city = skyline(scene);
  const terminals = {}; for (const k of Object.keys(L.terms)) terminals[k] = new Terminal(scene, k, env, lights, { low, tod });
  const clearance = checkAirfieldClearance(terminals, field.layout && field.layout.taxi || []);
  const maxOrder = approach.reduce((m, a) => Math.max(m, a.order || 0), 18) || 18;
  return {
    sky, terminals, lights, towers, road, hotel, field, beacon, clearance,
    setTx(v, t) { towers.E.setTx(v, t); towers.W.setTx(v, t); },
    update(t, dt) {
      if (sky.uniforms) sky.uniforms.uTime.value = t;
      const ph = (t * 2.2) % 1;
      if (ag.colors) {
        approach.forEach((a, i) => {
          const on = Math.abs((1 - a.order / maxOrder) - ph) < 0.05 ? 1 : 0;
          ag.colors.setXYZ(i, on, on, on);
        });
        ag.colors.needsUpdate = true;
      }
      const nightish = tod !== 'day';
      const lop = tod === 'night' ? 1 : tod === 'dusk' ? 0.7 : 0.18;
      if (lights.white.mat) {
        lights.white.mat.opacity = lop; lights.blue.mat.opacity = tod === 'night' ? 1 : tod === 'dusk' ? 0.55 : 0.14;
        lights.green.mat.opacity = lop; lights.red.mat.opacity = lop;
        lights.sodium.mat.opacity = tod === 'night' ? 1 : tod === 'dusk' ? 0.7 : 0.08;
        if (ag.mat) ag.mat.opacity = tod === 'day' ? 0.35 : 1;
      }
      if (beacon && beacon.head) {
        const spin = t * 3.2;
        const g = 0.5 + 0.5 * Math.sin(spin);
        beacon.head.material.color.setRGB(g * 0.6 + 0.4, 1, g * 0.6 + 0.4);
        beacon.head.material.emissiveIntensity = 0.6 + 0.8 * (tod === 'night' ? 1 : 0.3);
      }
      socks.forEach((s, i) => {
        if (s && s.userData.sock) s.userData.sock.parent.rotation.y = 0.15 * Math.sin(t * 0.7 + i) + 0.2;
      });
      road.update(t, dt);
      towers.E.update(t); towers.W.update(t); towers.C.update(t + 0.7);
      city.update(t);
      for (const k in terminals) terminals[k].update(t, dt);
    },
  };
}
