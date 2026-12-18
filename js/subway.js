// 지하철 노선: 지면 위에 노선 색 굵은 선(흰 테두리) + 역 이름표
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';

export class SubwayLines {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'subway-lines';
    this.group.visible = false;
    scene.add(this.group);
    this.mats = [];
    this.res = new THREE.Vector2(1, 1);
    this.labels = new THREE.Group();
    this.labels.name = 'subway-labels';
    this.labels.visible = false;
    scene.add(this.labels);
  }

  /** 역 이름표: 이름 + 노선 색 점 (화면 크기 일정) */
  setLabels(stations, frame, heightAt) {
    for (const o of [...this.labels.children]) { o.material.map.dispose(); o.material.dispose(); o.removeFromParent(); }
    for (const st of stations) {
      const p = frame.toLocal(st.lon, st.lat);
      const name = (st.names?.ko || st.name).replace(/역$/, '') + '역';
      const lines = (st.lines || []).slice(0, 5);
      const c = document.createElement('canvas');
      const g = c.getContext('2d');
      const font = 'bold 30px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
      g.font = font;
      const tw = g.measureText(name).width, dots = lines.length * 30;
      c.width = Math.ceil(tw + dots + 34); c.height = 48;
      g.font = font;
      g.fillStyle = 'rgba(255,255,255,0.94)'; g.strokeStyle = 'rgba(40,50,60,0.35)'; g.lineWidth = 2;
      g.beginPath(); g.roundRect(1, 1, c.width - 2, c.height - 2, 12); g.fill(); g.stroke();
      lines.forEach((l, i) => { g.fillStyle = l.color; g.beginPath(); g.arc(22 + i * 30, 24, 11, 0, Math.PI * 2); g.fill(); g.fillStyle = '#fff'; g.font = 'bold 15px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText((l.label.match(/^(\d)/) || [, l.label[0]])[1], 22 + i * 30, 25); });
      g.font = font; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = '#1d2b2a';
      g.fillText(name, 12 + dots, 26);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true }));
      const h = 0.026;
      sp.scale.set(h * (c.width / c.height), h, 1);
      sp.center.set(0.5, -1.45); // 역 아이콘 위로
      sp.position.set(p.x, heightAt(p.x, p.z) + 1.5, p.z);
      sp.renderOrder = 31;
      sp.raycast = () => {};
      this.labels.add(sp);
    }
  }
  setLabelsVisible(v) { this.labels.visible = v; }
  set(lines, frame, heightAt) {
    this.clear();
    lines.forEach((l, li) => {
      const rail = l.route !== 'subway' && l.route !== 'light_rail';
      // 일반 철도는 회색 점선, 지하철은 노선 색 굵은 실선 + 흰 테두리
      const mat = new LineMaterial({ color: new THREE.Color(l.color).getHex(), linewidth: rail ? 3 : 5, dashed: rail, dashSize: 12, gapSize: 8, transparent: true, opacity: 0.95, depthTest: true });
      const casing = rail ? null : new LineMaterial({ color: 0xffffff, linewidth: 8, transparent: true, opacity: 0.75, depthTest: true, depthWrite: false });
      for (const m of [mat, casing]) if (m) { m.resolution.copy(this.res); this.mats.push(m); }
      for (const path of l.paths) {
        const pos = [];
        let prev = null;
        for (const [lon, lat] of path) {
          const p = frame.toLocal(lon, lat);
          // 긴 구간은 잘게 나눠 지형을 따라가게
          if (prev) {
            const d = Math.hypot(p.x - prev.x, p.z - prev.z), n = Math.ceil(d / 12);
            for (let i = 1; i < n; i++) { const x = prev.x + (p.x - prev.x) * i / n, z = prev.z + (p.z - prev.z) * i / n; pos.push(x, heightAt(x, z) + 2.5 + li * 0.3, z); }
          }
          pos.push(p.x, heightAt(p.x, p.z) + 2.5 + li * 0.3, p.z);
          prev = p;
        }
        if (pos.length < 6) continue;
        const g = new LineGeometry();
        g.setPositions(pos);
        const line = new Line2(g, mat);
        line.computeLineDistances();
        line.renderOrder = 21;
        line.userData.subwayLine = l.label;
        line.raycast = () => {};
        this.group.add(line);
        if (casing) { const cl = new Line2(g, casing); cl.renderOrder = 20; cl.raycast = () => {}; this.group.add(cl); }
      }
    });
  }
  resize(w, h) { this.res.set(w, h); for (const m of this.mats) m.resolution.set(w, h); }
  setVisible(v) { this.group.visible = v; }
  clear() {
    const gs = new Set(this.group.children.map((o) => o.geometry));
    for (const o of [...this.group.children]) o.removeFromParent();
    gs.forEach((g) => g.dispose());
    for (const m of this.mats) m.dispose();
    this.mats = [];
  }
}
