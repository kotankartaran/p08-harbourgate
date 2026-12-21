"use client";

/**
 * Harbour3D: a real-time 3D container terminal for the hero.
 *
 * Everything is generated in code (no downloaded models or textures), so the
 * page's Content-Security-Policy stays strict.
 *
 *  - lofted ship hulls with flared bows, raked stems and antifouling paint
 *  - ship-to-shore cranes working cargo, yard cranes, light masts, skyline
 *  - vessels under way and a tug, each with navigation lights and a wake
 *  - a water shader that reflects the sky and streaks every lamp
 *  - mouse parallax
 *  - "security lens": holographic subnets, the checkpoint shield and live
 *    packets on the allowed paths
 *  - "launch smuggler": a speedboat runs at the bonded quay, a searchlight
 *    locks on, the checkpoint shield stops it and onSeized() fires
 */

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

type Tone = "public" | "private" | "sea" | "alert";
type SceneLabel = { id: string; at: [number, number, number]; title: string; sub: string; tone: Tone; lensOnly?: boolean };

const LABELS: SceneLabel[] = [
  { id: "gate", at: [120, 80, -24], title: "Gatehouse · gate zone", sub: "public subnet · only :80 open", tone: "public" },
  { id: "bonded", at: [300, 24, -200], title: "Bonded customs zone", sub: "private subnet · no route out", tone: "private" },
  { id: "sea", at: [330, 2, 170], title: "Open sea", sub: "the internet", tone: "sea" },
  { id: "vault", at: [-380, 36, -150], title: "Private service road", sub: "S3 gateway endpoint", tone: "private", lensOnly: true },
  { id: "shield", at: [262, 40, 2], title: "Checkpoint · p08-sg-app", sub: "allows 5000 from the gatehouse only", tone: "alert", lensOnly: true },
];

/* ------------------------------------------------------------------ */
/* Palettes                                                             */
/* ------------------------------------------------------------------ */

const PALETTE = {
  night: {
    zenith: "#01040b", horizon: "#131c2b", glow: "#4a2c16", fog: "#0a111c", water: "#01070d", land: "#16181c",
    hemi: 0.5, key: 0.55, keyColor: "#8fa8c8", lamps: true, bloom: 0.85, exposure: 1.3, fogDensity: 0.00105,
  },
  day: {
    zenith: "#5f8fc4", horizon: "#d4e0ea", glow: "#f6dcc0", fog: "#cfdbe5", water: "#174b66", land: "#7c7f84",
    hemi: 1.1, key: 3.2, keyColor: "#fff2df", lamps: false, bloom: 0.18, exposure: 0.92, fogDensity: 0.00052,
  },
};
type Pal = typeof PALETTE.night;

const BOX_COLORS = ["#1d4f8c", "#b3261e", "#1f6b3a", "#d9d6cf", "#e08a1e", "#6b6f75", "#8a3b1f", "#2f7fa8", "#c9a227", "#4b2c63", "#e2e2de"];

/* ------------------------------------------------------------------ */
/* Procedural textures                                                  */
/* ------------------------------------------------------------------ */

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function containerTexture() {
  return canvasTex(512, 128, (c) => {
    c.fillStyle = "#f2f2f2";
    c.fillRect(0, 0, 512, 128);
    for (let x = 0; x < 512; x += 8) {
      const g = c.createLinearGradient(x, 0, x + 8, 0);
      g.addColorStop(0, "rgba(255,255,255,0.35)");
      g.addColorStop(0.5, "rgba(0,0,0,0.18)");
      g.addColorStop(1, "rgba(255,255,255,0.25)");
      c.fillStyle = g;
      c.fillRect(x, 8, 8, 112);
    }
    c.fillStyle = "rgba(0,0,0,0.35)";
    c.fillRect(0, 0, 512, 8);
    c.fillRect(0, 120, 512, 8);
    c.fillRect(0, 0, 6, 128);
    c.fillRect(506, 0, 6, 128);
    for (let i = 0; i < 40; i++) {
      c.fillStyle = `rgba(${90 + Math.random() * 40},${50 + Math.random() * 20},20,${0.05 + Math.random() * 0.12})`;
      c.fillRect(Math.random() * 512, 8, 1 + Math.random() * 3, 20 + Math.random() * 90);
    }
    const dirt = c.createLinearGradient(0, 70, 0, 128);
    dirt.addColorStop(0, "rgba(40,30,20,0)");
    dirt.addColorStop(1, "rgba(40,30,20,0.25)");
    c.fillStyle = dirt;
    c.fillRect(0, 0, 512, 128);
  });
}

function windowsTexture(lit: number) {
  return canvasTex(256, 512, (c) => {
    c.fillStyle = "#000";
    c.fillRect(0, 0, 256, 512);
    for (let y = 6; y < 512; y += 14)
      for (let x = 6; x < 256; x += 12)
        if (Math.random() < lit) {
          const warm = Math.random() < 0.75;
          c.fillStyle = warm ? `rgba(255,${190 + Math.random() * 40},${120 + Math.random() * 40},${0.55 + Math.random() * 0.45})` : "rgba(190,220,255,0.7)";
          c.fillRect(x, y, 7, 8);
        }
  });
}

function glowTexture(rgb = "255,190,110") {
  return canvasTex(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.15, `rgba(${rgb},0.6)`);
    g.addColorStop(0.45, `rgba(${rgb},0.12)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
}

/** White V-shaped wake for moving boats (u = along the boat, v = across). */
function wakeTexture() {
  return canvasTex(256, 128, (c) => {
    const img = c.createImageData(256, 128);
    for (let x = 0; x < 256; x++)
      for (let y = 0; y < 128; y++) {
        const u = x / 255; // 0 at stern, 1 far behind
        const v = Math.abs(y / 127 - 0.5) * 2; // 0 centre, 1 edge
        const arm = Math.abs(v - u * 0.9);
        const foam = Math.exp(-arm * arm * 90) * (1 - u) + Math.exp(-v * v * 30) * Math.pow(1 - u, 3) * 0.9;
        const n = 0.75 + Math.random() * 0.25;
        const a = Math.min(1, foam * n) * 255;
        const i = (y * 256 + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
        img.data[i + 3] = a;
      }
    c.putImageData(img, 0, 0);
  });
}

function nameTexture(text: string) {
  return canvasTex(1024, 128, (c) => {
    c.clearRect(0, 0, 1024, 128);
    c.fillStyle = "rgba(255,255,255,0.92)";
    c.font = "bold 92px Arial, Helvetica, sans-serif";
    c.textBaseline = "middle";
    c.fillText(text, 10, 66);
  });
}

/* ------------------------------------------------------------------ */
/* Lofted ship hull                                                     */
/* ------------------------------------------------------------------ */

/**
 * Hull 312 m long (x: -150 stern → +162 bow), 44 m beam, keel at y = -8,
 * deck at y = 12. Cross-sections are rounded-bilge boxes that narrow into a
 * flared, raked bow with a rising forefoot, and a slightly tucked stern.
 * Vertex colours paint antifouling red below the waterline.
 */
function makeHullGeometry(hullColor = "#2b3b4f", bottomColor = "#7d1d16") {
  const ring: [number, number][] = [[-1, 1], [-1, 0.3], [-1, -0.6]];
  for (let k = 1; k < 5; k++) {
    const a = Math.PI + (k / 5) * (Math.PI / 2);
    ring.push([-0.6 + 0.4 * Math.cos(a), -0.6 + 0.4 * Math.sin(a)]);
  }
  ring.push([-0.6, -1], [0, -1], [0.6, -1]);
  for (let k = 1; k < 5; k++) {
    const a = 1.5 * Math.PI + (k / 5) * (Math.PI / 2);
    ring.push([0.6 + 0.4 * Math.cos(a), -0.6 + 0.4 * Math.sin(a)]);
  }
  ring.push([1, -0.6], [1, 0.3], [1, 1]);
  const R = ring.length;
  const S = 56;
  const DECK = 12;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const cTop = new THREE.Color(hullColor);
  const cBot = new THREE.Color(bottomColor);
  const cStripe = new THREE.Color("#d9d9d4");

  const station = (u: number) => {
    const v = Math.max(0, (u - 0.66) / 0.34);
    const keel = u > 0.86 ? -8 + ((u - 0.86) / 0.14) * 7.5 : u < 0.05 ? -8 + (1 - u / 0.05) * 5 : -8;
    const stern = u < 0.07 ? 0.88 + 0.12 * (u / 0.07) : 1;
    return { v, keel, stern };
  };
  const point = (u: number, zN: number, yN: number) => {
    const { v, keel, stern } = station(u);
    const t = (yN + 1) / 2; // 0 keel → 1 deck
    const bottomF = Math.max(0.015, 1 - Math.pow(v, 1.25));
    const topF = Math.max(0.06, 1 - Math.pow(v, 2.3));
    const f = (bottomF + (topF - bottomF) * Math.pow(t, 0.8)) * stern;
    const rake = 10 * Math.pow(Math.max(0, (u - 0.82) / 0.18), 1.4) * t;
    const x = -150 + u * 312 + rake;
    const y = keel + t * (DECK - keel);
    return [x, y, zN * 22 * f] as const;
  };

  // sides
  for (let i = 0; i <= S; i++) {
    const u = i / S;
    for (let j = 0; j < R; j++) {
      const [x, y, z] = point(u, ring[j][0], ring[j][1]);
      pos.push(x, y, z);
      const c = y < 0.9 ? cBot : y < 1.6 ? cStripe : cTop;
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < S; i++)
    for (let j = 0; j < R - 1; j++) {
      const a = i * R + j, b = (i + 1) * R + j, c = a + 1, d = b + 1;
      idx.push(a, b, c, c, b, d);
    }
  // deck (own vertices for a flat normal)
  const deckBase = pos.length / 3;
  const cDeck = new THREE.Color("#3a2f2a");
  for (let i = 0; i <= S; i++) {
    const u = i / S;
    const p0 = point(u, -1, 1);
    const p1 = point(u, 1, 1);
    pos.push(...p0, ...p1);
    col.push(cDeck.r, cDeck.g, cDeck.b, cDeck.r, cDeck.g, cDeck.b);
  }
  for (let i = 0; i < S; i++) {
    const a = deckBase + i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  // transom (stern plate)
  const tBase = pos.length / 3;
  const [cx, cy] = point(0, 0, 0);
  pos.push(cx, cy, 0);
  col.push(cTop.r, cTop.g, cTop.b);
  for (let j = 0; j < R; j++) {
    const [x, y, z] = point(0, ring[j][0], ring[j][1]);
    pos.push(x, y, z);
    const c = y < 0.9 ? cBot : cTop;
    col.push(c.r, c.g, c.b);
  }
  for (let j = 0; j < R - 1; j++) idx.push(tBase, tBase + 2 + j, tBase + 1 + j);
  idx.push(tBase, tBase + 1, tBase + R); // close across the deck line

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------ */
/* Shaders                                                              */
/* ------------------------------------------------------------------ */

const MAX_LAMPS = 16;

const skyShader = (p: Pal) =>
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { zenith: { value: new THREE.Color(p.zenith) }, horizon: { value: new THREE.Color(p.horizon) }, glow: { value: new THREE.Color(p.glow) } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 zenith; uniform vec3 horizon; uniform vec3 glow; varying vec3 vDir;
      float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
      void main(){
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 col = mix(horizon, zenith, pow(h, 0.45));
        col += glow * exp(-h * 18.0) * 0.9;
        // faint stars (night only: they vanish against a bright zenith)
        vec3 cell = floor(vDir * 420.0);
        float s = step(0.9975, hash(cell)) * smoothstep(0.08, 0.5, h);
        col += vec3(s) * 0.9 * (1.0 - smoothstep(0.05, 0.25, dot(zenith, vec3(0.33))));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });

function waterShader(p: Pal, lamps: THREE.Vector3[]) {
  const pos = Array.from({ length: MAX_LAMPS }, (_, i) => lamps[i] ?? new THREE.Vector3(0, -999, 0));
  return new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      deep: { value: new THREE.Color(p.water) },
      zenith: { value: new THREE.Color(p.zenith) },
      horizon: { value: new THREE.Color(p.horizon) },
      fogColor: { value: new THREE.Color(p.fog) },
      lampPos: { value: pos },
      lampCount: { value: p.lamps ? Math.min(lamps.length, MAX_LAMPS) : 0 },
      sunDir: { value: new THREE.Vector3(-0.55, 0.35, -0.75).normalize() },
      sunStrength: { value: p.lamps ? 0.0 : 1.0 },
      fogDensity: { value: p.fogDensity },
      lens: { value: 0 },
    },
    vertexShader: `varying vec3 vWorld; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform float time; uniform vec3 deep; uniform vec3 zenith; uniform vec3 horizon; uniform vec3 fogColor;
      uniform vec3 lampPos[${MAX_LAMPS}]; uniform int lampCount; uniform vec3 sunDir; uniform float sunStrength;
      uniform float fogDensity; uniform float lens;
      varying vec3 vWorld;
      vec2 grad(vec2 p){
        vec2 g = vec2(0.0);
        for (int i = 0; i < 7; i++){
          float fi = float(i);
          float ang = fi * 2.399 + 0.3;
          vec2 d = vec2(cos(ang), sin(ang) * 0.35 + 0.65);
          float k = 0.06 * pow(1.55, fi);
          float a = 0.55 / pow(1.6, fi);
          float ph = dot(d, p) * k + time * (0.6 + fi * 0.21);
          g += d * (a * k * cos(ph));
        }
        return g;
      }
      void main(){
        vec2 g = grad(vWorld.xz) + grad(vWorld.xz * 3.7 + 13.0) * 0.35;
        vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 R = reflect(-V, n);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, V), 0.0), 5.0);
        vec3 sky = mix(horizon, zenith, pow(clamp(R.y, 0.0, 1.0), 0.45));
        vec3 col = mix(deep, sky, fres);
        for (int i = 0; i < ${MAX_LAMPS}; i++){
          if (i >= lampCount) break;
          vec3 L = lampPos[i] - vWorld;
          float dist = length(L);
          float s = pow(max(dot(R, L / dist), 0.0), 900.0);
          col += vec3(1.0, 0.66, 0.32) * s * 2.4 * (120.0 / (dist + 60.0));
        }
        col += vec3(1.0, 0.95, 0.85) * pow(max(dot(R, sunDir), 0.0), 400.0) * 3.0 * sunStrength;
        // security lens: sonar grid on the water
        if (lens > 0.001) {
          vec2 q = vWorld.xz / 40.0;
          vec2 gl = abs(fract(q - 0.5) - 0.5) / fwidth(q);
          float line = 1.0 - min(min(gl.x, gl.y), 1.0);
          col = mix(col, col * 0.35 + vec3(0.02, 0.18, 0.22) * line * 1.6, lens);
        }
        float fogD = length(cameraPosition - vWorld);
        float f = 1.0 - exp(-pow(fogD * fogDensity, 2.0));
        gl_FragColor = vec4(mix(col, fogColor, f), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** Holographic field: scrolling grid, fresnel rim, impact ripple. Additive. */
function fieldMaterial(color: string) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      time: { value: 0 },
      strength: { value: 0 },
      color: { value: new THREE.Color(color) },
      hit: { value: new THREE.Vector2(0.5, 0.3) },
      hitAge: { value: 99 },
      density: { value: new THREE.Vector2(30, 10) },
    },
    vertexShader: `
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - w.xyz);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float time; uniform float strength; uniform vec3 color; uniform vec2 hit; uniform float hitAge; uniform vec2 density;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main(){
        vec2 q = vUv * density;
        vec2 gl = abs(fract(q - 0.5) - 0.5) / fwidth(q);
        float grid = 1.0 - min(min(gl.x, gl.y), 1.0);
        float scan = smoothstep(0.0, 0.04, 0.04 - abs(fract(vUv.y - time * 0.25) - 0.5));
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float d = distance(vUv * vec2(3.0, 1.0), hit * vec2(3.0, 1.0));
        float ring = exp(-pow((d - hitAge * 0.9) * 9.0, 2.0)) * exp(-hitAge * 1.6);
        float glow = exp(-d * 6.0) * exp(-hitAge * 2.5) * 1.6;
        float edge = smoothstep(0.03, 0.0, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
        float a = strength * (0.05 + grid * 0.38 + scan * 0.25 + rim * 0.25 + edge * 0.6) + ring * 1.4 + glow;
        gl_FragColor = vec4(color * a, a);
      }`,
  });
}

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                     */
/* ------------------------------------------------------------------ */

function box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function strut(a: THREE.Vector3, b: THREE.Vector3, t: number, mat: THREE.Material, parent: THREE.Object3D) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(t, t, a.distanceTo(b)), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.lookAt(b);
  parent.add(m);
  return m;
}

type Crane = { group: THREE.Group; trolley: THREE.Group; hoist: THREE.Group; tip: THREE.Mesh; phase: number };

function makeCrane(steel: THREE.Material, accent: THREE.Material, dark: THREE.Material, warn: THREE.Material, load: THREE.Mesh): Crane {
  const g = new THREE.Group();
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (const x of [-9, 9]) {
    for (const z of [-6, -36]) {
      box(1.8, 44, 1.8, steel, x, 25, z, g);
      box(4, 1.6, 3.2, dark, x, 3.8, z, g);
    }
    box(1.6, 2.2, 32, steel, x, 46, -21, g);
    box(1.4, 1.6, 32, steel, x, 15, -21, g);
    strut(V(x, 15, -6), V(x, 46, -36), 0.8, steel, g);
  }
  for (const z of [-6, -36]) box(20, 2.4, 1.8, steel, 0, 46, z, g);
  for (const x of [-4.5, 4.5]) box(1.2, 3.2, 122, accent, x, 49.5, 4, g);
  for (let z = -52; z <= 64; z += 8) box(9, 0.5, 0.5, accent, 0, 48, z, g);
  const apex = V(0, 72, -24);
  for (const x of [-9, 9]) {
    strut(V(x, 47, -6), apex, 1.2, steel, g);
    strut(V(x, 47, -36), apex, 1.2, steel, g);
  }
  strut(apex, V(-4, 51, 64), 0.5, steel, g);
  strut(apex, V(4, 51, 64), 0.5, steel, g);
  strut(apex, V(0, 51, -56), 0.5, steel, g);
  box(11, 6, 13, accent, 0, 53.5, -46, g);
  box(5, 4, 4, steel, 0, 44, -2, g);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 8), warn);
  tip.position.set(0, 52, 65);
  g.add(tip);
  const apexLight = tip.clone();
  apexLight.position.copy(apex).add(V(0, 1, 0));
  g.add(apexLight);
  const trolley = new THREE.Group();
  box(8, 2.5, 7, dark, 0, 47, 0, trolley);
  const hoist = new THREE.Group();
  for (const x of [-2.5, 2.5]) box(0.12, 20, 0.12, dark, x, 10, 0, hoist);
  box(12.8, 0.7, 2.6, accent, 0, 0, 0, hoist);
  const c = load.clone();
  c.position.set(0, -1.7, 0);
  hoist.add(c);
  hoist.position.y = 26;
  trolley.add(hoist);
  g.add(trolley);
  return { group: g, trolley, hoist, tip, phase: 0 };
}

/** Port (red), starboard (green) and masthead (white) lights, plus glows. */
function navLights(parent: THREE.Object3D, len: number, beam: number, mastH: number, glow: THREE.Texture, on: boolean) {
  const add = (color: string, x: number, y: number, z: number, size: number) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.35, 6, 6), new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z);
    parent.add(m);
    if (on) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.position.set(x, y, z);
      s.scale.setScalar(size);
      parent.add(s);
    }
  };
  add("#ff3b30", len * 0.1, mastH * 0.55, -beam / 2, 7);
  add("#34ff7a", len * 0.1, mastH * 0.55, beam / 2, 7);
  add("#fff6dc", len * 0.45, mastH, 0, 9);
  add("#fff6dc", -len * 0.35, mastH * 0.8, 0, 9);
}

/* ------------------------------------------------------------------ */
/* Component                                                            */
/* ------------------------------------------------------------------ */

export type Harbour3DProps = {
  night: boolean;
  lens?: boolean;
  /** Increment to launch a smuggler run. */
  attack?: number;
  onSeized?: () => void;
  onAttackEnd?: () => void;
  className?: string;
};

export default function Harbour3D({ night, lens = false, attack = 0, onSeized, onAttackEnd, className = "" }: Harbour3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const labelRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lensRef = useRef(lens);
  const attackRef = useRef(attack);
  const cbRef = useRef({ onSeized, onAttackEnd });
  lensRef.current = lens;
  cbRef.current = { onSeized, onAttackEnd };

  useEffect(() => {
    attackRef.current = attack;
  }, [attack]);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const P = night ? PALETTE.night : PALETTE.day;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const small = window.innerWidth < 768;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.25 : 1.75));
    renderer.setSize(Math.max(1, mount.clientWidth), Math.max(1, mount.clientHeight));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = P.exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(P.fog, P.fogDensity);
    const camera = new THREE.PerspectiveCamera(small ? 48 : 34, mount.clientWidth / mount.clientHeight, 1, 6000);

    scene.add(new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), skyShader(P)));
    scene.add(new THREE.HemisphereLight(P.zenith, P.land, P.hemi));
    const key = new THREE.DirectionalLight(P.keyColor, P.key);
    key.position.set(-300, 220, -400);
    scene.add(key);
    if (!night) {
      const fill = new THREE.DirectionalLight("#cfe3ff", 0.6);
      fill.position.set(200, 120, 300);
      scene.add(fill);
    }

    const steel = new THREE.MeshStandardMaterial({ color: night ? "#9aa3ad" : "#e6e9ec", roughness: 0.55, metalness: 0.45 });
    const accent = new THREE.MeshStandardMaterial({ color: "#a8231b", roughness: 0.5, metalness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: "#23272d", roughness: 0.7, metalness: 0.4 });
    const concrete = new THREE.MeshStandardMaterial({ color: night ? "#3a3d42" : "#a4a49e", roughness: 0.95 });
    const asphalt = new THREE.MeshStandardMaterial({ color: P.land, roughness: 0.95 });
    const white = new THREE.MeshStandardMaterial({ color: "#e9ebee", roughness: 0.6 });
    const warn = new THREE.MeshBasicMaterial({ color: "#ff2a1a" });
    const lampHead = new THREE.MeshBasicMaterial({ color: night ? "#ffd59a" : "#bdbdb8" });
    const glowTex = glowTexture();
    const wakeTex = wakeTexture();

    // land, quay, fenders, bollards, lane lines
    const land = new THREE.Mesh(new THREE.PlaneGeometry(2400, 1400), asphalt);
    land.rotation.x = -Math.PI / 2;
    land.position.set(0, 3, -700);
    scene.add(land);
    box(2400, 9, 3, concrete, 0, -1.5, -1.5, scene);
    const fenderGeo = new THREE.CylinderGeometry(1.1, 1.1, 3.5, 12);
    const bollardGeo = new THREE.CylinderGeometry(0.45, 0.6, 1.1, 10);
    for (let x = -600; x <= 600; x += 14) {
      const f = new THREE.Mesh(fenderGeo, dark);
      f.position.set(x, 0.5, 0.6);
      scene.add(f);
      const b = new THREE.Mesh(bollardGeo, dark);
      b.position.set(x + 7, 3.55, -1.5);
      scene.add(b);
    }
    const lineMat = new THREE.MeshBasicMaterial({ color: night ? "#6b6243" : "#e9e1b8" });
    for (const z of [-44, -48]) box(1200, 0.05, 0.35, lineMat, 0, 3.03, z, scene);

    // light masts
    const glowMat = new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: night ? 1 : 0 });
    const lampWorld: THREE.Vector3[] = [];
    const pole = new THREE.CylinderGeometry(0.35, 0.6, 36, 8);
    const mastSpots: [number, number][] = [];
    for (let x = -330; x <= 330; x += 110) mastSpots.push([x, -58], [x + 55, -170]);
    mastSpots.forEach(([x, z]) => {
      const m = new THREE.Mesh(pole, dark);
      m.position.set(x, 21, z);
      scene.add(m);
      box(6, 1.2, 2.5, lampHead, x, 39.5, z, scene);
      const p = new THREE.Vector3(x, 39, z);
      lampWorld.push(p);
      const s = new THREE.Sprite(glowMat);
      s.position.copy(p);
      s.scale.setScalar(26);
      scene.add(s);
    });
    if (P.lamps)
      mastSpots.slice(0, 8).forEach(([x, z]) => {
        const l = new THREE.PointLight("#ffb066", 26000, 420, 2);
        l.position.set(x, 38, z);
        scene.add(l);
      });

    // water
    const water = waterShader(P, lampWorld);
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(4000, 2000), water);
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, 0, 1000);
    scene.add(sea);

    // containers
    const cTex = containerTexture();
    const boxMat = new THREE.MeshStandardMaterial({ map: cTex, roughness: 0.7, metalness: 0.25 });
    const boxGeo = new THREE.BoxGeometry(12.2, 2.6, 2.44);
    const placements: { x: number; y: number; z: number; color: string }[] = [];
    const pick = () => BOX_COLORS[Math.floor(Math.random() * BOX_COLORS.length)];
    for (const zc of [-75, -112, -149, -186, -223, -260])
      for (let x = -420; x <= 420; x += 12.9) {
        if (Math.abs(((x + 420) % 116) - 110) < 6) continue;
        for (let row = 0; row < 6; row++) {
          const tiers = Math.random() < 0.08 ? 0 : 1 + Math.floor(Math.random() * 5);
          for (let t = 0; t < tiers; t++) placements.push({ x, y: 4.3 + t * 2.6, z: zc + row * 2.6, color: pick() });
        }
      }

    /* ---------------- main ship ---------------- */
    const hullGeo = makeHullGeometry();
    const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3 });
    const ship = new THREE.Group();
    const hull = new THREE.Mesh(hullGeo, hullMat);
    hull.position.y = -1;
    ship.add(hull);
    const winTex = windowsTexture(night ? 0.55 : 0);
    const accom = new THREE.MeshStandardMaterial({ color: "#e9ebee", roughness: 0.6, emissive: "#ffffff", emissiveMap: winTex, emissiveIntensity: night ? 1.4 : 0 });
    box(16, 26, 34, accom, -112, 24, 0, ship);
    box(9, 3, 46, accom, -106, 35.5, 0, ship);
    box(8, 12, 9, new THREE.MeshStandardMaterial({ color: "#c0392b", roughness: 0.6 }), -132, 20, 0, ship);
    box(9.2, 1.4, 10.2, dark, -132, 26.6, 0, ship);
    box(2, 18, 2, dark, 150, 20, 0, ship);
    box(1.2, 10, 1.2, dark, -110, 42, 0, ship); // radar mast
    for (let x = -80; x <= 120; x += 40.2) box(1.2, 9, 40, dark, x + 6.7, 15.5, 0, ship); // lashing bridges
    navLights(ship, 300, 44, 30, glowTex, night);
    // hull name on the side facing the camera
    const nameMat = new THREE.MeshBasicMaterial({ map: nameTexture("MERIDIAN STAR"), transparent: true, depthWrite: false, opacity: 0.8 });
    const name = new THREE.Mesh(new THREE.PlaneGeometry(60, 7.5), nameMat);
    name.position.set(-70, 6.5, 22.3);
    ship.add(name);
    for (let bx = -94; bx <= 128; bx += 13.4) {
      if (Math.abs(bx - 20) < 4) continue;
      const width = bx > 105 ? 10 : 16;
      const tiers = 3 + Math.floor(Math.random() * 5);
      for (let r = 0; r < width; r++) {
        const tz = (r - (width - 1) / 2) * 2.5;
        const tt = Math.max(1, tiers - (Math.random() < 0.15 ? 2 : 0));
        for (let t = 0; t < tt; t++) placements.push({ x: bx + 40, y: 14.3 + t * 2.6, z: tz + 34, color: pick() });
      }
    }
    ship.position.set(40, 0, 34);
    scene.add(ship);

    const inst = new THREE.InstancedMesh(boxGeo, boxMat, placements.length);
    const mtx = new THREE.Matrix4();
    const col = new THREE.Color();
    placements.forEach((p, i) => {
      mtx.makeTranslation(p.x, p.y, p.z);
      inst.setMatrixAt(i, mtx);
      inst.setColorAt(i, col.set(p.color).multiplyScalar(0.85 + Math.random() * 0.2));
    });
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);

    // cranes
    const load = new THREE.Mesh(boxGeo, boxMat.clone());
    (load.material as THREE.MeshStandardMaterial).color.set("#2f7fa8");
    const cranes: Crane[] = [-60, 0, 60, 120].map((x, i) => {
      const c = makeCrane(steel, accent, dark, warn, load);
      c.group.position.set(x, 3, 0);
      c.phase = i * 1.7;
      scene.add(c.group);
      return c;
    });
    const rtg = new THREE.MeshStandardMaterial({ color: night ? "#a8925a" : "#e2c35c", roughness: 0.55, metalness: 0.3 });
    for (const [x, z] of [[-150, -92], [90, -166], [260, -129]] as const) {
      for (const dz of [-12, 12]) for (const dx of [-5, 5]) box(1.2, 22, 1.2, rtg, x + dx, 14, z + dz, scene);
      for (const dx of [-5, 5]) box(1.4, 1.8, 26, rtg, x + dx, 25.5, z, scene);
      box(5, 3, 4, rtg, x, 23.5, z - 4, scene);
    }

    // skyline
    const cityTex = windowsTexture(night ? 0.22 : 0);
    cityTex.wrapS = cityTex.wrapT = THREE.RepeatWrapping;
    for (let x = -1400; x < 1400; x += 30 + Math.random() * 40) {
      const h = 20 + Math.pow(Math.random(), 2.4) * 120;
      const w = 18 + Math.random() * 30;
      const t = cityTex.clone();
      t.repeat.set(w / 40, h / 80);
      t.needsUpdate = true;
      const m = new THREE.MeshStandardMaterial({ color: night ? "#0c1119" : "#b8c2cc", roughness: 0.9, emissive: "#ffffff", emissiveMap: t, emissiveIntensity: night ? 1 : 0 });
      box(w, h, w, m, x, 3 + h / 2, -950 - Math.random() * 250, scene);
    }

    /* ---------------- vessels under way ---------------- */
    type Mover = { g: THREE.Group; speed: number; x0: number; z: number; wake?: THREE.Mesh };
    const movers: Mover[] = [];
    const wakeMat = new THREE.MeshBasicMaterial({ map: wakeTex, transparent: true, depthWrite: false, opacity: night ? 0.5 : 0.75 });
    const addWake = (g: THREE.Group, length: number, width: number, sternX: number) => {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(length, width), wakeMat);
      w.rotation.x = -Math.PI / 2;
      w.position.set(sternX - length / 2, 0.15, 0);
      g.add(w);
      return w;
    };
    const distant: [number, number, number, string][] = [
      [-700, 620, 7, "#2a3440"],
      [500, 900, -5, "#3b2a2a"],
      [-200, 1150, 4, "#1f2b26"],
    ];
    distant.forEach(([x0, z, speed, hc]) => {
      const g = new THREE.Group();
      const h = new THREE.Mesh(makeHullGeometry(hc), hullMat);
      g.add(h);
      for (let k = 0; k < 6; k++) box(36, 8 + Math.random() * 8, 32, new THREE.MeshStandardMaterial({ color: BOX_COLORS[(k * 3) % BOX_COLORS.length], roughness: 0.8 }), -60 + k * 34, 16, 0, g);
      box(14, 22, 30, white, -115, 23, 0, g);
      navLights(g, 300, 44, 34, glowTex, night);
      addWake(g, 260, 90, -150);
      g.scale.setScalar(0.55);
      if (speed < 0) g.rotation.y = Math.PI;
      g.position.set(x0, 0, z);
      scene.add(g);
      movers.push({ g, speed, x0, z });
    });
    // tug working near the bow of the ship
    const tug = new THREE.Group();
    const tugHull = new THREE.Mesh(makeHullGeometry("#20262e", "#7d1d16"), hullMat);
    tugHull.scale.set(0.09, 0.32, 0.24);
    tug.add(tugHull);
    box(9, 4, 6.5, white, -3, 5.6, 0, tug);
    box(4, 2.5, 5, new THREE.MeshStandardMaterial({ color: "#d39b2a" }), -2, 8.8, 0, tug);
    box(1.2, 4, 1.2, dark, -6, 8, 0, tug);
    navLights(tug, 28, 7, 10, glowTex, night);
    addWake(tug, 70, 26, -14);
    scene.add(tug);

    /* ---------------- smuggler speedboat ---------------- */
    const boat = new THREE.Group();
    const boatHull = new THREE.Mesh(makeHullGeometry("#2b2f36", "#2b2f36"), hullMat);
    boatHull.scale.set(0.06, 0.16, 0.09);
    boat.add(boatHull);
    box(5.5, 2, 3.4, new THREE.MeshStandardMaterial({ color: "#111", roughness: 0.3, metalness: 0.6 }), -2, 3, 0, boat);
    const boatLight = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture("255,60,60"), color: "#ff4040", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    boatLight.position.set(0, 4.2, 0);
    boatLight.scale.setScalar(14);
    boat.add(boatLight);
    const boatWake = addWake(boat, 90, 30, -7);
    boat.visible = false;
    scene.add(boat);

    // searchlight on the bonded quay
    const searchOrigin = new THREE.Vector3(300, 30, -6);
    box(0.8, 27, 0.8, dark, 300, 16.5, -6, scene);
    const spot = new THREE.SpotLight("#e8f1ff", 0, 900, 0.09, 0.5, 1.2);
    spot.position.copy(searchOrigin);
    scene.add(spot);
    scene.add(spot.target);
    const coneGeo = new THREE.ConeGeometry(14, 1, 32, 1, true);
    coneGeo.translate(0, -0.5, 0);
    coneGeo.rotateX(-Math.PI / 2); // point along -z after lookAt flips it toward the target
    const beam = new THREE.Mesh(
      coneGeo,
      new THREE.MeshBasicMaterial({ color: "#cfe3ff", transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    beam.position.copy(searchOrigin);
    scene.add(beam);

    /* ---------------- security lens ---------------- */
    const pubField = fieldMaterial("#22d3ee");
    const privField = fieldMaterial("#fbbf24");
    const shieldField = fieldMaterial("#ff3b3b");
    shieldField.uniforms.density.value.set(36, 12);
    const pubVol = new THREE.Mesh(new THREE.BoxGeometry(700, 90, 70), pubField);
    pubVol.position.set(0, 45, -20);
    scene.add(pubVol);
    const privVol = new THREE.Mesh(new THREE.BoxGeometry(880, 34, 210), privField);
    privVol.position.set(0, 17, -165);
    scene.add(privVol);
    const shield = new THREE.Mesh(new THREE.PlaneGeometry(110, 38), shieldField);
    shield.position.set(262, 19, 2.5);
    scene.add(shield);
    const edgeMat = (c: string) => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0 });
    const pubEdges = new THREE.LineSegments(new THREE.EdgesGeometry(pubVol.geometry), edgeMat("#67e8f9"));
    pubEdges.position.copy(pubVol.position);
    const privEdges = new THREE.LineSegments(new THREE.EdgesGeometry(privVol.geometry), edgeMat("#fcd34d"));
    privEdges.position.copy(privVol.position);
    scene.add(pubEdges, privEdges);

    // packets on allowed paths (sea → gatehouse → clearance engine → private road)
    const pathPts = (pts: [number, number, number][]) => new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const flows = [
      { curve: pathPts([[260, 4, 260], [150, 30, 120], [20, 50, 10], [0, 48, -20]]), color: "#67e8f9", n: 7, speed: 0.07 },
      { curve: pathPts([[0, 48, -20], [10, 34, -60], [30, 20, -110], [40, 16, -150]]), color: "#fcd34d", n: 5, speed: 0.09 },
      { curve: pathPts([[40, 16, -150], [-150, 18, -160], [-300, 22, -155], [-380, 30, -150]]), color: "#86efac", n: 6, speed: 0.06 },
    ];
    const packetTex = glowTexture("255,255,255");
    const packets: { s: THREE.Sprite; f: (typeof flows)[number]; o: number }[] = [];
    const trails: THREE.Line[] = [];
    flows.forEach((f) => {
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(f.curve.getPoints(80)),
        new THREE.LineBasicMaterial({ color: f.color, transparent: true, opacity: 0 }),
      );
      trails.push(line);
      scene.add(line);
      for (let i = 0; i < f.n; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: packetTex, color: f.color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
        s.scale.setScalar(9);
        scene.add(s);
        packets.push({ s, f, o: i / f.n });
      }
    });
    // S3 beacon at the end of the private road
    const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: packetTex, color: "#86efac", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
    beacon.position.set(-380, 30, -150);
    beacon.scale.setScalar(30);
    scene.add(beacon);

    /* ---------------- post-processing ---------------- */
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(mount.clientWidth, mount.clientHeight), P.bloom, 0.55, night ? 0.55 : 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    const onResize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      renderer.setSize(w, h);
      composer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(mount);
    let visible = true;
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(mount);

    // pointer parallax
    const pointer = { x: 0, y: 0, sx: 0, sy: 0 };
    const onMove = (e: PointerEvent) => {
      const r = mount.getBoundingClientRect();
      pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      pointer.y = ((e.clientY - r.top) / r.height) * 2 - 1;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    /* ---------------- animation ---------------- */
    const t0 = performance.now();
    let last = t0;
    const proj = new THREE.Vector3();
    const labelPoints = Object.fromEntries(LABELS.map((l) => [l.id, new THREE.Vector3(...l.at)]));
    const camBase = new THREE.Vector3();
    const camAttack = new THREE.Vector3(470, 70, 330);
    const tgtBase = new THREE.Vector3(-30, 20, -40);
    const tgtAttack = new THREE.Vector3(225, 8, 90);
    const camPos = new THREE.Vector3();
    const tgt = new THREE.Vector3();
    let lensW = 0;
    let atkW = 0;
    let seenAttack = attackRef.current;
    const atk = { phase: "idle" as "idle" | "run" | "hit" | "retreat", t: 0, fired: false };
    const START = new THREE.Vector3(-90, 0, 420);
    const IMPACT = new THREE.Vector3(262, 0, 9);
    const ease = (v: number) => 0.5 - Math.cos(Math.PI * Math.min(1, Math.max(0, v))) / 2;

    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!visible) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const t = reduce ? 8 : (now - t0) / 1000;

      // new attack requested?
      if (attackRef.current !== seenAttack) {
        seenAttack = attackRef.current;
        atk.phase = "run";
        atk.t = 0;
        atk.fired = false;
        boat.visible = true;
      }

      // eased blends
      lensW += ((lensRef.current ? 1 : 0) - lensW) * Math.min(1, dt * 3);
      atkW += ((atk.phase === "idle" ? 0 : 1) - atkW) * Math.min(1, dt * 1.6);

      // camera
      pointer.sx += (pointer.x - pointer.sx) * Math.min(1, dt * 2.5);
      pointer.sy += (pointer.y - pointer.sy) * Math.min(1, dt * 2.5);
      camBase.set(-160 + Math.sin(t * 0.04) * 40 + pointer.sx * 30, 58 + Math.sin(t * 0.07) * 4 - pointer.sy * 12, 320 + Math.cos(t * 0.04) * 15);
      camPos.copy(camBase).lerp(camAttack, ease(atkW));
      tgt.copy(tgtBase).lerp(tgtAttack, ease(atkW));
      tgt.x += pointer.sx * 10;
      camera.position.copy(camPos);
      camera.lookAt(tgt);

      water.uniforms.time.value = t;
      water.uniforms.lens.value = lensW;
      ship.position.y = Math.sin(t * 0.5) * 0.25;
      ship.rotation.x = Math.sin(t * 0.4) * 0.003;

      cranes.forEach((c) => {
        const k = ((t + c.phase * 6) % 24) / 24;
        const e = (v: number) => 0.5 - Math.cos(Math.PI * Math.min(1, Math.max(0, v))) / 2;
        const out = k < 0.5 ? e(k / 0.25) : 1 - e((k - 0.5) / 0.25);
        c.trolley.position.z = -20 + out * 62;
        const down = k > 0.25 && k < 0.5 ? Math.sin(((k - 0.25) / 0.25) * Math.PI) : k > 0.75 ? Math.sin(((k - 0.75) / 0.25) * Math.PI) : 0;
        c.hoist.position.y = 26 - down * 14;
        c.tip.visible = Math.floor(t * 1.2 + c.phase) % 2 === 0;
      });

      // vessels under way
      movers.forEach((m) => {
        const span = 2600;
        let x = m.x0 + m.speed * t;
        x = ((((x + span / 2) % span) + span) % span) - span / 2;
        m.g.position.x = x;
        m.g.position.y = Math.sin(t * 0.6 + m.z) * 0.3;
      });
      // tug circles off the bow
      const ta = t * 0.08;
      tug.position.set(230 + Math.cos(ta) * 55, Math.sin(t * 1.3) * 0.25, 95 + Math.sin(ta) * 35);
      tug.rotation.y = -ta - Math.PI / 2;
      tug.rotation.z = Math.sin(t * 1.1) * 0.03;

      // smuggler run
      let shieldStrength = lensW * 0.55;
      if (atk.phase !== "idle") {
        atk.t += dt;
        if (atk.phase === "run") {
          const k = Math.min(1, atk.t / 4.2);
          const p = new THREE.Vector3().copy(START).lerp(IMPACT, 1 - Math.pow(1 - k, 1.6));
          p.z += Math.sin(k * 9) * 10 * (1 - k); // weaving
          boat.position.copy(p);
          boat.position.y = Math.sin(t * 9) * 0.25 + 0.4;
          boat.lookAt(new THREE.Vector3(IMPACT.x, boat.position.y, IMPACT.z));
          boat.rotateY(-Math.PI / 2);
          boatWake.visible = true;
          if (k >= 1) {
            atk.phase = "hit";
            atk.t = 0;
            shieldField.uniforms.hit.value.set(0.5, 0.18);
            shieldField.uniforms.hitAge.value = 0;
          }
        } else if (atk.phase === "hit") {
          if (!atk.fired) {
            atk.fired = true;
            cbRef.current.onSeized?.();
          }
          boat.position.z = IMPACT.z + ease(atk.t / 1.6) * 30;
          boat.position.x = IMPACT.x - ease(atk.t / 1.6) * 12;
          boat.rotation.y += dt * 1.6 * Math.max(0, 1 - atk.t / 1.6);
          boatWake.visible = false;
          if (atk.t > 3.4) {
            atk.phase = "retreat";
            atk.t = 0;
          }
        } else if (atk.phase === "retreat") {
          boat.position.y -= dt * 0.6;
          (boatLight.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - atk.t);
          if (atk.t > 1.6) {
            atk.phase = "idle";
            boat.visible = false;
            (boatLight.material as THREE.SpriteMaterial).opacity = 1;
            cbRef.current.onAttackEnd?.();
          }
        }
        shieldStrength = Math.max(shieldStrength, atk.phase === "run" ? Math.min(1, atk.t / 1.5) * 0.7 : atk.phase === "hit" ? 1 : 0.6 - atk.t * 0.4);
        boatLight.visible = Math.floor(t * 4) % 2 === 0;
      }
      shieldField.uniforms.hitAge.value += dt;
      shieldField.uniforms.strength.value = shieldStrength;
      [pubField, privField, shieldField].forEach((f) => (f.uniforms.time.value = t));
      pubField.uniforms.strength.value = lensW * 0.95;
      privField.uniforms.strength.value = lensW * 1.0;
      (pubEdges.material as THREE.LineBasicMaterial).opacity = lensW;
      (privEdges.material as THREE.LineBasicMaterial).opacity = lensW;

      // searchlight locks on during the run
      const searchOn = (atk.phase === "run" && boat.position.distanceTo(searchOrigin) < 380) || atk.phase === "hit" ? 1 : 0;
      spot.intensity += (searchOn * (night ? 9e5 : 3e5) - spot.intensity) * Math.min(1, dt * 4);
      spot.target.position.copy(boat.position);
      beam.lookAt(boat.position);
      beam.scale.set(1, 1, searchOrigin.distanceTo(boat.position));
      (beam.material as THREE.MeshBasicMaterial).opacity += ((searchOn ? (night ? 0.12 : 0.05) : 0) - (beam.material as THREE.MeshBasicMaterial).opacity) * Math.min(1, dt * 4);

      // packets
      const showPackets = lensW > 0.02;
      packets.forEach((p) => {
        p.s.visible = showPackets;
        if (!showPackets) return;
        const u = (p.o + t * p.f.speed) % 1;
        p.s.position.copy(p.f.curve.getPointAt(u));
        (p.s.material as THREE.SpriteMaterial).opacity = lensW * Math.sin(u * Math.PI);
      });
      trails.forEach((l) => ((l.material as THREE.LineBasicMaterial).opacity = lensW * 0.35));
      (beacon.material as THREE.SpriteMaterial).opacity = lensW * (0.6 + Math.sin(t * 3) * 0.3);

      renderer.toneMappingExposure = P.exposure * (1 - 0.35 * lensW);
      bloom.strength = P.bloom + lensW * 0.5;

      composer.render();

      // labels
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      for (const l of LABELS) {
        const el = labelRefs.current[l.id];
        if (!el) continue;
        proj.copy(labelPoints[l.id]).project(camera);
        const want = l.lensOnly ? (l.id === "shield" ? Math.max(lensW, atkW) : lensW) : 1;
        const on = proj.z < 1 && proj.x > 0.02 && proj.x < 0.95 && Math.abs(proj.y) < 0.85;
        el.style.opacity = String(on ? want : 0);
        el.style.transform = `translate(${((proj.x + 1) / 2) * w}px, ${((1 - proj.y) / 2) * h}px)`;
      }
    };
    frame();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      ro.disconnect();
      io.disconnect();
      composer.dispose();
      renderer.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((x) => x.dispose());
      });
      renderer.domElement.remove();
    };
  }, [night]);

  const dot: Record<Tone, string> = { public: "bg-cyan-400", private: "bg-amber-400", sea: "bg-sky-400", alert: "bg-red-500" };
  return (
    <div ref={mountRef} className={`overflow-hidden ${className || "relative"}`}>
      {LABELS.map((l) => (
        <div
          key={l.id}
          ref={(el) => {
            labelRefs.current[l.id] = el;
          }}
          className="pointer-events-none absolute left-0 top-0 hidden opacity-0 md:block"
        >
          <div className="relative -translate-x-1/2 -translate-y-full pb-3">
            <div className="whitespace-nowrap rounded-md border border-white/15 bg-black/60 px-2.5 py-1.5 text-white shadow-lg backdrop-blur-md">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide">
                <span className={`h-1.5 w-1.5 rounded-full ${dot[l.tone]}`} />
                {l.title}
              </p>
              <p className="font-mono text-[10px] text-white/60">{l.sub}</p>
            </div>
            <div className="absolute bottom-0 left-1/2 h-3 w-px bg-white/50" />
          </div>
        </div>
      ))}
    </div>
  );
}
