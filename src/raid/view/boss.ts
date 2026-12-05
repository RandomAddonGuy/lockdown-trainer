// The boss: a giant translucent keeper built from simple shapes, drawn with a fresnel "spectral"
// shader (bright light-blue rims, see-through body, energy bands rising through it).
// Original design built from primitives; it raises its arms and glows while casting Lockdown.

import * as THREE from 'three';

const vertexShader = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying float vH;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vH = (modelMatrix * vec4(position, 1.0)).y;
  gl_Position = projectionMatrix * mv;
}`;

const fragmentShader = /* glsl */ `
uniform vec3 uBody;
uniform vec3 uRim;
uniform float uGlow;
uniform float uTime;
varying vec3 vN;
varying vec3 vV;
varying float vH;
void main() {
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  float bands = smoothstep(0.75, 1.0, sin(vH * 0.9 - uTime * 2.2) * 0.5 + 0.5);
  // faint body, bright rims: overlapping parts must not add up to an opaque white wall
  vec3 col = uBody * (0.13 + 0.14 * bands) + uRim * f * 1.1;
  gl_FragColor = vec4(col * uGlow, 1.0);
  #include <colorspace_fragment>
}`;

type Part = [geo: THREE.BufferGeometry, x: number, y: number, z: number, rx?: number, ry?: number, rz?: number, sx?: number, sy?: number, sz?: number];

const TORSO_Y = 12.4;

export class Boss {
  readonly group = new THREE.Group();
  private readonly material: THREE.ShaderMaterial;
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly eyes: THREE.MeshBasicMaterial;
  private readonly white = new THREE.Color(0xffffff);
  private flash = 0;

  constructor(scene: THREE.Scene) {
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader,
      uniforms: {
        uBody: { value: new THREE.Color(0x3d8fe8) }, uRim: { value: new THREE.Color(0x9ad6ff) },
        uGlow: { value: 1 }, uTime: { value: 0 },
      },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
    });
    // Two passes: depth only, then colour on the nearest surface. Without the depth pass every
    // inner layer (hips over thighs over knees…) adds up to bright white blobs. Both run after the
    // other see-through things (beams, rings), so those stay visible through the boss.
    const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
    const add = (parent: THREE.Object3D, parts: Part[]) => {
      for (const [geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1] of parts) {
        for (const [mat, order] of [[depthOnly, 20], [this.material, 21]] as const) {
          const m = new THREE.Mesh(geo, mat);
          m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
          m.renderOrder = order;
          parent.add(m);
        }
      }
    };
    const cap = (r: number, len: number) => new THREE.CapsuleGeometry(r, len, 6, 12);
    const sph = (r: number) => new THREE.SphereGeometry(r, 16, 12);
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d, 2, 2, 2);
    const lathe = (pts: [number, number][], seg = 14) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
    // legs, hips and belt (the model faces +z, towards where you start)
    add(this.group, [
      [box(3.0, 1.6, 4.2), -2.5, 0.8, 0.7], [box(3.0, 1.6, 4.2), 2.5, 0.8, 0.7],
      [cap(1.35, 4.0), -2.45, 4.1, 0], [cap(1.35, 4.0), 2.45, 4.1, 0],
      [cap(1.8, 3.6), -2.3, 8.3, 0, 0, 0, 0.04], [cap(1.8, 3.6), 2.3, 8.3, 0, 0, 0, -0.04],
      [lathe([[0, 0], [3.5, 0], [4.0, 1.4], [3.7, 2.6], [0, 2.6]]), 0, 10.2, 0, 0, 0, 0, 1, 1, 0.72],
      [new THREE.TorusGeometry(3.85, 0.42, 8, 28), 0, 12.1, 0, Math.PI / 2, 0, 0, 1, 0.72, 1],
      [box(1.8, 1.6, 0.7), 0, 12.1, 2.8],
    ]);
    // torso, head and beard (breathe together)
    this.torso.position.y = TORSO_Y;
    add(this.torso, [
      [lathe([[0, 0], [3.5, 0], [3.8, 1.5], [4.5, 4.0], [4.8, 5.8], [4.2, 7.2], [2.2, 8.0], [0, 8.1]]), 0, 0, 0, 0, 0, 0, 1, 1, 0.7],
      [box(5.4, 3.0, 1.0), 0, 5.0, 2.95, -0.12],
      [new THREE.CylinderGeometry(1.4, 1.7, 1.4, 12), 0, 8.4, 0.3],
      [sph(2.0), 0, 10.1, 0.4, 0, 0, 0, 1, 1.12, 1],
      [new THREE.CylinderGeometry(2.15, 2.25, 1.3, 14), 0, 11.1, 0.3],
      [box(0.7, 1.9, 3.8), 0, 12.0, 0.2],
      [new THREE.ConeGeometry(2.3, 5.4, 12), 0, 7.2, 2.0, Math.PI + 0.18, 0, 0],
    ]);
    // shoulders and arms hang from pivots so they can rise during the cast
    for (const [arm, s] of [[this.armL, -1], [this.armR, 1]] as const) {
      arm.position.set(4.9 * s, 6.8, 0);
      add(arm, [
        [sph(2.6), 0.4 * s, 0.7, 0, 0, 0, 0, 1.2, 0.85, 1.1],
        [cap(1.45, 3.6), 0.8 * s, -2.7, 0, 0, 0, 0.1 * s],
        [cap(1.65, 3.4), 1.15 * s, -6.9, 0.6, -0.15, 0, 0.04 * s],
        [sph(1.75), 1.25 * s, -9.9, 1.05, 0, 0, 0, 1, 0.9, 1.1],
      ]);
      this.torso.add(arm);
    }
    this.eyes = new THREE.MeshBasicMaterial({ color: 0xe8fbff });
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), this.eyes);
      eye.position.set(0.72 * s, 10.3, 2.2);
      this.torso.add(eye);
    }
    this.group.add(this.torso);
    // a soft dark pool under the boss
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(9, 48), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, opacity: 0.55, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.02;
    shadow.renderOrder = 1;
    this.group.add(shadow);
    scene.add(this.group);
  }

  /**
   * `cast` is the Lockdown cast progress (0..1) or null; `pitch` is the camera's. Seen from high
   * above, the boss fades so it doesn't hide the network below it. `at` is where it stands and
   * faces (it walks after its tank).
   */
  update(time: number, dt: number, cast: number | null, pitch: number, at: { pos: { x: number; y: number }; facing: number; moving: boolean }): void {
    // the model faces +z, i.e. the simulation's −y: turn it to the boss's facing
    this.group.position.set(at.pos.x, at.moving ? Math.abs(Math.sin(time * 3.2)) * 0.18 : 0, -at.pos.y);
    this.group.rotation.y = at.facing + Math.PI;
    this.flash = Math.max(0, this.flash - dt * 2.5);
    const c = cast ?? 0;
    const raise = c > 0 ? Math.min(1, c * 1.6) : 0;
    this.armL.rotation.z = -(0.05 + 0.75 * raise) + Math.sin(time * 0.9) * 0.025;
    this.armR.rotation.z = (0.05 + 0.75 * raise) - Math.sin(time * 0.9 + 1) * 0.025;
    this.armL.rotation.x = this.armR.rotation.x = -0.35 * raise;
    this.torso.scale.y = 1 + Math.sin(time * 1.1) * 0.012;
    this.torso.position.y = TORSO_Y + Math.sin(time * 1.1) * 0.08;
    const u = this.material.uniforms;
    u.uTime.value = time;
    const t = Math.max(0, Math.min(1, (pitch - 0.6) / 0.55));
    const seeThrough = 1 - 0.6 * t * t * (3 - 2 * t);
    u.uGlow.value = (0.85 + 0.65 * raise + 1.2 * this.flash) * seeThrough;
    this.eyes.color.setScalar(0.85 + 0.15 * Math.sin(time * 3)).lerp(this.white, raise);
  }

  detonate(): void { this.flash = 1; }
}

/** radial dark-to-clear gradient for blob shadows */
export function blobTexture(): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}
