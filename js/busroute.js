// 버스 노선 운행 정보: 지도 위 노선 선 + 실시간 버스 위치(이동하는 버스 표시)
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

// 서울 버스 노선 유형 → 이름·색 (서울시 버스 색 체계)
export const BUS_TYPE = {
  1: ['공항', '#00A0E9'], 2: ['마을', '#53B332'], 3: ['간선', '#3D5BAB'], 4: ['지선', '#53B332'], 5: ['순환', '#F2B70A'],
  6: ['광역', '#E60012'], 7: ['인천', '#3D5BAB'], 8: ['경기', '#3D5BAB'], 9: ['폐지', '#999999'], 0: ['공용', '#777777'],
};
export const busColor = (type) => (BUS_TYPE[type] || BUS_TYPE[0])[1];
export const busTypeName = (type) => (BUS_TYPE[type] || BUS_TYPE[0])[0];
// 혼잡도(서울 버스 API): 3 여유 · 4 보통 · 5 혼잡 · 6 매우 혼잡
export const CONGESTION = { 3: ['여유', '#2EAD5B'], 4: ['보통', '#E0A100'], 5: ['혼잡', '#E2581E'], 6: ['매우 혼잡', '#C62828'] };

function busSprite(text, color) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const font = 'bold 26px "Malgun Gothic", sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width + 56); c.height = 44;
  g.font = font;
  g.fillStyle = color; g.strokeStyle = '#fff'; g.lineWidth = 3;
  g.beginPath(); g.roundRect(2, 2, c.width - 4, c.height - 4, 12); g.fill(); g.stroke();
  g.font = '24px sans-serif'; g.textBaseline = 'middle'; g.fillText('🚌', 8, 24);
  g.font = font; g.fillStyle = '#fff'; g.fillText(text, 40, 24);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true }));
  const h = 0.03;
  sp.scale.set(h * (c.width / c.height), h, 1);
  sp.center.set(0.5, 0);
  sp.renderOrder = 40;
  sp.raycast = () => {};
  return sp;
}

export class BusRoute {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'bus-route';
    scene.add(this.group);
    this.buses = new THREE.Group();
    this.group.add(this.buses);
    this.res = new THREE.Vector2(1, 1);
    this.mats = [];
    this.anim = new Map(); // 차량 id → { sprite, from, to, t }
  }
  resize(w, h) { this.res.set(w, h); this.mats.forEach((m) => m.resolution.set(w, h)); }

  /** 노선 선: 영역 안에 들어오는 구간만 지면 위에 그린다 */
  setPath(path, color, frame, heightAt) {
    this.clearPath();
    this.color = color;
    const mat = new LineMaterial({ color: new THREE.Color(color).getHex(), linewidth: 6, transparent: true, opacity: 0.95 });
    const casing = new LineMaterial({ color: 0xffffff, linewidth: 10, transparent: true, opacity: 0.8, depthWrite: false });
    for (const m of [mat, casing]) { m.resolution.copy(this.res); this.mats.push(m); }
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const g = new LineGeometry(); g.setPositions(run.flat());
        const l = new Line2(g, mat); l.renderOrder = 23; l.raycast = () => {}; this.group.add(l);
        const c2 = new Line2(g, casing); c2.renderOrder = 22; c2.raycast = () => {}; this.group.add(c2);
      }
      run = [];
    };
    for (const [lon, lat] of path) {
      const p = frame.toLocal(lon, lat);
      if (!frame.contains(p.x, p.z)) { flush(); continue; }
      run.push([p.x, heightAt(p.x, p.z) + 3, p.z]);
    }
    flush();
  }
  clearPath() {
    const gs = new Set();
    for (const o of [...this.group.children]) if (o !== this.buses) { gs.add(o.geometry); o.removeFromParent(); }
    gs.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.mats = [];
  }

  /** 실시간 버스 위치: 이전 자리에서 새 자리로 부드럽게 움직인다 */
  setBuses(list, frame, heightAt, label) {
    const seen = new Set();
    for (const b of list) {
      const p = frame.toLocal(b.lon, b.lat);
      if (!frame.contains(p.x, p.z)) continue;
      seen.add(b.id);
      const to = new THREE.Vector3(p.x, heightAt(p.x, p.z) + 4, p.z);
      let a = this.anim.get(b.id);
      if (!a) {
        const sp = busSprite(label(b), b.color || this.color || '#3D5BAB');
        sp.position.copy(to);
        this.buses.add(sp);
        a = { sprite: sp, from: to.clone(), to: to.clone(), t: 1 };
        this.anim.set(b.id, a);
      } else { a.from.copy(a.sprite.position); a.to.copy(to); a.t = 0; }
    }
    for (const [id, a] of this.anim) if (!seen.has(id)) { a.sprite.material.map.dispose(); a.sprite.material.dispose(); a.sprite.removeFromParent(); this.anim.delete(id); }
    return seen.size;
  }
  tick(dt) {
    for (const a of this.anim.values()) {
      if (a.t >= 1) continue;
      a.t = Math.min(1, a.t + dt / 3); // 3초에 걸쳐 이동
      a.sprite.position.lerpVectors(a.from, a.to, a.t * a.t * (3 - 2 * a.t));
    }
  }
  clear() {
    this.clearPath();
    for (const a of this.anim.values()) { a.sprite.material.map.dispose(); a.sprite.material.dispose(); a.sprite.removeFromParent(); }
    this.anim.clear();
  }
}
