// AAA airfield: PBR pavement, FAA markings, ALS/PAPI/beacon, ponds, hotel.
// Built from geo.js (FAA diagram + OurAirports). Textures cap at 4096.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { RUNWAYS, RWY_LIST, rwyWidth, POI, BOUNDS, FT, applyLayout } from './geo.js';

function canvasTex(w, h, draw, srgb = true, wrap = false, aniso = 8) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (wrap) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.needsUpdate = true;
  return t;
}

function dotTex() {
  if (dotTex._t) return dotTex._t;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d');
  x.beginPath(); x.arc(16, 16, 13, 0, Math.PI * 2); x.fillStyle = '#fff'; x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  dotTex._t = t; return t;
}

class LightField {
  constructor(scene, size = 0.7, opacity = 1) {
    this.pos = []; this.col = []; this.scene = scene; this.size = size; this.opacity = opacity;
  }
  add(x, y, z, c) { this.pos.push(x, y, z); this.col.push(c.r, c.g, c.b); }
  get count() { return this.pos.length / 3; }
  build() {
    if (!this.pos.length) return this;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    this.colors = new THREE.Float32BufferAttribute(this.col, 3); g.setAttribute('color', this.colors);
    this.base = Float32Array.from(this.col);
    this.mat = new THREE.PointsMaterial({
      size: this.size, map: dotTex(), vertexColors: true, transparent: true,
      opacity: this.opacity, sizeAttenuation: true, fog: true, alphaTest: 0.35, depthWrite: false,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.scene.add(this.points);
    return this;
  }
}

function mulberry(i) {
  let t = (i += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// ----------------------------------------------------------------- textures
function grassTex(size) {
  return canvasTex(size, size, (ctx, w, h) => {
    const img = ctx.createImageData(w, h), d = img.data;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const n = mulberry(x * 374 + y * 913) * 0.55 + mulberry(x * 17 + y * 41) * 0.45;
      const stripe = 0.5 + 0.5 * Math.sin((y / h) * Math.PI * 8 + Math.sin(x * 0.03) * 0.5);
      const patch = mulberry((x >> 5) * 131 + (y >> 5) * 917);
      // Muted Texas airfield: khaki-olive, not neon green.
      let r = 96 + n * 22 + stripe * 8, g = 102 + n * 18 + stripe * 10, b = 62 + n * 10;
      if (patch > 0.78) { r += 22; g += 8; b -= 2; }          // dry tan
      if (patch < 0.16) { r -= 10; g -= 2; b -= 6; }          // dirt
      if (patch > 0.25 && patch < 0.38) { r -= 6; g -= 4; b -= 8; } // darker mow
      const i = (y * w + x) * 4;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, true, true, 16);
}

function applyWorldGrass(mat) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWorldPos;
float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p *= 2.07; a *= 0.5; } return s; }`)
      .replace('#include <map_fragment>', `
        vec2 wp = vWorldPos.xz;
        vec3 t0 = texture2D(map, wp * 0.032).rgb;
        vec3 t1 = texture2D(map, wp * 0.011 + vec2(0.37, 0.19)).rgb;
        vec3 t2 = texture2D(map, wp * 0.0048 + 13.7).rgb;
        vec3 grass = mix(mix(t0, t1, 0.48), t2, 0.30);
        float macro = fbm(wp * 0.0065);
        float dirtN = fbm(wp * 0.016 + 9.0);
        vec3 dirt = vec3(0.40, 0.35, 0.24);
        vec3 dry  = vec3(0.50, 0.45, 0.30);
        vec3 lush = vec3(0.30, 0.34, 0.20);
        grass = mix(grass, dry, smoothstep(0.58, 0.88, macro) * 0.55);
        grass = mix(grass, dirt, smoothstep(0.70, 0.95, dirtN) * 0.42);
        grass = mix(grass, lush, (1.0 - smoothstep(0.18, 0.48, macro)) * 0.22);
        float stripe = 0.5 + 0.5 * sin(wp.y * 0.095 + sin(wp.x * 0.028) * 0.7);
        grass *= mix(0.86, 1.04, stripe);
        grass = mix(grass, vec3(dot(grass, vec3(0.30, 0.50, 0.20))), 0.16);
        grass *= vec3(1.03, 0.97, 0.84);
        diffuseColor *= vec4(grass, 1.0);
      `);
  };
  mat.customProgramCacheKey = () => 'world-grass-v2';
}

function contactBlob(scene, x, z, rx, rz, opacity = 0.28) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({
    color: 0x000000, transparent: true, opacity, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  m.scale.set(rx, rz, 1);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.03, z);
  m.renderOrder = 1;
  m.frustumCulled = false;
  scene.add(m);
  return m;
}

function pavementTex(kind, size) {
  // kind: 'concrete' | 'asphalt'
  return canvasTex(size, size, (ctx, w, h) => {
    const img = ctx.createImageData(w, h), d = img.data;
    const conc = kind === 'concrete';
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const n = mulberry(x * 221 + y * 507);
      const n2 = mulberry(x * 41 + y * 19 + 99);
      let r, g, b;
      if (conc) {
        const joint = (x % 64 < 2 || y % 64 < 2) ? 0.82 : 1;
        const base = 132 + n * 18 - n2 * 8;
        r = base * joint; g = (base - 2) * joint; b = (base - 8) * joint;
      } else {
        const groove = (x % 6 === 0) ? 0.88 : 1;
        const base = 58 + n * 16;
        r = base * groove; g = (base + 1) * groove; b = (base + 3) * groove;
      }
      const i = (y * w + x) * 4;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, true, true, 8);
}

function skidTex() {
  return canvasTex(512, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    for (let k = 0; k < 9; k++) {
      const x0 = 40 + k * 48 + (mulberry(k * 3) - 0.5) * 10;
      ctx.strokeStyle = `rgba(12,10,8,${0.18 + mulberry(k) * 0.28})`;
      ctx.lineWidth = 3 + mulberry(k + 4) * 5;
      ctx.beginPath();
      ctx.moveTo(x0, 8);
      for (let y = 8; y < h - 4; y += 8) {
        ctx.lineTo(x0 + Math.sin(y * 0.08 + k) * 3, y);
      }
      ctx.stroke();
    }
  }, true, true, 4);
}

function windowTex() {
  return canvasTex(256, 512, (ctx, w, h) => {
    ctx.fillStyle = '#1c2830'; ctx.fillRect(0, 0, w, h);
    const cols = 6, rows = 12, cw = w / cols, ch = h / rows;
    for (let row = 0; row < rows; row++) {
      // floor slab
      ctx.fillStyle = '#c8c2b6';
      ctx.fillRect(0, row * ch, w, 3);
      for (let col = 0; col < cols; col++) {
        const u = mulberry(row * 97 + col * 13);
        const padX = 5, padY = 6;
        // frame
        ctx.fillStyle = '#2a333c';
        ctx.fillRect(col * cw + 1, row * ch + 4, cw - 2, ch - 6);
        if (u < 0.16) ctx.fillStyle = '#151c22';
        else if (u < 0.28) ctx.fillStyle = '#3a4a55';
        else if (u < 0.75) ctx.fillStyle = u < 0.5 ? '#f0c888' : '#e8d8a8';
        else ctx.fillStyle = '#a8d0e8';
        ctx.fillRect(col * cw + padX, row * ch + padY, cw - padX * 2, ch - padY - 5);
        if (u > 0.4 && u < 0.58) {
          ctx.fillStyle = 'rgba(50,40,30,0.4)';
          ctx.fillRect(col * cw + padX, row * ch + padY, (cw - padX * 2) * 0.4, ch - padY - 5);
        }
      }
    }
  }, true, true, 8);
}

// Paint ICAO/FAA runway markings into a long canvas. U along length (0 = north
// threshold), V across width (0.5 = centerline).
function markingTex(r, res) {
  const wPx = r.diagonal ? 2048 : Math.min(4096, res);
  const hPx = 256;
  const W = rwyWidth(r);
  return canvasTex(wPx, hPx, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const u = (ft) => (ft / (r.lenFt)) * w;
    const v = (frac) => frac * h;            // 0..1 across width
    const white = '#f4f6f8';
    const toThr = (fromN, ft) => u(fromN ? ft : (r.lenFt - ft));

    function rectFt(fromN, startFt, lengthFt, v0, v1, color = white) {
      const a = toThr(fromN, startFt), b = toThr(fromN, startFt + lengthFt);
      ctx.fillStyle = color;
      ctx.fillRect(Math.min(a, b), v(v0), Math.abs(b - a), v(v1) - v(v0));
    }
    function stripeSet(fromN) {
      const disp = fromN ? (r.dispN || 0) * FT : (r.dispS || 0) * FT;
      // displaced threshold arrows
      if (disp > 0) {
        ctx.fillStyle = white;
        for (let k = 0; k < Math.floor(disp / 100); k++) {
          const cx = toThr(fromN, 20 + k * 100);
          const dir = fromN ? 1 : -1;
          ctx.beginPath();
          ctx.moveTo(cx, v(0.5));
          ctx.lineTo(cx - dir * u(40), v(0.35));
          ctx.lineTo(cx - dir * u(40), v(0.65));
          ctx.closePath(); ctx.fill();
        }
      }
      const t0 = disp;
      // piano keys — 16 bars at 200 ft, 12 at 150 ft
      const nBars = r.widFt >= 180 ? 16 : 12;
      const barW = 0.72 / nBars;
      const gap = 0.28 / (nBars + 1);
      for (let i = 0; i < nBars; i++) {
        const v0 = gap + i * (barW + gap);
        rectFt(fromN, t0 + 10, 150, v0, v0 + barW);
      }
      // threshold bar
      rectFt(fromN, t0, 10, 0.04, 0.96);
      // designator is drawn as a world decal (crisper than this atlas)
      // aiming point (two 150 × 20 ft bars) at 1,020 ft
      const ap = t0 + 1020;
      rectFt(fromN, ap, 150, 0.18, 0.34);
      rectFt(fromN, ap, 150, 0.66, 0.82);
      // TDZ marks at 500 ft steps, 500–3000 (pairs of rectangles, 3-2-1 pattern)
      const pattern = [3, 2, 3, 2, 1, 1];
      for (let i = 0; i < pattern.length; i++) {
        const st = t0 + 500 * (i + 1);
        if (st + 75 > r.lenFt / 2 + 200) continue;
        const n = pattern[i];
        for (let k = 0; k < n; k++) {
          const off = (k - (n - 1) / 2) * 0.07;
          rectFt(fromN, st, 75, 0.22 + off, 0.30 + off);
          rectFt(fromN, st, 75, 0.70 + off, 0.78 + off);
        }
      }
    }
    stripeSet(true);
    stripeSet(false);

    // centerline dashes 120 ft on / 80 ft off, 3 ft wide, skip the threshold
    ctx.fillStyle = white;
    const clv0 = 0.5 - (1.5 / r.widFt), clv1 = 0.5 + (1.5 / r.widFt);
    const start = (r.dispN || 0) * FT + 200;
    const end = r.lenFt - (r.dispS || 0) * FT - 200;
    for (let f = start; f < end; f += 200) {
      const a = u(f), b = u(Math.min(f + 120, end));
      ctx.fillRect(a, v(clv0), b - a, v(clv1) - v(clv0));
    }
    // edge lines 3 ft
    const ew = 3 / r.widFt;
    ctx.fillRect(0, v(0.0), w, v(ew));
    ctx.fillRect(0, v(1 - ew), w, v(ew));
  }, true, false, 8);
}

function designatorTex(text) {
  return canvasTex(512, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f4f6f8';
    ctx.font = 'bold 200px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 8);
  }, true, false, 8);
}

// ----------------------------------------------------------------- geometry helpers
function ribbon(scene, pts, width, y, mat, recv = true) {
  if (pts.length < 2) return null;
  const g = new THREE.Group();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const m = new THREE.Mesh(new THREE.BoxGeometry(width, 0.05, len + 0.05), mat);
    m.position.set((a[0] + b[0]) / 2, y, (a[1] + b[1]) / 2);
    m.rotation.y = Math.atan2(dx, dz);
    m.receiveShadow = recv;
    g.add(m);
  }
  scene.add(g);
  return g;
}

function decalQuad(len, wid, y = 0.04) {
  const geo = new THREE.PlaneGeometry(wid, len);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

// ----------------------------------------------------------------- sky / sun / environment
export function buildEnvironment(renderer, scene, opts) {
  const tod = opts.tod || 'day'; // day | dusk | night
  const low = !!opts.low;
  const sky = new Sky();
  sky.scale.setScalar(9000);
  scene.add(sky);
  const u = sky.material.uniforms;
  const sun = new THREE.Vector3();
  let elev, azim, turb, ray, mie, mieG, exposure, fogColor, fogDens;
  if (tod === 'night') {
    elev = -4; azim = 200; turb = 2; ray = 0.2; mie = 0.005; mieG = 0.7;
    exposure = 0.55; fogColor = new THREE.Color(0x0a1020); fogDens = 0.00055;
  } else if (tod === 'dusk') {
    elev = 3.2; azim = 195; turb = 6.5; ray = 2.2; mie = 0.008; mieG = 0.88;
    exposure = 0.58; fogColor = new THREE.Color(0xb07a5c); fogDens = 0.00028;
  } else {
    elev = 50; azim = 200; turb = 1.05; ray = 2.15; mie = 0.0025; mieG = 0.7;
    exposure = 0.33; fogColor = new THREE.Color(0x6e92b0); fogDens = 0.00005;
  }
  u['turbidity'].value = turb;
  u['rayleigh'].value = ray;
  u['mieCoefficient'].value = mie;
  u['mieDirectionalG'].value = mieG;
  const phi = THREE.MathUtils.degToRad(90 - elev);
  const theta = THREE.MathUtils.degToRad(azim);
  sun.setFromSphericalCoords(1, phi, theta);
  u['sunPosition'].value.copy(sun);
  sky.material.fog = false;
  sky.material.depthWrite = false;
  sky.renderOrder = -10;
  if (tod === 'day' && !low) {
    // Sky.js pre-gamma-encodes retColor; OutputPass then applies ACES, which
    // washes the zenith to white. Scale + blue bias before that happens.
    sky.material.toneMapped = false;
    sky.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        'gl_FragColor = vec4( retColor, 1.0 );',
        `retColor = retColor * vec3(0.38, 0.52, 0.95) + vec3(0.02, 0.05, 0.16);
         retColor = mix(retColor, vec3(0.10, 0.24, 0.58), 0.28);
         gl_FragColor = vec4(retColor, 1.0);`
      );
    };
    sky.material.customProgramCacheKey = () => 'sky-day-blue-v1';
  }
  renderer.toneMapping = tod === 'night' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = exposure;
  if (tod === 'day') {
    // Linear fog: haze only at the horizon, not a veil over the whole field / sky.
    scene.fog = new THREE.Fog(fogColor, 850, 5200);
    scene.background = new THREE.Color(0x2a5a96);
  } else {
    scene.fog = new THREE.FogExp2(fogColor, fogDens);
    scene.background = fogColor;
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  let envMap = null;
  if (!low) {
    envMap = pmrem.fromScene(sky, 0).texture;
    scene.environment = envMap;          // PBR reflections on glass / water
    scene.environmentIntensity = tod === 'night' ? 0.25 : tod === 'dusk' ? 0.55 : 0.85;
  }

  // Sun / fill / hemi
  const hemi = new THREE.HemisphereLight(
    tod === 'night' ? 0x1a2848 : tod === 'dusk' ? 0xffb080 : 0xb8d4f0,
    tod === 'night' ? 0x0a0c10 : 0x4a453c,
    tod === 'night' ? 0.28 : tod === 'dusk' ? 0.55 : 0.38
  );
  scene.add(hemi);
  const sunCol = tod === 'night' ? 0x8aa0c8 : tod === 'dusk' ? 0xff9a52 : 0xfff3dc;
  const sunInt = tod === 'night' ? 0.15 : tod === 'dusk' ? 1.4 : 2.7;
  const dir = new THREE.DirectionalLight(sunCol, sunInt);
  dir.position.copy(sun).multiplyScalar(tod === 'night' ? 400 : 900);
  dir.castShadow = !low && tod !== 'night';
  if (dir.castShadow) {
    Object.assign(dir.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 20, far: 2000 });
    dir.shadow.mapSize.set(low ? 1024 : 2048, low ? 1024 : 2048);
    dir.shadow.bias = -0.0006; dir.shadow.normalBias = 0.6;
    dir.shadow.radius = tod === 'dusk' ? 2 : 2.4;
  }
  scene.add(dir);
  if (tod !== 'night') {
    const fill = new THREE.DirectionalLight(tod === 'dusk' ? 0x6a80c0 : 0x9ab4d0, tod === 'dusk' ? 0.22 : 0.12);
    fill.position.set(-260, 180, -200); scene.add(fill);
  } else {
    const moon = new THREE.DirectionalLight(0xa8c4ff, 0.22);
    moon.position.set(-300, 200, 120); scene.add(moon);
  }
  return { sky, sun, dir, envMap, tod, fogColor };
}

// ----------------------------------------------------------------- hotel
function buildHotel(scene, env, lights, tod, low) {
  const g = new THREE.Group();
  const p = POI.hotel;
  g.position.set(p.x, 0, p.z);

  const winMap = windowTex();
  const glass = low
    ? new THREE.MeshPhysicalMaterial({
        color: tod === 'night' ? 0x1a2830 : 0x86a8b2, metalness: 0.14, roughness: 0.10,
        clearcoat: 0.65, clearcoatRoughness: 0.2, envMapIntensity: tod === 'night' ? 0.35 : 1.0,
        transparent: true, opacity: 0.86,
      })
    : new THREE.MeshPhysicalMaterial({
        color: tod === 'night' ? 0x141c24 : 0x7aa3ac, metalness: 0.05, roughness: 0.04,
        transmission: tod === 'night' ? 0.18 : 0.55, thickness: 0.5, ior: 1.46,
        clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: tod === 'night' ? 0.5 : 1.4,
        transparent: true, opacity: 0.96, attenuationColor: 0x8fbfc4, attenuationDistance: 5,
      });
  const litGlass = new THREE.MeshStandardMaterial({
    color: 0xd8e4ec, metalness: 0.15, roughness: 0.18, map: winMap,
    emissive: 0xffd8a0, emissiveMap: winMap, emissiveIntensity: tod === 'night' ? 1.15 : tod === 'dusk' ? 0.4 : 0.12,
    envMapIntensity: 0.9, side: THREE.DoubleSide,
  });
  const stone = new THREE.MeshStandardMaterial({ color: 0xb8b09e, roughness: 0.68, metalness: 0.08 });
  const band = new THREE.MeshStandardMaterial({ color: 0x8a8478, roughness: 0.55, metalness: 0.12 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.5, metalness: 0.25 });
  const gold = new THREE.MeshStandardMaterial({
    color: 0xc4a46a, roughness: 0.35, metalness: 0.6,
    emissive: 0x6a4a18, emissiveIntensity: tod === 'night' ? 0.7 : 0.08,
  });

  // Slim plinth only — the old 22×16 podium, lobby, canopy and Terminal D
  // collar/neck sat on top of the horseshoe and read as one giant base.
  // The tower stays at the same XY; it rests on Terminal D's courtyard garage
  // deck (top slab ~2.61) so it is grounded and does not intersect the U-walls.
  const floors = low ? 8 : 11;
  const floorH = 0.72;
  const deckY = 2.61;
  const towerY0 = 3.6;
  const hw = 5.4, hd = 3.8;
  const plinthH = towerY0 - deckY;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 0.55, plinthH, hd * 2 + 0.55), stone);
  plinth.position.set(0, deckY + plinthH / 2, 0); plinth.castShadow = true; plinth.receiveShadow = true; g.add(plinth);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 0.8, 0.12, hd * 2 + 0.8), band);
  cap.position.set(0, towerY0 + 0.02, 0); cap.castShadow = true; cap.receiveShadow = true; g.add(cap);
  contactBlob(scene, p.x, p.z, hw * 1.15, hd * 1.15, 0.18);

  // mid-rise tower — stacked floors (same height and plan as before)
  // warm interior core so windows read as rooms
  const core = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 - 0.3, floors * floorH, hd * 2 - 0.3), new THREE.MeshStandardMaterial({
    color: 0x1a1610, emissive: 0xffc070, emissiveIntensity: tod === 'night' ? 0.55 : tod === 'dusk' ? 0.2 : 0.04, roughness: 1,
  }));
  core.position.set(0, towerY0 + floors * floorH / 2, 0); g.add(core);
  for (let i = 0; i < floors; i++) {
    const y = towerY0 + i * floorH + floorH / 2;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 + 0.28, 0.1, hd * 2 + 0.28), stone);
    slab.position.set(0, y + floorH / 2 - 0.05, 0); slab.castShadow = true; g.add(slab);
    // four glass facades with the window map
    const faces = [
      [0, 0, hd + 0.02, 0, hw * 2, floorH - 0.12],
      [0, 0, -(hd + 0.02), Math.PI, hw * 2, floorH - 0.12],
      [hw + 0.02, 0, 0, Math.PI / 2, hd * 2, floorH - 0.12],
      [-(hw + 0.02), 0, 0, -Math.PI / 2, hd * 2, floorH - 0.12],
    ];
    for (const [fx, , fz, rot, fw] of faces) {
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(fw, floorH - 0.12), litGlass);
      pane.position.set(fx, y, fz); pane.rotation.y = rot; pane.castShadow = true; g.add(pane);
    }
  }
  // crown + mechanical
  const crownY = towerY0 + floors * floorH;
  const crown = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.45, 6.6), gold);
  crown.position.set(0, crownY + 0.22, 0); crown.castShadow = true; g.add(crown);
  const pent = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.1, 4.2), dark);
  pent.position.set(0, crownY + 1.0, 0); g.add(pent);
  // rooftop pool
  const pool = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 1.6), new THREE.MeshPhysicalMaterial({
    color: 0x3aa0c8, roughness: 0.05, metalness: 0.0, transmission: low ? 0 : 0.4, transparent: true, opacity: 0.9,
    emissive: 0x145070, emissiveIntensity: tod === 'night' ? 0.4 : 0.05,
  }));
  pool.position.set(1.6, crownY + 0.5, 1.6); g.add(pool);

  // lettering
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const cx = c.getContext('2d');
  cx.fillStyle = '#e8d5a8'; cx.font = 'bold 86px Helvetica, Arial'; cx.textAlign = 'center'; cx.textBaseline = 'middle';
  cx.fillText('GRAND HYATT', 512, 70);
  const lt = new THREE.CanvasTexture(c); lt.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 1.05), new THREE.MeshBasicMaterial({
    map: lt, transparent: true, toneMapped: false,
  }));
  sign.scale.set(1.15, 1.15, 1);
  sign.position.set(5.5, crownY - 0.55, 0); sign.rotation.y = Math.PI / 2; g.add(sign);
  const sign2 = sign.clone(); sign2.position.set(-5.5, crownY - 0.55, 0); sign2.rotation.y = -Math.PI / 2; g.add(sign2);
  const sign3 = sign.clone(); sign3.position.set(0, crownY - 0.55, 4.0); sign3.rotation.y = 0; g.add(sign3);

  // night wash (tower only; no lobby)
  if (tod !== 'day') {
    const glow = new THREE.PointLight(0xffd6a0, tod === 'night' ? 28 : 10, 60, 1.6);
    glow.position.set(0, towerY0 + 2.4, 0); g.add(glow);
  }
  // tight uplights at the slim plinth corners
  for (const [x, z] of [[hw + 0.2, hd + 0.2], [hw + 0.2, -(hd + 0.2)], [-(hw + 0.2), hd + 0.2], [-(hw + 0.2), -(hd + 0.2)]]) {
    lights.sodium.add(g.position.x + x, deckY + 0.2, g.position.z + z, new THREE.Color(0xffc878));
  }
  scene.add(g);
  return g;
}

// ----------------------------------------------------------------- supporting buildings
function boxBldg(scene, x, z, sx, sy, sz, mat, rot = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, sy / 2, z); m.rotation.y = rot; m.castShadow = true; m.receiveShadow = true;
  scene.add(m);
  contactBlob(scene, x, z, Math.max(sx, sz) * 0.62, Math.max(sx, sz) * 0.45, 0.22);
  return m;
}

function labelSprite(text, color = '#e8ece8') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = color; x.font = 'bold 48px Helvetica, Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
  s.scale.set(7.5, 1.9, 1); return s;
}

function buildFacilities(scene, env, tod) {
  const conc = new THREE.MeshStandardMaterial({ color: 0xb8b3a8, roughness: 0.82, metalness: 0.04 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x8a9098, roughness: 0.45, metalness: 0.35 });
  const rust = new THREE.MeshStandardMaterial({ color: 0x9a7a58, roughness: 0.7, metalness: 0.08 });
  const white = new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.7, metalness: 0.04 });
  const red = new THREE.MeshStandardMaterial({ color: 0x8a2020, roughness: 0.6, metalness: 0.05 });

  // West / East air freight — long warehouses
  for (const p of [POI.westFreight, POI.eastFreight]) {
    boxBldg(scene, p.x, p.z, 28, 4.2, 16, conc);
    boxBldg(scene, p.x, p.z + 14, 22, 3.4, 10, metal);
    const s = labelSprite(p.name); s.position.set(p.x, 6.2, p.z); scene.add(s);
  }
  // Hangars — barrel-vault look via scaled cylinders
  for (const p of [POI.westHangars, POI.eastHangar]) {
    const hall = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 22, 20, 1, false, 0, Math.PI), rust);
    hall.rotation.z = Math.PI / 2; hall.position.set(p.x, 4.2, p.z); hall.castShadow = true; scene.add(hall);
    boxBldg(scene, p.x, p.z, 22, 3.2, 12, conc);
  }
  // Corporate aviation ramp + small FBO
  boxBldg(scene, POI.corpRamp.x, POI.corpRamp.z, 18, 3.0, 10, white);
  const sC = labelSprite(POI.corpRamp.name); sC.position.set(POI.corpRamp.x, 5, POI.corpRamp.z); scene.add(sC);

  // US Customs near D
  boxBldg(scene, POI.customs.x, POI.customs.z, 14, 3.4, 8, white);
  const sU = labelSprite(POI.customs.name); sU.position.set(POI.customs.x, 5.4, POI.customs.z); scene.add(sU);

  // Fire stations
  for (const p of [POI.fireW, POI.fireE, POI.fire3, POI.fire4]) {
    boxBldg(scene, p.x, p.z, 7, 2.6, 5.5, red);
    const bay = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.8, 0.12), new THREE.MeshStandardMaterial({ color: 0x223044, roughness: 0.3, metalness: 0.2 }));
    bay.position.set(p.x, 1.0, p.z + 2.8); scene.add(bay);
  }

  // Hold pads (paved rectangles)
  const padMat = new THREE.MeshStandardMaterial({ color: 0x6a6e74, roughness: 0.9, metalness: 0.02 });
  for (const p of [POI.holdN, POI.holdC, POI.holdS]) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(22, 0.06, 16), padMat);
    pad.position.set(p.x, 0.03, p.z); pad.receiveShadow = true; scene.add(pad);
  }
  // De-ice
  const de = new THREE.Mesh(new THREE.BoxGeometry(30, 0.06, 18), padMat);
  de.position.set(POI.deice.x, 0.03, POI.deice.z); de.receiveShadow = true; scene.add(de);
}

function buildGarages(scene, L, tod) {
  const conc = new THREE.MeshStandardMaterial({ color: 0xa8a49c, roughness: 0.85, metalness: 0.03 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e34, roughness: 0.4, metalness: 0.1 });
  const lit = new THREE.MeshStandardMaterial({
    color: 0xc8b070, emissive: 0xffd080, emissiveIntensity: tod === 'night' ? 0.55 : 0.04, roughness: 0.6,
  });
  for (const [k, t] of Object.entries(L.terms)) {
    // garage in the curb / parkway side of each horseshoe
    const inward = -t.side * 8; // toward the parkway
    const g = new THREE.Group(); g.position.set(t.x + inward, 0, t.z);
    const levels = 4;
    for (let i = 0; i < levels; i++) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(12, 0.18, 10), conc);
      slab.position.y = 1.1 * (i + 1); slab.castShadow = true; slab.receiveShadow = true; g.add(slab);
      if (i < levels - 1) {
        for (const sx of [-5.6, 5.6]) {
          const wall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.0, 10), i % 2 ? lit : dark);
          wall.position.set(sx, 1.1 * i + 1.55, 0); g.add(wall);
        }
      }
    }
    const core = new THREE.Mesh(new THREE.BoxGeometry(3.2, 5.2, 3.2), conc);
    core.position.y = 2.6; g.add(core);
    scene.add(g);
  }
}

// ----------------------------------------------------------------- water
function buildPonds(scene, low) {
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a3a42, roughness: 0.08, metalness: 0.05, transmission: low ? 0 : 0.25,
    thickness: 1.0, transparent: true, opacity: 0.94, envMapIntensity: 1.2,
  });
  const shore = new THREE.MeshStandardMaterial({ color: 0x6a5a40, roughness: 0.95, metalness: 0 });
  // Drainage / detention ponds from the infield (approximate FAA / aerial sites)
  const ponds = [
    { x: -40, z: -200, rx: 22, rz: 12 },
    { x:  30, z: -210, rx: 16, rz: 10 },
    { x: -50, z:  210, rx: 24, rz: 14 },
    { x:  40, z:  220, rx: 18, rz: 11 },
    { x:  200, z:  80, rx: 14, rz: 9 },
    { x: -230, z:  40, rx: 15, rz: 10 },
  ];
  for (const p of ponds) {
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 32), waterMat);
    mesh.scale.set(p.rx, p.rz, 1); mesh.rotation.x = -Math.PI / 2; mesh.position.set(p.x, 0.02, p.z);
    scene.add(mesh);
    const sh = new THREE.Mesh(new THREE.RingGeometry(1, 1.08, 32), shore);
    sh.scale.set(p.rx, p.rz, 1); sh.rotation.x = -Math.PI / 2; sh.position.set(p.x, 0.025, p.z);
    scene.add(sh);
  }
}

// ----------------------------------------------------------------- lights of the field
function addEdgeLights(r, lights, step) {
  const W = rwyWidth(r);
  const cW = new THREE.Color(0xfff2d0), cG = new THREE.Color(0x40ff80), cR = new THREE.Color(0xff3040);
  for (let d = 0; d <= r.len; d += step) {
    const x = r.xN + r.ux * d, z = r.zN + r.uz * d;
    const nearN = d < 20, nearS = d > r.len - 20;
    for (const s of [-1, 1]) {
      const col = nearN ? cG : nearS ? cR : cW;
      const field = nearN ? lights.green : nearS ? lights.red : lights.white;
      field.add(x + r.px * s * (W / 2 + 0.35), 0.28, z + r.pz * s * (W / 2 + 0.35), col);
    }
    if (r.rcls && d % (step * 2) < 0.01) {
      lights.white.add(x, 0.12, z, new THREE.Color(0xfff8e0));
    }
  }
}

function addPAPI(scene, r, end, lights, tod) {
  // end 'N' looks south (for 17/18 approaches); 'S' looks north (35/36).
  const fromN = end === 'N';
  const side = (fromN ? r.papiN : r.papiS) === 'R' ? 1 : -1;
  const t = fromN ? 12 / FT : 1 - 12 / FT; // just off the threshold, beside the runway
  // actually PAPI is about 1000 ft down from threshold, 50 ft off the edge
  const along = (fromN ? 1000 : (r.lenFt - 1000)) / FT;
  const W = rwyWidth(r);
  const lat = side * (W / 2 + 1.8);
  const bx = r.xN + r.ux * along + r.px * lat;
  const bz = r.zN + r.uz * along + r.pz * lat;
  const group = new THREE.Group();
  // 4 boxes, 2 white / 2 red (on glide)
  for (let i = 0; i < 4; i++) {
    const off = (i - 1.5) * 0.55;
    const x = bx + r.px * 0 + r.ux * 0;
    // line them perpendicular to the runway
    const px = bx + r.px * (lat === 0 ? 0 : 0) + (fromN ? r.px : r.px) * 0 + r.ux * 0;
    const wx = bx + r.px * 0 + (r.px * 0);
    const cx = bx + r.px * (0) + r.ux * 0;
    const fx = bx + r.ux * off * 0 + r.px * (side * off);
    // place along a line parallel to threshold (perp to course)
    const lx = bx + r.px * (off * 0) + (-r.uz * 0);
    const pxx = bx + (-r.uz) * 0;
    const qx = bx + r.px * 0;
    const posX = bx + r.px * 0 + (fromN ? -r.uz : r.uz) * 0;
    const dx = r.px, dz = r.pz;
    const x0 = bx + dx * off * 0 + (fromN ? r.px : r.px) * off;
    // Use px/pz which is already perpendicular
    const X = bx + r.px * (off / Math.hypot(r.px, r.pz) * 0) + r.px * off;
    const Z = bz + r.pz * off;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.32), new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.5, metalness: 0.3 }));
    box.position.set(X, 0.28, Z);
    // face toward approaching traffic
    box.lookAt(box.position.x - r.ux * (fromN ? 1 : -1) * 4, 0.28, box.position.z - r.uz * (fromN ? 1 : -1) * 4);
    group.add(box);
    const lensCol = i < 2 ? 0xfff4d0 : 0xff2030;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.08, 12), new THREE.MeshBasicMaterial({ color: lensCol, toneMapped: false }));
    lens.position.set(0, 0, 0.17); box.add(lens);
    const field = i < 2 ? lights.white : lights.red;
    field.add(X, 0.35, Z, new THREE.Color(lensCol));
  }
  scene.add(group);
}

function addALS(r, end, lights, approach, low) {
  const kind = end === 'N' ? r.alsN : r.alsS;
  if (!kind || kind === 'none') return;
  const fromN = end === 'N';
  // walk away from the runway along -ux (north end) or +ux (south end)
  const sx = fromN ? -r.ux : r.ux, sz = fromN ? -r.uz : r.uz;
  const ox = fromN ? r.xN : r.xS, oz = fromN ? r.zN : r.zS;
  const W = rwyWidth(r);
  const cW = new THREE.Color(0xfff4d8);
  if (kind === 'reil') {
    for (const s of [-1, 1]) {
      lights.white.add(ox + r.px * s * (W / 2 + 0.8), 0.6, oz + r.pz * s * (W / 2 + 0.8), cW);
    }
    return;
  }
  const lenFt = kind === 'alsf2' ? 2400 : 1400;
  const bars = kind === 'alsf2' ? 24 : 14;
  const step = (lenFt / FT) / bars;
  for (let i = 1; i <= bars; i++) {
    const d = i * step;
    const x = ox + sx * d, z = oz + sz * d;
    const barW = (i < 10 && kind === 'alsf2') ? 8 : 4; // side rows near threshold for ALSF-2
    const n = low ? 3 : (kind === 'alsf2' ? 5 : 3);
    for (let k = 0; k < n; k++) {
      const lat = (k - (n - 1) / 2) * (barW / Math.max(1, n - 1));
      lights.white.add(x + r.px * lat, 0.35, z + r.pz * lat, cW);
    }
    // sequenced flasher ("rabbit") — skip in low
    if (!low && i % 2 === 0) {
      approach.push({ x, y: 0.7, z, order: i });
    }
  }
  // terminating / threshold bar
  for (const s of [-3, -2, -1, 1, 2, 3]) {
    lights.green.add(ox + r.px * s * 0.7, 0.3, oz + r.pz * s * 0.7, new THREE.Color(0x40ff80));
  }
}

function addWindsock(scene, x, z, lights) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 2.4, 8), new THREE.MeshStandardMaterial({ color: 0x888c90, roughness: 0.4, metalness: 0.5 }));
  pole.position.y = 1.2; g.add(pole);
  const sock = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.28, 1.4, 8, 1, true), new THREE.MeshStandardMaterial({
    color: 0xe87818, roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide,
    emissive: 0x4a2000, emissiveIntensity: 0.1,
  }));
  sock.rotation.z = Math.PI / 2; sock.position.set(0.7, 2.25, 0); g.add(sock);
  g.userData.sock = sock;
  lights.white.add(x, 2.5, z, new THREE.Color(0xffc878));
  scene.add(g);
  return g;
}

function addBeacon(scene, lights) {
  // Midfield rotating airport beacon (white/green)
  const x = POI.twrC.x + 8, z = POI.twrC.z - 12;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 7.5, 10), new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.5, metalness: 0.3 }));
  pole.position.set(x, 3.75, z); pole.castShadow = true; scene.add(pole);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 12), new THREE.MeshStandardMaterial({ color: 0xe8eef2, roughness: 0.2, metalness: 0.4, emissive: 0xffffff, emissiveIntensity: 0.4 }));
  head.position.set(x, 7.6, z); scene.add(head);
  return { head, x, y: 7.6, z };
}

// ----------------------------------------------------------------- taxiways + parkway
function buildTaxiways(scene, layout, lights, low, mats) {
  const taxi = [];
  const extra = low ? 8 : 16;
  const stepConn = low ? 90 : 55;

  function parPts(r, offFt, extN = 10, extS = 10) {
    const off = offFt / FT;
    return [
      [r.xN + r.px * off - r.ux * extN, r.zN + r.pz * off - r.uz * extN],
      [r.xS + r.px * off + r.ux * extS, r.zS + r.pz * off + r.uz * extS],
    ];
  }
  function endAround(r, side, which) {
    // which: 'N' or 'S'. Loop past the threshold and back to the inner parallel.
    const off = 400 / FT * side;
    const out = (400 / FT + 18) * side;
    const beyond = 22;
    const a = which === 'N';
    const xE = a ? r.xN : r.xS, zE = a ? r.zN : r.zS;
    const ux = a ? -r.ux : r.ux, uz = a ? -r.uz : r.uz;
    return [
      [xE + r.px * off - ux * 4, zE + r.pz * off - uz * 4],
      [xE + r.px * off + ux * beyond, zE + r.pz * off + uz * beyond],
      [xE + r.px * out + ux * (beyond + 6), zE + r.pz * out + uz * (beyond + 6)],
      [xE + r.px * out * 1.6 + ux * 4, zE + r.pz * out * 1.6 + uz * 4],
      [xE + r.px * out * 1.6 - ux * 8, zE + r.pz * out * 1.6 - uz * 8],
    ];
  }

  const ns = ['17R', '17C', '17L', '18L', '18R'];
  for (const name of ns) {
    const r = RUNWAYS[name];
    // inner toward midfield, outer away
    const midX = 0;
    const innerSign = r.midX > 0 ? -1 : 1;
    taxi.push({ pts: parPts(r, 400 * innerSign), w: 3.1 });
    taxi.push({ pts: parPts(r, 750 * innerSign), w: 3.1 });
    taxi.push({ pts: parPts(r, 400 * -innerSign, 8, 8), w: 2.8 });
    if (!low) {
      taxi.push({ pts: endAround(r, innerSign, 'N'), w: 3.1 });
      taxi.push({ pts: endAround(r, innerSign, 'S'), w: 3.1 });
    }
    // connectors between the two inner parallels
    for (let d = 20; d < r.len - 20; d += stepConn) {
      const a = [r.xN + r.ux * d + r.px * (400 * innerSign) / FT, r.zN + r.uz * d + r.pz * (400 * innerSign) / FT];
      const b = [r.xN + r.ux * d + r.px * (750 * innerSign) / FT, r.zN + r.uz * d + r.pz * (750 * innerSign) / FT];
      taxi.push({ pts: [a, b], w: 2.8 });
    }
  }
  // midfield ramps from terminals toward the innermost parallels of 17R / 18L
  const r17R = RUNWAYS['17R'], r18L = RUNWAYS['18L'];
  for (const t of [POI.termA, POI.termC, POI.termE]) {
    const tx = t.x + t.side * 36, tz = t.z;
    const ix = r17R.xN + r17R.px * (-400 / FT);
    taxi.push({ pts: [[tx, tz], [ix, tz]], w: 3.0 });
  }
  for (const t of [POI.termB, POI.termD]) {
    const tx = t.x + t.side * 36, tz = t.z;
    const ix = r18L.xN + r18L.px * (400 / FT);
    taxi.push({ pts: [[tx, tz], [ix, tz]], w: 3.0 });
  }
  // parkway taxiway bridges — north of A/B, south of E
  const northZ = Math.min(POI.termA.z, POI.termB.z) - 44;
  const southZ = POI.termE.z + 44;
  for (const zz of [northZ, southZ]) {
    taxi.push({ pts: [[r18L.xN + 12, zz], [r17R.xN - 8, zz]], w: 5.5, bridge: true, z: zz });
  }
  // diagonal connectors
  const dL = RUNWAYS['13L'], dR = RUNWAYS['13R'];
  taxi.push({ pts: [[dL.xN, dL.zN], [RUNWAYS['17C'].xN + 8, dL.zN + 10]], w: 3 });
  taxi.push({ pts: [[dL.xS, dL.zS], [RUNWAYS['17L'].xS + 4, RUNWAYS['17L'].zS - 8]], w: 3 });
  taxi.push({ pts: [[dR.xN, dR.zN], [RUNWAYS['18R'].xN - 8, dR.zN + 20]], w: 3 });
  taxi.push({ pts: [[dR.xS, dR.zS], [RUNWAYS['18R'].xS - 10, RUNWAYS['18R'].zS - 20]], w: 3 });
  // parallels along diagonals
  taxi.push({ pts: parPts(dL, 400), w: 2.8 });
  taxi.push({ pts: parPts(dR, -400), w: 2.8 });

  const y = 0.03;
  for (const tw of taxi) {
    ribbon(scene, tw.pts, tw.w, tw.bridge ? 2.15 : y, mats.taxi, true);
    // yellow centerline
    ribbon(scene, tw.pts, 0.12, (tw.bridge ? 2.19 : y) + 0.03, mats.yellow, false);
    // taxi lights along edges
    if (tw.pts.length >= 2) {
      for (let i = 0; i < tw.pts.length - 1; i++) {
        const a = tw.pts[i], b = tw.pts[i + 1];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz), n = Math.max(1, Math.floor(len / (low ? 10 : 6)));
        const px = -dz / len, pz = dx / len;
        for (let k = 0; k <= n; k++) {
          const t = k / n, x = a[0] + dx * t, z = a[1] + dz * t;
          const yL = tw.bridge ? 2.5 : 0.28;
          lights.blue.add(x + px * (tw.w / 2 + 0.25), yL, z + pz * (tw.w / 2 + 0.25), new THREE.Color(0x3a6adf));
          lights.blue.add(x - px * (tw.w / 2 + 0.25), yL, z - pz * (tw.w / 2 + 0.25), new THREE.Color(0x3a6adf));
        }
      }
    }
    // hold-short bars where a connector meets a runway-adjacent parallel (approx at ends of long NS parallels)
  }
  // hold shorts at several crossings of 17C / 17R / 18L / 18R
  for (const name of ns) {
    const r = RUNWAYS[name];
    const innerSign = r.midX > 0 ? -1 : 1;
    const off = 400 / FT * innerSign;
    for (const t of [0.08, 0.25, 0.5, 0.75, 0.92]) {
      const x = r.xN + r.ux * r.len * t + r.px * off;
      const z = r.zN + r.uz * r.len * t + r.pz * off;
      // two solid + two dashed yellow, perpendicular to taxi (parallel to runway)
      const hw = 1.6, hh = 0.18;
      for (const [s, dashed] of [[-0.28, false], [-0.12, false], [0.12, true], [0.28, true]]) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(hw, 0.03, dashed ? 0.08 : hh), mats.yellow);
        m.position.set(x + r.ux * s * 2, 0.07, z + r.uz * s * 2);
        m.rotation.y = Math.atan2(r.ux, r.uz);
        scene.add(m);
      }
    }
  }
  layout.taxi = taxi;
  return taxi;
}

function buildParkway(scene, lights, low, mats) {
  const x0 = POI.parkwayX;
  const z0 = -420, z1 = 420, len = z1 - z0;
  const roadW = 14;
  const road = new THREE.Mesh(new THREE.BoxGeometry(roadW, 0.06, len), mats.road);
  road.position.set(x0, 0.03, (z0 + z1) / 2); road.receiveShadow = true; scene.add(road);
  // median
  const med = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, len), mats.grass);
  med.position.set(x0, 0.07, (z0 + z1) / 2); scene.add(med);
  // lane dashes
  const dash = mats.lane;
  for (const lane of [-5.2, -2.2, 2.2, 5.2]) {
    for (let z = z0 + 4; z < z1; z += 5.5) {
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, 2.2), dash);
      d.position.set(x0 + lane, 0.08, z); scene.add(d);
    }
  }
  // edge lines
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, len), dash);
    e.position.set(x0 + s * (roadW / 2 - 0.2), 0.08, (z0 + z1) / 2); scene.add(e);
  }
  // sodium lamps
  const step = low ? 28 : 16;
  for (let z = z0; z <= z1; z += step) {
    for (const s of [-1, 1]) {
      lights.sodium.add(x0 + s * 8.2, 4.4, z, new THREE.Color(0xe08a30));
      if (!low) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 4.4, 6), mats.metal);
        pole.position.set(x0 + s * 8.2, 2.2, z); scene.add(pole);
      }
    }
  }
  // taxiway bridges over the parkway (decks already in taxi; add rail / piers)
  for (const zz of [Math.min(POI.termA.z, POI.termB.z) - 44, POI.termE.z + 44]) {
    for (const sx of [-8, 8]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.0, 2.2), mats.conc);
      pier.position.set(x0 + sx, 1.0, zz); pier.castShadow = true; scene.add(pier);
    }
    const railL = new THREE.Mesh(new THREE.BoxGeometry(28, 0.35, 0.16), mats.metal);
    railL.position.set(x0, 2.55, zz - 2.9); scene.add(railL);
    const railR = railL.clone(); railR.position.z = zz + 2.9; scene.add(railR);
  }
}

function buildRunways(scene, lights, approach, opts, mats) {
  const low = !!opts.low;
  const tod = opts.tod;
  const concMap = pavementTex('concrete', low ? 256 : 512);
  const aspMap = pavementTex('asphalt', low ? 256 : 512);
  const skid = skidTex();
  skid.repeat.set(2, 6);
  const concMat = new THREE.MeshStandardMaterial({
    map: concMap, roughness: 0.88, metalness: 0.02, color: 0x6c6a64,
  });
  const aspMat = new THREE.MeshStandardMaterial({
    map: aspMap, roughness: 0.93, metalness: 0.03, color: 0x4a4e54,
  });
  const shoulderMat = new THREE.MeshStandardMaterial({
    map: aspMap, roughness: 0.95, metalness: 0.02, color: 0x3a3e44,
  });
  concMap.repeat.set(2, 24); aspMap.repeat.set(2, 24);

  const markRes = low ? 2048 : 4096;
  const stepLite = low ? 8 : 5;

  for (const r of RWY_LIST) {
    const W = rwyWidth(r);
    const bodyMat = (r.surface === 'concrete' ? concMat : aspMat).clone();
    bodyMat.map = (r.surface === 'concrete' ? concMap : aspMap);
    const yaw = Math.atan2(r.ux, r.uz);
    // Darker paved shoulders first (wider, slightly lower) so the deck reads as a
    // thick concrete strip from overview height, not a hairline.
    const shoulder = new THREE.Mesh(new THREE.BoxGeometry(W + 2.4, 0.12, r.len + 1.0), shoulderMat);
    shoulder.position.set(r.midX, 0.05, r.midZ);
    shoulder.rotation.y = yaw;
    shoulder.receiveShadow = true;
    shoulder.frustumCulled = false;
    scene.add(shoulder);

    const body = new THREE.Mesh(new THREE.BoxGeometry(W, 0.18, r.len + 0.4), bodyMat);
    body.position.set(r.midX, 0.10, r.midZ);
    body.rotation.y = yaw;
    body.receiveShadow = true;
    body.castShadow = true;
    body.frustumCulled = false;
    scene.add(body);

    // skid marks
    const skidMat = new THREE.MeshStandardMaterial({
      map: skid, transparent: true, opacity: 0.45, roughness: 0.95, metalness: 0, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const skidMesh = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.5, r.len * 0.5), skidMat);
    skidMesh.rotation.x = -Math.PI / 2; skidMesh.rotation.y = yaw;
    skidMesh.position.set(r.midX, 0.195, r.midZ);
    skidMesh.renderOrder = 2; scene.add(skidMesh);

    // FAA markings decal — same yaw as the runway box; flip V so canvas u=0 (north) maps to -Z local? 
    // After rotateX(-PI/2), plane v=0 is at +Z (south). Flip the texture.
    const mt = markingTex(r, markRes);
    mt.wrapS = mt.wrapT = THREE.ClampToEdgeWrapping;
    mt.flipY = false;
    const markMat = new THREE.MeshBasicMaterial({
      map: mt, transparent: true, depthWrite: false, polygonOffset: true,
      polygonOffsetFactor: -4, polygonOffsetUnits: -4, fog: true, side: THREE.DoubleSide,
    });
    const markGeo = new THREE.PlaneGeometry(W, r.len);
    markGeo.rotateX(-Math.PI / 2);
    // remap UVs: u = across (X), v = along Z from north (v=0 at -localZ start)
    // Texture is painted with U = along length (north→south), V = across width.
    // Plane UVs after rotateX(-PI/2): u=across (X), v=along Z (0 at south). Swap + flip.
    const uv = markGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      uv.setXY(i, 1 - v, u);
    }
    uv.needsUpdate = true;
    const marks = new THREE.Mesh(markGeo, markMat);
    marks.rotation.y = yaw;
    marks.position.set(r.midX, 0.21, r.midZ);
    marks.frustumCulled = false;
    marks.renderOrder = 3; scene.add(marks);

    // designators in a yaw group so Euler composition cannot twist the plane
    for (const fromN of [true, false]) {
      const text = fromN ? r.name : r.rec;
      const tex = designatorTex(text);
      const along = ((fromN ? 220 : (r.lenFt - 220 - 90)) + (fromN ? (r.dispN || 0) * FT : 0)) / FT;
      const x = r.xN + r.ux * along, z = r.zN + r.uz * along;
      const grp = new THREE.Group();
      grp.position.set(x, 0.225, z);
      grp.rotation.y = yaw + (fromN ? Math.PI : 0);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.72, 3.8), new THREE.MeshBasicMaterial({
        map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
      }));
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 4; grp.add(m); scene.add(grp);
    }

    addEdgeLights(r, lights, stepLite);
    if (!low) {
      addPAPI(scene, r, 'N', lights, tod);
      addPAPI(scene, r, 'S', lights, tod);
    }
    addALS(r, 'N', lights, approach, low);
    addALS(r, 'S', lights, approach, low);
  }
}

function buildGrass(scene, low) {
  const tex = grassTex(low ? 512 : 1024);
  tex.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({
    map: tex, roughness: 0.95, metalness: 0.0, color: 0xffffff,
  });
  applyWorldGrass(mat);
  const { x0, x1, z0, z1 } = BOUNDS;
  const pad = 240;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry((x1 - x0) + pad * 2, (z1 - z0) + pad * 2, 1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

function buildPerimeter(scene, mats, low) {
  const { x0, x1, z0, z1 } = BOUNDS;
  const pad = 8;
  const ax0 = x0 + pad, ax1 = x1 - pad, az0 = z0 + pad, az1 = z1 - pad;
  // Service road just inside the fence
  const rd = mats.road;
  const segs = [
    [ax0, az0, ax1, az0, ax1 - ax0, 3.2],
    [ax0, az1, ax1, az1, ax1 - ax0, 3.2],
    [ax0, az0, ax0, az1, 3.2, az1 - az0],
    [ax1, az0, ax1, az1, 3.2, az1 - az0],
  ];
  for (const [xA, zA, xB, zB, sx, sz] of segs) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(sx) || 3.2, 0.06, Math.abs(sz) || 3.2), rd);
    m.position.set((xA + xB) / 2, 0.03, (zA + zB) / 2);
    m.receiveShadow = true; scene.add(m);
  }
  // Spurs toward freight / fire / hangars
  const spurs = [
    [POI.westFreight.x, POI.westFreight.z],
    [POI.eastFreight.x, POI.eastFreight.z],
    [POI.fireW.x, POI.fireW.z],
    [POI.fireE.x, POI.fireE.z],
    [POI.westHangars.x, POI.westHangars.z],
    [POI.corpRamp.x, POI.corpRamp.z],
  ];
  for (const [sx, sz] of spurs) {
    // short road from the nearest perimeter toward the facility
    const m = new THREE.Mesh(new THREE.BoxGeometry(18, 0.05, 3.0), rd);
    m.position.set(sx, 0.03, sz);
    m.receiveShadow = true; scene.add(m);
  }
  // Chain-link fence: dark posts + two rails
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2a2e32, roughness: 0.55, metalness: 0.4 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.5, metalness: 0.35 });
  const step = low ? 22 : 14;
  const corners = [
    [ax0, az0, ax1, az0], [ax0, az1, ax1, az1],
    [ax0, az0, ax0, az1], [ax1, az0, ax1, az1],
  ];
  const posts = [];
  for (const [xa, za, xb, zb] of corners) {
    const len = Math.hypot(xb - xa, zb - za);
    const n = Math.max(2, Math.floor(len / step));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      posts.push([xa + (xb - xa) * t, za + (zb - za) * t]);
    }
    for (const y of [0.55, 1.15]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(xb - xa) || 0.06, 0.05, Math.abs(zb - za) || 0.06), railMat);
      rail.position.set((xa + xb) / 2, y, (za + zb) / 2);
      scene.add(rail);
    }
  }
  const geo = new THREE.CylinderGeometry(0.05, 0.06, 1.5, 5);
  const im = new THREE.InstancedMesh(geo, postMat, posts.length);
  const dummy = new THREE.Object3D();
  posts.forEach((p, i) => {
    dummy.position.set(p[0], 0.75, p[1]);
    dummy.updateMatrix();
    im.setMatrixAt(i, dummy.matrix);
  });
  im.castShadow = true; im.frustumCulled = false; scene.add(im);
}

// ----------------------------------------------------------------- public entry
export function buildField(scene, env, opts = {}) {
  const low = !!opts.low;
  const tod = opts.tod || (opts.night ? 'night' : 'day');
  const lights = {
    white: new LightField(scene, tod === 'night' ? 0.85 : 0.55),
    green: new LightField(scene, 0.7),
    red: new LightField(scene, 0.7),
    blue: new LightField(scene, 0.5),
    sodium: new LightField(scene, 0.95),
  };
  const approach = [];
  const layout = { runways: RWY_LIST, taxi: [] };

  const mats = {
    taxi: new THREE.MeshStandardMaterial({ color: 0x5c6066, roughness: 0.9, metalness: 0.02 }),
    yellow: new THREE.MeshBasicMaterial({ color: 0xe8c230, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }),
    road: new THREE.MeshStandardMaterial({ color: 0x3a3c42, roughness: 0.92, metalness: 0.02 }),
    lane: new THREE.MeshBasicMaterial({ color: 0xe8e6d8, depthWrite: false }),
    grass: new THREE.MeshStandardMaterial({ color: 0x3d6a38, roughness: 0.95, metalness: 0 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x7a8088, roughness: 0.45, metalness: 0.4 }),
    conc: new THREE.MeshStandardMaterial({ color: 0xb8b3a8, roughness: 0.84, metalness: 0.04 }),
  };

  buildGrass(scene, low);
  buildPonds(scene, low);
  buildRunways(scene, lights, approach, { low, tod }, mats);
  buildTaxiways(scene, layout, lights, low, mats);
  buildParkway(scene, lights, low, mats);
  buildPerimeter(scene, mats, low);
  buildFacilities(scene, env, tod);
  return { lights, approach, layout, mats, tod };
}

export { LightField, buildHotel, buildGarages, addWindsock, addBeacon, canvasTex, contactBlob };
