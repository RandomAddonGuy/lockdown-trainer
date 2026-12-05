// Raiders: small humanoids in class colours that face where they walk and swing their legs,
// with a blob shadow, the purple swirl of the Lockdown Network under linked players, your green
// ring, and the 8 yd Lockdown mark with its countdown.

import * as THREE from 'three';
import { DETONATION_RADIUS, MARK_SECONDS, type Raider, type SimState } from '../sim';
import { blobTexture } from './boss';
import { angleOf, wrapAngle } from './controls';

const SKIN = [0xe0b48c, 0xc58c63, 0x8d5a3c, 0xf1cfae, 0x9fb7c9, 0x7fa36a];
// rebuild a raider's mesh when a person takes the slot (colour) or "you" moves (the green ring)
const meshKey = (sim: SimState) => sim.raiders.map((r) => `${r.id}:${r.color}:${r.you ? 1 : 0}`).join(',');

/** A ring of swirling energy under a linked player. */
function swirlTexture(inner: string, outer: string): THREE.CanvasTexture {
  const S = 256, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const R = S / 2;
  const disc = g.createRadialGradient(R, R, R * 0.2, R, R, R);
  disc.addColorStop(0, 'rgba(0,0,0,0)');
  disc.addColorStop(0.55, inner.replace('A', '0.25'));
  disc.addColorStop(0.82, outer.replace('A', '0.95'));
  disc.addColorStop(0.9, outer.replace('A', '0.6'));
  disc.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = disc;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  for (let k = 0; k < 7; k++) {
    const t0 = (k / 7) * Math.PI * 2;
    g.strokeStyle = outer.replace('A', '0.75');
    g.lineWidth = 5;
    g.beginPath();
    for (let s = 0; s <= 20; s++) {
      const u = s / 20, t = t0 + u * 1.6, r = R * (0.5 + 0.38 * u);
      const x = R + Math.cos(t) * r, y = R + Math.sin(t) * r;
      if (s) g.lineTo(x, y); else g.moveTo(x, y);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const markVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// The mark's 8 yd circle: a bright edge, a faint fill, and a sweep showing the time left.
const markFragment = /* glsl */ `
uniform float uLeft;    // 1 → 0 over the mark's 6 s
uniform float uTime;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float a = atan(p.x, p.y) / 6.2831853 + 0.5;          // 0..1 clockwise from the top
  float edge = smoothstep(0.93, 0.975, r) * (1.0 - smoothstep(0.985, 1.0, r));
  float sweep = step(a, uLeft) * smoothstep(0.86, 0.93, r) * (1.0 - smoothstep(0.93, 0.95, r));
  float runes = step(0.5, fract(a * 48.0)) * smoothstep(0.78, 0.8, r) * (1.0 - smoothstep(0.83, 0.85, r));
  float pulse = 0.5 + 0.5 * sin(uTime * 6.0);
  float fill = 0.035 + 0.025 * pulse + 0.08 * (1.0 - uLeft) * smoothstep(0.3, 1.0, r);
  float i = edge * 0.9 + sweep * 0.7 + runes * 0.3 + fill;
  gl_FragColor = vec4(uColor * i, min(1.0, i * 1.4));
  #include <colorspace_fragment>
}`;

interface RaiderMesh {
  root: THREE.Group;
  legs: [THREE.Group, THREE.Group];
  arms: [THREE.Group, THREE.Group];
  linkRing: THREE.Mesh;
  /** little stars circling the head while stunned */
  stars: THREE.Group;
  mark: THREE.Mesh;
  markUniforms: { uLeft: { value: number }; uTime: { value: number } };
  facing: number;
  stride: number;
  moving: number;
  last: { x: number; y: number };
}

export class RaiderLayer {
  private meshes = new Map<number, RaiderMesh>();
  private builtFor = '';
  private readonly geo = {
    leg: new THREE.CapsuleGeometry(0.13, 0.62, 4, 10).translate(0, -0.44, 0),
    arm: new THREE.CapsuleGeometry(0.085, 0.5, 4, 8).translate(0, -0.33, 0),
    torso: new THREE.CapsuleGeometry(0.27, 0.42, 4, 12).scale(1.25, 1, 0.8),
    head: new THREE.SphereGeometry(0.19, 16, 12),
    pauldron: new THREE.SphereGeometry(0.16, 12, 8).scale(1, 0.75, 1),
    cape: new THREE.BoxGeometry(0.52, 0.85, 0.05),
    shadow: new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2),
    ring: new THREE.PlaneGeometry(3.6, 3.6).rotateX(-Math.PI / 2),
    you: new THREE.RingGeometry(0.72, 0.9, 48).rotateX(-Math.PI / 2),
    mark: new THREE.PlaneGeometry(DETONATION_RADIUS * 2, DETONATION_RADIUS * 2).rotateX(-Math.PI / 2),
    star: new THREE.OctahedronGeometry(0.09),
  };
  private readonly starMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
  private readonly mats = new Map<string, THREE.MeshStandardMaterial>();
  private readonly shadowMat = new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, opacity: 0.5, depthWrite: false });
  // normal blending: additive purple would turn white-pink on the golden floor
  private readonly linkMat = new THREE.MeshBasicMaterial({ map: swirlTexture('rgba(70, 10, 150, A)', 'rgba(150, 60, 255, A)'), transparent: true, depthWrite: false });
  private readonly youMat = new THREE.MeshBasicMaterial({ color: 0x5cff9d, transparent: true, opacity: 0.85, depthWrite: false });

  constructor(private readonly scene: THREE.Scene) {}

  private material(color: number, shade: number): THREE.MeshStandardMaterial {
    const key = `${color}:${shade}`;
    let m = this.mats.get(key);
    if (!m) {
      const c = new THREE.Color(color).multiplyScalar(shade);
      m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.15, envMapIntensity: 0.6 });
      this.mats.set(key, m);
    }
    return m;
  }

  private build(sim: SimState): void {
    for (const m of this.meshes.values()) {
      this.scene.remove(m.root);
      (m.mark.material as THREE.Material).dispose();
    }
    this.meshes.clear();
    for (const r of sim.raiders) this.meshes.set(r.id, this.makeRaider(r));
    this.builtFor = meshKey(sim);
  }

  private makeRaider(r: Raider): RaiderMesh {
    const g = this.geo;
    const cls = new THREE.Color(r.color).getHex();
    const body = this.material(cls, 1), dark = this.material(cls, 0.42), cape = this.material(cls, 0.62);
    const skin = this.material(SKIN[r.id % SKIN.length], 1);
    const root = new THREE.Group();
    const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = root) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const legs = [-1, 1].map((s) => {
      const hip = new THREE.Group();
      hip.position.set(0.13 * s, 0.9, 0);
      mesh(g.leg, dark, 0, 0, 0, hip);
      root.add(hip);
      return hip;
    }) as [THREE.Group, THREE.Group];
    mesh(g.torso, body, 0, 1.24, 0);
    mesh(g.cape, cape, 0, 1.08, 0.24).rotation.x = 0.12;
    mesh(g.head, skin, 0, 1.74, 0);
    for (const s of [-1, 1]) mesh(g.pauldron, body, 0.35 * s, 1.47, 0);
    const arms = [-1, 1].map((s) => {
      const sh = new THREE.Group();
      sh.position.set(0.38 * s, 1.42, 0);
      sh.rotation.z = 0.12 * s;
      mesh(g.arm, dark, 0, 0, 0, sh);
      root.add(sh);
      return sh;
    }) as [THREE.Group, THREE.Group];
    const shadow = mesh(g.shadow, this.shadowMat, 0, 0.03, 0);
    shadow.renderOrder = 1;
    const linkRing = mesh(g.ring, this.linkMat, 0, 0.05, 0);
    linkRing.renderOrder = 3;
    if (r.you) mesh(g.you, this.youMat, 0, 0.04, 0).renderOrder = 3;
    const markUniforms = { uLeft: { value: 1 }, uTime: { value: 0 }, uColor: { value: new THREE.Color(0x9a62ff) } };
    const mark = mesh(g.mark, new THREE.ShaderMaterial({
      vertexShader: markVertex, fragmentShader: markFragment, uniforms: markUniforms,
      transparent: true, depthWrite: false, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }), 0, 0.035, 0);
    mark.renderOrder = 2;
    const stars = new THREE.Group();
    stars.position.y = 2.15;
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      mesh(g.star, this.starMat, Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32, stars);
    }
    stars.visible = false;
    root.add(stars);
    this.scene.add(root);
    const facing = angleOf({ x: -r.pos.x, y: -r.pos.y });
    return { root, legs, arms, linkRing, stars, mark, markUniforms, facing, stride: 0, moving: 0, last: { ...r.pos } };
  }

  /** `youFacing` overrides your facing (the controls own it); everyone else faces where they walk. */
  update(sim: SimState, time: number, dt: number, youFacing: number | null): void {
    if (meshKey(sim) !== this.builtFor) this.build(sim);
    for (const r of sim.raiders) {
      const m = this.meshes.get(r.id)!;
      const dx = r.pos.x - m.last.x, dy = r.pos.y - m.last.y;
      const dist = Math.hypot(dx, dy);
      m.last.x = r.pos.x; m.last.y = r.pos.y;
      const teleported = dist > 3; // restarts
      const speed = dt > 0 && !teleported ? dist / dt : 0;
      m.moving += ((speed > 0.4 ? 1 : 0) - m.moving) * (1 - Math.exp(-dt * 10));
      if (!teleported) m.stride += dist * 1.7;
      let want = m.facing;
      if (r.you && youFacing !== null) want = youFacing;
      else if (r.knock) want = m.facing; // flying backwards: keep facing
      else if (speed > 0.4) want = angleOf({ x: dx, y: dy });
      else if (!r.target && !r.linked && sim.phase !== 'network') want = angleOf({ x: sim.boss.pos.x - r.pos.x, y: sim.boss.pos.y - r.pos.y }); // face the boss
      m.facing = r.you && youFacing !== null ? want : m.facing + wrapAngle(want - m.facing) * (1 - Math.exp(-dt * 10));
      m.root.position.set(r.pos.x, 0, -r.pos.y);
      m.root.rotation.y = m.facing;
      const swing = Math.sin(m.stride) * 0.55 * m.moving;
      m.legs[0].rotation.x = swing; m.legs[1].rotation.x = -swing;
      m.arms[0].rotation.x = -swing * 0.7; m.arms[1].rotation.x = swing * 0.7;
      m.stars.visible = r.stunLeft > 0;
      if (r.stunLeft > 0) m.stars.rotation.y = time * 5;
      m.linkRing.visible = r.linked;
      if (r.linked) m.linkRing.rotation.y = time * 1.6 + r.id;
      m.mark.visible = r.markLeft > 0;
      if (r.markLeft > 0) {
        m.markUniforms.uLeft.value = r.markLeft / MARK_SECONDS;
        m.markUniforms.uTime.value = time;
      }
    }
  }
}
