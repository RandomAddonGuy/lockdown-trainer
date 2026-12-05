// Titan beams: camera-facing quads drawn in one instanced call. The fragment shader draws a
// white-hot core, a coloured glow that flows along the beam, and soft round ends.
// Clear beams are cyan/blue, crossing beams pink/red (as in the game).

import * as THREE from 'three';

export const BEAM_HEIGHT = 1.3;
const MAX_BEAMS = 128;
/** half-width of each quad in yards: the outer glow fades out inside it */
const HALF = 0.95;

export const BEAM_COLORS = {
  clearCore: 0xeafcff, clearGlow: 0x3aa6ff,
  redCore: 0xffdfe6, redGlow: 0xff3463,
};

const vertexShader = /* glsl */ `
attribute vec2 corner;   // x: 0..1 along the quad, y: -1..1 across
attribute vec3 iStart;
attribute vec3 iEnd;
attribute vec3 iState;   // x: redness 0..1, y: random seed, z: opacity
uniform float uHalf;
varying vec2 vLocal;     // yards: along from the start, across from the axis
varying float vLen;
varying vec3 vState;
void main() {
  vec3 dir = iEnd - iStart;
  float len = max(length(dir), 1e-3);
  vec3 d = dir / len;
  float along = mix(-uHalf, len + uHalf, corner.x);
  vec3 p = iStart + d * along;
  vec3 side = cross(d, normalize(cameraPosition - p));
  float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(0.0, 1.0, 0.0);
  p += side * uHalf * corner.y;
  vLocal = vec2(along, uHalf * corner.y);
  vLen = len;
  vState = iState;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform float uTime;
uniform float uHalf;
uniform vec3 uClearCore;
uniform vec3 uClearGlow;
uniform vec3 uRedCore;
uniform vec3 uRedGlow;
varying vec2 vLocal;
varying float vLen;
varying vec3 vState;
float hash(float n) { return fract(sin(n) * 43758.5453123); }
float noise(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f)); }
void main() {
  float dx = max(0.0, max(-vLocal.x, vLocal.x - vLen));
  float d = length(vec2(dx, vLocal.y));          // distance to the beam's axis segment
  float red = vState.x;
  float seed = vState.y * 61.0;
  float s = vLocal.x - uTime * mix(7.0, 11.0, red);
  float flow = 0.55 * noise(s * 0.8 + seed) + 0.45 * noise(s * 2.6 - seed);
  float flicker = 0.85 + 0.15 * noise(uTime * 13.0 + seed);
  float core = exp(-d * d / 0.0085);
  float inner = exp(-d * d / 0.075) * (0.4 + 0.8 * flow) * flicker;
  float outer = exp(-d / 0.3) * 0.5 * (1.0 - smoothstep(uHalf * 0.55, uHalf, d));
  vec3 coreC = mix(uClearCore, uRedCore, red);
  vec3 glowC = mix(uClearGlow, uRedGlow, red);
  vec3 col = coreC * core * 1.5 + glowC * (inner * 1.15 + outer);
  float cover = clamp(core * 0.9 + inner * 0.55 + outer * 0.4, 0.0, 1.0);
  gl_FragColor = vec4(col, cover) * vState.z;     // premultiplied: rgb adds light, alpha hides the floor
  #include <colorspace_fragment>
}`;

export interface BeamDraw {
  ax: number; ay: number; bx: number; by: number;
  /** 0 = clear, 1 = crossing (in between while fading) */
  red: number;
  seed: number;
  alpha: number;
}

export class Beams {
  readonly mesh: THREE.Mesh;
  private readonly start: THREE.InstancedBufferAttribute;
  private readonly end: THREE.InstancedBufferAttribute;
  private readonly state: THREE.InstancedBufferAttribute;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    g.setAttribute('corner', new THREE.Float32BufferAttribute([0, -1, 1, -1, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.start = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BEAMS * 3), 3);
    this.end = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BEAMS * 3), 3);
    this.state = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BEAMS * 3), 3);
    for (const a of [this.start, this.end, this.state]) a.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iStart', this.start);
    g.setAttribute('iEnd', this.end);
    g.setAttribute('iState', this.state);
    g.instanceCount = 0;
    this.geometry = g;
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader,
      uniforms: {
        uTime: { value: 0 }, uHalf: { value: HALF },
        uClearCore: { value: new THREE.Color(BEAM_COLORS.clearCore) }, uClearGlow: { value: new THREE.Color(BEAM_COLORS.clearGlow) },
        uRedCore: { value: new THREE.Color(BEAM_COLORS.redCore) }, uRedGlow: { value: new THREE.Color(BEAM_COLORS.redGlow) },
      },
      // the quads' winding depends on the beam's direction, so draw both faces
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    scene.add(this.mesh);
  }

  set(beams: readonly BeamDraw[], time: number): void {
    const n = Math.min(beams.length, MAX_BEAMS);
    const s = this.start.array as Float32Array, e = this.end.array as Float32Array, st = this.state.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const b = beams[i];
      s[i * 3] = b.ax; s[i * 3 + 1] = BEAM_HEIGHT; s[i * 3 + 2] = -b.ay;
      e[i * 3] = b.bx; e[i * 3 + 1] = BEAM_HEIGHT; e[i * 3 + 2] = -b.by;
      st[i * 3] = b.red; st[i * 3 + 1] = b.seed; st[i * 3 + 2] = b.alpha;
    }
    for (const a of [this.start, this.end, this.state]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * 3);
      a.needsUpdate = true;
    }
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    this.material.uniforms.uTime.value = time;
  }
}

/** A soft four-pointed star for the bright spots where beams meet a player. */
export function flareTexture(): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const R = S / 2;
  const glow = g.createRadialGradient(R, R, 0, R, R, R);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.12, 'rgba(220,248,255,0.9)');
  glow.addColorStop(0.35, 'rgba(120,200,255,0.35)');
  glow.addColorStop(1, 'rgba(60,140,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'lighter';
  for (const [w, len, alpha] of [[3, 0.98, 0.9], [7, 0.6, 0.35]] as const) {
    for (const rot of [0, Math.PI / 2]) {
      const ray = g.createLinearGradient(R - R * len, R, R + R * len, R);
      ray.addColorStop(0, 'rgba(160,220,255,0)');
      ray.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
      ray.addColorStop(1, 'rgba(160,220,255,0)');
      g.save();
      g.translate(R, R); g.rotate(rot + Math.PI / 4 * (w > 4 ? 1 : 0)); g.translate(-R, -R);
      g.fillStyle = ray;
      g.fillRect(R - R * len, R - w / 2, 2 * R * len, w);
      g.restore();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
