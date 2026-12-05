// Short-lived effects: the Lockdown detonation (a flash and a shockwave ring out to 8 yd), and a
// small puff where a blink starts and ends.

import * as THREE from 'three';
import { DETONATION_RADIUS } from '../sim';

const LIFE = 0.6;

function flashTexture(): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(210,180,255,0.8)');
  grad.addColorStop(0.75, 'rgba(140,80,255,0.25)');
  grad.addColorStop(1, 'rgba(120,60,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Blast { group: THREE.Group; ring: THREE.Mesh; flash: THREE.Mesh; start: number; t: number; radius: number }

export class Effects {
  private readonly blasts: Blast[] = [];
  private readonly ringGeo = new THREE.RingGeometry(0.88, 1, 64).rotateX(-Math.PI / 2);
  private readonly flashGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  private readonly flashTex = flashTexture();

  constructor(private readonly scene: THREE.Scene) {}

  /** a detonation at ground point (x, y); `now` is the view's clock in seconds */
  explode(x: number, y: number, now: number, radius = DETONATION_RADIUS, color = 0xd9c4ff): void {
    let b = this.blasts.find((k) => k.t >= LIFE);
    if (!b) {
      const group = new THREE.Group();
      const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ color: 0xd9c4ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      const flash = new THREE.Mesh(this.flashGeo, new THREE.MeshBasicMaterial({ map: this.flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      ring.position.y = 0.12; flash.position.y = 0.1;
      ring.renderOrder = flash.renderOrder = 7;
      group.add(ring, flash);
      this.scene.add(group);
      b = { group, ring, flash, start: now, t: 0, radius };
      this.blasts.push(b);
    }
    b.radius = radius;
    (b.ring.material as THREE.MeshBasicMaterial).color.set(color);
    b.t = 0;
    b.start = now;
    b.group.position.set(x, 0, -y);
    b.group.visible = true;
  }

  /** a blink's puff at ground point (x, y) */
  puff(x: number, y: number, now: number): void {
    this.explode(x, y, now, 1.6, 0x9fd8ff);
  }

  /** Effects run on the wall clock, so slow frames don't stretch them. */
  update(now: number): void {
    for (const b of this.blasts) {
      if (b.t >= LIFE) continue;
      b.t = now - b.start;
      const u = Math.min(1, b.t / LIFE);
      const grow = 1 - Math.pow(1 - Math.min(1, b.t / 0.32), 3);
      b.ring.scale.setScalar(Math.max(0.01, b.radius * grow));
      (b.ring.material as THREE.MeshBasicMaterial).opacity = 1 - u;
      b.flash.scale.setScalar(b.radius * (0.5 + 0.5 * grow));
      (b.flash.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - u * 1.8);
      if (b.t >= LIFE) b.group.visible = false;
    }
  }
}
