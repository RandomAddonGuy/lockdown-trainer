// The socket in the middle of the room: a raised round mechanism nobody walks over (sim.ts
// SOCKET_RADIUS), with a stone disc, three wedge tabs and a glowing blue core, after the user's
// screenshots. Procedural, no assets.

import * as THREE from 'three';
import { SOCKET_RADIUS } from '../sim';

export class Socket {
  private readonly core: THREE.MeshBasicMaterial;
  private readonly beam: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    const R = SOCKET_RADIUS;
    const gold = new THREE.MeshStandardMaterial({ color: 0xc89a3e, metalness: 0.9, roughness: 0.32, emissive: 0x2a1800 });
    const bronze = new THREE.MeshStandardMaterial({ color: 0x6b4b1c, metalness: 0.8, roughness: 0.45 });
    const stone = new THREE.MeshStandardMaterial({ color: 0x6d7378, metalness: 0.45, roughness: 0.55 });
    const stoneDark = new THREE.MeshStandardMaterial({ color: 0x4a5056, metalness: 0.45, roughness: 0.6 });
    const g = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number, x = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      g.add(m);
      return m;
    };
    add(new THREE.CylinderGeometry(R, R + 0.5, 1.2, 64), bronze, 0.6);
    add(new THREE.TorusGeometry(R - 0.35, 0.35, 10, 64), gold, 1.2).rotation.x = Math.PI / 2;
    add(new THREE.CylinderGeometry(R - 1.6, R - 1.2, 0.7, 64), stone, 1.55);
    add(new THREE.RingGeometry(2.6, 3.4, 48).rotateX(-Math.PI / 2), stoneDark, 1.91);
    add(new THREE.RingGeometry(4.3, 4.6, 48).rotateX(-Math.PI / 2), stoneDark, 1.91);
    // three wedge tabs on top
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.4;
      const tab = add(new THREE.BoxGeometry(2.4, 1.1, 3.0), stone, 2.2, Math.cos(a) * 5, Math.sin(a) * 5);
      tab.rotation.y = -a + Math.PI / 2;
      tab.rotation.x = 0.12;
    }
    // gold studs round the foot
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      add(new THREE.CylinderGeometry(1.1, 1.3, 0.45, 24), gold, 0.22, Math.cos(a) * (R + 2.6), Math.sin(a) * (R + 2.6));
    }
    // the glowing core and a faint light rising from it
    this.core = new THREE.MeshBasicMaterial({ color: 0x7fd8ff });
    add(new THREE.CylinderGeometry(1.5, 1.5, 0.3, 32), this.core, 2.0);
    this.beam = new THREE.MeshBasicMaterial({ color: 0x6fc8ff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false });
    add(new THREE.CylinderGeometry(0.9, 1.4, 7, 24, 1, true), this.beam, 5.5);
    scene.add(g);
  }

  update(time: number): void {
    this.core.color.setRGB(0.45 + 0.1 * Math.sin(time * 2), 0.82, 1);
    this.beam.opacity = 0.14 + 0.06 * Math.sin(time * 1.7);
  }
}
