// The arena: a golden titan floor with concentric bands, star-field inlays with constellations,
// a raised rim, and a starry void beyond. Everything is procedural (no assets).

import * as THREE from 'three';
import { makeRng } from '../../rng';
import { ARENA_RADIUS } from '../sim';

const TEX = 2048;

/** The floor pattern is drawn for a 45 yd platform and scaled to the real one (ARENA_RADIUS). */
const DESIGN_RADIUS = 45;
/** radius in design yards → pixels on the floor canvas */
const px = (r: number) => (r / DESIGN_RADIUS) * (TEX / 2);

interface FloorCanvases { albedo: HTMLCanvasElement; emissive: HTMLCanvasElement }

function drawFloor(): FloorCanvases {
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = TEX;
    return c;
  };
  const albedo = make(), emissive = make();
  const a = albedo.getContext('2d')!, e = emissive.getContext('2d')!;
  const C = TEX / 2;
  const rng = makeRng('arena-floor');
  const ring = (g: CanvasRenderingContext2D, r0: number, r1: number) => {
    g.beginPath();
    g.arc(C, C, px(r1), 0, Math.PI * 2);
    if (r0 > 0) g.arc(C, C, px(r0), 0, Math.PI * 2, true);
  };
  const circle = (g: CanvasRenderingContext2D, r: number, width: number, style: string) => {
    g.strokeStyle = style; g.lineWidth = width;
    g.beginPath(); g.arc(C, C, px(r), 0, Math.PI * 2); g.stroke();
  };
  const radials = (g: CanvasRenderingContext2D, r0: number, r1: number, count: number, width: number, style: string, phase = 0) => {
    g.strokeStyle = style; g.lineWidth = width;
    for (let k = 0; k < count; k++) {
      const t = phase + (k / count) * Math.PI * 2, cs = Math.cos(t), sn = Math.sin(t);
      g.beginPath(); g.moveTo(C + cs * px(r0), C + sn * px(r0)); g.lineTo(C + cs * px(r1), C + sn * px(r1)); g.stroke();
    }
  };
  e.fillStyle = '#000';
  e.fillRect(0, 0, TEX, TEX);

  // golden floor
  const base = a.createRadialGradient(C, C, 0, C, C, C);
  base.addColorStop(0, '#a47c2c'); base.addColorStop(0.45, '#bc9136'); base.addColorStop(0.8, '#a67a2a'); base.addColorStop(1, '#5a4010');
  a.fillStyle = base;
  ring(a, 0, DESIGN_RADIUS); a.fill();
  // panels: alternate slightly lighter and darker wedges, with dark seams
  for (const [r0, r1, n] of [[13.5, 27, 24], [32.5, 43, 36]] as const) {
    for (let k = 0; k < n; k++) {
      const t0 = (k / n) * Math.PI * 2, t1 = ((k + 1) / n) * Math.PI * 2;
      a.fillStyle = k % 2 ? 'rgba(255, 228, 160, 0.06)' : 'rgba(40, 24, 0, 0.08)';
      a.beginPath(); a.arc(C, C, px(r1), t0, t1); a.arc(C, C, px(r0), t1, t0, true); a.closePath(); a.fill();
    }
    radials(a, r0, r1, n, 3, 'rgba(48, 30, 6, 0.55)');
    radials(a, r0, r1, n, 1.2, 'rgba(255, 226, 150, 0.25)', 0.004);
  }
  // fine engraved circles on the panels
  for (const r of [16, 20, 24, 35, 39.5]) circle(a, r, 2, 'rgba(60, 38, 8, 0.35)');
  for (const r of [16.1, 20.1, 24.1, 35.1, 39.6]) circle(a, r, 1, 'rgba(255, 230, 160, 0.18)');

  // star-field inlays: the core disc and a ring further out
  const starfield = (r0: number, r1: number, stars: number, figures: number) => {
    const g = a.createRadialGradient(C, C, px(r0), C, C, px(r1));
    g.addColorStop(0, '#0d2238'); g.addColorStop(0.5, '#0a1a2e'); g.addColorStop(1, '#081424');
    a.fillStyle = g; ring(a, r0, r1); a.fill();
    // faint nebulae
    for (let k = 0; k < (r0 === 0 ? 6 : 10); k++) {
      const t = rng() * Math.PI * 2, rr = r0 + (r1 - r0) * (0.2 + 0.6 * rng());
      const x = C + Math.cos(t) * px(rr), y = C + Math.sin(t) * px(rr), s = px(2 + rng() * 4);
      const n = a.createRadialGradient(x, y, 0, x, y, s);
      n.addColorStop(0, rng() < 0.5 ? 'rgba(60, 140, 200, 0.22)' : 'rgba(90, 80, 200, 0.18)');
      n.addColorStop(1, 'rgba(0, 0, 0, 0)');
      a.save(); ring(a, r0, r1); a.clip(); a.fillStyle = n; a.fillRect(x - s, y - s, 2 * s, 2 * s); a.restore();
    }
    const spot = () => {
      const t = rng() * Math.PI * 2, rr = Math.sqrt(r0 * r0 + rng() * (r1 * r1 - r0 * r0));
      return { x: C + Math.cos(t) * px(rr), y: C + Math.sin(t) * px(rr) };
    };
    for (let k = 0; k < stars; k++) {
      const p = spot(), big = rng() < 0.08, s = big ? 2.4 + rng() * 1.6 : 0.8 + rng() * 1.1;
      const light = `rgba(${210 + rng() * 45 | 0}, ${225 + rng() * 30 | 0}, 255, ${big ? 1 : 0.45 + rng() * 0.5})`;
      for (const g of [a, e]) { g.fillStyle = light; g.beginPath(); g.arc(p.x, p.y, s, 0, Math.PI * 2); g.fill(); }
    }
    // constellations: a few bright stars joined by thin lines
    for (let f = 0; f < figures; f++) {
      const t = (f / figures) * Math.PI * 2 + rng() * 0.4;
      const rr = r0 + (r1 - r0) * (0.25 + 0.5 * rng());
      let x = C + Math.cos(t) * px(rr), y = C + Math.sin(t) * px(rr);
      const pts = [{ x, y }];
      const count = 3 + Math.floor(rng() * 4);
      const reach = Math.min(px(3.2), px(r1 - r0) * 0.5);
      for (let k = 1; k < count; k++) {
        const dir = rng() * Math.PI * 2, len = reach * (0.45 + 0.55 * rng());
        x += Math.cos(dir) * len; y += Math.sin(dir) * len;
        const dc = Math.hypot(x - C, y - C);
        if (dc > px(r1) - 6 || dc < px(r0) + 6) { x -= Math.cos(dir) * len * 2; y -= Math.sin(dir) * len * 2; }
        pts.push({ x, y });
      }
      for (const g of [a, e]) {
        g.strokeStyle = 'rgba(230, 245, 255, 0.7)'; g.lineWidth = 1.6;
        g.beginPath(); pts.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        if (count > 4 && rng() < 0.5) g.closePath();
        g.stroke();
        for (const p of pts) {
          g.fillStyle = '#ffffff'; g.beginPath(); g.arc(p.x, p.y, 3.2, 0, Math.PI * 2); g.fill();
        }
      }
    }
  };
  starfield(0, 11, 900, 6);
  starfield(27, 30.5, 1100, 14);

  // gold bands (raised rails) around the inlays
  const band = (r0: number, r1: number, ticks: number) => {
    const g = a.createRadialGradient(C, C, px(r0), C, C, px(r1));
    g.addColorStop(0, '#6b4a14'); g.addColorStop(0.18, '#e8c066'); g.addColorStop(0.5, '#f6dc8e'); g.addColorStop(0.82, '#c8962f'); g.addColorStop(1, '#5a3d0e');
    a.fillStyle = g; ring(a, r0, r1); a.fill();
    radials(a, r0 + (r1 - r0) * 0.3, r1 - (r1 - r0) * 0.3, ticks, 2, 'rgba(90, 60, 12, 0.6)');
    for (const r of [r0, r1]) { circle(e, r, 2, 'rgba(255, 210, 120, 0.35)'); }
  };
  band(11, 13.5, 72);
  band(26.2, 27, 0);
  band(30.5, 32.5, 96);
  band(43, DESIGN_RADIUS, 0);

  // glowing studs on the outer floor and at the core
  const stud = (r: number, n: number, size: number, phase = 0) => {
    for (let k = 0; k < n; k++) {
      const t = phase + (k / n) * Math.PI * 2, x = C + Math.cos(t) * px(r), y = C + Math.sin(t) * px(r);
      const gl = e.createRadialGradient(x, y, 0, x, y, size * 2.2);
      gl.addColorStop(0, 'rgba(255, 236, 170, 0.95)'); gl.addColorStop(0.4, 'rgba(255, 200, 90, 0.35)'); gl.addColorStop(1, 'rgba(255, 180, 60, 0)');
      e.fillStyle = gl; e.fillRect(x - size * 2.2, y - size * 2.2, size * 4.4, size * 4.4);
      a.fillStyle = '#fff1c4'; a.beginPath(); a.arc(x, y, size * 0.7, 0, Math.PI * 2); a.fill();
    }
  };
  stud(38, 48, 7, Math.PI / 48);
  stud(12.25, 24, 4);
  // dark gap beyond the rim
  a.fillStyle = '#1a1206';
  a.beginPath(); a.rect(0, 0, TEX, TEX); a.arc(C, C, C - 1, 0, Math.PI * 2, true); a.fill();
  return { albedo, emissive };
}

function canvasTexture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function starSky(): THREE.Points {
  const rng = makeRng('sky');
  const n = 2400, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    // uniform on a sphere, a bit denser near the horizon
    const z = rng() * 2 - 1, t = rng() * Math.PI * 2, r = 380;
    const s = Math.sqrt(1 - z * z);
    pos[k * 3] = Math.cos(t) * s * r; pos[k * 3 + 1] = z * r * 0.7; pos[k * 3 + 2] = Math.sin(t) * s * r;
    const b = 0.45 + rng() * 0.55, warm = rng() < 0.2;
    col[k * 3] = b * (warm ? 1 : 0.8); col[k * 3 + 1] = b * (warm ? 0.9 : 0.9); col[k * 3 + 2] = b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, transparent: true, depthWrite: false }));
}

/**
 * What metal surfaces reflect: a dark void with a warm golden horizon and a few light panels
 * (a white studio environment would wash the gold out to white).
 */
function environmentScene(): THREE.Scene {
  const s = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vDir;
      void main() {
        float y = normalize(vDir).y;
        vec3 top = vec3(0.015, 0.02, 0.05), horizon = vec3(0.55, 0.36, 0.12), below = vec3(0.12, 0.07, 0.02);
        vec3 c = y > 0.0 ? mix(horizon, top, pow(y, 0.45)) : mix(horizon, below, pow(-y, 0.6));
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
  s.add(sky);
  const panel = (color: number, power: number, x: number, y: number, z: number, w: number, h: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(0xffe2a8, 2.2, -20, 30, 14, 18, 10);   // warm key light, same side as the sun
  panel(0x8fd0ff, 1.4, 22, 18, -18, 14, 8);    // cool fill from the boss's light
  panel(0xffc870, 1.0, 0, 6, 40, 30, 4);       // low golden strip for grazing highlights
  return s;
}

export class Arena {
  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(environmentScene(), 0.02).texture;
    pmrem.dispose();
    scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x3a2608, 0.9));
    const sun = new THREE.DirectionalLight(0xfff0d0, 1.5);
    sun.position.set(-30, 60, 25);
    scene.add(sun);

    const { albedo, emissive } = drawFloor();
    const floor = new THREE.Mesh(new THREE.CircleGeometry(ARENA_RADIUS, 160), new THREE.MeshStandardMaterial({
      map: canvasTexture(albedo, true), emissiveMap: canvasTexture(emissive, true), emissive: 0xffffff, emissiveIntensity: 0.9,
      metalness: 0.6, roughness: 0.4, envMapIntensity: 1.0,
    }));
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const gold = new THREE.MeshStandardMaterial({ color: 0xd2a346, metalness: 0.9, roughness: 0.3, emissive: 0x2a1800, envMapIntensity: 1.0 });
    const bronze = new THREE.MeshStandardMaterial({ color: 0x5a4018, metalness: 0.8, roughness: 0.5, envMapIntensity: 0.6 });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(ARENA_RADIUS, 0.55, 12, 180), gold);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.15;
    // the platform's edge, so it reads as solid from low angles
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(ARENA_RADIUS + 0.4, ARENA_RADIUS - 6, 8, 120, 1, true), bronze);
    skirt.position.y = -4;
    scene.add(rim, skirt);

    scene.add(starSky());
  }
}
