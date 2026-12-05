// Labels above raiders as HTML, so the text stays crisp and keeps one size at any zoom (as in the
// game): "You" over you, and the mark countdown over marked players. The other raiders show no
// names (the user's choice).

import * as THREE from 'three';
import type { SimState } from '../sim';

const HEAD = 2.3;

const plateKey = (sim: SimState) => sim.raiders.map((r) => `${r.id}:${r.name}:${r.color}:${r.you ? 1 : 0}`).join(',');

interface Plate {
  el: HTMLDivElement;
  count: HTMLSpanElement;
  shown: boolean;
  transform: string;
  countText: string;
  cls: string;
}

export class Nameplates {
  private readonly root: HTMLDivElement;
  private plates = new Map<number, Plate>();
  private builtFor = '';
  private readonly v = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'nameplates';
    container.appendChild(this.root);
  }

  private build(sim: SimState): void {
    this.root.replaceChildren();
    this.plates.clear();
    for (const r of sim.raiders) {
      const el = document.createElement('div');
      el.className = 'nameplate';
      el.style.color = r.you ? 'var(--you)' : r.color;
      const count = document.createElement('span');
      count.className = 'count';
      el.append(count);
      if (r.you) {
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = r.name;
        el.append(name);
      }
      el.hidden = true;
      this.root.appendChild(el);
      this.plates.set(r.id, { el, count, shown: false, transform: '', countText: '', cls: '' });
    }
    this.builtFor = plateKey(sim);
  }

  update(sim: SimState, camera: THREE.Camera, width: number, height: number): void {
    if (plateKey(sim) !== this.builtFor) this.build(sim);
    for (const r of sim.raiders) {
      const p = this.plates.get(r.id)!;
      let show = r.you || r.markLeft > 0;
      if (show) {
        this.v.set(r.pos.x, HEAD, -r.pos.y).project(camera);
        if (this.v.z > 1 || Math.abs(this.v.x) > 1.2 || Math.abs(this.v.y) > 1.2) show = false;
      }
      if (show !== p.shown) { p.el.hidden = !show; p.shown = show; }
      if (!show) continue;
      const x = Math.round((this.v.x + 1) * 0.5 * width), y = Math.round((1 - this.v.y) * 0.5 * height);
      const transform = `translate(${x}px, ${y}px)`;
      if (transform !== p.transform) { p.el.style.transform = transform; p.transform = transform; }
      const countText = r.markLeft > 0 ? String(Math.ceil(r.markLeft)) : '';
      if (countText !== p.countText) { p.count.textContent = countText; p.countText = countText; }
      const cls = `nameplate${r.linked ? ' linked' : ''}${r.markLeft > 0 ? ' marked' : ''}${r.you ? ' you' : ''}`;
      if (cls !== p.cls) { p.el.className = cls; p.cls = cls; }
    }
  }
}
