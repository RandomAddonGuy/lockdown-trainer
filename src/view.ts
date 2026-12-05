// Three.js view of the board. Today: an orthographic camera looking at the board plane (z = 0),
// so it plays like a flat puzzle. Orbs are real lit meshes and input is ray–plane picking, so a
// perspective camera / 3-D board can replace the camera and plane later without a rewrite.

import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import type { Board } from './graph';
import type { Edge } from './rules';
import type { Vec3 } from './game';

export interface ViewHandlers {
  /** return false to refuse the grab (e.g. the round is already won) */
  grab(orb: number): boolean;
  drag(x: number, y: number): void;
  release(): void;
}

export interface FrameState {
  positions: readonly Vec3[];
  edges: readonly Edge[];
  red: readonly boolean[];
  dragging: number;
  won: boolean;
}

const COLORS = {
  clear: new THREE.Color('#e4eaff'),
  clearGlow: new THREE.Color('#8fa8ff'),
  red: new THREE.Color('#ff3d57'),
  redGlow: new THREE.Color('#ff1f4b'),
  orb: new THREE.Color('#150d26'),
  orbEmissive: new THREE.Color('#6a3fe0'),
  orbHot: new THREE.Color('#b190ff'),
};
const LINE_PX = 3.2;
const GLOW_PX = 11;
const PICK_MIN_PX = 26; // minimum grab radius on screen (touch friendly)

function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class LineLayer {
  readonly core: LineSegments2;
  readonly glow: LineSegments2;
  constructor(scene: THREE.Scene, color: THREE.Color, glowColor: THREE.Color, z: number) {
    const coreMat = new LineMaterial({ color: color.getHex(), linewidth: LINE_PX, transparent: true, depthWrite: false });
    const glowMat = new LineMaterial({
      color: glowColor.getHex(), linewidth: GLOW_PX, transparent: true, opacity: 0.22,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.glow = new LineSegments2(new LineSegmentsGeometry(), glowMat);
    this.core = new LineSegments2(new LineSegmentsGeometry(), coreMat);
    this.glow.position.z = z;
    this.core.position.z = z + 0.001;
    this.glow.renderOrder = 1;
    this.core.renderOrder = 2;
    scene.add(this.glow, this.core);
  }
  set(segments: number[]) {
    const visible = segments.length > 0;
    this.core.visible = this.glow.visible = visible;
    if (!visible) return;
    for (const obj of [this.core, this.glow]) {
      obj.geometry.dispose();
      const geo = new LineSegmentsGeometry();
      geo.setPositions(segments);
      obj.geometry = geo;
    }
  }
  resize(w: number, h: number) {
    (this.core.material as LineMaterial).resolution.set(w, h);
    (this.glow.material as LineMaterial).resolution.set(w, h);
  }
  setOpacity(core: number, glow: number) {
    (this.core.material as LineMaterial).opacity = core;
    (this.glow.material as LineMaterial).opacity = glow;
  }
}

export class BoardView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly orbGeo: THREE.SphereGeometry;
  private readonly glowTex = glowTexture();
  private orbs: { mesh: THREE.Mesh; halo: THREE.Sprite; mat: THREE.MeshStandardMaterial }[] = [];
  private readonly clearLayer: LineLayer;
  private readonly redLayer: LineLayer;
  private state: FrameState | null = null;
  private hover = -1;
  private grabbed = -1;
  private grabOffset = new THREE.Vector2();
  private spawnAt = 0;
  private wonAt = 0;
  private cssW = 1;

  constructor(private readonly container: HTMLElement, private readonly board: Board, private readonly handlers: ViewHandlers) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.classList.add('board-canvas');
    container.appendChild(this.renderer.domElement);

    this.camera.position.set(0, 0, 10);
    this.camera.lookAt(0, 0, 0);
    this.scene.add(new THREE.AmbientLight(0x9a8cff, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(-0.6, 0.9, 1.4);
    this.scene.add(key);

    // Board frame: where orbs may go.
    const h = board.half;
    const frame = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-h, -h, -0.01), new THREE.Vector3(h, -h, -0.01), new THREE.Vector3(h, h, -0.01), new THREE.Vector3(-h, h, -0.01)]),
      new THREE.LineBasicMaterial({ color: 0x3a2d63, transparent: true, opacity: 0.8 }),
    );
    this.scene.add(frame);

    this.orbGeo = new THREE.SphereGeometry(board.orbRadius, 32, 20);
    this.clearLayer = new LineLayer(this.scene, COLORS.clear, COLORS.clearGlow, 0);
    this.redLayer = new LineLayer(this.scene, COLORS.red, COLORS.redGlow, 0.002);

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('pointerleave', () => { if (this.grabbed < 0) this.setHover(-1); });
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  /** Create orb meshes for a new round (plays a short appear animation). */
  newRound(orbCount: number): void {
    for (const o of this.orbs) { this.scene.remove(o.mesh, o.halo); o.mat.dispose(); (o.halo.material as THREE.SpriteMaterial).dispose(); }
    this.orbs = [];
    for (let k = 0; k < orbCount; k++) {
      const mat = new THREE.MeshStandardMaterial({ color: COLORS.orb, emissive: COLORS.orbEmissive, emissiveIntensity: 0.55, roughness: 0.32, metalness: 0.15 });
      const mesh = new THREE.Mesh(this.orbGeo, mat);
      mesh.renderOrder = 3;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0x7b55ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.setScalar(this.board.orbRadius * 5.2);
      halo.renderOrder = 0;
      this.scene.add(halo, mesh);
      this.orbs.push({ mesh, halo, mat });
    }
    this.grabbed = -1;
    this.hover = -1;
    this.spawnAt = performance.now();
    this.wonAt = 0;
  }

  update(state: FrameState): void {
    if (state.won && !this.state?.won) this.wonAt = performance.now();
    this.state = state;
    const clear: number[] = [];
    const red: number[] = [];
    state.edges.forEach(([a, b], i) => {
      const p = state.positions[a], q = state.positions[b];
      (state.red[i] ? red : clear).push(p.x, p.y, p.z, q.x, q.y, q.z);
    });
    this.clearLayer.set(clear);
    this.redLayer.set(red);
    state.positions.forEach((p, k) => {
      const o = this.orbs[k];
      if (!o) return;
      o.mesh.position.set(p.x, p.y, p.z + 0.01);
      o.halo.position.set(p.x, p.y, p.z - 0.005);
    });
  }

  /** Remove orbs and lines (between rounds). */
  clear(): void {
    this.newRound(0);
    this.clearLayer.set([]);
    this.redLayer.set([]);
    this.state = null;
  }

  private frame(t: number): void {
    const now = performance.now();
    const appear = Math.min(1, (now - this.spawnAt) / 280);
    const ease = 1 - (1 - appear) ** 3;
    const winPulse = this.wonAt ? Math.max(0, 1 - (now - this.wonAt) / 900) : 0;
    this.orbs.forEach((o, k) => {
      const active = k === this.grabbed || (this.grabbed < 0 && k === this.hover);
      const s = ease * (active ? 1.25 : 1) * (1 + 0.15 * winPulse);
      o.mesh.scale.setScalar(Math.max(0.001, s));
      o.mat.emissive.copy(active ? COLORS.orbHot : COLORS.orbEmissive);
      o.mat.emissiveIntensity = (active ? 0.9 : 0.55) + 0.03 * Math.sin(t / 600 + k) + 0.6 * winPulse;
      (o.halo.material as THREE.SpriteMaterial).opacity = ease * ((active ? 0.85 : 0.5) + 0.4 * winPulse);
    });
    this.clearLayer.setOpacity(ease, 0.22 * ease + 0.35 * winPulse);
    this.redLayer.setOpacity(ease, 0.3 * ease);
    this.renderer.render(this.scene, this.camera);
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.cssW = w;
    this.renderer.setSize(w, h, false);
    const pad = this.board.half * 1.06;
    const aspect = w / h;
    const halfW = aspect >= 1 ? pad * aspect : pad;
    const halfH = aspect >= 1 ? pad : pad / aspect;
    Object.assign(this.camera, { left: -halfW, right: halfW, top: halfH, bottom: -halfH });
    this.camera.updateProjectionMatrix();
    this.clearLayer.resize(w, h);
    this.redLayer.resize(w, h);
  }

  /** Pointer → point on the board plane (world units). */
  private boardPoint(ev: PointerEvent): THREE.Vector3 | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.intersectPlane(this.plane, new THREE.Vector3());
  }

  private pick(p: THREE.Vector3): number {
    if (!this.state) return -1;
    const worldPerPx = (this.camera.right - this.camera.left) / this.cssW;
    const radius = Math.max(this.board.orbRadius * 1.9, PICK_MIN_PX * worldPerPx);
    let best = -1, bestD = radius;
    this.state.positions.forEach((q, k) => {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= bestD) { best = k; bestD = d; }
    });
    return best;
  }

  private setHover(k: number) {
    this.hover = k;
    this.renderer.domElement.style.cursor = this.grabbed >= 0 ? 'grabbing' : k >= 0 ? 'grab' : 'default';
  }

  private onDown = (ev: PointerEvent) => {
    const p = this.boardPoint(ev);
    if (!p) return;
    const k = this.pick(p);
    if (k < 0 || !this.handlers.grab(k)) return;
    ev.preventDefault();
    this.renderer.domElement.setPointerCapture(ev.pointerId);
    this.grabbed = k;
    const q = this.state!.positions[k];
    this.grabOffset.set(q.x - p.x, q.y - p.y);
    this.setHover(k);
  };

  private onMove = (ev: PointerEvent) => {
    const p = this.boardPoint(ev);
    if (!p) return;
    if (this.grabbed >= 0) this.handlers.drag(p.x + this.grabOffset.x, p.y + this.grabOffset.y);
    else this.setHover(this.pick(p));
  };

  private onUp = (ev: PointerEvent) => {
    if (this.grabbed < 0) return;
    if (this.renderer.domElement.hasPointerCapture(ev.pointerId)) this.renderer.domElement.releasePointerCapture(ev.pointerId);
    this.grabbed = -1;
    this.handlers.release();
    const p = this.boardPoint(ev);
    this.setHover(p ? this.pick(p) : -1);
  };
}
