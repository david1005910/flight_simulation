// 거리뷰: 네이버 파노라마를 큰 창으로 띄우고, 3D 지도에 지금 서 있는 곳·바라보는 방향(부채꼴)을 같이 보여 준다.
// 파노라마 안에서 걸어가면 3D 표시가 따라오고, 3D에서 땅을 누르면 그 자리 거리뷰로 옮긴다.
import * as THREE from 'three';

let naverLoaded = null;
/** 네이버 지도 JS v3 + panorama 보조 모듈 (보조 모듈은 onload 뒤 따로 내려오므로 onJSContentLoaded까지 기다린다) */
export function loadNaver(keyId) {
  naverLoaded ??= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(keyId)}&submodules=panorama`;
    s.onload = () => (window.naver?.maps?.Panorama ? res() : (window.naver.maps.onJSContentLoaded = res));
    s.onerror = () => { naverLoaded = null; rej(new Error('네이버 지도 스크립트를 불러오지 못했습니다')); };
    document.head.append(s);
  });
  return naverLoaded;
}

function personTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d');
  g.beginPath(); g.arc(48, 44, 34, 0, Math.PI * 2); g.fillStyle = '#FFD66B'; g.fill();
  g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke();
  g.beginPath(); g.moveTo(36, 74); g.lineTo(60, 74); g.lineTo(48, 94); g.closePath(); g.fillStyle = '#FFD66B'; g.fill();
  g.font = '40px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('🚶', 48, 46);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class StreetView {
  /** opts: { scene, el: {panel, pano, msg, addr, links, mini}, keyId(), frame(), heightAt(x,z), onMove(lat,lon,pov), extLinks(lat,lon) } */
  constructor(opts) {
    Object.assign(this, opts);
    this.pano = null;
    this.pos = null; // {lat, lon}
    this.pov = { pan: 0, tilt: 0, fov: 100 };
    this.group = new THREE.Group();
    this.group.name = 'streetview';
    this.group.visible = false;
    this.scene.add(this.group);
    this.person = new THREE.Sprite(new THREE.SpriteMaterial({ map: personTexture(), sizeAttenuation: false, depthTest: false }));
    this.person.center.set(0.5, 0);
    this.person.scale.set(0.045, 0.045, 1);
    this.person.renderOrder = 45;
    this.cone = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#FFD66B', transparent: true, opacity: 0.45, depthTest: false, side: THREE.DoubleSide }));
    this.cone.renderOrder = 44;
    this.group.add(this.cone, this.person);
    addEventListener('resize', () => this.fit());
  }

  get isOpen() { return !this.el.panel.hidden; }

  async open(lat, lon, pov) {
    this.el.panel.hidden = false;
    this.pos = { lat, lon };
    if (pov) this.pov = { ...this.pov, ...pov };
    this.place();
    this.renderLinks();
    const keyId = this.keyId();
    if (!keyId) { this.message('네이버 지도 키(NAVER_CLIENT_ID)가 없어 바깥 지도의 거리뷰 링크만 제공합니다.'); return; }
    try {
      await loadNaver(keyId);
    } catch (e) { this.message(`${e.message} — 키의 웹 서비스 URL(도메인) 등록을 확인하세요.`); return; }
    const N = window.naver.maps;
    const ll = new N.LatLng(lat, lon);
    this.message('');
    if (!this.pano) {
      this.pano = new N.Panorama(this.el.pano, {
        position: ll, pov: this.pov, size: this.size(), flightSpot: false,
        aroundControl: true, zoomControl: true, zoomControlOptions: { position: N.Position.TOP_RIGHT },
      });
      N.Event.addListener(this.pano, 'pano_status', (status) => {
        if (status !== 'OK') this.message('이 근처에는 네이버 거리뷰 사진이 없습니다. 도로 위를 눌러 보세요.');
        else this.message('');
      });
      N.Event.addListener(this.pano, 'pano_changed', () => {
        const p = this.pano.getPosition();
        if (!p) return;
        this.pos = { lat: p.lat(), lon: p.lng() };
        this.syncPov();
        this.place();
        this.renderLinks();
        this.updateMini(true);
        this.onMove?.(this.pos.lat, this.pos.lon, this.pov, 'move');
      });
      N.Event.addListener(this.pano, 'pov_changed', () => {
        const v = this.pano.getPov();
        if (!v) return;
        this.pov = { pan: v.pan, tilt: v.tilt, fov: v.fov };
        this.aim();
        this.updateMini(false);
        this.onMove?.(this.pos.lat, this.pos.lon, this.pov, 'pov');
      });
    } else {
      this.pano.setPosition(ll);
      if (pov) this.pano.setPov(this.pov);
    }
    this.makeMini(N, ll);
    this.fit();
  }

  /** 네이버 거리뷰처럼 왼쪽 아래 작은 지도: 거리뷰가 있는 길(파란 선), 서 있는 곳과 바라보는 방향. 누르면 그 자리로 옮긴다 */
  makeMini(N, ll) {
    const el = this.el.mini;
    if (!el || this.mini) { this.updateMini(true); return; }
    this.mini = new N.Map(el, {
      center: ll, zoom: 17, minZoom: 10, size: new N.Size(el.clientWidth || 240, el.clientHeight || 180),
      mapDataControl: false, scaleControl: false, zoomControl: false, logoControlOptions: { position: N.Position.BOTTOM_LEFT },
    });
    new N.StreetLayer().setMap(this.mini);
    this.miniMarker = new N.Marker({ map: this.mini, position: ll, clickable: false, icon: { content: this.markerHtml(), anchor: new N.Point(22, 22) } });
    N.Event.addListener(this.mini, 'click', (e) => this.pano?.setPosition(e.coord));
  }
  markerHtml() {
    return `<div class="sv-mk" style="transform:rotate(${Math.round(this.pov.pan || 0)}deg)"><svg viewBox="-22 -22 44 44" width="44" height="44">`
      + '<path d="M0,0 L-13,-17 A21,21 0 0 1 13,-17 Z" fill="#2db400" fill-opacity=".45"/>'
      + '<circle r="7" fill="#2db400" stroke="#fff" stroke-width="3"/></svg></div>';
  }
  updateMini(recenter) {
    if (!this.mini || !this.pos) return;
    const N = window.naver.maps, ll = new N.LatLng(this.pos.lat, this.pos.lon);
    this.miniMarker.setPosition(ll);
    this.miniMarker.setIcon({ content: this.markerHtml(), anchor: new N.Point(22, 22) });
    if (recenter) this.mini.setCenter(ll);
  }

  syncPov() {
    const v = this.pano?.getPov?.();
    if (v) { this.pov = { pan: v.pan, tilt: v.tilt, fov: v.fov }; this.aim(); }
  }

  close() {
    this.el.panel.hidden = true;
    this.group.visible = false;
  }

  size() {
    const N = window.naver.maps;
    const box = this.el.pano.parentElement; // 네이버가 파노라마 칸에 px 크기를 박아 두므로 바깥 칸 크기로 잰다
    return new N.Size(Math.max(200, box.clientWidth || 600), Math.max(150, box.clientHeight || 300));
  }
  fit() {
    if (!this.isOpen) return;
    requestAnimationFrame(() => {
      this.pano?.setSize(this.size());
      const m = this.el.mini?.parentElement;
      if (this.mini && m) { this.mini.setSize(new window.naver.maps.Size(m.clientWidth || 240, m.clientHeight || 180)); this.updateMini(true); }
    });
  }

  message(text) { this.el.msg.textContent = text; this.el.msg.hidden = !text; }

  renderLinks() {
    if (!this.pos || !this.extLinks) return;
    const links = this.extLinks(this.pos.lat, this.pos.lon).filter((l) => !/네이버|크게 보기/.test(l.label));
    this.el.links.replaceChildren(...links.map((l) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'link'; b.textContent = l.label; b.onclick = l.run;
      return b;
    }));
  }

  /** 3D 위 표시 위치 */
  place() {
    const f = this.frame();
    if (!f || !this.pos) { this.group.visible = false; return; }
    const p = f.toLocal(this.pos.lon, this.pos.lat);
    this.group.visible = !this.hidden && f.contains(p.x, p.z);
    const y = this.heightAt(p.x, p.z) + 1.2;
    this.person.position.set(p.x, y, p.z);
    this.cone.position.set(p.x, y + 0.3, p.z);
    this.aim();
  }
  /** 바라보는 방향 부채꼴 (pan: 북쪽 0°, 시계 방향) */
  aim() {
    const f = this.frame();
    const r = Math.max(18, (f?.size || 700) * 0.035);
    const fov = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(this.pov.fov || 100, 20, 140));
    const g = new THREE.CircleGeometry(r, 24, Math.PI / 2 - fov / 2, fov);
    g.rotateX(-Math.PI / 2);
    this.cone.geometry.dispose();
    this.cone.geometry = g;
    this.cone.rotation.y = -THREE.MathUtils.degToRad(this.pov.pan || 0);
  }
  /** 바라보는 방향 단위 벡터 (지도 좌표: x 동쪽, z 남쪽) */
  dir() {
    const a = THREE.MathUtils.degToRad(this.pov.pan || 0);
    return new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
  }
  local() {
    const f = this.frame();
    if (!f || !this.pos) return null;
    const p = f.toLocal(this.pos.lon, this.pos.lat);
    return new THREE.Vector3(p.x, this.heightAt(p.x, p.z), p.z);
  }
}
