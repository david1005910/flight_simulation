// 비행 모드: 경비행기(간단한 비행 물리) · 드론(제자리 비행). 지면·건물 충돌, 계기 HUD, 따라가기/조종석 카메라.
// 구역 중간쯤(45%)을 지나면 onPrefetch()로 앞쪽 구역을 뒤에서 미리 만들게 하고,
// 구역 끝(80%)에서 onEdge()로 바꾼다. 미리 만든 구역이 있으면 멈춤 없이 바로 바뀐다.
import * as THREE from 'three';

const G = 9.81;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const FWD = V(0, 0, -1), UP = V(0, 1, 0), RIGHT = V(1, 0, 0);

function mat(color, extra = {}) { return new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1, ...extra }); }

function makePlane() {
  // 고익 단발 경비행기(세스나 172급): 길이 8.3 m · 날개폭 11 m. 앞 = -z, 위 = +y
  const g = new THREE.Group();
  const body = mat('#F6F4EE', { roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide }), accent = mat('#E8667F', { roughness: 0.5 }), stripe = mat('#4F7FC9', { roughness: 0.5 });
  const dark = mat('#2f353d', { roughness: 0.7 }), tire = mat('#1d1f22', { roughness: 0.9 }), glass = mat('#203040', { roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.85 });
  const add = (geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); g.add(o); return o; };

  // 동체: 옆면을 돌린 회전체(앞 엔진 덮개 → 객실 → 가늘어지는 꼬리)
  const prof = [[0.05, -4.15], [0.42, -4.05], [0.6, -3.7], [0.66, -3.1], [0.7, -2.2], [0.72, -1.0], [0.68, 0.2], [0.52, 1.4], [0.34, 2.6], [0.2, 3.6], [0.12, 4.15], [0.02, 4.2]];
  const fusGeo = new THREE.LatheGeometry(prof.map(([r, z]) => new THREE.Vector2(r, z)), 20);
  fusGeo.rotateX(Math.PI / 2); // 회전축 y → z (앞 = -z)
  const fus = add(fusGeo, body); fus.scale.set(0.82, 1, 1);
  // 엔진 덮개 색 띠, 옆 줄무늬
  const cowl = add(new THREE.CylinderGeometry(0.62, 0.5, 0.18, 20, 1, true), accent, 0, 0, -3.45); cowl.rotation.x = Math.PI / 2; cowl.scale.set(0.84, 1, 1);
  for (const sx of [-1, 1]) { add(new THREE.BoxGeometry(0.02, 0.12, 3.0), stripe, sx * 0.585, -0.12, -1.0); }
  // 객실 유리: 앞유리(기울어짐) + 옆 창
  const ws = add(new THREE.BoxGeometry(1.0, 0.04, 0.95), glass, 0, 0.55, -2.0); ws.rotation.x = -0.75;
  for (const sx of [-1, 1]) { add(new THREE.BoxGeometry(0.03, 0.42, 1.5), glass, sx * 0.59, 0.4, -0.85); add(new THREE.BoxGeometry(0.03, 0.3, 0.6), glass, sx * 0.5, 0.38, 0.4); }
  const roof = add(new THREE.BoxGeometry(1.0, 0.18, 2.2), body, 0, 0.68, -0.85);

  // 날개: 날개꼴 단면을 날개폭으로 뽑고, 바깥쪽은 좁아진다. 살짝 위로 꺾임(상반각)
  const foil = new THREE.Shape();
  const C = 1.55, T = 0.2;
  foil.moveTo(0, 0);
  for (let i = 1; i <= 12; i++) { const t = i / 12; foil.lineTo(-t * C, T * 4 * t * (1 - t) * (1 - 0.3 * t)); }
  for (let i = 11; i >= 0; i--) { const t = i / 12; foil.lineTo(-t * C, -T * 0.25 * 4 * t * (1 - t)); }
  for (const sx of [-1, 1]) {
    const wg = new THREE.ExtrudeGeometry(foil, { depth: 5.3, bevelEnabled: false, steps: 1 });
    // 바깥 끝을 좁게: z(=날개폭) 비율에 따라 시위 줄이기
    const p = wg.attributes.position;
    for (let i = 0; i < p.count; i++) { const span = p.getZ(i) / 5.3; if (span > 0.45) { const k = 1 - (span - 0.45) * 0.55; p.setX(i, p.getX(i) * k - 0.12 * (1 - k)); p.setY(i, p.getY(i) * k); } }
    wg.computeVertexNormals();
    wg.rotateY(sx * Math.PI / 2); // 날개폭을 ±x로
    const w = add(wg, body);
    w.position.set(sx * 0.35, 0.8, sx > 0 ? -1.7 : -0.15);
    w.rotation.z = sx * 0.03;
    // 날개 끝 색
    const tip = add(new THREE.BoxGeometry(0.35, 0.14, 1.15), accent, sx * 5.55, 0.95, -0.95);
    tip.rotation.z = sx * 0.03;
    // 항법등: 왼쪽 빨강, 오른쪽 초록
    const nl = add(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: sx < 0 ? '#ff3344' : '#33ff77' }), sx * 5.74, 0.96, -1.2);
    nl.userData.light = true;
    // 버팀대: 동체 아래 옆 → 날개 중간
    const from = new THREE.Vector3(sx * 0.5, -0.35, -1.0), to = new THREE.Vector3(sx * 2.7, 0.82, -1.0);
    const len = from.distanceTo(to);
    const strut = add(new THREE.CylinderGeometry(0.045, 0.045, len, 6), dark);
    strut.position.copy(from).lerp(to, 0.5);
    strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
  }

  // 수평 꼬리날개(앞전이 뒤로 젖혀진 사다리꼴) + 승강타
  const hs = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.75, 0.35), new THREE.Vector2(1.75, 0.95), new THREE.Vector2(0, 1.15)].map((v) => v));
  for (const sx of [-1, 1]) {
    const hg = new THREE.ExtrudeGeometry(hs, { depth: 0.07, bevelEnabled: false });
    hg.rotateX(Math.PI / 2);
    const h = add(hg, body, 0, 0.12, 3.0);
    h.scale.x = sx;
    add(new THREE.BoxGeometry(1.5, 0.06, 0.22), stripe, sx * 0.95, 0.1, 3.95);
  }
  // 수직 꼬리날개(뒤로 젖혀짐) + 방향타 띠 + 등지느러미
  const vs = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.45, 0), new THREE.Vector2(1.35, 1.55), new THREE.Vector2(0.75, 1.55)]);
  const vg = new THREE.ExtrudeGeometry(vs, { depth: 0.08, bevelEnabled: false });
  vg.rotateY(-Math.PI / 2);
  const fin = add(vg, body, 0.04, 0.15, 2.75);
  for (let k = 0; k < 2; k++) add(new THREE.BoxGeometry(0.1, 0.16, 0.42), k ? stripe : accent, 0, 0.85 + k * 0.28, 4.05 - k * 0.05);
  const dors = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(1.1, 0), new THREE.Vector2(1.1, 0.3)]);
  const dg = new THREE.ExtrudeGeometry(dors, { depth: 0.06, bevelEnabled: false }); dg.rotateY(-Math.PI / 2);
  add(dg, body, 0.03, 0.15, 1.65);
  const beacon = add(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff4040' }), 0, 1.74, 4.05);
  beacon.userData.beacon = true;

  // 프로펠러 허브(스피너) + 날개 2장(비틀림) + 돌 때 보이는 반투명 원판
  const spinner = add(new THREE.ConeGeometry(0.24, 0.5, 16), accent, 0, 0, -4.35); spinner.rotation.x = -Math.PI / 2;
  const prop = new THREE.Group(); prop.position.set(0, 0, -4.2); g.add(prop);
  for (const s2 of [-1, 1]) { const bl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.95, 0.04), dark); bl.position.y = s2 * 0.55; bl.rotation.y = s2 * 0.35; prop.add(bl); const tp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.045), mat('#f2d14b')); tp.position.y = s2 * 1.0; tp.rotation.y = s2 * 0.35; prop.add(tp); }
  const disc = add(new THREE.CircleGeometry(1.05, 32), new THREE.MeshBasicMaterial({ color: '#cfd6de', transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }), 0, 0, -4.22);

  // 세바퀴 착륙장치: 주바퀴(판스프링 다리 + 바퀴 덮개), 앞바퀴(곧은 다리)
  for (const sx of [-1, 1]) {
    const leg = add(new THREE.BoxGeometry(0.08, 1.0, 0.16), dark, sx * 0.85, -0.82, -0.35); leg.rotation.z = sx * 0.62;
    const wh = add(new THREE.CylinderGeometry(0.27, 0.27, 0.16, 14), tire, sx * 1.2, -1.0, -0.35); wh.rotation.z = Math.PI / 2;
    const pant = add(new THREE.SphereGeometry(0.3, 12, 8), body, sx * 1.2, -0.95, -0.35); pant.scale.set(0.45, 0.9, 1.8);
  }
  add(new THREE.CylinderGeometry(0.05, 0.05, 0.75, 6), dark, 0, -0.75, -3.25);
  const nw = add(new THREE.CylinderGeometry(0.22, 0.22, 0.13, 12), tire, 0, -1.03, -3.25); nw.rotation.z = Math.PI / 2;
  const np = add(new THREE.SphereGeometry(0.25, 12, 8), body, 0, -0.98, -3.25); np.scale.set(0.4, 0.85, 1.6);

  g.userData.spin = [{ o: prop, axis: 'z', k: 1 }];
  g.userData.disc = disc;
  g.userData.beacon = beacon;
  g.userData.gear = 1.3; // 바퀴 아래까지 높이
  g.scale.setScalar(1.15); // 멀리서도 보이게 조금 크게
  g.userData.gear *= 1.15;
  g.traverse((o) => { if (o.isMesh && !o.material.isMeshBasicMaterial) o.castShadow = true; });
  return g;
}
function makeDrone() {
  const g = new THREE.Group();
  const body = mat('#F4F1EA'), arm = mat('#5b6470'), acc = mat('#8FDCCF');
  const b = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.25, 0.9), body); g.add(b);
  const cam = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), mat('#222', { roughness: 0.2 })); cam.position.set(0, -0.15, -0.45); g.add(cam);
  const spin = [];
  for (const [x, z] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1.15), arm); a.position.set(x / 2, 0, z / 2); a.rotation.y = Math.atan2(x, z); g.add(a);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 10), arm); m.position.set(x, 0.08, z); g.add(m);
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.02, 0.08), acc); r.position.set(x, 0.18, z); g.add(r); spin.push({ o: r, axis: 'y', k: x * z > 0 ? 1 : -1 });
  }
  g.scale.setScalar(2.2); // 멀리서도 보이게 조금 크게
  g.userData.spin = spin;
  g.userData.gear = 0.3 * 2.2;
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export class Flight {
  /** o: { scene, camera, hud(el), heightAt, obstacleTop(x,z), frame(), onEdge(pos, dir) → Promise<{x,y,z}>, onExit(pos) } */
  constructor(o) {
    Object.assign(this, o);
    this.active = false;
    this.keys = new Set();
    this.view = 'chase';
    this.invert = false;
    this.paused = false;
    this.q = new THREE.Quaternion();
    this.pos = V(); this.vel = V();
    this._kd = (e) => this.key(e, true);
    this._ku = (e) => this.key(e, false);
    this._blur = () => this.keys.clear();
  }

  start(kind = 'plane', at) {
    this.stop(true);
    this.kind = kind;
    this.model = kind === 'plane' ? makePlane() : makeDrone();
    this.scene.add(this.model);
    this.active = true;
    this.hud.root.hidden = false;
    addEventListener('keydown', this._kd);
    addEventListener('keyup', this._ku);
    addEventListener('blur', this._blur);
    this.reset(at);
  }
  reset(at) {
    const p = at || this.startAt || V(0, 0, 0);
    this.startAt = p.clone();
    const ground = this.heightAt(p.x, p.z);
    this.crashed = false; this.flash = 0;
    this.pos.set(p.x, ground + (this.kind === 'plane' ? 160 : 40), p.z);
    this.heading = -(p.heading ?? 0); // p.heading: 나침반 방위(라디안, 북=0, 시계 방향) → Y 회전각
    this.q.setFromEuler(new THREE.Euler(0, this.heading, 0, 'YXZ'));
    this.speed = this.kind === 'plane' ? 42 : 0;
    this.throttle = this.kind === 'plane' ? 0.6 : 0;
    // 속도 조절: 목표 속도(km/h)와 속도 유지(자동 추력). 드론은 목표 속도 = 순항 최고 속도
    this.target ??= {};
    this.target[this.kind] ??= this.kind === 'plane' ? 150 : 58;
    this.hold = this.kind === 'plane' ? !!this.holdPlane : true;
    this.syncSpeedUi?.();
    this.sink = 0;
    this.vel.set(0, 0, 0);
    this.onGround = false;
    this.setLanded(false);
    this.camPos = null;
    this.msg('');
  }
  stop(silent) {
    if (!this.active) return;
    this.active = false;
    removeEventListener('keydown', this._kd);
    removeEventListener('keyup', this._ku);
    removeEventListener('blur', this._blur);
    this.keys.clear();
    this.model?.removeFromParent();
    this.model?.traverse((m) => { m.geometry?.dispose(); m.material?.dispose?.(); });
    this.model = null;
    this.hud.root.hidden = true;
    if (!silent) this.onExit?.(this.pos.clone(), this.dirFlat());
  }

  key(e, down) {
    if (e.target.closest?.('textarea, select, [contenteditable], input:not([type=range]):not([type=checkbox])')) return;
    const k = e.code;
    const game = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyB', 'ShiftLeft', 'ShiftRight', 'KeyQ', 'KeyE'];
    if (game.includes(k)) { e.preventDefault(); down ? this.keys.add(k) : this.keys.delete(k); return; }
    if (!down) return;
    if (k === 'Escape') { e.preventDefault(); this.stop(); }
    else if (k === 'KeyC') this.view = this.view === 'chase' ? 'cockpit' : this.view === 'cockpit' ? 'orbit' : 'chase';
    else if (k === 'KeyR') this.reset(this.startAt);
    else if (k === 'KeyI') { this.invert = !this.invert; this.msg(this.invert ? '↑ = 기수 올리기' : '↑ = 기수 내리기 (조종간 방식)', 2); }
    else if (k === 'KeyP') this.paused = !this.paused;
    else if (k === 'KeyH') this.hud.help.hidden = !this.hud.help.hidden;
    else if (k === 'Equal' || k === 'NumpadAdd') this.setTarget(this.targetKmh + 10, true);
    else if (k === 'Minus' || k === 'NumpadSubtract') this.setTarget(this.targetKmh - 10, true);
    else if (k === 'KeyT' && this.kind === 'plane') this.setHold(!this.hold);
    else if (k === 'KeyV' && this.landed) this.onStreetView?.();
  }
  /** 멈춰 선 채 땅·옥상에 내려앉았는지. 바뀔 때만 onLand(landed, pos, pan°)를 부른다 */
  setLanded(on) {
    if (this.landed === on) return;
    this.landed = on;
    const f = FWD.clone().applyQuaternion(this.q);
    const pan = (THREE.MathUtils.radToDeg(Math.atan2(f.x, -f.z)) + 360) % 360; // 북쪽 0°, 시계 방향
    this.onLand?.(on, this.pos.clone(), pan);
  }
  get speedRange() { return this.kind === 'plane' ? [80, 250] : [10, 120]; }
  get targetKmh() { return this.target?.[this.kind] ?? 0; }
  /** 목표 속도(km/h) 바꾸기. engage: 비행기면 속도 유지도 켠다 */
  setTarget(kmh, engage) {
    const [lo, hi] = this.speedRange;
    this.target[this.kind] = THREE.MathUtils.clamp(Math.round(kmh / 5) * 5, lo, hi);
    if (engage && this.kind === 'plane') this.setHold(true, true);
    this.msg(`목표 속도 ${this.targetKmh} km/h${this.kind === 'plane' && this.hold ? ' · 속도 유지' : ''}`, 1.5);
    this.syncSpeedUi?.();
  }
  setHold(on, quiet) {
    if (this.kind !== 'plane') return;
    this.hold = this.holdPlane = on;
    if (!quiet) this.msg(on ? `속도 유지 켬: ${this.targetKmh} km/h (T 끄기)` : '속도 유지 끔: W/S로 직접 추력', 2);
    this.syncSpeedUi?.();
  }
  axis(neg, pos) { return (this.keys.has(pos) ? 1 : 0) - (this.keys.has(neg) ? 1 : 0); }

  msg(text, secs = 0) { this.hud.msg.textContent = text; this.hud.msg.hidden = !text; this._msgT = secs; }

  dirFlat() { const f = FWD.clone().applyQuaternion(this.q); f.y = 0; return f.lengthSq() ? f.normalize() : V(0, 0, -1); }

  update(dt) {
    if (!this.active) return;
    dt = Math.min(dt, 0.05);
    if (this._msgT > 0 && (this._msgT -= dt) <= 0) this.msg('');
    for (const s of this.model.userData.spin) s.o.rotation[s.axis] += dt * s.k * (this.kind === 'plane' ? 20 + this.throttle * 60 : 40);
    const ud = this.model.userData;
    if (ud.disc) ud.disc.material.opacity = 0.06 + 0.16 * this.throttle;
    if (ud.beacon) ud.beacon.visible = (performance.now() % 1200) < 150; // 충돌방지등 깜빡임
    if (!this.paused && !this.loading && !this.crashed) {
      // 작은 걸음으로 나눠 계산(빠를 때 건물 통과 방지)
      const n = Math.ceil(dt / 0.01);
      for (let i = 0; i < n; i++) (this.kind === 'plane' ? this.stepPlane : this.stepDrone).call(this, dt / n);
      this.checkEdge();
      this.setLanded(this.onGround && this.speed < (this.kind === 'plane' ? 2 : 0.8));
    } else if (this.crashed) this.setLanded(false);
    this.model.position.copy(this.pos);
    this.model.quaternion.copy(this.q);
    this.updateCamera(dt);
    this.updateHud();
  }

  stepPlane(dt) {
    const f = FWD.clone().applyQuaternion(this.q), u = UP.clone().applyQuaternion(this.q), r = RIGHT.clone().applyQuaternion(this.q);
    // 입력
    const manual = this.axis('KeyS', 'KeyW');
    if (manual && this.hold) this.setHold(false); // W/S를 누르면 직접 조종으로
    if (this.hold && !this.onGround) {
      // 자동 추력: 목표 속도에서 필요한 추력(항력 + 오르막) + 속도 차이만큼 보정, 엔진처럼 천천히 따라간다
      const vt = this.targetKmh / 3.6, fy = FWD.clone().applyQuaternion(this.q).y;
      const need = (0.0019 * vt * vt + G * fy) / 10 + 0.12 * (vt - this.speed);
      this.throttle += THREE.MathUtils.clamp(THREE.MathUtils.clamp(need, 0, 1) - this.throttle, -0.6 * dt, 0.6 * dt);
    } else this.throttle = THREE.MathUtils.clamp(this.throttle + manual * 0.5 * dt, 0, 1);
    let pitchIn = this.axis('ArrowUp', 'ArrowDown'); if (this.invert) pitchIn = -pitchIn; // 조종간: ↓ = 기수 올리기
    const rollIn = this.axis('ArrowLeft', 'ArrowRight');
    const yawIn = this.axis('KeyD', 'KeyA');
    const eff = THREE.MathUtils.clamp(this.speed / 30, 0.15, 1.2); // 느리면 조종이 둔해진다
    const STALL = 21;
    const bank = Math.asin(THREE.MathUtils.clamp(-r.y, -1, 1)); // 오른쪽 날개가 내려가면 +
    // 몸통 축 회전(피치·롤·요)
    const dq = new THREE.Quaternion();
    if (this.onGround) {
      dq.setFromAxisAngle(UP, yawIn * 0.6 * dt + -rollIn * 0.3 * dt); this.q.premultiply(dq); // 지상: 방향만
      if (pitchIn > 0 && this.speed > STALL * 0.9) this.q.multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, pitchIn * 0.6 * dt));
    } else {
      this.q.multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, pitchIn * 1.1 * eff * dt));
      this.q.multiply(new THREE.Quaternion().setFromAxisAngle(FWD.clone().negate(), -rollIn * 1.9 * eff * dt));
      this.q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, yawIn * 0.35 * eff * dt));
      // 손을 떼면 날개가 천천히 수평으로 돌아온다(상반각 안정성)
      if (!rollIn) this.q.multiply(new THREE.Quaternion().setFromAxisAngle(FWD.clone().negate(), bank * 0.8 * dt));
      // 기울이면 선회(협조 선회): 세계 위쪽 축으로 돈다
      const turn = (G * Math.tan(THREE.MathUtils.clamp(bank, -1.3, 1.3))) / Math.max(this.speed, 12);
      this.q.premultiply(dq.setFromAxisAngle(UP, -turn * dt));
      // 실속: 기수가 떨어진다
      if (this.speed < STALL) this.q.multiply(new THREE.Quaternion().setFromAxisAngle(RIGHT, -(1 - this.speed / STALL) * 0.9 * dt));
    }
    this.q.normalize();
    // 속도: 추력 − 항력 − 오르막 중력
    const f2 = FWD.clone().applyQuaternion(this.q);
    const thrust = this.throttle * 10;
    // 속도 유지 중 목표보다 빠르면 플랩·감속판처럼 항력을 더해 빨리 줄인다
    const brake = this.hold && !this.onGround ? Math.max(0, this.speed - this.targetKmh / 3.6) * 0.12 : 0;
    const drag = 0.0019 * this.speed * this.speed + brake + (this.onGround ? (this.keys.has('KeyB') ? 5 : 0.4) : 0);
    this.speed = Math.max(0, this.speed + (thrust - drag - G * f2.y) * dt);
    // 양력 부족분만큼 가라앉기
    const liftRatio = Math.min(1, (this.speed / STALL) ** 2) * Math.max(0, u.y);
    this.sink = this.onGround ? 0 : THREE.MathUtils.clamp(this.sink + G * (1 - liftRatio) * dt - this.sink * 0.8 * dt, 0, 60);
    this.vel.copy(f2).multiplyScalar(this.speed); this.vel.y -= this.sink;
    this.pos.addScaledVector(this.vel, dt);
    this.collide(f2, u);
  }

  stepDrone(dt) {
    const yawIn = this.axis('ArrowRight', 'ArrowLeft') + this.axis('KeyE', 'KeyQ');
    this.heading = (this.heading ?? 0) + yawIn * 1.6 * dt;
    const fwd = V(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    const right = V(Math.cos(this.heading), 0, -Math.sin(this.heading));
    const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 2.2 : 1;
    const want = V()
      .addScaledVector(fwd, this.axis('KeyS', 'KeyW') * (this.targetKmh / 3.6) * fast)
      .addScaledVector(right, this.axis('KeyA', 'KeyD') * (this.targetKmh / 3.6) * 0.75 * fast);
    want.y = (this.axis('ArrowDown', 'ArrowUp') + (this.keys.has('Space') ? 1 : 0)) * 7 * fast;
    this.vel.lerp(want, 1 - Math.exp(-dt * 2.2));
    this.pos.addScaledVector(this.vel, dt);
    // 기울어진 모습(앞으로 가면 앞으로 숙임)
    const lf = this.vel.dot(fwd), lr = this.vel.dot(right);
    this.q.setFromEuler(new THREE.Euler(-lf * 0.012, this.heading, -lr * 0.015, 'YXZ'));
    this.speed = this.vel.length();
    const gy = this.heightAt(this.pos.x, this.pos.z) + this.model.userData.gear;
    if (this.pos.y < gy) { this.pos.y = gy; if (this.vel.y < 0) this.vel.y = 0; }
    const top = this.obstacleTop(this.pos.x, this.pos.z);
    if (top != null && this.pos.y < top + this.model.userData.gear) {
      // 건물에 막힘: 옆에서 부딪히면 되돌리고, 위에서 내려오면 옥상에 착륙
      if (this.pos.y > top - 3) this.pos.y = top + this.model.userData.gear;
      else { this.pos.addScaledVector(this.vel, -dt * 1.5); this.vel.multiplyScalar(-0.3); this.msg('건물에 부딪혔어요', 1.2); }
    }
    // 땅이나 옥상에 내려앉았는지 (착륙하면 그 자리 거리뷰를 볼 수 있다)
    const roof = top != null ? top + this.model.userData.gear : -Infinity;
    const wasGround = this.onGround;
    this.onGround = this.pos.y <= Math.max(gy, roof) + 0.05;
    if (this.onGround && !wasGround) this.msg('착륙했습니다 🚁 (V 거리뷰 · ↑ 이륙)', 2.5);
  }

  collide(f, u) {
    const gear = this.model.userData.gear;
    const gy = this.heightAt(this.pos.x, this.pos.z);
    const top = this.obstacleTop(this.pos.x, this.pos.z);
    if (top != null && this.pos.y - gear < top - 0.5) return this.crash('건물에 충돌했습니다');
    const floor = Math.max(gy, top ?? -Infinity) + gear;
    if (this.pos.y <= floor) {
      const vs = this.vel.y;
      const roll = Math.abs(Math.asin(THREE.MathUtils.clamp(RIGHT.clone().applyQuaternion(this.q).y, -1, 1)));
      if (!this.onGround && (vs < -5.5 || roll > 0.35 || f.y < -0.25 || this.speed > 55)) return this.crash(vs < -5.5 ? '너무 빠르게 내려앉아 추락했습니다' : '기체가 기운 채 땅에 닿아 추락했습니다');
      if (this.onGround && this.speed > 8 && Math.abs(gy - (this._lastGy ?? gy)) > 1.5) return this.crash('지면에 걸려 넘어졌습니다');
      if (!this.onGround) this.msg(this.speed < 30 ? '착륙했습니다 ✈ (멈추면 V 거리뷰 · W 가속 · ↓ 이륙)' : '땅에 닿았습니다', 2.5);
      this.onGround = true;
      this.pos.y = floor;
      this.sink = 0;
      // 지면에서는 날개 수평, 기수는 지면보다 아래로 가지 않게
      const e = new THREE.Euler().setFromQuaternion(this.q, 'YXZ');
      e.z *= 0.8; if (e.x < 0) e.x *= 0.5;
      this.q.setFromEuler(e);
    } else if (this.onGround && this.pos.y > floor + 0.6) {
      this.onGround = false;
      this.msg('이륙!', 1.5);
    }
    this._lastGy = gy;
    void u;
  }

  crash(text) {
    this.crashed = true;
    this.speed = 0; this.vel.set(0, 0, 0);
    this.flash = 1;
    this.msg(`💥 ${text} — R 다시 시작 · Esc 끝내기`);
  }

  checkEdge() {
    const f = this.frame();
    if (!f || this.loading || !this.onEdge) return;
    // 미리 만들기: 중간을 지나면 한 번, 그 뒤 방향을 크게(35° 넘게) 틀면 다시
    if (this.onPrefetch && (Math.abs(this.pos.x) > f.half * 0.45 || Math.abs(this.pos.z) > f.half * 0.45)) {
      const d = this.dirFlat(), now = performance.now();
      const turned = this._preFrame === f && this._preDir && this._preDir.dot(d) < Math.cos(THREE.MathUtils.degToRad(35));
      if ((this._preFrame !== f || turned) && now - (this._preAt || 0) > 3000) {
        this._preFrame = f; this._preDir = d.clone(); this._preAt = now;
        this.onPrefetch(this.pos.clone(), d);
      }
    }
    const lim = f.half * 0.8;
    if (Math.abs(this.pos.x) < lim && Math.abs(this.pos.z) < lim) return;
    this.loading = true;
    const t0 = performance.now();
    // 미리 만든 구역으로 바로 바뀌면 안내를 띄우지 않는다(잠깐이라도 걸리면 그때 띄움)
    const note = setTimeout(() => this.msg('다음 구역을 불러오는 중… (잠시 멈춤)'), 250);
    const keepAgl = this.pos.y - this.heightAt(this.pos.x, this.pos.z);
    this.onEdge(this.pos.clone(), this.dirFlat()).then((p) => {
      if (p) {
        this.pos.set(p.x, p.y, p.z);
        // 새 구역의 지형 위로(혹시 땅속이면 원래 고도 유지)
        const g = this.heightAt(p.x, p.z);
        if (this.pos.y < g + 5) this.pos.y = g + Math.max(5, keepAgl);
        this.camPos = null;
        const d = this.dirFlat();
        this.startAt = V(p.x, 0, p.z); this.startAt.heading = Math.atan2(d.x, -d.z);
      }
      clearTimeout(note);
      this.msg('', 0);
      this.lastEdgeMs = Math.round(performance.now() - t0);
      console.info(`[flight] 구역 전환 ${this.lastEdgeMs} ms`);
    }).catch((e) => { clearTimeout(note); this.msg(`다음 구역을 불러오지 못했습니다: ${e.message}`, 4); }).finally(() => { this.loading = false; });
  }

  updateCamera(dt) {
    const cam = this.camera;
    const f = FWD.clone().applyQuaternion(this.q);
    if (this.view === 'cockpit') {
      const off = this.kind === 'plane' ? V(0, 0.75, -1.4) : V(0, -0.35, -0.5);
      cam.position.copy(this.pos).add(off.applyQuaternion(this.q));
      if (this.kind === 'plane') cam.quaternion.copy(this.q);
      else cam.quaternion.setFromEuler(new THREE.Euler(-0.18, this.heading, 0, 'YXZ'));
      cam.up.set(0, 1, 0);
      return;
    }
    const flat = this.dirFlat();
    const t = this.view === 'orbit' ? (performance.now() / 1000) * 0.25 : null;
    const back = t != null ? V(Math.sin(t), 0, Math.cos(t)) : flat.clone().negate();
    const dist = this.kind === 'plane' ? 24 : 14, h = this.kind === 'plane' ? 7 : 5;
    const want = this.pos.clone().addScaledVector(back, t != null ? dist * 1.8 : dist).add(V(0, t != null ? h * 2 : h, 0));
    // 기체와 카메라 사이에 건물이 있으면 그 앞까지 당겨 온다(벽 속에 들어가지 않게)
    for (let k = 1; k <= 12; k++) {
      const t = k / 12, p = this.pos.clone().lerp(want, t);
      const top = this.obstacleTop(p.x, p.z);
      if (top != null && p.y < top + 1.5) { want.copy(this.pos.clone().lerp(want, Math.max(0.12, t - 0.12))); want.y = Math.max(want.y, this.pos.y + 1.5); break; }
    }
    // 카메라가 땅속으로 들어가지 않게
    want.y = Math.max(want.y, this.heightAt(want.x, want.z) + 2);
    if (!this.camPos) this.camPos = want.clone();
    this.camPos.lerp(want, 1 - Math.exp(-dt * (this.kind === 'plane' ? 5 : 4)));
    cam.position.copy(this.camPos);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.pos.clone().addScaledVector(this.kind === 'plane' ? f : flat, 12));
  }

  updateHud() {
    const h = this.hud;
    const f = FWD.clone().applyQuaternion(this.q), r = RIGHT.clone().applyQuaternion(this.q);
    const ground = this.heightAt(this.pos.x, this.pos.z);
    const top = this.obstacleTop(this.pos.x, this.pos.z);
    const agl = this.pos.y - Math.max(ground, top ?? -Infinity) - this.model.userData.gear;
    let hdg = Math.round(THREE.MathUtils.radToDeg(Math.atan2(f.x, -f.z)));
    if (this.kind === 'drone') hdg = Math.round(THREE.MathUtils.radToDeg(-this.heading));
    hdg = (hdg + 360) % 360;
    const pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)), roll = Math.asin(THREE.MathUtils.clamp(-r.y, -1, 1));
    h.speed.textContent = `${Math.round(this.speed * 3.6)}`;
    h.alt.textContent = `${Math.round(this.asl?.(this.pos.y) ?? this.pos.y)}`;
    h.agl.textContent = `${Math.max(0, Math.round(agl))}`;
    h.vs.textContent = `${this.vel.y >= 0 ? '+' : ''}${this.vel.y.toFixed(1)}`;
    h.hdg.textContent = `${String(hdg).padStart(3, '0')}° ${['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.round(hdg / 45) % 8]}`;
    h.thr.style.width = `${Math.round((this.kind === 'plane' ? this.throttle : Math.min(1, this.speed / 35)) * 100)}%`;
    h.thrLabel.textContent = this.kind === 'plane' ? `추력 ${Math.round(this.throttle * 100)}%${this.hold ? ' · 자동' : ''}` : `${this.view === 'cockpit' ? '카메라' : '드론'}`;
    h.view.textContent = { chase: '따라가기', cockpit: this.kind === 'plane' ? '조종석' : '드론 카메라', orbit: '빙 둘러보기' }[this.view];
    // 경고
    const warn = [];
    if (this.kind === 'plane' && !this.onGround && this.speed < 23) warn.push('실속 STALL');
    if (!this.onGround && !this.crashed && agl < 60 && this.vel.y < -6) warn.push('고도 주의 PULL UP');
    if (this.paused) warn.push('일시정지 (P)');
    h.warn.textContent = warn.join(' · ');
    h.warn.hidden = !warn.length;
    // 자세계(인공 수평의)
    const c = h.att, g = c.getContext('2d'), W = c.width, H = c.height;
    g.save();
    g.clearRect(0, 0, W, H);
    g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.clip();
    g.translate(W / 2, H / 2); g.rotate(-roll);
    const py = pitch * (H / 1.2);
    g.fillStyle = '#7fb3e6'; g.fillRect(-W, -H * 2 + py, W * 2, H * 2);
    g.fillStyle = '#a07a4f'; g.fillRect(-W, py, W * 2, H * 2);
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(-W, py); g.lineTo(W, py); g.stroke();
    g.lineWidth = 1; g.font = '9px sans-serif'; g.fillStyle = '#fff';
    for (const d of [-20, -10, 10, 20]) { const y = py - THREE.MathUtils.degToRad(d) * (H / 1.2); g.beginPath(); g.moveTo(-14, y); g.lineTo(14, y); g.stroke(); g.fillText(String(d), 17, y + 3); }
    g.restore();
    g.strokeStyle = '#FFD66B'; g.lineWidth = 3; g.beginPath(); g.moveTo(W / 2 - 26, H / 2); g.lineTo(W / 2 - 8, H / 2); g.lineTo(W / 2, H / 2 + 6); g.lineTo(W / 2 + 8, H / 2); g.lineTo(W / 2 + 26, H / 2); g.stroke();
    g.strokeStyle = '#ffffff88'; g.lineWidth = 2; g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.stroke();
    // 충돌 섬광
    if (this.flash > 0) { this.flash = Math.max(0, this.flash - 0.03); h.root.style.boxShadow = `inset 0 0 ${200 * this.flash}px rgba(255,80,60,${this.flash})`; }
    else h.root.style.boxShadow = '';
  }
}
