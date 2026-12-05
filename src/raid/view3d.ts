// 3-D arena for the Lockdown trainer: in-game style third-person camera and controls.
// Ground coordinates from the simulation (x, y) map to world (x, height, -y); yards = world units.
// The parts live in ./view/: arena, socket, boss, raiders, dwarfs, beams, nameplates, effects,
// controls, touch.

import * as THREE from 'three';
import type { NetworkState, Phase, SimState } from './sim';
import { Arena } from './view/arena';
import { BEAM_HEIGHT, Beams, flareTexture, type BeamDraw } from './view/beams';
import { Boss } from './view/boss';
import { Controls } from './view/controls';
import { DwarfLayer } from './view/dwarfs';
import { Effects } from './view/effects';
import { Nameplates } from './view/nameplates';
import { RaiderLayer } from './view/raiders';
import { Socket } from './view/socket';
import { StickView } from './view/touch';

const YOU_COLOR = 0x5cff9d;
const FADE_OUT = 0.45;
const FADE_IN = 0.12;

export interface ViewOptions { hint: boolean }

export class ArenaView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 900);
  readonly controls: Controls;
  private readonly boss: Boss;
  private readonly socket: Socket;
  private readonly dwarfs: DwarfLayer;
  private readonly raiders: RaiderLayer;
  private readonly beams: Beams;
  private readonly nameplates: Nameplates;
  private readonly effects: Effects;
  private readonly stick: StickView;
  private readonly flares: THREE.Sprite[] = [];
  private readonly flareMat: THREE.SpriteMaterial;
  private readonly hintMarker: THREE.Group;
  private readonly camTarget = new THREE.Vector3();
  private readonly youAt = new THREE.Vector3();
  private camReady = false;
  private width = 1;
  private height = 1;
  // beam state carried between frames
  private net: NetworkState | null = null;
  private redness: number[] = [];
  private beamAge = 0;
  private lastBeams: BeamDraw[] = [];
  private fade = 0;
  private prevPhase: Phase = 'idle';

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x05040b);
    this.renderer.domElement.classList.add('arena-canvas');
    container.appendChild(this.renderer.domElement);
    this.scene.fog = new THREE.Fog(0x05040b, 90, 260);

    new Arena(this.scene, this.renderer); // static: floor, rim, sky
    this.socket = new Socket(this.scene);
    this.boss = new Boss(this.scene);
    this.dwarfs = new DwarfLayer(this.scene);
    this.raiders = new RaiderLayer(this.scene);
    this.beams = new Beams(this.scene);
    this.effects = new Effects(this.scene);
    this.nameplates = new Nameplates(container);
    this.controls = new Controls(this.renderer.domElement);
    this.stick = new StickView(container);
    this.flareMat = new THREE.SpriteMaterial({ map: flareTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

    this.hintMarker = new THREE.Group();
    const hintRing = new THREE.Mesh(new THREE.RingGeometry(0.7, 1.0, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: YOU_COLOR, transparent: true, opacity: 0.9, depthWrite: false }));
    hintRing.position.y = 0.07;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 6, 12, 1, true), new THREE.MeshBasicMaterial({ color: YOU_COLOR, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    column.position.y = 3;
    this.hintMarker.add(hintRing, column);
    this.hintMarker.visible = false;
    this.scene.add(this.hintMarker);


    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  /** The camera angles and zoom (yaw, pitch, distance), for settings and automated checks. */
  get cam(): Controls { return this.controls; }

  /** Put the camera behind you again (after a restart). */
  resetCamera(): void {
    this.controls.yaw = this.controls.facing = 0;
    this.camReady = false;
  }

  /** A blink: a puff where you left and where you landed. */
  blinked(from: { x: number; y: number }, to: { x: number; y: number }): void {
    const now = performance.now() / 1000;
    this.effects.puff(from.x, from.y, now);
    this.effects.puff(to.x, to.y, now);
  }

  /** Skip the camera's easing this frame (for screenshots). */
  snapCamera(): void {
    this.controls.snap();
    this.camReady = false;
  }

  update(sim: SimState, opts: ViewOptions, dt: number): void {
    const time = performance.now() / 1000;
    const phase = sim.phase;
    if (this.prevPhase === 'marked' && phase !== 'marked' && sim.network) {
      for (const id of sim.network.members) this.effects.explode(sim.raiders[id].pos.x, sim.raiders[id].pos.y, time);
      this.boss.detonate();
    }
    this.prevPhase = phase;

    this.socket.update(time);
    this.boss.update(time, dt, sim.castProgress, this.controls.pitch, sim.boss);
    this.dwarfs.update(sim.dwarfs, time);
    this.raiders.update(sim, time, dt, this.controls.scheme === 'wow' ? this.controls.facing : null);
    this.effects.update(time);
    this.updateBeams(sim, time, dt);

    // hint: where your spot is in the bots' plan
    this.hintMarker.visible = opts.hint && !!sim.youTarget && phase === 'network';
    if (this.hintMarker.visible) this.hintMarker.position.set(sim.youTarget!.x, 0, -sim.youTarget!.y);

    // camera follows you
    const c = this.controls;
    const you = this.youAt.set(sim.you.pos.x, 1.7, -sim.you.pos.y);
    if (!this.camReady) { this.camTarget.copy(you); this.camReady = true; }
    else this.camTarget.lerp(you, 1 - Math.exp(-dt * 18));
    const cp = Math.cos(c.pitch);
    this.camera.position.set(
      this.camTarget.x + Math.sin(c.yaw) * cp * c.zoom,
      this.camTarget.y + Math.sin(c.pitch) * c.zoom,
      this.camTarget.z + Math.cos(c.yaw) * cp * c.zoom,
    );
    this.camera.lookAt(this.camTarget);
    this.camera.updateMatrixWorld();
    this.renderer.render(this.scene, this.camera);
    this.nameplates.update(sim, this.camera, this.width, this.height);
    // the touch joystick rests in the lower left, clear of the screen's edge
    if (c.touchMode) this.stick.update(c.touch, { x: Math.max(84, this.width * 0.15), y: this.height - Math.max(96, this.height * 0.17) });
  }

  private updateBeams(sim: SimState, time: number, dt: number): void {
    const net = sim.network;
    const live = !!net && sim.phase === 'network';
    if (net !== this.net) {
      this.net = net;
      this.redness = net ? net.edges.map((_, i) => (net.evaluation?.red[i] ? 1 : 0)) : [];
      this.beamAge = 0;
    }
    let draw: BeamDraw[] = [];
    if (live) {
      this.beamAge += dt;
      const k = 1 - Math.exp(-dt * 30);
      const alpha = Math.min(1, this.beamAge / FADE_IN);
      net.edges.forEach(([a, b], i) => {
        const p = sim.raiders[net.members[a]].pos, q = sim.raiders[net.members[b]].pos;
        this.redness[i] += ((net.evaluation.red[i] ? 1 : 0) - this.redness[i]) * k;
        draw.push({ ax: p.x, ay: p.y, bx: q.x, by: q.y, red: this.redness[i], seed: (i * 0.618) % 1, alpha });
      });
      this.lastBeams = draw;
      this.fade = 1;
    } else if (this.fade > 0) {
      // the network dissipates: the last beams fade out where they were
      this.fade = Math.max(0, this.fade - dt / FADE_OUT);
      draw = this.lastBeams.map((b) => ({ ...b, red: 0, alpha: this.fade * this.fade }));
    }
    this.beams.set(draw, time);

    // bright flares where beams meet the linked players
    const members = live ? net.members : this.fade > 0 && net ? net.members : [];
    while (this.flares.length < members.length) {
      const s = new THREE.Sprite(this.flareMat);
      s.renderOrder = 8;
      this.scene.add(s);
      this.flares.push(s);
    }
    this.flares.forEach((s, k) => {
      s.visible = k < members.length;
      if (!s.visible) return;
      const r = sim.raiders[members[k]];
      s.position.set(r.pos.x, BEAM_HEIGHT, -r.pos.y);
      const flicker = 1 + 0.12 * Math.sin(time * 17 + k * 2.3);
      s.scale.setScalar(2.1 * flicker * (live ? 1 : this.fade));
    });
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.width = w; this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 60° vertical, but keep at least 50° horizontal on narrow (portrait) screens
    const minHalfH = (50 / 2) * (Math.PI / 180);
    const vfov = Math.max(60, (2 * Math.atan(Math.tan(minHalfH) / this.camera.aspect) * 180) / Math.PI);
    this.camera.fov = Math.min(90, vfov);
    this.camera.updateProjectionMatrix();
  }
}
