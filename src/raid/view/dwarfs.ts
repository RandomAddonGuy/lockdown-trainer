// Directive: Whirlwind's dwarfs (sim.ts): a glowing line on the floor shows where each will spin,
// it spins along it with its hammer out, then stands inside a ring of diamonds. Translucent blue
// like the boss; procedural, no assets.

import * as THREE from 'three';
import { DWARF_HIT, DWARF_RING, type Dwarf } from '../sim';

interface DwarfMesh {
  root: THREE.Group;
  body: THREE.Group;
  line: THREE.Mesh;
  lineMat: THREE.MeshBasicMaterial;
  ring: THREE.Group;
}

/** the line's look: bright edges, a blue middle and chevrons pointing the way it will spin */
function lineTexture(): THREE.CanvasTexture {
  const W = 128, H = 64, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(40, 140, 255, 0.35)';
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(150, 225, 255, 0.95)';
  g.fillRect(0, 0, W, 6);
  g.fillRect(0, H - 6, W, 6);
  g.strokeStyle = 'rgba(200, 240, 255, 0.85)';
  g.lineWidth = 7;
  g.beginPath();
  g.moveTo(40, 14); g.lineTo(76, 32); g.lineTo(40, 50);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class DwarfLayer {
  private readonly meshes: DwarfMesh[] = [];
  private readonly skin = new THREE.MeshStandardMaterial({ color: 0x7fc9ff, emissive: 0x1d5f9a, transparent: true, opacity: 0.82, metalness: 0.2, roughness: 0.4 });
  private readonly metal = new THREE.MeshStandardMaterial({ color: 0xbfe6ff, emissive: 0x2a6fa8, metalness: 0.7, roughness: 0.3 });
  private readonly ringMat = new THREE.MeshBasicMaterial({ color: 0x5ab8ff, transparent: true, opacity: 0.4, depthWrite: false });
  private readonly diamondMat = new THREE.MeshBasicMaterial({ color: 0x9fdcff });

  constructor(private readonly scene: THREE.Scene) {}

  private make(): DwarfMesh {
    const root = new THREE.Group();
    const body = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = body) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    add(new THREE.CylinderGeometry(0.75, 0.95, 1.3, 16), this.skin, 0, 1.0, 0);
    add(new THREE.SphereGeometry(0.5, 16, 12), this.skin, 0, 2.0, 0);
    add(new THREE.ConeGeometry(0.42, 0.9, 12), this.skin, 0, 1.45, 0.32).rotation.x = Math.PI;
    for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.22, 0.26, 0.8, 10), this.skin, 0.32 * s, 0.25, 0);
    // arms out, the hammer in one hand: what it spins with
    const arm = add(new THREE.CapsuleGeometry(0.17, 1.6, 4, 8), this.skin, 0, 1.5, 0);
    arm.rotation.z = Math.PI / 2;
    add(new THREE.CylinderGeometry(0.07, 0.07, 1.4, 8), this.metal, 1.8, 1.5, 0).rotation.z = Math.PI / 2;
    add(new THREE.BoxGeometry(0.55, 0.75, 0.75), this.metal, 2.55, 1.5, 0);
    root.add(body);
    // the line it will spin along (laid out in update)
    // normal blending: additive blue turns white on the golden floor
    const lineMat = new THREE.MeshBasicMaterial({ map: lineTexture(), transparent: true, depthWrite: false });
    const line = new THREE.Mesh(new THREE.PlaneGeometry(1, DWARF_HIT * 2).rotateX(-Math.PI / 2), lineMat);
    line.renderOrder = 2;
    this.scene.add(line);
    // the ring of diamonds around a standing dwarf
    const ring = new THREE.Group();
    const floor = new THREE.Mesh(new THREE.RingGeometry(DWARF_RING - 0.15, DWARF_RING, 48).rotateX(-Math.PI / 2), this.ringMat);
    floor.position.y = 0.06;
    ring.add(floor);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const d = new THREE.Mesh(new THREE.OctahedronGeometry(0.32), this.diamondMat);
      d.scale.set(1, 1.3, 0.35);
      d.position.set(Math.cos(a) * DWARF_RING, 0.9, Math.sin(a) * DWARF_RING);
      d.rotation.y = -a;
      ring.add(d);
    }
    root.add(ring);
    this.scene.add(root);
    return { root, body, line, lineMat, ring };
  }

  update(dwarfs: readonly Dwarf[], time: number): void {
    while (this.meshes.length < dwarfs.length) this.meshes.push(this.make());
    this.meshes.forEach((m, i) => {
      const d = dwarfs[i];
      m.root.visible = !!d;
      m.line.visible = !!d && d.phase !== 'stand';
      if (!d) return;
      m.root.position.set(d.pos.x, 0, -d.pos.y);
      m.body.rotation.y = d.spin;
      m.ring.visible = d.phase === 'stand';
      if (m.ring.visible) m.ring.rotation.y = time * 0.4;
      if (m.line.visible) {
        // from where it is now to where it stops
        const dx = d.to.x - d.pos.x, dy = d.to.y - d.pos.y, len = Math.max(0.01, Math.hypot(dx, dy));
        m.line.position.set((d.pos.x + d.to.x) / 2, 0.05, -(d.pos.y + d.to.y) / 2);
        m.line.scale.set(len, 1, 1);
        m.line.rotation.y = Math.atan2(dy, dx);
        m.lineMat.map!.repeat.x = len / 3.5; // a chevron every few yards
        m.lineMat.map!.offset.x = -time * 1.5; // drifting the way it will go
        m.lineMat.opacity = 0.85 + 0.15 * Math.sin(time * 8);
      }
    });
  }
}
