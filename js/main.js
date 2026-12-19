import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { Frame } from './geo.js';
import { loadHeights } from './terrain.js';
import { loadGround } from './ground.js';
import { loadVector, BuildingLayer, buildingLabels, applyDetailedOutlines } from './vector.js';
import { osmBuildingOutlines } from './data.js';
import { AssetManager, ASSET_TYPES } from './assets.js';
import { ChatPanel } from './chat.js';
import { sunPosition, tzOffset, riseSet, PRESETS } from './sun.js';
import { Overlay } from './overlay.js';
import { PoiLayer } from './pois.js';
import { RouteTool } from './route.js';
import { Memos, MEMO_COLORS } from './memos.js';
import { exportPdf } from './pdf.js';
import { t, applyI18n, initLang, setLang, getLang, LANGS } from './i18n.js';
import { SubwayLines } from './subway.js';
import { StreetView, loadNaver } from './streetview.js';
import { Flight } from './flight.js';
import { subwayData, subwayArrivals, busRouteInfo, busPositions } from './data.js';
import { BusRoute, busColor, busTypeName, CONGESTION } from './busroute.js';
import { nearbyBusStops, nearbyTour, nearbyStations } from './data.js';
import { serverStatus, reverseGeocode, buildingRegister, osmBuildingTags, layerPois, busRoutesAt, busArrivals, wikiSummary, nearbyWiki, nearbyPhotos, tourPhotos } from './data.js';
import { USAGE, USAGE_BY_ID, TOUR_CATS, STORE_CATS, MED_KINDS, PAINT_COLORS, paintColor, nearestPaint } from './categories.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const lname = (o) => (getLang() === 'ko' ? o.ko : o.en || o.ko);

initLang();
let nvActive = false, nvFailed = false; // 2D 네이버 지도가 가운데 화면을 덮고 있는지 · 불러오기 실패
/** 네이버 지도가 자세히 보여 주는 곳(한국)인지. 대략의 사각형에서 규슈·쓰시마 쪽(남동쪽 모서리)은 뺀다 */
function inKorea(lat, lon) {
  if (!(lat >= 32.9 && lat <= 38.8 && lon >= 124.0 && lon <= 132.0)) return false;
  return !(lat < 34.75 && lon > 129.15);
}

// ───────────────────────── 상태 ─────────────────────────
const state = {
  lat: 37.56654, lon: 126.97796, size: 700,
  mapSource: 'open', ground: 'photo', labels: true, labelLang: 'local',
  buildings: true, bmode: '3d', memos: true, marks: true, usage: false, tour: false, store: false, medical: false, bus: false, subway: false,
  shadows: true, exag: 1, date: new Date().toISOString().slice(0, 10), minutes: 15 * 60,
  sunManual: false, sunEl: 45, sunAz: 180,
  placeName: '서울시청 일대', view2d: false,
};
let pending = { camera: null, paint: null }; // 링크로 받은 시점·칠하기 (건물이 다 만들어진 뒤 적용)

function readHash() {
  const [head, ...rest] = location.hash.slice(1).split('&');
  const m = head.split(',').map(Number);
  if (!(m.length >= 2 && m.slice(0, 2).every(Number.isFinite) && Math.abs(m[0]) <= 85 && Math.abs(m[1]) <= 180)) return false;
  state.lat = m[0]; state.lon = m[1];
  if (m[2]) state.size = Math.round(Math.min(Math.max(m[2], 200), 3000) / 100) * 100;
  state.placeName = '';
  for (const kv of rest) {
    const [k, v = ''] = kv.split('=');
    if (k === 'c') { const c = v.split(',').map(Number); if (c.length === 6 && c.every(Number.isFinite)) pending.camera = c; }
    if (k === 'p') pending.paint = v.split(',').map((s) => s.split('.')).filter(([i, c]) => /^\d+$/.test(i) && c).map(([i, c]) => [+i, decodeURIComponent(c)]);
    if (k === 'g' && ['photo', 'dark', 'map'].includes(v)) state.ground = v;
    if (k === 'b' && ['2d', '3d', 'off'].includes(v)) { state.bmode = v; state.buildings = v !== 'off'; }
    if (k === 't' && Number.isFinite(+v)) state.minutes = Math.min(Math.max(+v, 0), 1439);
    if (k === 'd' && /^\d{4}-\d\d-\d\d$/.test(v)) state.date = v;
    if (k === 'n') state.placeName = decodeURIComponent(v);
  }
  return true;
}
readHash();

// ───────────────────────── 장면 ─────────────────────────
const viewport = $('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
viewport.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#b9d3e3');
const skyCanvas = Object.assign(document.createElement('canvas'), { width: 4, height: 256 });
const skyTex = new THREE.CanvasTexture(skyCanvas);
skyTex.colorSpace = THREE.SRGBColorSpace;
function paintSky(top, horizon) {
  const g = skyCanvas.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, top); gr.addColorStop(0.62, horizon); gr.addColorStop(1, horizon);
  g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
  skyTex.needsUpdate = true;
}
scene.fog = new THREE.Fog('#cfe0ea', 1e6, 2e6);
const persp = new THREE.PerspectiveCamera(45, 1, 1, 50000);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100000);
let camera = persp;
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.495;
controls.screenSpacePanning = false;

const hemi = new THREE.HemisphereLight('#e4f0ff', '#7d7258', 0.9);
const sun = new THREE.DirectionalLight('#fff4e0', 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.6;
scene.add(hemi, sun, sun.target);

const world = new THREE.Group(); world.name = 'world';
const assetGroup = new THREE.Group(); assetGroup.name = 'assets';
scene.add(world, assetGroup);

const targetMarker = new THREE.Group();
{
  const mat = new THREE.MeshBasicMaterial({ color: '#FFE9A0', transparent: true, opacity: 0.95, depthTest: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(3, 4.2, 40), mat);
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.9, 20), mat);
  for (const o of [ring, dot]) { o.rotation.x = -Math.PI / 2; o.renderOrder = 20; }
  targetMarker.add(ring, dot);
  targetMarker.visible = false;
  scene.add(targetMarker);
}
let target = { x: 0, z: 0, alt: 0, set: false };

const overlay = new Overlay($('overlay'));
const assets = new AssetManager(assetGroup);
const route = new RouteTool(scene, renderer);
const subwayLines = new SubwayLines(scene);
const busRoute = new BusRoute(scene); // world는 다시 만들 때 비워지므로 scene에
const poiLayers = { tour: new PoiLayer(scene, 'tour'), store: new PoiLayer(scene, 'store'), med: new PoiLayer(scene, 'med'), bus: new PoiLayer(scene, 'bus'), subway: new PoiLayer(scene, 'subway') };
const memos = new Memos(overlay, { onContext: (m, e) => memoMenu(m, e), placeholder: () => t('loc.memo') });

// 에셋 선택·이동
const tcontrols = new TransformControls(camera, renderer.domElement);
tcontrols.showY = false;
tcontrols.setSize(0.8);
scene.add(tcontrols.getHelper ? tcontrols.getHelper() : tcontrols);
let tcPressed = false;
tcontrols.addEventListener('dragging-changed', (e) => { controls.enabled = !e.value; });
tcontrols.addEventListener('mouseDown', () => { tcPressed = true; });
tcontrols.addEventListener('objectChange', () => {
  const o = tcontrols.object;
  if (o) o.position.y = heightAt(o.position.x, o.position.z) + (assets.get(o.userData.assetId)?.alt ?? 0);
  selBox?.update();
});
tcontrols.addEventListener('mouseUp', () => { if (tcontrols.object) assets.syncFromObject(tcontrols.object.userData.assetId); });
let selectedAsset = null, selBox = null;
function selectAsset(id) {
  selectedAsset = id && assets.objects.has(id) ? id : null;
  if (selBox) { selBox.removeFromParent(); selBox.geometry.dispose(); selBox = null; }
  if (selectedAsset) {
    const o = assets.objects.get(selectedAsset);
    tcontrols.attach(o);
    selBox = new THREE.BoxHelper(o, '#9BE7FF');
    scene.add(selBox);
  } else tcontrols.detach();
  renderAssetList();
}

// ───────────────────────── 지역 ─────────────────────────
let frame = new Frame(state.lat, state.lon, state.size);
let heights = null, vec = null, blayer = null, groundMesh = null, groundTex = null;
let buildToken = 0, abortCtl = null, groundCredit = '';
const heightAt = (x, z) => (heights ? (heights.raw(x, z) - heights.base) * state.exag : 0);
const elevAt = (x, z) => (heights ? heights.raw(x, z) : 0);

function setStatus(text, busy = false) {
  $('status').textContent = text;
  $('busy').hidden = !busy;
  $('busy').querySelector('span').textContent = text;
}
function disposeTree(o) {
  o.traverse((c) => {
    c.geometry?.dispose();
    const ms = Array.isArray(c.material) ? c.material : c.material ? [c.material] : [];
    ms.forEach((m) => { m.map?.dispose(); m.dispose(); });
  });
}

/** 지면 메시 + 둘레 흙벽을 만든다(화면에는 붙이지 않음). 미리 만들기(다음 구역)에도 쓴다 */
function makeGround(fr, hAt, material) {
  const seg = Math.min(360, Math.max(128, Math.round(fr.size / 3)));
  const geo = new THREE.PlaneGeometry(fr.size, fr.size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  let minY = Infinity;
  for (let i = 0; i < p.count; i++) { const y = hAt(p.getX(i), p.getZ(i)); p.setY(i, y); minY = Math.min(minY, y); }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material ?? new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: 0, emissive: '#ffffff', emissiveIntensity: 0.32 }));
  mesh.name = 'ground';
  mesh.receiveShadow = true;
  minY -= 12;
  const base = new THREE.Group(); base.name = 'base';
  const wallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  const soil = new THREE.Color('#9b8467'), rock = new THREE.Color('#5d5750');
  const h = fr.half;
  for (const [dx, dz, ry] of [[0, h, 0], [0, -h, Math.PI], [h, 0, Math.PI / 2], [-h, 0, -Math.PI / 2]]) {
    const g = new THREE.PlaneGeometry(fr.size, 1, 64, 1);
    const q = g.attributes.position;
    const wall = new THREE.Mesh(g, wallMat);
    wall.position.set(dx, 0, dz); wall.rotation.y = ry; wall.updateMatrixWorld();
    const cols = new Float32Array(q.count * 3);
    for (let i = 0; i < q.count; i++) {
      const v = new THREE.Vector3(q.getX(i), 0, 0).applyMatrix4(wall.matrixWorld);
      const top = q.getY(i) > 0;
      q.setY(i, top ? hAt(v.x, v.z) : minY);
      (top ? soil : rock).toArray(cols, i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    base.add(wall);
  }
  return { mesh, base };
}
/** 지금 구역의 지면을 (지형 과장 등이 바뀌어) 다시 만든다 — 재질(지면 그림)은 그대로 */
function buildGroundMesh() {
  const mat = groundMesh?.material;
  if (groundMesh) { groundMesh.removeFromParent(); groundMesh.geometry.dispose(); }
  const oldBase = world.getObjectByName('base');
  if (oldBase) { oldBase.removeFromParent(); disposeTree(oldBase); }
  const g = makeGround(frame, heightAt, mat);
  groundMesh = g.mesh;
  world.add(groundMesh, g.base);
}

/** 위성사진의 짙은 건물 그림자(거의 검정)를 들어 올린다 — 눈높이에서 땅이 검은 구멍처럼 보이지 않게 */
async function liftShadows(cv) {
  const g = cv.getContext('2d', { willReadFrequently: true });
  if (!g || !cv.width) return;
  const lut = new Uint8ClampedArray(256);
  for (let x = 0; x < 256; x++) lut[x] = x + 72 * (1 - x / 255) ** 4;
  const step = 512; // 큰 캔버스는 띠로 나눠 처리(메모리)
  for (let y = 0; y < cv.height; y += step) {
    const h = Math.min(step, cv.height - y);
    const d = g.getImageData(0, y, cv.width, h);
    const p = d.data;
    for (let i = 0; i < p.length; i += 4) { p[i] = lut[p[i]]; p[i + 1] = lut[p[i + 1]]; p[i + 2] = lut[p[i + 2]]; }
    g.putImageData(d, 0, y);
    await nextFrame(); // 띠마다 화면 그리기에 틈을 준다
  }
}
/** 지면 그림을 받아 텍스처로 만든다(화면에는 붙이지 않음) */
async function loadGroundTex(fr, signal) {
  const st = await serverStatus();
  const { canvas, credit, note } = await loadGround(fr, {
    ground: state.ground, labels: state.labels, lang: state.labelLang,
    vworld: state.mapSource === 'vworld' && st.vworldTiles, naver: state.mapSource === 'naver' && st.naverMap, maxTex: renderer.capabilities.maxTextureSize,
  }, signal);
  // 내장 그래픽(공유 메모리)에서는 큰 텍스처 올리기가 조용히 실패해 지면이 검게 된다 → 최대 2048 px로 줄인다
  const MAXG = Math.min(2048, renderer.capabilities.maxTextureSize);
  let img = canvas;
  if (canvas.width > MAXG || canvas.height > MAXG) {
    img = Object.assign(document.createElement('canvas'), { width: MAXG, height: MAXG });
    const g2 = img.getContext('2d');
    g2.imageSmoothingQuality = 'high';
    g2.drawImage(canvas, 0, 0, MAXG, MAXG);
    canvas.width = canvas.height = 0; // 큰 캔버스 메모리 바로 돌려주기
  }
  if (state.ground === 'photo') await liftShadows(img);
  const tex = new THREE.CanvasTexture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { tex, credit, note };
}
async function applyGround(signal) { setGroundTex(await loadGroundTex(frame, signal)); }
function setGroundTex({ tex, credit, note }) {
  if (groundTex !== tex) groundTex?.dispose();
  groundTex = tex;
  groundMesh.material.map = tex;
  groundMesh.material.emissiveMap = tex;
  groundMesh.material.needsUpdate = true;
  updateRoofs();
  groundCredit = credit;
  updateCredits();
  groundNote = note === 'groundFallback' ? '벡터 지도를 그리지 못해 래스터 지도로 대신했습니다.'
    : note === 'vworldDown' ? '브이월드 지도가 응답하지 않아(점검 중이거나 키 문제) 공개 지도(OSM·Esri)로 대신 그렸습니다.' : '';
  if (groundNote) setStatus(groundNote);
}
let groundNote = '';

function updateCredits() {
  const parts = [groundCredit, '건물·지점 © OpenMapTiles © OpenStreetMap contributors', '지형 Terrarium (AWS)'];
  for (const [k, l] of Object.entries(poiLayers)) if (l.group.visible && l.items.length && l.source && l.source !== 'osm') parts.push({ kto: '© 한국관광공사', sbiz: '© 소상공인시장진흥공단', hira: '© 건강보험심사평가원', seoulbus: '© 서울특별시 버스정보' }[l.source] || '');
  if (route.result) parts.push(route.result.source === 'naver' ? '경로 © NAVER' : '경로 © OSRM / OpenStreetMap');
  $('credits').textContent = parts.filter(Boolean).join(' · ');
}

/** 옥상에 바닥 위성사진을 입힌다(바닥이 위성지도일 때만) */
function updateRoofs() { blayer?.setRoofMap(groundTex, frame?.half, state.ground === 'photo'); }

let bLabels = null;
function buildBuildings() {
  const old = blayer;
  blayer?.dispose();
  adoptBuildings(vec ? new BuildingLayer(vec.buildings, heightAt, { flat: flat2d() }) : null, old);
}
/** 만들어 둔 건물 레이어를 화면에 붙이고 지금 설정(용도 색·칠한 색·태양)을 입힌다 */
function adoptBuildings(nb, old = null) {
  bLabels?.dispose(); bLabels?.removeFromParent(); bLabels = null;
  blayer = nb;
  if (blayer?.mesh) { blayer.mesh.visible = state.buildings; world.add(blayer.mesh); }
  if (blayer) updateSun();
  updateRoofs();
  if (blayer) {
    blayer.usageOn = state.usage;
    blayer.usageEnabled = old?.usageEnabled || new Set(USAGE.map((u) => u.id));
    // 2D ↔ 3D 바꿀 때 칠한 색·선택을 그대로
    if (old && old.list === blayer.list) { blayer.paint = old.paint; blayer.paintOrder = old.paintOrder; blayer.selected = old.selected; }
    blayer.recolorAll();
    blayer.edgeMat?.resolution.set(viewport.clientWidth, viewport.clientHeight);
    blayer.updateSelOutline();
    if (flat2d()) { bLabels = buildingLabels(vec.buildings, getLang() === 'ko' ? 'ko' : 'en'); bLabels.visible = state.buildings; world.add(bLabels); }
  }
}

function resetCamera(kind = 'perspective') {
  const s = frame.size;
  if (state.view2d) setView2D(false, true);
  controls.target.set(0, 0, 0);
  if (kind === 'top') camera.position.set(0, s * 1.25, 0.01);
  else camera.position.set(-s * 0.22, s * 0.75, s * 0.95);
  persp.near = Math.max(0.5, s / 2000);
  persp.far = s * 30;
  persp.updateProjectionMatrix();
  controls.maxDistance = s * 3;
  controls.update();
}

function syncHash() {
  const parts = [`${state.lat.toFixed(5)},${state.lon.toFixed(5)},${state.size}`];
  if (state.placeName) parts.push(`n=${encodeURIComponent(state.placeName)}`);
  history.replaceState(null, '', `#${parts.join('&')}`);
}

// ───────────── 구역 미리 만들기(비행 중 다음 구역) ─────────────
/** 다음 화면 그리기까지 기다린다(탭이 가려져 그리기가 멈춰도 50 ms 뒤에는 넘어간다) */
const nextFrame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 50); });
/**
 * 구역 하나를 화면에 붙이지 않고 다 만든다: 지형·지면 그림·건물 자료 받기(동시에) → 지면·건물 메시 만들기.
 * 비행 중에는 앞쪽 구역을 이것으로 미리 만들어 두고, 구역 끝에서 installRegion으로 한 번에 바꾼다.
 */
async function prepareRegion(lat, lon, size, signal, { flat = false, onStep = () => {} } = {}) {
  const fr = new Frame(lat, lon, size);
  onStep(t('st.terrain'));
  const hp = loadHeights(fr, signal);
  const vp = loadVector(fr, signal).catch((e) => { if (e.name === 'AbortError') throw e; console.warn(e); return null; });
  const gp = loadGroundTex(fr, signal);
  gp.catch(() => {}); // 아래에서 기다린다(먼저 실패해도 처리되지 않은 거부로 남지 않게)
  const hts = await hp;
  const exag = state.exag;
  const hAt = (x, z) => (hts.raw(x, z) - hts.base) * exag;
  const prep = { lat, lon, size, frame: fr, heights: hts, exag, flat, vec: null, ground: null, groundObj: null, blayer: null };
  try {
    prep.groundObj = makeGround(fr, hAt);
    onStep(t('st.ground'));
    prep.ground = await gp;
    prep.groundObj.mesh.material.map = prep.groundObj.mesh.material.emissiveMap = prep.ground.tex;
    onStep(t('st.buildings'));
    prep.vec = await vp;
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    await nextFrame();
    // 건물 수천 동: 한 번에 8 ms씩 나눠 만들어 화면(비행)이 멈추지 않게
    prep.blayer = prep.vec ? await BuildingLayer.create(prep.vec.buildings, hAt, { flat }, { signal }) : null;
  } catch (e) { disposePrep(prep); throw e; }
  return prep;
}
function disposePrep(p) {
  if (!p) return;
  p.blayer?.dispose();
  if (p.groundObj) { p.groundObj.mesh.geometry.dispose(); p.groundObj.mesh.material.dispose(); disposeTree(p.groundObj.base); }
  p.ground?.tex.dispose();
}
/** 미리 만든 구역을 GPU(VRAM)에 올려 둔다: 1×1 화면에 한 번 그려 정점·텍스처를 보낸다 → 바꿀 때 끊김이 줄어든다 */
let warmRT = null;
async function gpuWarm(p) {
  renderer.initTexture(p.ground.tex); // 지면 그림(2048 px)을 먼저 따로
  await nextFrame();
  warmUpload([p.groundObj.mesh, p.groundObj.base]);
  await nextFrame();
  if (p.blayer?.mesh) warmUpload([p.blayer.mesh]);
}
function warmUpload(objs) {
  const sc = new THREE.Scene();
  const culled = [];
  for (const o of objs) { sc.add(o); o.traverse((c) => { culled.push([c, c.frustumCulled]); c.frustumCulled = false; }); }
  warmRT ??= new THREE.WebGLRenderTarget(1, 1);
  const prevTarget = renderer.getRenderTarget(), prevShadow = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  try { renderer.setRenderTarget(warmRT); renderer.render(sc, camera); }
  finally { renderer.setRenderTarget(prevTarget); renderer.shadowMap.autoUpdate = prevShadow; }
  for (const [c, f] of culled) c.frustumCulled = f;
  for (const o of objs) o.removeFromParent();
}
/** 미리 만든 구역을 화면에 붙인다(옛 구역은 지운다). 받는 일이 없어 곧바로 끝난다 */
function installRegion(prep, keepCamera) {
  frame = prep.frame;
  heights = prep.heights;
  vec = prep.vec;
  world.children.slice().forEach((c) => { c.removeFromParent(); disposeTree(c); });
  blayer?.dispose(); blayer = null;
  groundTex = null; // 옛 지면 그림은 위에서 재질과 함께 지웠다
  groundMesh = prep.groundObj.mesh;
  world.add(groundMesh, prep.groundObj.base);
  setGroundTex(prep.ground);
  selectAsset(null);
  target = { x: 0, z: 0, alt: 0, set: false };
  targetMarker.visible = false;
  if (!keepCamera) resetCamera();
  updateSun();
  if (prep.exag !== state.exag || prep.flat !== flat2d()) { prep.blayer?.dispose(); buildGroundMesh(); groundMesh.material.needsUpdate = true; buildBuildings(); }
  else adoptBuildings(prep.blayer);
}

// 비행 중 다음 구역: { lat, lon, size, ac, promise, prep }
let nextRegion = null;
function cancelNextRegion() {
  if (!nextRegion) return;
  nextRegion.ac.abort();
  disposePrep(nextRegion.prep);
  nextRegion = null;
}
/** 비행기가 지금 방향으로 가다 구역 끝(80%)에 닿는 곳을 구하고, 그 앞쪽에 생길 구역의 가운데(경위도) */
function predictNextCenter(pos, dir) {
  const lim = frame.half * 0.8;
  let tHit = Infinity;
  for (const [p, d] of [[pos.x, dir.x], [pos.z, dir.z]]) if (Math.abs(d) > 1e-6) tHit = Math.min(tHit, ((d > 0 ? lim : -lim) - p) / d);
  if (!Number.isFinite(tHit) || tHit < 0) tHit = 0;
  const ex = pos.x + dir.x * tHit, ez = pos.z + dir.z * tHit;
  return frame.toLonLat(ex + dir.x * frame.half * 0.55, ez + dir.z * frame.half * 0.55);
}
/** 다음 구역을 뒤에서 미리 받아 만들고 GPU에 올려 둔다 */
function prefetchNextRegion(pos, dir) {
  cancelNextRegion();
  const c = predictNextCenter(pos, dir), size = state.size, ac = new AbortController();
  const nr = (nextRegion = { lat: c.lat, lon: c.lon, size, ac, prep: null, t0: performance.now() });
  nr.promise = prepareRegion(c.lat, c.lon, size, ac.signal).then(async (p) => {
    if (nextRegion !== nr) { disposePrep(p); return null; }
    await gpuWarm(p);
    if (nextRegion !== nr) { disposePrep(p); return null; }
    nr.prep = p;
    console.info(`[flight] 다음 구역 미리 만듦 ${Math.round(performance.now() - nr.t0)} ms (${p.vec?.buildings.length ?? 0}동)`);
    return p;
  }).catch((e) => { if (e.name !== 'AbortError') console.warn('다음 구역 미리 만들기 실패', e); if (nextRegion === nr) nextRegion = null; return null; });
}
/** 미리 만든(또는 만드는 중인) 다음 구역이 지금 비행기 자리를 넉넉히 덮는지 */
function nextRegionFits(lat, lon) {
  if (!nextRegion || nextRegion.size !== state.size) return false;
  const f = nextRegion.prep?.frame ?? new Frame(nextRegion.lat, nextRegion.lon, nextRegion.size);
  const p = f.toLocal(lon, lat);
  return Math.abs(p.x) < f.half * 0.6 && Math.abs(p.z) < f.half * 0.6;
}

async function generate({ keepCamera = false, prepared = null } = {}) {
  const token = ++buildToken;
  abortCtl?.abort();
  abortCtl = new AbortController();
  const signal = abortCtl.signal;
  if (!prepared) cancelNextRegion();
  frame = prepared?.frame ?? new Frame(state.lat, state.lon, state.size);
  syncHash();
  if (nvActive) {
    // 새 구역에 맞는 2D 지도가 바뀌면(예: 한국 밖이라 네이버 → 구글) 바꿔 띄우고, 쓸 지도가 없으면 다 만든 뒤 지도책으로
    const p2 = prov2d();
    if (p2 === cur2d) nvSync();
    else if (p2) open2d({ lat: state.lat, lon: state.lon }, true).then(() => nvSync());
    else pendingAtlas = true;
  }
  locRegion();
  $('where').textContent = `${state.placeName ? state.placeName + ' · ' : ''}${state.lat.toFixed(5)}, ${state.lon.toFixed(5)} · ${state.size} m`;
  $('export').disabled = $('export-pdf').disabled = $('export-png').disabled = $('export-jpg').disabled = true;
  closeLoc(); closePoi();
  try {
    // 받기·만들기(미리 만든 구역이 있으면 건너뜀) → 한 번에 바꾸기
    const prep = prepared ?? await prepareRegion(state.lat, state.lon, state.size, signal, { flat: flat2d(), onStep: (m) => setStatus(m, true) });
    if (token !== buildToken) { if (!prepared) disposePrep(prep); return; }
    installRegion(prep, keepCamera);
    if (pendingAtlas) { pendingAtlas = false; if (nvActive) fallbackToAtlas('이곳은 네이버 지도가 자세히 보여 주지 않는 곳이라(구글 키도 없음) 2D를 지도책 모양으로 보여 드려요.'); }
    // 건물 원본 윤곽(OSM)으로 모양 다듬기 — 뒤에서 받아 오고, 오면 건물만 다시 만든다 (넓은 구역은 자료가 너무 커서 생략)
    if (vec && state.size <= 1500 && !flight.active) { // 비행 중에는 건물을 다시 만들며 끊기지 않게 생략
      osmBuildingOutlines(frame, signal).then((outlines) => {
        if (token !== buildToken) return;
        const n = applyDetailedOutlines(vec, frame, outlines);
        if (!n) return;
        buildBuildings();
        refreshPaintUI();
        renderStats();
        setStatus(`${$('status').textContent.replace(/ · 상세 윤곽.*$/, '')} · 상세 윤곽 ${n.toLocaleString()}동`);
      }).catch((e) => { if (e.name !== 'AbortError') console.warn('상세 윤곽 실패', e); });
    }
    assets.setFrame(frame, heightAt);
    placeMyMarker();
    if (busRouteActive) { busRoute.clear(); busRoute.setPath(busRouteActive.info.path, busRouteActive.color, frame, heightAt); pollBusPositions(); }
    memos.setFrame(frame, heightAt);
    route.setFrame(frame, heightAt);
    if (sv.isOpen) sv.place();
    applyPending();
    refreshPaintUI();
    if (state.usage) enableUsage(true);
    for (const k of ['tour', 'store', 'med', 'bus', 'subway']) if (layerOn(k)) enableLayer(k, true);
    const n = vec?.buildings.length ?? 0;
    const failNote = heights.failed ? ` · 지형 타일 ${heights.failed}/${heights.total} 실패(평지로 대체)` : '';
    setStatus((vec ? t('st.done', { n: n.toLocaleString() }) : '건물 데이터를 받지 못했습니다') + failNote);
    renderStats();
    $('export').disabled = $('export-pdf').disabled = $('export-png').disabled = $('export-jpg').disabled = false;
  } catch (e) {
    if (e.name === 'AbortError') return;
    console.error(e);
    setStatus(`오류: ${e.message || e}`);
  }
}

function applyPending() {
  if (pending.camera) {
    const [x, y, z, tx, ty, tz] = pending.camera;
    camera.position.set(x, y, z); controls.target.set(tx, ty, tz); controls.update();
  }
  if (pending.paint && blayer) for (const [i, c] of pending.paint) if (blayer.list[i]) blayer.setPaint(i, c);
  pending = { camera: null, paint: null };
}

function renderStats() {
  const b = vec?.buildings ?? [];
  const tall = b.reduce((m, x) => Math.max(m, x.h), 0);
  const rows = [
    ['범위', `${state.size} m × ${state.size} m (${(state.size * state.size / 1e6).toFixed(2)} km²)`],
    ['건물', `${b.length.toLocaleString()}동 · 가장 높은 건물 ${tall.toFixed(0)} m`],
    ['지점(POI)', `${(vec?.pois.length ?? 0).toLocaleString()}곳`],
    ['해발 고도', `${heights.base.toFixed(0)} m (중심)`],
    ['지형 과장', `×${state.exag}`],
    ['에셋 · 메모', `${assets.records.length}개 · ${memos.list.length}개`],
    ['삼각형', `${(renderer.info.render.triangles || 0).toLocaleString()}`],
  ];
  $('stats').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

// ───────────────────────── 태양 ─────────────────────────
const fmtMin = (m) => (m == null ? '—' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`);
function sunTimeMs() {
  const [y, m, d] = state.date.split('-').map(Number);
  return Date.UTC(y, m - 1, d) + (state.minutes - tzOffset(state.lon) * 60) * 60000;
}
function updateSun() {
  let { az, el } = sunPosition(sunTimeMs(), state.lat, state.lon);
  if (state.sunManual) { az = state.sunAz; el = state.sunEl; }
  const elc = Math.max(el, 2);
  const r = Math.PI / 180;
  const dir = new THREE.Vector3(Math.cos(elc * r) * Math.sin(az * r), Math.sin(elc * r), -Math.cos(elc * r) * Math.cos(az * r));
  const s = frame.size;
  sun.position.copy(dir.multiplyScalar(s * 1.5));
  sun.target.position.set(0, 0, 0);
  const cam = sun.shadow.camera;
  cam.left = cam.bottom = -s * 0.75; cam.right = cam.top = s * 0.75;
  cam.near = 1; cam.far = s * 4;
  cam.updateProjectionMatrix();
  const day = THREE.MathUtils.clamp(el / 25, 0, 1);
  const night = el < -4;
  sun.intensity = night ? 0 : 0.4 + 2.2 * day;
  sun.color.setHSL(0.09, 0.6 - day * 0.4, 0.6 + day * 0.3);
  hemi.intensity = night ? 0.35 : 0.5 + 0.5 * day;
  const top = new THREE.Color().setHSL(0.585, 0.45 + day * 0.15, night ? 0.08 : 0.3 + day * 0.32);
  const hor = new THREE.Color().setHSL(0.56 - (1 - day) * 0.5 * (night ? 0 : 1) * 0.1, 0.3 + day * 0.1, night ? 0.16 : 0.62 + day * 0.24);
  paintSky(`#${top.getHexString()}`, `#${hor.getHexString()}`);
  scene.background = skyTex;
  scene.fog.color.copy(hor);
  scene.fog.near = s * 1.6; scene.fog.far = s * 7;
  renderer.shadowMap.enabled = state.shadows;
  sun.castShadow = state.shadows && !night;
  blayer?.setNight(THREE.MathUtils.clamp((2 - el) / 8, 0, 1)); // 해가 지평선 근처부터 창에 불
  $('sun-out').textContent = `${fmtMin(state.minutes)} · ${el.toFixed(0)}° / ${az.toFixed(0)}°`;
  $('sun-time').value = state.minutes;
  $('sun-date').value = state.date;
  $('sun-el-out').textContent = `${state.sunEl}°`; $('sun-az-out').textContent = `${state.sunAz}°`;
  const rs = riseSet(state.date, state.lat, state.lon);
  $('sun-rise').textContent = `${t('sun.rise')} ${fmtMin(rs.rise)}`;
  $('sun-set').textContent = `${t('sun.set')} ${fmtMin(rs.set)}`;
  for (const b of document.querySelectorAll('#sun-presets button')) {
    const y = state.date.slice(0, 4);
    b.classList.toggle('on', PRESETS[b.dataset.preset](y) === state.date);
  }
}
let sunTimer = 0;
function sunPlay(on) {
  clearInterval(sunTimer); sunTimer = 0;
  $('sun-play').textContent = on ? '⏸' : '▶';
  if (!on) return;
  const rs = riseSet(state.date, state.lat, state.lon);
  const from = rs.rise ?? 360, to = rs.set ?? 1140;
  if (state.minutes < from || state.minutes >= to) state.minutes = from;
  state.sunManual = false; $('sun-manual').checked = false; $('sun-adv').hidden = true;
  sunTimer = setInterval(() => {
    state.minutes += 3;
    if (state.minutes > to) state.minutes = from;
    updateSun();
  }, 50);
}

// ───────────────────────── 카메라 (2D·폭 맞춤) ─────────────────────────
function setOrthoFrustum(halfW) {
  const w = viewport.clientWidth || 1, h = viewport.clientHeight || 1;
  ortho.left = -halfW; ortho.right = halfW; ortho.top = halfW * (h / w); ortho.bottom = -halfW * (h / w);
  ortho.updateProjectionMatrix();
}
function setView2D(on, silent = false) {
  state.view2d = on;
  const tgt = controls.target.clone();
  if (on) {
    setOrthoFrustum(frame.half * 1.05);
    ortho.zoom = 1;
    ortho.position.set(tgt.x, frame.size * 3, tgt.z + 0.001);
    ortho.up.set(0, 1, 0);
    camera = ortho;
    controls.minPolarAngle = controls.maxPolarAngle = 0;
    controls.enableRotate = false;
  } else {
    camera = persp;
    controls.minPolarAngle = 0; controls.maxPolarAngle = Math.PI * 0.495;
    controls.enableRotate = true;
    if (!silent) camera.position.set(tgt.x - frame.size * 0.22, frame.size * 0.75, tgt.z + frame.size * 0.95);
  }
  controls.object = camera;
  tcontrols.camera = camera;
  controls.update();
  $('view-toggle').textContent = on ? '3D' : '2D';
  $('view-toggle').setAttribute('aria-pressed', String(on));
}
function fitWidth() {
  if (state.view2d) { ortho.zoom = 1; setOrthoFrustum(frame.half * 1.02); controls.target.set(0, 0, 0); ortho.position.set(0, frame.size * 3, 0.001); controls.update(); return; }
  const dir = camera.position.clone().sub(controls.target).normalize();
  const vfov = (persp.fov * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * persp.aspect);
  const d = (frame.half * 1.05) / Math.tan(hfov / 2) + frame.half * Math.abs(dir.y) * 0.3;
  controls.target.set(0, 0, 0);
  camera.position.copy(dir.multiplyScalar(d));
  controls.update();
}

// ───────────────────────── 렌더 루프 ─────────────────────────
function resize() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  persp.aspect = w / h;
  persp.updateProjectionMatrix();
  if (state.view2d) setOrthoFrustum((ortho.right - ortho.left) / 2);
  route.resize(w, h);
  subwayLines.resize(w, h);
  blayer?.edgeMat?.resolution.set(w, h);
  busRoute.resize(w, h);
  if (svEye) applyEyeOffset();
}
new ResizeObserver(resize).observe(viewport);
const flightClock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const fdt = flightClock.getDelta();
  if (flight?.active) flight.update(fdt); else controls.update();
  blayer?.tick(performance.now() / 1000);
  busRoute.tick(fdt ?? 0.016);
  try { updateCompass(); } catch (e) { console.error(e); } // 나침반·위치 지도에서 오류가 나도 3D 그리기는 멈추지 않는다
  tickMyMarker();
  if (targetMarker.visible) {
    const d = state.view2d ? frame.size / ortho.zoom / 3 : camera.position.distanceTo(targetMarker.position);
    targetMarker.scale.setScalar(THREE.MathUtils.clamp(d / 250, 0.6, 6));
  }
  renderer.render(scene, camera);
  overlay.update(camera, viewport.clientWidth, viewport.clientHeight);
});

// ───────────────────────── 지도 누르기 ─────────────────────────
const ray = new THREE.Raycaster();
ray.params.Line2 = { threshold: 8 };
const ndc = new THREE.Vector2();
function castAt(e, objs) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  return ray.intersectObjects(objs.filter(Boolean), true).filter((h) => {
    for (let o = h.object; o; o = o.parent) if (!o.visible) return false;
    return true;
  });
}
const visiblePoiGroups = () => Object.values(poiLayers).filter((l) => l.group.visible).map((l) => l.group);
/** 무엇을 눌렀는지 */
function hitTest(e) {
  const hits = castAt(e, [...route.pickables(), ...visiblePoiGroups(), assetGroup, blayer?.mesh?.visible ? blayer.mesh : null, groundMesh]);
  const h = hits[0];
  if (!h) return null;
  const o = h.object;
  if (o.userData.routeMarker) return { type: 'routeMarker', which: o.userData.routeMarker, hit: h };
  if (o.userData.routeLine) return { type: 'routeLine', hit: h };
  if (o.userData.poi) return { type: 'poi', poi: o.userData.poi, hit: h };
  for (let a = o; a; a = a.parent) if (a.userData.assetId !== undefined) return { type: 'asset', id: a.userData.assetId, hit: h };
  if (blayer && o === blayer.mesh) {
    // 지붕 위 점의 땅 위치 (메모·에셋을 지붕에 놓기 위해 높이도 함께)
    return { type: 'building', i: blayer.pick(h.faceIndex), hit: h };
  }
  return { type: 'ground', hit: h };
}

let downAt = null, dragMarker = null, pickRoute = null, multiMode = false;
renderer.domElement.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY };
  hideMenu();
  if (e.button !== 0) return;
  const hm = castAt(e, route.pickables().filter((o) => o.userData.routeMarker))[0];
  if (hm) { dragMarker = hm.object.userData.routeMarker; controls.enabled = false; renderer.domElement.setPointerCapture(e.pointerId); }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragMarker) return;
  const h = castAt(e, [groundMesh])[0];
  if (h) { route.set(dragMarker, frame.toLonLat(h.point.x, h.point.z)); }
});
renderer.domElement.addEventListener('pointerup', async (e) => {
  if (dragMarker) {
    const which = dragMarker;
    dragMarker = null; controls.enabled = true;
    updateRouteLabels(which);
    runRoute();
    return;
  }
  const pressedGizmo = tcPressed;
  tcPressed = false;
  if (!downAt || pressedGizmo || e.button !== 0) return;
  if (flight?.active) return;
  if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return;
  const hit = hitTest(e);
  if (!hit) return;
  const p = hit.hit.point;
  if (pickRoute) {
    const which = pickRoute;
    setPickRoute(null);
    route.set(which, frame.toLonLat(p.x, p.z));
    updateRouteLabels(which);
    runRoute();
    return;
  }
  if (svPick || (sv.isOpen && ['ground', 'building', 'poi'].includes(hit.type))) {
    const q = hit.type === 'poi' ? { x: hit.poi.x, z: hit.poi.z } : p;
    const ll = frame.toLonLat(q.x, q.z);
    if (svEye) leaveEye();
    openStreetView(ll.lat, ll.lon, sv.isOpen ? sv.pov : undefined);
    return;
  }
  if (hit.type === 'poi') { openPoi(hit.poi); return; }
  if (hit.type === 'asset') { selectAsset(hit.id); return; }
  if (hit.type === 'routeMarker' || hit.type === 'routeLine') return;
  selectAsset(null);
  setTarget(p);
  if (hit.type === 'building') {
    if (e.ctrlKey || e.metaKey || multiMode) { blayer.select([hit.i], true); updateMulti(); }
    else { blayer.select([hit.i]); updateMulti(); openLoc(p, hit.i); }
  } else {
    if (!multiMode) { blayer?.select([]); updateMulti(); }
    openLoc(p, null);
  }
});
renderer.domElement.addEventListener('dblclick', (e) => {
  const hit = hitTest(e);
  if (!hit || !['ground', 'building'].includes(hit.type)) return;
  addMemoAt(hit.hit.point);
});
renderer.domElement.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 5) return; // 오른쪽 끌기(이동)였음
  const hit = hitTest(e);
  if (!hit) return;
  openMenuFor(hit, e);
});
window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAsset) { assets.remove([selectedAsset]); selectAsset(null); }
  else if (e.key === 'Escape') { hideMenu(); setPickRoute(null); selectAsset(null); blayer?.select([]); multiMode = false; updateMulti(); closeLoc(); closePoi(); }
  else if ((e.key === 'r' || e.key === 'R') && selectedAsset) {
    const rec = assets.get(selectedAsset);
    assets.update(selectedAsset, { rot: ((rec.rot ?? 0) + (e.shiftKey ? -15 : 15)) % 360 });
    selBox?.update();
  }
});

function setTarget(p) {
  target = { x: p.x, z: p.z, alt: Math.max(0, p.y - heightAt(p.x, p.z)), set: true };
  targetMarker.position.set(p.x, p.y + 0.3, p.z);
  targetMarker.visible = true;
}
function addMemoAt(p) {
  const m = memos.add(p.x, p.z, Math.max(0, p.y - heightAt(p.x, p.z)));
  if (!m) setStatus(`핀 메모는 50개까지 둘 수 있습니다. 하나를 지우고 다시 꽂아 주세요.`);
  renderStats();
}

// ───────────────────────── 오른쪽 클릭 메뉴 ─────────────────────────
const menuEl = $('ctx-menu');
function hideMenu() { menuEl.hidden = true; }
function showMenu(e, items) {
  menuEl.replaceChildren(...items.map((it) => {
    if (it === '-') return Object.assign(document.createElement('hr'), {});
    if (it.swatches) {
      const row = document.createElement('div');
      row.className = 'swatches';
      for (const s of it.swatches) {
        const b = document.createElement('button');
        b.type = 'button'; b.title = s.title; b.style.background = s.color;
        if (s.none) { b.classList.add('none'); b.textContent = '⟲'; }
        b.addEventListener('click', () => { hideMenu(); s.run(); });
        row.append(b);
      }
      return row;
    }
    if (it.label && !it.run) { const d = document.createElement('div'); d.className = 'mh'; d.textContent = it.label; return d; }
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = it.label;
    b.addEventListener('click', () => { hideMenu(); it.run(); });
    return b;
  }));
  menuEl.hidden = false;
  const r = viewport.getBoundingClientRect();
  const x = Math.min(e.clientX - r.left, r.width - menuEl.offsetWidth - 6), y = Math.min(e.clientY - r.top, r.height - menuEl.offsetHeight - 6);
  menuEl.style.left = `${Math.max(4, x)}px`; menuEl.style.top = `${Math.max(4, y)}px`;
}
const streetLinks = (lat, lon) => [
  ...(statusCache.naverPano ? [{ label: '🚶 거리뷰 크게 보기', run: () => openStreetView(lat, lon) }] : []),
  { label: '네이버 지도 거리뷰 ↗', run: () => window.open(`https://map.naver.com/p?c=${lon},${lat},18,0,0,0,dh`, '_blank', 'noopener') },
  { label: '카카오맵 로드뷰 ↗', run: () => window.open(`https://map.kakao.com/link/roadview/${lat},${lon}`, '_blank', 'noopener') },
  { label: 'Google 스트리트뷰 ↗', run: () => window.open(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}`, '_blank', 'noopener') },
];
function openMenuFor(hit, e) {
  const p = hit.hit.point;
  const ll = frame.toLonLat(p.x, p.z);
  const routeItems = [
    { label: t('loc.fromHere'), run: () => { route.set('start', ll); updateRouteLabels('start'); openRoute(); runRoute(); } },
    { label: t('loc.toHere'), run: () => { route.set('goal', ll); updateRouteLabels('goal'); openRoute(); runRoute(); } },
  ];
  if (hit.type === 'routeLine' || hit.type === 'routeMarker') {
    return showMenu(e, [
      { label: t('route.lineColor') },
      { swatches: ['#FF8FAB', '#FFE9A0', '#9EC5F7', '#8FDCCF', '#A8E0A0', '#C9A7F2', '#FFFFFF', '#5B6470'].map((c) => ({ color: c, title: c, run: () => route.setStyle({ color: c }) })) },
      { label: t('route.lineWidth') },
      { label: '가늘게', run: () => route.setStyle({ width: 3 }) }, { label: '보통', run: () => route.setStyle({ width: 6 }) }, { label: '굵게', run: () => route.setStyle({ width: 11 }) },
      '-', { label: t('route.swap'), run: () => { route.swap(); updateRouteLabels('start'); updateRouteLabels('goal'); runRoute(); } },
      { label: t('route.clear'), run: () => clearRoute() },
    ]);
  }
  if (hit.type === 'asset') {
    selectAsset(hit.id);
    const rec = assets.get(hit.id);
    return showMenu(e, [
      { label: assets.label(rec) },
      { label: '15° 돌리기', run: () => { assets.update(rec.id, { rot: ((rec.rot ?? 0) + 15) % 360 }); selBox?.update(); } },
      { label: '크게', run: () => { assets.update(rec.id, { scale: (rec.scale ?? 1) * 1.5 }); selBox?.update(); } },
      { label: '작게', run: () => { assets.update(rec.id, { scale: (rec.scale ?? 1) / 1.5 }); selBox?.update(); } },
      { label: '삭제', run: () => { assets.remove([rec.id]); selectAsset(null); } },
    ]);
  }
  if (hit.type === 'building') {
    if (!blayer.selected.has(hit.i)) { blayer.select([hit.i]); updateMulti(); }
    const ids = [...blayer.selected];
    return showMenu(e, [
      { label: `${t('paint.title')} (${ids.length}채)` },
      { swatches: [...PAINT_COLORS.map((c) => ({ color: c.color, title: c.ko, run: () => paintBuildings(ids, c.id) })), { color: '#ddd', title: t('paint.original'), none: true, run: () => paintBuildings(ids, null) }] },
      { label: t('multi.start'), run: () => { multiMode = true; updateMulti(); } },
      '-',
      { label: '건물 내 상가 조회', run: () => openLoc(p, hit.i, 'store') },
      { label: '건물 내 병원 조회', run: () => openLoc(p, hit.i, 'med') },
      ...routeItems,
      { label: t('loc.memo'), run: () => addMemoAt(p) },
      '-', ...streetLinks(ll.lat, ll.lon),
    ]);
  }
  showMenu(e, [
    ...routeItems,
    { label: t('loc.memo'), run: () => addMemoAt(p) },
    { label: t('loc.regen'), run: () => goTo(ll.lat, ll.lon, '') },
    '-', ...streetLinks(ll.lat, ll.lon),
  ]);
}
function memoMenu(m, e) {
  showMenu(e, [
    { label: '메모 색' },
    { swatches: MEMO_COLORS.map((c) => ({ color: c, title: c, run: () => memos.setStyle(m.id, { color: c }) })) },
    { label: '크기' },
    { label: '작게', run: () => memos.setStyle(m.id, { size: 'small' }) }, { label: '보통', run: () => memos.setStyle(m.id, { size: 'normal' }) }, { label: '크게', run: () => memos.setStyle(m.id, { size: 'large' }) },
    '-',
    { label: '메모 고치기', run: () => memos.edit(m.id) },
    { label: '이 모양을 모든 메모에', run: () => memos.applyAll(m) },
    { label: '이 메모 지우기', run: () => { memos.remove(m.id); renderStats(); } },
    { label: '메모 모두 지우기', run: () => { if (confirm('핀 메모를 모두 지울까요?')) { memos.removeAll(); renderStats(); } } },
  ]);
}

// ───────────────────────── 건물 칠하기·여러 건물 ─────────────────────────
function paintBuildings(ids, color) {
  if (!blayer) return 0;
  for (const i of ids) blayer.setPaint(i, color);
  blayer.select([]);
  multiMode = false; updateMulti();
  refreshPaintUI();
  return ids.length;
}
function updateMulti() {
  const n = blayer?.selected.size ?? 0;
  $('multi-bar').hidden = !multiMode;
  $('multi-status').textContent = `${n}채 선택 · 건물을 눌러 더하고 빼기`;
}
$('multi-done').addEventListener('click', () => { multiMode = false; updateMulti(); });
$('multi-clear').addEventListener('click', () => { blayer?.select([]); updateMulti(); });

const buildingName = (b) => b.reg?.items?.find((x) => x.name)?.name || b.name || '';
function buildingLine(b) {
  const nm = buildingName(b);
  const inside = !nm && b.pois.find((p) => p.name)?.name;
  return [nm || (inside ? `건물 #${b.i} (${inside} 등)` : `건물 #${b.i}`), lname(USAGE_BY_ID[b.usage] || USAGE_BY_ID.unknown), `${b.h.toFixed(0)} m`].join(' · ');
}
function refreshPaintUI() {
  overlay.clear((it) => it.markNo);
  const nums = blayer ? blayer.numbers() : [];
  $('paint-card').hidden = !nums.length;
  $('paint-title').textContent = `${t('paint.title')} (${nums.length}채)`;
  $('paint-list').replaceChildren(...nums.map(({ i, color, n }) => {
    const b = blayer.list[i];
    const li = document.createElement('li');
    li.innerHTML = `<i class="num" style="--c:${esc(paintColor(color))}">${n}</i><span></span>`;
    li.querySelector('span').textContent = buildingLine(b);
    li.addEventListener('click', () => { blayer.select([i]); controls.target.set(b.cx, b.top * 0.5, b.cz); });
    return li;
  }));
  for (const { i, color, n } of nums) {
    const b = blayer.list[i];
    const el = document.createElement('div');
    el.className = 'mark-no';
    el.style.setProperty('--c', paintColor(color));
    el.textContent = n;
    el.title = buildingLine(b);
    el.addEventListener('click', (e) => { e.stopPropagation(); blayer.select([i]); });
    const it = overlay.add(el, new THREE.Vector3(b.cx, b.top + 2, b.cz));
    it.markNo = true;
    it.hidden = !state.marks;
  }
}
$('paint-clear').addEventListener('click', () => { blayer?.clearPaint(); refreshPaintUI(); });
$('paint-fold').addEventListener('click', () => $('paint-card').classList.toggle('folded'));
$('paint-pdf').addEventListener('click', () => savePdf());

// ───────────────────────── 건물 용도 ─────────────────────────
let usageAbort = null;
function enableUsage(on) {
  state.usage = on;
  $('usage').checked = on;
  $('usage-options').hidden = !on;
  if (!blayer) return;
  blayer.usageOn = on;
  blayer.recolorAll();
  if (!on) return;
  renderUsageLegend();
  if (!vec.osmTagged) {
    usageAbort?.abort(); usageAbort = new AbortController();
    $('usage-note').textContent = 'OSM 건물 태그로 용도를 보충하는 중…';
    const myVec = vec;
    osmBuildingTags(frame, vec.index, usageAbort.signal).then((list) => {
      if (vec !== myVec) return;
      vec.osmTagged = true;
      let n = 0;
      for (const r of list) {
        const b = vec.buildings[r.i];
        if (r.name && !b.name) b.name = r.name;
        if (r.levels) b.levels = r.levels;
        if (r.usage && b.usageSrc !== 'register') { b.usage = r.usage; b.usageSrc = 'osm'; n++; }
      }
      blayer.recolorAll();
      renderUsageLegend(n);
    }).catch((e) => {
      if (e.name === 'AbortError') return;
      console.warn('overpass', e);
      $('usage-note').textContent = 'OSM 건물 태그를 받지 못했습니다(서버 혼잡). 건물 안 시설·토지이용으로 어림한 용도만 보입니다.';
    });
  }
}
function renderUsageLegend(tagged) {
  const counts = {};
  for (const b of vec.buildings) counts[b.usage] = (counts[b.usage] || 0) + 1;
  const present = USAGE.filter((u) => counts[u.id]);
  $('usage-legend').replaceChildren(...present.map((u) => {
    const l = document.createElement('label');
    l.className = 'lg';
    l.innerHTML = `<input type="checkbox" ${blayer.usageEnabled.has(u.id) ? 'checked' : ''}/><i style="background:${u.color}"></i><span></span><em>${counts[u.id]}</em>`;
    l.querySelector('span').textContent = lname(u);
    l.querySelector('input').addEventListener('change', (e) => {
      if (e.target.checked) blayer.usageEnabled.add(u.id); else blayer.usageEnabled.delete(u.id);
      blayer.recolorAll();
    });
    return l;
  }));
  const known = vec.buildings.length - (counts.unknown || 0);
  const src = { poi: 0, landuse: 0, osm: 0, register: 0 };
  for (const b of vec.buildings) if (b.usageSrc) src[b.usageSrc]++;
  $('usage-note').textContent = `용도를 아는 건물 ${known}동, 정보 없음 ${counts.unknown || 0}동. 근거: OSM 태그 ${src.osm}, 건물 안 시설 ${src.poi}, 토지이용 추정 ${src.landuse}${src.register ? `, 건축물대장 ${src.register}` : ''}동.${tagged === undefined ? '' : ''} 건물을 누르면${serverHas('register') ? ' 건축물대장으로' : ''} 자세히 볼 수 있습니다.`;
}
let statusCache = {};
serverStatus().then((s) => { statusCache = s; afterStatus(); });
const serverHas = (k) => !!statusCache[k];
$('usage').addEventListener('change', () => enableUsage($('usage').checked));
$('usage-all').addEventListener('click', () => { blayer.usageEnabled = new Set(USAGE.map((u) => u.id)); blayer.recolorAll(); renderUsageLegend(); });
$('usage-none').addEventListener('click', () => { blayer.usageEnabled.clear(); blayer.recolorAll(); renderUsageLegend(); });
$('usage-fold').addEventListener('click', () => {
  const folded = $('usage-legend').classList.toggle('folded');
  $('usage-fold').textContent = t(folded ? 'usage.unfold' : 'usage.fold');
});

// ───────────────────────── 관광·상가·의료·버스 ─────────────────────────
const LAYER_UI = {
  tour: { box: 'tour', opts: 'tour-options', note: 'tour-note', cats: TOUR_CATS, color: () => '#8FD9CC', icon: (c) => c.icon, stateKey: 'tour' },
  store: { box: 'store', opts: 'store-options', note: 'store-note', cats: STORE_CATS, color: (c) => c.color, icon: (c) => ({ food: '🍴', retail: '🛍️', service: '✂️', health: '💊', lodging: '🏨', realestate: '🏠', education: '📚', leisure: '🎭', other: '•' })[c.id], stateKey: 'store' },
  med: { box: 'medical', opts: 'medical-options', note: 'medical-note', cats: MED_KINDS, color: (c) => c.color, icon: (c) => c.icon, stateKey: 'medical' },
  bus: { box: 'bus', opts: 'bus-options', note: 'bus-note', cats: [{ id: 'bus_stop', ko: '버스 정류장', en: 'Bus stop', color: '#9DBFF2', icon: '🚌' }, { id: 'bus_station', ko: '버스 터미널', en: 'Bus station', color: '#9DBFF2', icon: '🚏' }], color: (c) => c.color, icon: (c) => c.icon, stateKey: 'bus' },
  subway: { box: 'subway', opts: 'subway-options', note: 'subway-note', cats: [{ id: 'subway_station', ko: '지하철역', en: 'Subway station', color: '#B9A6F0', icon: '🚇' }, { id: 'rail_station', ko: '기차역', en: 'Rail station', color: '#A8D8C8', icon: '🚆' }, { id: 'subway_exit', ko: '지하철 출구', en: 'Subway exit', color: '#D9D2F7', icon: '🚪', off: true }, { id: 'subway_line', ko: '노선', en: 'Lines', color: '#B9A6F0', icon: '〰', virtual: true }, { id: 'subway_name', ko: '역 이름', en: 'Station names', color: '#ffffff', icon: '가', virtual: true }], color: (c) => c.color, icon: (c) => c.icon, stateKey: 'subway' },
};
const SRC_NAME = { osm: 'OpenStreetMap', kto: '한국관광공사 TourAPI', sbiz: '소상공인시장진흥공단', hira: '건강보험심사평가원', seoulbus: '서울특별시 버스정보' };
const GOV_HINT = { tour: '한국관광공사', store: '소상공인 상가정보', med: '심평원 병원·약국', bus: '서울 버스(실시간 도착)' };
const layerOn = (k) => state[LAYER_UI[k].stateKey];
const layerAborts = {};
let subwayCache = {};
async function enableLayer(kind, on) {
  const ui = LAYER_UI[kind];
  state[ui.stateKey] = on;
  $(ui.box).checked = on;
  const L = poiLayers[kind];
  L.setVisible(on);
  if (kind === 'subway') { subwayLines.setVisible(on && (!L.enabled || L.enabled.has('subway_line'))); subwayLines.setLabelsVisible(on && (!L.enabled || L.enabled.has('subway_name'))); }
  if (ui.opts) $(ui.opts).hidden = !on;
  if (!on) { $(ui.note).textContent = ''; updateCredits(); return; }
  if (!vec) return;
  layerAborts[kind]?.abort();
  const ac = (layerAborts[kind] = new AbortController());
  $(ui.note).textContent = t('loc.loading');
  try {
    let { source, list, error } = kind === 'subway' ? { source: 'osm', list: [] } : await layerPois(kind, frame, vec.pois, ac.signal);
    if (ac.signal.aborted) return;
    let sub = null;
    if (kind === 'subway') {
      try {
        if (subwayCache.frame !== frame || !subwayCache.data) {
          $(ui.note).textContent = '지하철 정보 불러오는 중…';
          subwayCache = { frame, data: await subwayData(frame, ac.signal) };
        }
        sub = subwayCache.data;
      } catch (e) { if (ac.signal.aborted) return; console.warn('지하철 정보 실패', e); error = [error, '지하철 정보(OpenStreetMap) 서버 응답 없음'].filter(Boolean).join(' · '); }
      if (ac.signal.aborted) return;
      if (sub) {
        const local = [...sub.stations, ...sub.exits].map((p) => ({ ...p, ...frame.toLocal(p.lon, p.lat) })).filter((p) => frame.contains(p.x, p.z));
        list = local;
        subwayLines.set(sub.lines, frame, heightAt);
        subwayLines.setLabels(sub.stations.filter((s) => frame.contains(frame.toLocal(s.lon, s.lat).x, frame.toLocal(s.lon, s.lat).z)), frame, heightAt);
      }
    }
    L.source = source;
    const catOf = (p) => ui.cats.find((c) => c.id === p.layers[kind]);
    L.set(list, (p) => {
      const c = catOf(p);
      return c ? { icon: ui.icon(c), color: p.lines?.[0]?.color || ui.color(c), cat: c.id } : null;
    }, heightAt, (p) => (p.building != null && blayer ? blayer.list[p.building].top : null));
    const counts = L.counts();
    if (ui.opts) {
      if (!L.enabled) L.enabled = new Set(ui.cats.filter((c) => !c.off).map((c) => c.id));
      L.setEnabled(L.enabled);
      if (kind === 'subway') { counts.subway_line = sub?.lines.length || 0; counts.subway_name = sub?.stations.length || 0; subwayLines.setVisible(L.enabled.has('subway_line')); subwayLines.setLabelsVisible(L.enabled.has('subway_name')); }
      $(ui.opts).replaceChildren(...ui.cats.map((c) => {
        const l = document.createElement('label');
        l.className = 'lg' + (counts[c.id] ? '' : ' empty');
        l.innerHTML = `<input type="checkbox" ${L.enabled.has(c.id) ? 'checked' : ''}/><i style="background:${ui.color(c)}">${ui.icon(c)}</i><span></span><em>${counts[c.id] || 0}</em>`;
        l.querySelector('span').textContent = lname(c) + (c.govOnly && source === 'osm' ? ' (공공데이터 전용)' : '');
        l.querySelector('input').addEventListener('change', (e) => {
          if (e.target.checked) L.enabled.add(c.id); else L.enabled.delete(c.id);
          L.setEnabled(L.enabled);
          if (c.id === 'subway_line') subwayLines.setVisible(e.target.checked);
          if (c.id === 'subway_name') subwayLines.setLabelsVisible(e.target.checked);
        });
        return l;
      }));
    }
    const total = L.items.length;
    if (kind === 'subway') { $(ui.note).textContent = sub ? `역 ${sub.stations.length} · 출구 ${sub.exits.length} · 노선 ${sub.lines.length} · 출처: OpenStreetMap${serverHas('subwayLive') ? ' + 서울 실시간 지하철' : ''}` : `지하철 정보를 불러오지 못했습니다${error ? `: ${error}` : ''}`; updateCredits(); return; }
    $(ui.note).textContent = `${total.toLocaleString()}곳 · 출처: ${SRC_NAME[source]}${source === 'osm' ? ` (공공데이터 키를 넣으면 ${GOV_HINT[kind]} 자료로 바뀝니다)` : ''}${error ? ` · 공공데이터 오류: ${error}` : ''}`;
    updateCredits();
  } catch (e) {
    if (e.name === 'AbortError') return;
    $(ui.note).textContent = `불러오지 못했습니다: ${e.message}`;
  }
}
for (const k of Object.keys(LAYER_UI)) $(LAYER_UI[k].box).addEventListener('change', (e) => enableLayer(k, e.target.checked));

// ───────────────────────── 선택한 위치 창 ─────────────────────────
let locToken = 0;
function closeLoc() { $('loc-window').hidden = true; locToken++; }
function dl(rows) { return rows.filter(([, v]) => v != null && v !== '').map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join(''); }
async function openLoc(p, bi, focus) {
  const token = ++locToken;
  const win = $('loc-window');
  win.hidden = false; win.classList.remove('min');
  const ll = frame.toLonLat(p.x, p.z);
  win.dataset.lat = ll.lat; win.dataset.lon = ll.lon;
  win._point = p.clone();
  const b = bi != null ? blayer.list[bi] : null;
  const info = $('loc-info'), extra = $('loc-extra');
  const base = () => [
    [t('loc.latlon'), `${ll.lat.toFixed(6)}, ${ll.lon.toFixed(6)}`],
    [t('loc.elev'), `${elevAt(p.x, p.z).toFixed(1)} m`],
    [t('loc.address'), esc(win._addr ?? t('loc.loading'))],
  ];
  const bRows = () => !b ? [] : [
    [t('loc.building'), esc(buildingName(b) || `#${b.i}`)],
    [t('loc.use'), `<i class="sw" style="background:${USAGE_BY_ID[b.usage].color}"></i>${esc(lname(USAGE_BY_ID[b.usage]))} <small class="muted">${esc({ register: '건축물대장', osm: 'OSM 태그', poi: '건물 안 시설로 추정', landuse: '토지이용으로 추정' }[b.usageSrc] || '')}</small>`],
    [t('loc.height'), (() => {
      const fl = b.reg?.items?.[0]?.floors, regH = b.reg?.items?.[0]?.height;
      const base = `${b.h.toFixed(1)} m <small class="muted">(3D 모델)</small>`;
      if (regH) return `${regH} m <small class="muted">(건축물대장)</small> · ${base}`;
      if (fl && b.h < fl * 2.5) return `약 ${Math.round(fl * 3.3)} m <small class="muted">(지상 ${fl}층 기준 추정)</small> · ${base}`;
      return base;
    })()],
    [t('loc.floors'), b.reg?.items?.[0]?.floors ? `지상 ${b.reg.items[0].floors}층${b.reg.items[0].basement ? ` / 지하 ${b.reg.items[0].basement}층` : ''}` : b.levels ? `${b.levels}층 (OSM)` : null],
    [t('loc.approved'), b.reg?.items?.[0]?.approved ? esc(b.reg.items[0].approved.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')) : null],
    ['구조 · 연면적', b.reg?.items?.[0]?.structure ? esc(`${b.reg.items[0].structure} · ${b.reg.items[0].area?.toLocaleString() ?? '?'} m²`) : null],
  ];
  win._addr = undefined;
  const render = () => { if (token === locToken) info.innerHTML = dl([...bRows(), ...base()]); };
  render();
  // 건물 안 시설
  extra.innerHTML = '';
  if (b) {
    const inside = [...b.pois];
    for (const k of ['store', 'med']) for (const sp of poiLayers[k].items) { const q = sp.userData.poi; if (q.source !== 'osm' && vec.index.find(q.x, q.z) === b.i) inside.push(q); }
    const filtered = focus ? inside.filter((q) => q.layers?.[focus]) : inside;
    const title = focus === 'store' ? '건물 안 상가' : focus === 'med' ? '건물 안 병원·약국' : t('loc.facilities');
    extra.innerHTML = `<h4>${esc(title)} <small class="muted">${filtered.length}</small></h4>` + (filtered.length
      ? `<ul class="fac">${filtered.slice(0, 40).map((q) => `<li>${esc(q.names?.[getLang()] || q.name || '(이름 없음)')} <small class="muted">${esc(q.small || q.kindName || q.sub || q.cls || '')}${q.floor ? ` · ${esc(q.floor)}층` : ''}</small></li>`).join('')}</ul>`
      : `<p class="muted small">${focus ? '등록된 곳이 없습니다' : '알려진 시설이 없습니다'}${focus === 'store' && !serverHas('store') ? ' (공공데이터 키를 넣으면 소상공인 상가정보로 찾습니다)' : ''}${focus === 'med' && !serverHas('medical') ? ' (공공데이터 키를 넣으면 심평원 자료로 찾습니다)' : ''}</p>`);
  }
  // 거리 사진 링크 / 네이버 파노라마
  $('loc-links').innerHTML = streetLinks(ll.lat, ll.lon).map((l, i) => `<button type="button" class="link" data-i="${i}">${esc(l.label)}</button>`).join(' · ');
  $('loc-links').onclick = (e) => { const i = e.target.dataset?.i; if (i != null) streetLinks(ll.lat, ll.lon)[i].run(); };
  showPano(ll.lat, ll.lon);
  // 주소
  reverseGeocode(ll.lat, ll.lon).then((a) => { win._addr = [a.road, a.parcel && a.parcel !== a.road ? `(${a.parcel})` : ''].filter(Boolean).join(' ') || '주소 정보 없음'; render(); })
    .catch(() => { win._addr = '주소를 가져오지 못했습니다'; render(); });
  // 건축물대장
  if (b && serverHas('register') && !b.reg) {
    buildingRegister(ll.lat, ll.lon).then((reg) => {
      if (!reg) return;
      b.reg = reg;
      const u = reg.items.find((x) => x.usageId)?.usageId;
      if (u) { b.usage = u; b.usageSrc = 'register'; blayer.recolor(b.i); }
      render();
    }).catch((e) => { console.warn('register', e); });
  }
  // 주변 위키백과
  nearbyWiki(ll.lat, ll.lon, 300, getLang() === 'ko' ? 'ko' : getLang()).then((list) => {
    if (token !== locToken || !list.length) return;
    const div = document.createElement('div');
    div.innerHTML = `<h4>${esc(t('loc.nearby'))}</h4><ul class="fac">${list.slice(0, 4).map((w) => `<li><a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.title)}</a> <small class="muted">${Math.round(w.dist)} m</small></li>`).join('')}</ul>`;
    extra.append(div);
  }).catch(() => {});
}
$('loc-close').addEventListener('click', closeLoc);
$('loc-min').addEventListener('click', () => $('loc-window').classList.toggle('min'));
const locLL = () => ({ lat: +$('loc-window').dataset.lat, lon: +$('loc-window').dataset.lon });
$('loc-route-start').addEventListener('click', () => { route.set('start', locLL()); updateRouteLabels('start'); openRoute(); runRoute(); });
$('loc-route-goal').addEventListener('click', () => { route.set('goal', locLL()); updateRouteLabels('goal'); openRoute(); runRoute(); });
$('loc-regen').addEventListener('click', () => { const l = locLL(); goTo(l.lat, l.lon, ''); });
$('loc-memo').addEventListener('click', () => { const p = $('loc-window')._point; if (p) addMemoAt(p); });

async function showPano(lat, lon) {
  const el = $('loc-pano');
  if (!serverHas('naverPano') || !statusCache.naverClientId) { el.hidden = true; return; }
  el.hidden = false;
  try {
    await loadNaver(statusCache.naverClientId);
    el.innerHTML = '';
    const N = window.naver.maps;
    const pv = new N.Panorama(el, { position: new N.LatLng(lat, lon), size: new N.Size(el.clientWidth || 320, 180), flightSpot: false, aroundControl: false });
    N.Event.addListener(pv, 'pano_status', (s) => { if (s !== 'OK') el.innerHTML = '<p class="muted small" style="padding:8px">이 근처에는 네이버 거리뷰 사진이 없습니다.</p>'; });
    const big = document.createElement('button');
    big.type = 'button'; big.className = 'sv-big'; big.textContent = '⤢ 크게 보기';
    big.onclick = () => { const v = pv.getPov?.(); const p = pv.getPosition?.(); openStreetView(p ? p.lat() : lat, p ? p.lng() : lon, v ? { pan: v.pan, tilt: v.tilt, fov: v.fov } : undefined); };
    el.append(big);
  } catch (e) {
    el.textContent = '네이버 스트리트뷰를 열지 못했습니다(키·도메인 확인).';
  }
}

// ───────────────────────── 비행 모드 ─────────────────────────
const flight = new Flight({
  scene,
  camera: persp,
  hud: { root: $('fly-hud'), speed: $('fh-speed'), alt: $('fh-alt'), agl: $('fh-agl'), vs: $('fh-vs'), hdg: $('fh-hdg'), thr: $('fh-thr'), thrLabel: $('fh-thr-label'), view: $('fh-view'), warn: $('fh-warn'), msg: $('fh-msg'), help: $('fh-help'), att: $('fh-att') },
  heightAt,
  // 건물 옥상 높이(없으면 null) — 건물 표시를 껐으면 충돌도 없음
  obstacleTop: (x, z) => {
    if (!vec?.index || !blayer || state.bmode !== '3d') return null;
    const i = vec.index.find(x, z);
    return i == null ? null : blayer.list[i].top;
  },
  asl: (y) => (heights ? y / state.exag + heights.base : y),
  frame: () => frame,
  // 구역 끝: 비행기 앞쪽으로 새 구역을 만들고, 해발 고도를 그대로 옮긴다
  onEdge: async (pos, dir) => {
    const asl = heights ? pos.y / state.exag + heights.base : pos.y;
    const plane = frame.toLonLat(pos.x, pos.z);
    // 미리 만든(만드는 중인) 다음 구역이 비행기 자리를 덮으면 그것으로 바로 바꾼다
    const nr = nextRegionFits(plane.lat, plane.lon) ? nextRegion : null;
    const prep = nr && (nr.prep ?? await nr.promise);
    if (prep && nextRegion === nr) {
      nextRegion = null;
      state.lat = prep.lat; state.lon = prep.lon; state.placeName = '';
      await generate({ keepCamera: true, prepared: prep });
    } else {
      cancelNextRegion(); // 방향을 틀어 미리 만든 구역이 안 맞으면 지금 앞쪽으로 새로
      const ahead = frame.toLonLat(pos.x + dir.x * frame.half * 0.55, pos.z + dir.z * frame.half * 0.55);
      state.lat = ahead.lat; state.lon = ahead.lon; state.placeName = '';
      await generate({ keepCamera: true });
    }
    const p = frame.toLocal(plane.lon, plane.lat);
    return { x: p.x, z: p.z, y: heights ? (asl - heights.base) * state.exag : pos.y };
  },
  // 구역 중간쯤 지나면 앞쪽 구역을 뒤에서 미리 만든다
  onPrefetch: (pos, dir) => prefetchNextRegion(pos, dir),
  onExit: (pos, dir) => {
    cancelNextRegion();
    document.body.classList.remove('flying');
    $('fly-btn').setAttribute('aria-pressed', 'false');
    // 끝난 자리를 내려다보는 시점으로
    controls.enabled = true;
    persp.up.set(0, 1, 0);
    controls.target.set(pos.x, heightAt(pos.x, pos.z), pos.z);
    camera.position.set(pos.x - dir.x * 260, controls.target.y + 220, pos.z - dir.z * 260);
    controls.update();
    $('fh-land').hidden = true;
    setStatus('비행 모드를 끝냈습니다.');
  },
});
// 비행 속도 조절 패널(− / + 버튼, 슬라이더, 속도 유지)
flight.syncSpeedUi = () => {
  const [lo, hi] = flight.speedRange, rng = $('fh-target-range');
  rng.min = lo; rng.max = hi; rng.value = flight.targetKmh;
  $('fh-target').textContent = flight.targetKmh;
  $('fh-hold').checked = flight.kind === 'plane' && flight.hold;
  $('fh-hold-row').hidden = flight.kind !== 'plane';
};
$('fh-slower').addEventListener('click', (e) => { flight.setTarget(flight.targetKmh - 10, true); e.currentTarget.blur(); });
$('fh-faster').addEventListener('click', (e) => { flight.setTarget(flight.targetKmh + 10, true); e.currentTarget.blur(); });
$('fh-target-range').addEventListener('input', (e) => { flight.setTarget(+e.target.value, true); });
$('fh-target-range').addEventListener('change', (e) => e.target.blur());
$('fh-hold').addEventListener('change', (e) => { flight.setHold(e.target.checked); e.target.blur(); });
async function startFlight(kind) {
  $('fly-start').hidden = true;
  if (nvActive) setBuildingMode('3d', true);
  if (state.view2d) setView2D(false);
  closeLoc(); closePoi(); if (sv.isOpen) closeStreetView();
  // 지금 보고 있는 곳(화면 가운데) 위에서 출발
  const c = controls.target.clone();
  const ll = frame.contains(c.x, c.z) ? frame.toLonLat(c.x, c.z) : { lat: state.lat, lon: state.lon };
  if ($('fly-size').checked && state.size < 2000) {
    state.size = 2000; $('radius').value = 2000; $('radius-out').textContent = '2000 m';
    state.lat = ll.lat; state.lon = ll.lon;
    setStatus('비행용 넓은 구역을 만드는 중…', true);
    await generate({ keepCamera: true });
  }
  const p = frame.toLocal(ll.lon, ll.lat);
  const back = camera.position.clone().sub(controls.target); // 지금 화면이 보는 방향으로 출발
  const compass = Math.atan2(-back.x, back.z);
  controls.enabled = false;
  document.body.classList.add('flying');
  $('fly-btn').setAttribute('aria-pressed', 'true');
  const at = new THREE.Vector3(p.x, 0, p.z); at.heading = compass;
  flight.start(kind, at);
  setStatus(kind === 'plane' ? '경비행기 비행 중 — Esc로 끝내기' : '드론 비행 중 — Esc로 끝내기');
  renderer.domElement.focus?.();
}
$('fly-btn').addEventListener('click', () => {
  if (flight.active) { flight.stop(); return; }
  $('fly-start').hidden = !$('fly-start').hidden;
});
$('fly-start-close').addEventListener('click', () => { $('fly-start').hidden = true; });
$('fly-start').querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => startFlight(b.dataset.kind)));

// ───────────────────────── 거리뷰(큰 창) ─────────────────────────
const sv = new StreetView({
  scene,
  el: { panel: $('sv-panel'), pano: $('sv-pano'), msg: $('sv-msg'), addr: $('sv-addr'), links: $('sv-links'), mini: $('sv-mini') },
  keyId: () => (serverHas('naverPano') ? statusCache.naverClientId : ''),
  frame: () => frame,
  heightAt,
  extLinks: streetLinks,
  onMove: (lat, lon, pov, why) => {
    if (why === 'move') svAddress(lat, lon);
    if (!$('sv-follow').checked || state.view2d) return;
    const p = sv.local();
    if (!p || !frame.contains(p.x, p.z)) return;
    if (svEye) { svEyeView(); return; }
    if (why === 'move') svCenter();
  },
});
let svEye = false, svPick = false, svAddrToken = 0;
/** 서 있는 곳이 거리뷰 창에 가리지 않게 위쪽 보이는 곳 가운데로 */
function svCenter() {
  if (svEye || state.view2d) return;
  const p = sv.local();
  if (!p || !frame.contains(p.x, p.z)) return;
  const d = new THREE.Vector3(p.x - controls.target.x, p.y - controls.target.y, p.z - controls.target.z);
  controls.target.add(d); camera.position.add(d);
  // 창이 아래 절반을 덮으므로 카메라를 조금 앞으로 기울여 표시가 위쪽에 오게
  const back = camera.position.clone().sub(controls.target);
  const fwd = new THREE.Vector3(-back.x, 0, -back.z).normalize().multiplyScalar(back.length() * 0.28);
  controls.target.add(fwd); camera.position.add(fwd);
  controls.update();
}
function svAddress(lat, lon) {
  const tk = ++svAddrToken;
  $('sv-addr').textContent = '';
  reverseGeocode(lat, lon).then((a) => { if (tk === svAddrToken) $('sv-addr').textContent = a.road || a.parcel || ''; }).catch(() => {});
}
function setSvPick(on) {
  svPick = on;
  document.body.classList.toggle('sv-pick', on);
  $('sv-btn').setAttribute('aria-pressed', String(on || sv.isOpen));
  if (on) setStatus('거리뷰: 지도에서 볼 곳(도로 위)을 누르세요.');
}
function openStreetView(lat, lon, pov, big) {
  closeLoc(); closePoi();
  if (big) $('sv-panel').classList.add('big');
  setSvPick(false);
  sv.open(lat, lon, pov).then(() => svCenter());
  svAddress(lat, lon);
  $('sv-btn').setAttribute('aria-pressed', 'true');
}
function closeStreetView() {
  if (document.fullscreenElement === $('sv-panel')) document.exitFullscreen();
  if (fakeFs === $('sv-panel')) setFakeFs(null);
  sv.close();
  if (svEye) leaveEye();
  $('sv-btn').setAttribute('aria-pressed', 'false');
}
/** 3D 카메라를 거리뷰와 같은 자리·방향의 눈높이(1.6 m)로 */
const savedCam = {};
function applyEyeOffset() {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  // 거리뷰 창이 오른쪽 절반을 덮으니 3D 중심을 왼쪽 절반 가운데로
  persp.setViewOffset(w, h, w / 4, 0, w, h);
  const hf = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(sv.pov.fov || 100, 30, 120));
  persp.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hf / 2) / ((w / 2) / h))), 25, 100);
  persp.updateProjectionMatrix();
}
function svEyeView() {
  const p = sv.local();
  if (!p) return;
  if (state.view2d) { setStatus('눈높이 3D는 3D 보기에서만 됩니다.'); return; }
  sv.syncPov();
  if (!svEye) { savedCam.pos = camera.position.clone(); savedCam.tgt = controls.target.clone(); savedCam.fov = persp.fov; savedCam.min = controls.minDistance; }
  svEye = true;
  sv.hidden = true; sv.group.visible = false; // 눈높이에서는 부채꼴·사람 표시를 숨긴다
  $('sv-eye').setAttribute('aria-pressed', 'true');
  const d = sv.dir();
  const tilt = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(sv.pov.tilt || 0, -60, 60));
  const eye = p.clone().add(new THREE.Vector3(0, 1.6, 0));
  controls.minDistance = 0.5;
  camera.position.copy(eye);
  controls.target.copy(eye).add(d.multiplyScalar(8 * Math.cos(tilt))).add(new THREE.Vector3(0, 8 * Math.sin(tilt), 0));
  if (!$('sv-panel').classList.contains('side')) { $('sv-panel').classList.add('side'); sv.fit(); }
  applyEyeOffset(); // 네이버 fov(가로 화각)를 보이는 왼쪽 절반에 맞춘다
  controls.update();
}
function leaveEye() {
  svEye = false;
  sv.hidden = false;
  sv.place();
  $('sv-eye').setAttribute('aria-pressed', 'false');
  $('sv-panel').classList.remove('side');
  sv.fit();
  persp.clearViewOffset();
  if (savedCam.pos) { camera.position.copy(savedCam.pos); controls.target.copy(savedCam.tgt); persp.fov = savedCam.fov; controls.minDistance = savedCam.min; persp.updateProjectionMatrix(); controls.update(); }
}
$('sv-btn').addEventListener('click', () => {
  if (sv.isOpen) { closeStreetView(); setSvPick(false); return; }
  setSvPick(!svPick);
});
$('sv-close').addEventListener('click', closeStreetView);
$('sv-eye').addEventListener('click', () => (svEye ? leaveEye() : svEyeView()));
$('sv-size').addEventListener('click', () => { $('sv-panel').classList.toggle('big'); sv.fit(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.fsHandled && (svPick || sv.isOpen) && !e.target.closest?.('input, textarea')) { if (svPick) setSvPick(false); else closeStreetView(); } });
$('sv-mini-toggle').addEventListener('click', () => { $('sv-panel').classList.toggle('nomini'); sv.fit(); });
$('sv-full').addEventListener('click', (e) => { toggleFullscreen($('sv-panel')); e.currentTarget.blur(); });
// 거리뷰가 열려 있으면 F 키로 전체화면
addEventListener('keydown', (e) => {
  if ((e.key === 'f' || e.key === 'F') && sv.isOpen && !flight.active && !e.target.closest?.('input, textarea, select') && !e.ctrlKey && !e.metaKey) toggleFullscreen($('sv-panel'));
});

// 비행 중 착륙해 멈추면 그 자리 거리뷰를 크게 (버튼 또는 V 키)
let landing = null;
flight.onLand = (on, pos, pan) => { landing = on ? { pos, pan } : null; $('fh-land').hidden = !on; };
flight.onStreetView = landStreetView;
function landStreetView() {
  if (!landing) return;
  const { pos, pan } = landing;
  const ll = frame.toLonLat(pos.x, pos.z);
  flight.stop();
  openStreetView(ll.lat, ll.lon, { pan, tilt: 0, fov: 100 }, true);
  setStatus('착륙한 자리의 거리뷰를 열었어요. 왼쪽 아래 작은 지도를 누르면 그 자리로 옮겨요.');
}
$('fh-sv').addEventListener('click', landStreetView);

// ───────────────────────── 2D 지도: 구글 지도 · 네이버 지도 ─────────────────────────
// 건물 표시를 '2D'로 하면 가운데 화면을 실제 지도로 덮는다. 구글 키(GOOGLE_MAPS_KEY)가 있으면 구글 지도가 기본이고,
// 위쪽 막대에서 네이버 지도로 바꿀 수 있다. 둘 다 없거나 못 불러오면 예전 지도책(납작한 윤곽)으로.
let nvMap = null, nvStreet = null, nvRect = null, nvForce = false;
let gMap = null, gRect = null, gCov = null, gMy = null, gLoad = null, gFailed = false;
let cur2d = null; // 지금 보이는 2D 지도: 'google' | 'naver'
const PROV_PREF = 'rea3d.map2d';
function naver2dOk() { return !nvFailed && !!(statusCache.naverPano && statusCache.naverClientId); }
function google2dOk() { return !gFailed && !!statusCache.googleMapsKey; }
function map2dOk() { return !!prov2d(); }
let pendingAtlas = false;
/** 쓸 2D 지도: 고른 것이 되면 그것, 아니면 되는 것 (구글 먼저) */
function prov2d() {
  const nv = naver2dOk() && inKorea(state.lat, state.lon); // 네이버는 한국 밖을 자세히 보여 주지 않는다
  const want = localStorage.getItem(PROV_PREF);
  if (want === 'naver' && nv) return 'naver';
  if (want === 'google' && google2dOk()) return 'google';
  return google2dOk() ? 'google' : nv ? 'naver' : null;
}
function flat2d() { return state.bmode === '2d' && !nvActive; }
function nvZoom() {
  const w = Math.max(320, $('viewport').clientWidth || 800);
  return THREE.MathUtils.clamp(Math.floor(Math.log2(156543.03 * Math.cos(THREE.MathUtils.degToRad(state.lat)) * w / (state.size * 1.15))), 6, 19);
}
function regionSWNE() {
  const sw = frame.toLonLat(-frame.half, frame.half), ne = frame.toLonLat(frame.half, -frame.half);
  return { south: sw.lat, west: sw.lon, north: ne.lat, east: ne.lon };
}
function nvBounds(N) {
  const b = regionSWNE();
  return new N.LatLngBounds(new N.LatLng(b.south, b.west), new N.LatLng(b.north, b.east));
}
function nvFit() {
  const el = $('nv2d'); // 네이버가 지도 칸에 px 크기를 박아 두므로 바깥 칸 크기로 잰다 (구글은 스스로 맞춘다)
  if (nvMap && nvActive && cur2d === 'naver') nvMap.setSize(new window.naver.maps.Size(el.clientWidth, el.clientHeight));
}
/** 지금 2D 지도의 가운데 {lat, lon} */
function map2dCenter() {
  // 구글은 키가 거부되면 getCenter()가 비어 있다 → 없으면 null
  const c = cur2d === 'google' ? gMap?.getCenter?.() : cur2d === 'naver' ? nvMap?.getCenter?.() : null;
  return c && Number.isFinite(c.lat?.()) ? { lat: c.lat(), lon: c.lng() } : null;
}
/** 3D 구역에 맞춰 가운데·확대 수준·구역 테두리를 맞춘다 */
function nvSync(center) {
  if (!frame) return;
  const c = center || { lat: state.lat, lon: state.lon };
  if (cur2d === 'google' && gMap) {
    gMap.setCenter({ lat: c.lat, lng: c.lon }); gMap.setZoom(nvZoom()); gRect.setBounds(regionSWNE());
  } else if (cur2d === 'naver' && nvMap) {
    const N = window.naver.maps;
    nvFit(); nvMap.setCenter(new N.LatLng(c.lat, c.lon)); nvMap.setZoom(nvZoom()); nvRect.setBounds(nvBounds(N));
  }
}
async function showNaver2D(on, quiet) {
  nvActive = on;
  document.body.classList.toggle('nv2d', on);
  $('nv2d').hidden = !on;
  if (!on) {
    // 2D에서 지도를 구역 밖으로 옮겼으면(또는 [여기를 3D로]) 그곳을 가운데로 3D를 다시 만든다
    const c = map2dCenter();
    if (c && frame) {
      const p = frame.toLocal(c.lon, c.lat);
      if (nvForce || Math.hypot(p.x, p.z) > frame.half * 0.7) { state.lat = c.lat; state.lon = c.lon; state.placeName = ''; generate(); }
    }
    nvForce = false;
    if (cur2d === 'google') gMap?.getStreetView().setVisible(false);
    return;
  }
  if (state.view2d) setView2D(false, true);
  closeLoc(); closePoi();
  const t3 = controls.target;
  const c = frame && frame.contains(t3.x, t3.z) ? frame.toLonLat(t3.x, t3.z) : { lat: state.lat, lon: state.lon };
  await open2d(c, quiet);
}
/** 쓸 2D 지도가 없으면 예전 지도책(납작한 윤곽)으로 */
function fallbackToAtlas(msg) {
  nvActive = false; cur2d = null;
  document.body.classList.remove('nv2d'); $('nv2d').hidden = true;
  state.bmode = '3d'; setBuildingMode('2d', true);
  if (msg) setStatus(msg);
}
/** 고른 2D 지도를 띄운다. 실패하면 다른 지도로, 그것도 안 되면 지도책으로 */
async function open2d(c, quiet) {
  const prov = prov2d();
  if (!prov) { fallbackToAtlas(); return; }
  cur2d = prov;
  $('nv2d-map').hidden = prov !== 'naver';
  $('g2d-map').hidden = prov !== 'google';
  syncProvUi();
  try {
    if (prov === 'google') await initGoogle2d(c); else await initNaver2d(c);
  } catch (e) {
    if (prov === 'google') gFailed = true; else nvFailed = true;
    setStatus(`${e.message} — 다른 지도로 보여 드려요.`);
    if (nvActive) return open2d(c, true);
    return;
  }
  if (!quiet && nvActive) setStatus(`2D ${prov === 'google' ? '구글' : '네이버'} 지도로 보여요. 빨간 선은 3D 구역입니다.`);
}
function syncProvUi() {
  const sel = $('map2d-prov');
  sel.querySelector('[value="google"]').disabled = !google2dOk();
  sel.querySelector('[value="naver"]').disabled = !(naver2dOk() && inKorea(state.lat, state.lon));
  sel.value = cur2d || prov2d() || 'naver';
  $('nv2d-street').closest('label').title = cur2d === 'google'
    ? '거리뷰를 볼 수 있는 길을 파란 선으로 보여 주고, 선을 누르면 구글 거리뷰를 엽니다'
    : '거리뷰를 볼 수 있는 길을 파란 선으로 보여 주고, 선을 누르면 거리뷰를 엽니다';
}

async function initNaver2d(c) {
  await loadNaver(statusCache.naverClientId);
  if (!nvActive || cur2d !== 'naver') return; // 불러오는 사이 바뀜
  const N = window.naver.maps;
  if (!nvMap) {
    const el = $('nv2d');
    nvMap = new N.Map($('nv2d-map'), {
      center: new N.LatLng(c.lat, c.lon), zoom: nvZoom(), size: new N.Size(el.clientWidth, el.clientHeight),
      mapTypeControl: true, mapTypeControlOptions: { style: N.MapTypeControlStyle.BUTTON, position: N.Position.TOP_RIGHT },
      zoomControl: true, zoomControlOptions: { position: N.Position.LEFT_CENTER },
      scaleControl: true, mapDataControl: false,
    });
    nvStreet = new N.StreetLayer();
    if ($('nv2d-street').checked) nvStreet.setMap(nvMap);
    nvRect = new N.Rectangle({ map: nvMap, bounds: nvBounds(N), strokeColor: '#e5383b', strokeWeight: 2, strokeOpacity: 0.85, strokeStyle: 'shortdash', fillOpacity: 0, clickable: false });
    N.Event.addListener(nvMap, 'click', (e) => {
      // 거리뷰 고르기 중이거나 [거리뷰 길]을 켰으면 누른 자리 거리뷰를 크게
      if (!svPick && !$('nv2d-street').checked) return;
      openStreetView(e.coord.lat(), e.coord.lng(), undefined, true);
    });
    addEventListener('resize', nvFit);
    placeMyOnNaver(true);
  } else nvSync(c);
}

/** 구글 지도 JS API (키는 서버 /api/status가 넘겨준다. 리퍼러 제한으로 지킨다) */
function loadGoogle(key) {
  gLoad ??= new Promise((res, rej) => {
    window.__map3dGoogleReady = res;
    // 키가 거부되면(리퍼러·결제·API 미사용) 구글이 이 함수를 부른다
    window.gm_authFailure = () => {
      gFailed = true;
      setStatus('구글 지도 키가 거부됐어요 (리퍼러 제한·결제 계정·Maps JavaScript API 사용 설정을 확인해 주세요). 네이버 지도로 바꿀게요.');
      if (nvActive && cur2d === 'google') {
        const t3 = controls.target;
        const c = frame && frame.contains(t3.x, t3.z) ? frame.toLonLat(t3.x, t3.z) : { lat: state.lat, lon: state.lon };
        open2d(c, true);
      } else syncProvUi();
    };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&language=${getLang() === 'ko' ? 'ko' : getLang()}&region=KR&loading=async&callback=__map3dGoogleReady`;
    s.async = true;
    s.onerror = () => { gLoad = null; rej(new Error('구글 지도 스크립트를 불러오지 못했습니다')); };
    document.head.append(s);
  });
  return gLoad;
}
async function initGoogle2d(c) {
  await loadGoogle(statusCache.googleMapsKey);
  const g = window.google.maps;
  const [{ Map: GMap, Rectangle }, { StreetViewCoverageLayer }] = await Promise.all([g.importLibrary('maps'), g.importLibrary('streetView')]);
  if (!nvActive || cur2d !== 'google') return;
  if (!gMap) {
    gMap = new GMap($('g2d-map'), {
      center: { lat: c.lat, lng: c.lon }, zoom: nvZoom(),
      mapTypeControl: true, mapTypeControlOptions: { position: g.ControlPosition.TOP_RIGHT, style: g.MapTypeControlStyle.HORIZONTAL_BAR },
      streetViewControl: true, streetViewControlOptions: { position: g.ControlPosition.RIGHT_BOTTOM },
      zoomControl: true, zoomControlOptions: { position: g.ControlPosition.LEFT_CENTER },
      fullscreenControl: false, scaleControl: true, gestureHandling: 'greedy',
    });
    gRect = new Rectangle({ map: gMap, bounds: regionSWNE(), strokeColor: '#e5383b', strokeWeight: 2, strokeOpacity: 0.85, fillOpacity: 0, clickable: false });
    gCov = new StreetViewCoverageLayer();
    if ($('nv2d-street').checked) gCov.setMap(gMap);
    gMap.addListener('click', (e) => {
      if (!e.latLng) return;
      // 거리뷰 버튼으로 고르는 중이면 앱의 거리뷰 창(네이버), [거리뷰 길]을 켰으면 구글 거리뷰를 지도 안에서
      if (svPick) { openStreetView(e.latLng.lat(), e.latLng.lng(), undefined, true); return; }
      if (!$('nv2d-street').checked) return;
      const pano = gMap.getStreetView();
      pano.setPosition(e.latLng);
      pano.setPov({ heading: 0, pitch: 0 });
      pano.setVisible(true);
    });
    placeMyOnNaver(true);
  } else nvSync(c);
}

$('map2d-prov').addEventListener('change', (e) => {
  localStorage.setItem(PROV_PREF, e.target.value);
  e.target.blur();
  if (!nvActive) return;
  const c = map2dCenter() || { lat: state.lat, lon: state.lon };
  if (cur2d === 'google') gMap?.getStreetView().setVisible(false);
  open2d(c).then(() => nvSync(c));
});
$('nv2d-street').addEventListener('change', (e) => {
  nvStreet?.setMap(e.target.checked ? nvMap : null);
  gCov?.setMap(e.target.checked ? gMap : null);
  if (e.target.checked) setStatus('파란 선이 거리뷰를 볼 수 있는 길이에요. 선 위를 누르면 거리뷰가 열려요.');
});
$('nv2d-3d').addEventListener('click', () => { if (!map2dCenter()) return; nvForce = true; setBuildingMode('3d'); });
$('nv2d-full').addEventListener('click', (e) => { toggleFullscreen(viewport); e.currentTarget.blur(); });

// ───────────────────────── 지점 카드 ─────────────────────────
let poiToken = 0;
function closePoi() { $('poi-card').hidden = true; poiToken++; }
$('poi-close').addEventListener('click', closePoi);
async function openPoi(p) {
  const token = ++poiToken;
  closeLoc();
  const card = $('poi-card');
  card.hidden = false;
  const name = p.names?.[getLang()] || p.name || '(이름 없음)';
  $('poi-title').textContent = name;
  const cat = [p.layers?.tour && TOUR_CATS.find((c) => c.id === p.layers.tour), p.layers?.store && STORE_CATS.find((c) => c.id === p.layers.store), p.layers?.med && MED_KINDS.find((c) => c.id === p.layers.med)].filter(Boolean).map(lname);
  const body = $('poi-body');
  const rows = [
    ['분류', esc([...new Set([...cat, p.kindName, p.small || p.middle, p.sub && p.sub !== p.cls ? p.sub : null].filter(Boolean))].join(' · ') || p.cls || '')],
    [t('loc.address'), esc(p.address || t('loc.loading'))],
    ['전화', p.tel ? `<a href="tel:${esc(p.tel)}">${esc(p.tel)}</a>` : null],
    ['홈페이지', p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : null],
    ['의사 수', p.doctors ? `${p.doctors}명` : null],
    ['층', p.floor ? `${esc(p.floor)}층` : null],
    ['출처', esc(SRC_NAME[p.source] || p.source)],
  ];
  body.innerHTML = `${p.image ? `<img class="poi-img" src="${esc(p.image)}" alt="">` : ''}<dl>${dl(rows)}</dl><div id="poi-more"></div>
    <div class="btns small"><button type="button" data-r="start">${esc(t('loc.fromHere'))}</button><button type="button" data-r="goal">${esc(t('loc.toHere'))}</button></div>`;
  body.querySelectorAll('[data-r]').forEach((b) => b.addEventListener('click', () => { route.set(b.dataset.r, { lat: p.lat, lon: p.lon }); updateRouteLabels(b.dataset.r); openRoute(); runRoute(); }));
  if (!p.address) reverseGeocode(p.lat, p.lon).then((a) => { if (token === poiToken) { p.address = a.road || a.parcel || ''; body.querySelector('dl').innerHTML = dl(rows.map(([k, v]) => [k, k === t('loc.address') ? esc(p.address || '주소 정보 없음') : v])); } }).catch(() => {});
  const more = body.querySelector('#poi-more');
  if (p.layers?.subway) {
    showSubwayCard(p, more, () => token === poiToken);
  } else if (p.layers?.bus) {
    if (p.ars && serverHas('bus')) {
      showBusCard(p, more, () => token === poiToken);
    } else {
      more.innerHTML = `<h4>지나는 노선</h4><p class="muted">${esc(t('loc.loading'))}</p>`;
      busRoutesAt(p.lat, p.lon).then((list) => {
        if (token !== poiToken) return;
        more.innerHTML = `<h4>지나는 노선 <small class="muted">OSM</small></h4><div class="chips">${list.map((r) => `<span class="chip" title="${esc([r.from, r.to].filter(Boolean).join(' → '))}" ${r.colour ? `style="border-color:${esc(r.colour)}"` : ''}>${esc(r.ref)}</span>`).join('') || '<span class="muted">노선 정보 없음</span>'}</div><p class="muted small">실시간 도착 정보는 서울 버스 공공데이터 키가 필요합니다.</p>`;
      }).catch(() => { more.innerHTML = '<p class="muted">노선 정보를 가져오지 못했습니다.</p>'; });
    }
  } else if (p.layers?.tour && ['attraction', 'culture', 'leisure'].includes(p.layers.tour) && name !== '(이름 없음)') {
    const q = p.names?.ko || name;
    const norm = (x) => String(x || '').replace(/[\s()·,.\-]/g, '').toLowerCase();
    wikiSummary(q, 'ko').then((w) => {
      // 제목이 이름과 맞을 때만 (엉뚱한 문서 막기)
      if (token !== poiToken || !w?.extract || !(norm(w.title).includes(norm(q)) || norm(q).includes(norm(w.title)))) return;
      more.innerHTML = `<h4>위키백과</h4>${w.image ? `<img class="poi-img" src="${esc(w.image)}" alt="">` : ''}<p class="small">${esc(w.extract.slice(0, 400))}${w.extract.length > 400 ? '…' : ''}</p><a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.title)} ↗</a>`;
    }).catch(() => {});
  }
}

// ── 위치 지도(나침반 왼쪽): 화면 가운데(비행 중이면 기체)와 바라보는 방향을 작은 지도에 ──
// 네이버 키가 있으면 네이버 지도, 없으면 지금 구역의 지면 그림 위에 그린다. 누르면 3D 화면을 그곳으로 옮긴다.
let locMap = null, locMark = null, locRect = null, locLoading = false, locLast = 0, locKey = '', locNaver = false;
const LOC_PREF = 'rea3d.locator';
function locFocus() { const p = flight?.active ? flight.pos : controls.target; return { x: p.x, z: p.z }; }
function locZoom() {
  const b = $('locator'), w = Math.min(b.clientWidth, b.clientHeight) || 180; // 짧은 변에 구역이 다 들어오게
  return THREE.MathUtils.clamp(Math.floor(Math.log2(156543.03 * Math.cos(THREE.MathUtils.degToRad(state.lat)) * w / (state.size * 1.1))), 5, 18);
}
function locMarkHtml(hdg, fly) {
  const c = fly ? '#ff8f1f' : '#7c4dff'; // 보라: 3D 화면 가운데(파랑은 내 위치)
  return `<div style="width:40px;height:40px;transform:rotate(${Math.round(hdg)}deg)"><svg viewBox="-20 -20 40 40" width="40" height="40">`
    + `<path d="M0,0 L-11,-16 A19,19 0 0 1 11,-16 Z" fill="${c}" fill-opacity=".45"/><circle r="6" fill="${c}" stroke="#fff" stroke-width="2.5"/></svg></div>`;
}
async function initLocator() {
  $('locator').classList.toggle('off', localStorage.getItem(LOC_PREF) === '0');
  $('locator-toggle').textContent = $('locator').classList.contains('off') ? '🗺' : '−';
  if (locMap || locLoading || !naver2dOk()) return;
  locLoading = true;
  try { await loadNaver(statusCache.naverClientId); } catch { locLoading = false; return; } // 지면 그림으로 그린다
  const N = window.naver.maps, box = $('locator');
  const c = frame ? frame.toLonLat(0, 0) : { lat: state.lat, lon: state.lon };
  locMap = new N.Map($('locator-map'), {
    center: new N.LatLng(c.lat, c.lon), zoom: locZoom(), size: new N.Size(box.clientWidth || 180, box.clientHeight || 180),
    mapDataControl: false, scaleControl: false, zoomControl: false, mapTypeControl: false,
    logoControlOptions: { position: N.Position.BOTTOM_LEFT }, draggable: false, pinchZoom: false, scrollWheel: true,
  });
  locRect = new N.Rectangle({ map: locMap, bounds: new N.LatLngBounds(new N.LatLng(c.lat, c.lon), new N.LatLng(c.lat, c.lon)), strokeColor: '#e5383b', strokeWeight: 1.5, strokeStyle: 'shortdash', fillOpacity: 0, clickable: false });
  locMark = new N.Marker({ map: locMap, position: new N.LatLng(c.lat, c.lon), clickable: false, icon: { content: locMarkHtml(0, false), anchor: new N.Point(20, 20) } });
  N.Event.addListener(locMap, 'click', (e) => locGo(e.coord.lat(), e.coord.lng()));
  locRegion();
  placeMyOnNaver(true);
}
const locBig = () => currentFs?.() === $('locator');
/** 크게/작게 바뀌면 지도 크기·조작을 맞춘다 */
function locResize() {
  const box = $('locator'), big = locBig();
  locKey = ''; // 타일 그림은 다음 그리기 때 상자 크기에 맞춘다
  if (!locMap) return;
  const N = window.naver.maps;
  locMap.setSize(new N.Size(box.clientWidth, box.clientHeight));
  locMap.setOptions({ draggable: big, pinchZoom: big, zoomControl: big, zoomControlOptions: { position: N.Position.LEFT_CENTER }, scaleControl: big });
  locRegion();
}
/** 구역이 바뀌면 테두리·확대 수준을 맞춘다 */
function locRegion() {
  locKey = '';
  // 한국 밖은 네이버 지도가 비어 있으니 지면 그림으로 그린다
  locNaver = !!locMap && !naverMapBroken && inKorea(state.lat, state.lon);
  $('locator').classList.toggle('naver', locNaver);
  if (!locNaver || !frame) return;
  const N = window.naver.maps;
  const sw = frame.toLonLat(-frame.half, frame.half), ne = frame.toLonLat(frame.half, -frame.half);
  locRect.setBounds(new N.LatLngBounds(new N.LatLng(sw.lat, sw.lon), new N.LatLng(ne.lat, ne.lon)));
  locMap.setZoom(locZoom());
}
let naverMapBroken = false; // 네이버 지도 SDK가 실패하면(인증 실패 등) 위치 지도는 지면 그림으로만 그린다
window.navermap_authFailure = () => { naverMapBroken = true; locNaver = false; locKey = ''; $('locator')?.classList.remove('naver'); console.warn('네이버 지도 인증 실패: 이 주소가 네이버 클라우드에 등록돼 있는지 확인하세요', location.origin); };
function updateLocator(hdg) {
  const box = $('locator');
  if (!frame || nvActive || box.classList.contains('off')) return;
  const now = performance.now();
  if (now - locLast < 120) return;
  locLast = now;
  const c = locFocus(), fly = !!flight?.active;
  const key = `${c.x.toFixed(0)}|${c.z.toFixed(0)}|${hdg.toFixed(0)}|${fly}|${state.lat}|${state.lon}|${state.size}|${state.ground}|${box.clientWidth}x${box.clientHeight}`;
  if (key === locKey) return;
  locKey = key;
  if (locNaver) {
    try {
      const N = window.naver.maps, ll = frame.toLonLat(c.x, c.z), pos = new N.LatLng(ll.lat, ll.lon);
      locMark.setPosition(pos);
      locMark.setIcon({ content: locMarkHtml(hdg, fly), anchor: new N.Point(20, 20) });
      // 작을 때는 늘 가운데, 크게 볼 때는 손으로 옮길 수 있게 화면 밖으로 나갈 때만 따라간다
      if (!locBig() || !locMap.getBounds().hasLatLng(pos)) locMap.setCenter(pos);
      return;
    } catch (e) {
      // 네이버 지도가 제대로 뜨지 않았으면(인증 실패 등) 지면 그림으로 바꾼다: 여기서 오류가 나면 3D 그리기까지 멈춘다
      console.warn('네이버 위치 지도를 쓸 수 없어 지면 그림으로 바꿉니다', e);
      naverMapBroken = true;
      locNaver = false;
      $('locator').classList.remove('naver');
    }
  }
  drawLocTiles(c, hdg, fly);
}
// ── 네이버 지도를 못 쓸 때(한국 밖·키 없음): 지도 타일을 화면 해상도에 맞춰 직접 받아 또렷하게 그린다 ──
// 지면이 위성지도면 Esri 위성 사진, 일반지도면 OpenStreetMap 지도. 구역 밖 주변도 보인다.
const locTiles = new Map(); // url → Image
let locView = null;         // 마지막으로 그린 화면: 클릭 위치 → 경위도 계산에 쓴다
const TILE = 256, mercX = (lon, z) => (lon + 180) / 360 * TILE * 2 ** z;
const mercY = (lat, z) => { const r = THREE.MathUtils.degToRad(lat); return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * TILE * 2 ** z; };
const unMercLon = (x, z) => x / (TILE * 2 ** z) * 360 - 180;
const unMercLat = (y, z) => THREE.MathUtils.radToDeg(Math.atan(Math.sinh(Math.PI * (1 - 2 * y / (TILE * 2 ** z)))));
// 위성은 3D 지면과 같은 Esri, 일반 지도는 OpenStreetMap 기본 타일(중국 등 해외도 자세함, 키 없음 · 적은 양만 쓴다).
// 다크는 같은 OSM 그림을 뒤집어 어둡게. maxZ보다 더 당기면 그 단계 그림을 키워 그린다
const LOC_SRC = {
  photo: { url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, maxZ: 19, credit: '© Esri' },
  map: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, maxZ: 19, credit: '© OpenStreetMap' },
  dark: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, maxZ: 19, credit: '© OpenStreetMap', filter: 'invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.9)' },
};
// 위치 지도는 지면이 위성지도여도 일반 2D 지도로 그린다(길·이름을 알아보기 쉽게). 다크 지면만 어둡게
const locSrc = () => (state.ground === 'dark' ? LOC_SRC.dark : LOC_SRC.map);
function locTileUrl(z, x, y) { return locSrc().url(z, x, y); }
function locTile(url) {
  let im = locTiles.get(url);
  if (!im) {
    im = new Image();
    im.onload = () => { locKey = ''; };          // 다 오면 다시 그린다
    im.onerror = () => { im.failed = true; };
    im.src = url;
    locTiles.set(url, im);
    if (locTiles.size > 400) locTiles.delete(locTiles.keys().next().value);
  }
  return im;
}
function drawLocTiles(c, hdg, fly) {
  const cv = $('locator-cv'), box = $('locator');
  const W = Math.max(1, Math.round(box.clientWidth * devicePixelRatio)), H = Math.max(1, Math.round(box.clientHeight * devicePixelRatio));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d');
  g.fillStyle = state.ground === 'dark' ? '#1d2327' : '#dfe4e6'; g.fillRect(0, 0, W, H);
  // 기기 픽셀 기준 확대 수준: 짧은 변에 구역이 다 들어오게. 정수 단계 위로 받아 줄여 그리면 또렷하다
  const center = frame.toLonLat(c.x, c.z);
  const zf = THREE.MathUtils.clamp(Math.log2(156543.03 * Math.cos(THREE.MathUtils.degToRad(center.lat)) * Math.min(W, H) / (state.size * 1.1)), 2, 19);
  const z = Math.min(locSrc().maxZ, Math.ceil(zf - 0.05)), k = 2 ** (zf - z);
  const cx = mercX(center.lon, z), cy = mercY(center.lat, z);
  locView = { cx, cy, z, k, W, H };
  const x0 = cx - W / 2 / k, y0 = cy - H / 2 / k, x1 = cx + W / 2 / k, y1 = cy + H / 2 / k, n = 2 ** z;
  g.imageSmoothingQuality = 'high';
  g.filter = locSrc().filter || 'none';
  for (let ty = Math.floor(y0 / TILE); ty <= Math.floor(y1 / TILE); ty++) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = Math.floor(x0 / TILE); tx <= Math.floor(x1 / TILE); tx++) {
      const wx = ((tx % n) + n) % n, dx = (tx * TILE - x0) * k, dy = (ty * TILE - y0) * k, ds = TILE * k + 0.5;
      const im = locTile(locTileUrl(z, wx, ty));
      if (im.complete && im.naturalWidth) { g.drawImage(im, dx, dy, ds, ds); continue; }
      // 아직 안 왔거나 없는 타일: 한두 단계 위(덜 자세한) 그림의 같은 부분을 키워 채운다
      for (let d = 1; d <= 3 && z - d >= 0; d++) {
        const p = locTile(locTileUrl(z - d, wx >> d, ty >> d));
        if (!(p.complete && p.naturalWidth)) continue;
        const sub = TILE / 2 ** d;
        g.drawImage(p, (wx - ((wx >> d) << d)) * sub, (ty - ((ty >> d) << d)) * sub, sub, sub, dx, dy, ds, ds);
        break;
      }
    }
  }
  g.filter = 'none';
  const toPx = (lat, lon) => [(mercX(lon, z) - x0) * k, (mercY(lat, z) - y0) * k];
  const D = devicePixelRatio;
  // 3D 구역 테두리
  const b = regionSWNE(), [ax, ay] = toPx(b.north, b.west), [bx, by] = toPx(b.south, b.east);
  g.setLineDash([6 * D, 4 * D]); g.lineWidth = 1.5 * D; g.strokeStyle = '#e5383b'; g.strokeRect(ax, ay, bx - ax, by - ay); g.setLineDash([]);
  // 지금 보는 곳(보라)·기체(주황)와 방향
  const [px, py] = toPx(center.lat, center.lon), col = fly ? '#ff8f1f' : '#7c4dff';
  g.save(); g.translate(px, py); g.rotate(THREE.MathUtils.degToRad(hdg)); g.scale(D, D);
  g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 19, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); g.closePath(); g.fillStyle = col + '73'; g.fill();
  g.beginPath(); g.arc(0, 0, 6, 0, Math.PI * 2); g.fillStyle = col; g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
  g.restore();
  // 내 위치(파랑)
  if (myLoc.lat != null) {
    const [mx, my] = toPx(myLoc.lat, myLoc.lon);
    g.beginPath(); g.arc(mx, my, 7 * D, 0, Math.PI * 2); g.fillStyle = '#2B7BD6'; g.fill(); g.lineWidth = 3 * D; g.strokeStyle = '#fff'; g.stroke();
  }
  // 출처(지도 타일 이용 조건)
  g.font = `${9 * D}px sans-serif`; g.textAlign = 'right'; g.textBaseline = 'bottom';
  const credit = locSrc().credit;
  g.fillStyle = '#fffc'; const tw = g.measureText(credit).width; g.fillRect(W - tw - 6 * D, H - 13 * D, tw + 6 * D, 13 * D);
  g.fillStyle = '#333'; g.fillText(credit, W - 3 * D, H - 2 * D);
}
/** 위치 지도를 누른 곳으로 3D 화면을 옮긴다(구역 밖이면 그곳에 새로 만든다) */
function locGo(lat, lon) {
  if (flight?.active) return;
  const p = frame.toLocal(lon, lat);
  if (!frame.contains(p.x, p.z)) { state.lat = lat; state.lon = lon; state.placeName = ''; generate(); return; }
  const d = new THREE.Vector3(p.x - controls.target.x, 0, p.z - controls.target.z);
  controls.target.add(d); camera.position.add(d); controls.update();
}
$('locator-cv').addEventListener('click', (e) => {
  if (!frame) return;
  const r = e.currentTarget.getBoundingClientRect(), v = locView;
  if (!v) return;
  const wx = v.cx + ((e.clientX - r.left) / r.width * v.W - v.W / 2) / v.k, wy = v.cy + ((e.clientY - r.top) / r.height * v.H - v.H / 2) / v.k;
  locGo(unMercLat(wy, v.z), unMercLon(wx, v.z));
});
$('locator-full').addEventListener('click', (e) => { e.stopPropagation(); toggleFullscreen($('locator')); e.currentTarget.blur(); });
$('locator-toggle').addEventListener('click', (e) => {
  e.stopPropagation();
  const off = $('locator').classList.toggle('off');
  localStorage.setItem(LOC_PREF, off ? '0' : '1');
  e.currentTarget.textContent = off ? '🗺' : '−';
  locKey = '';
  if (!off && locMap) requestAnimationFrame(() => { const b = $('locator'); locMap.setSize(new window.naver.maps.Size(b.clientWidth, b.clientHeight)); locRegion(); });
});
// ── 나침반: 화면 위쪽이 가리키는 방위만큼 돌고, 내려다보는 각도만큼 눕는다 ──
const _cdir = new THREE.Vector3();
let compassLast = '';
function updateCompass() {
  const cam = flight?.active ? flight.camera ?? persp : persp;
  cam.getWorldDirection(_cdir);
  let fwd = _cdir.clone();
  if (Math.hypot(fwd.x, fwd.z) < 0.05) fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).add(new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion)); // 바로 위에서 볼 때는 화면 위쪽
  const hdg = (THREE.MathUtils.radToDeg(Math.atan2(fwd.x, -fwd.z)) + 360) % 360;
  const tilt = THREE.MathUtils.clamp(90 - THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(-_cdir.y, -1, 1))), 0, 90);
  const key = `${hdg.toFixed(1)}|${tilt.toFixed(0)}`;
  updateLocator(hdg);
  if (key === compassLast) return;
  compassLast = key;
  $('compass-dial').style.transform = `rotateX(${(90 - Math.max(tilt, 25)) * 0.55}deg) rotate(${-hdg}deg)`;
  $('compass-deg').textContent = `${Math.round(hdg) % 360}° ${['북', '북동', '동', '남동', '남', '남서', '서', '북서'][Math.round(hdg / 45) % 8]}`;
}
$('compass').addEventListener('click', () => {
  if (flight?.active) return;
  // 카메라를 과녁 둘레로 돌려 북쪽이 화면 위로 오게 (0.6초)
  const off = persp.position.clone().sub(controls.target), sph = new THREE.Spherical().setFromVector3(off);
  const from = sph.theta, to = Math.abs(from) < 1e-3 ? 0 : 0, t0 = performance.now();
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  const step = () => { const k = Math.min(1, (performance.now() - t0) / 600), e = k * k * (3 - 2 * k); sph.theta = from + d * e; persp.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(sph)); persp.lookAt(controls.target); if (k < 1) requestAnimationFrame(step); };
  step();
});

// ── 버스: 실시간 도착 + 노선 운행 정보(노선 선·실시간 버스 위치) ──
let busRouteActive = null, busPosTimer = 0;
function showBusCard(p, more, alive) {
  let timer = 0;
  const load = async () => {
    clearTimeout(timer);
    if (!alive() || !more.isConnected) return;
    const head = `<h4>실시간 도착 <small class="muted">정류소 ${esc(p.ars)}</small> <button type="button" class="icon small" data-bus-refresh title="새로고침">⟳</button></h4>`;
    if (!more.querySelector('.bus-arr')) more.innerHTML = head + `<p class="muted">${esc(t('loc.loading'))}</p>`;
    try {
      const list = await busArrivals(p.ars);
      if (!alive()) return;
      const soon = (a) => a.sec1 ?? (/곧 도착/.test(a.msg1) ? 0 : 1e9);
      list.sort((a, b) => soon(a) - soon(b));
      const badge = (low, cong, last) => [low ? '<span class="bb low" title="저상버스">♿</span>' : '', CONGESTION[cong] ? `<span class="bb" style="background:${CONGESTION[cong][1]}">${CONGESTION[cong][0]}</span>` : '', last ? '<span class="bb last">막차</span>' : ''].join('');
      more.innerHTML = head + `<ul class="bus-arr">${list.map((a, i) => `<li>
        <div class="ba-top"><span class="chip bus" style="background:${busColor(a.type)}" title="${esc(busTypeName(a.type))}">${esc(a.route)}</span><small class="muted">${a.dir ? esc(a.dir) + ' 방면' : ''}</small>
        <button type="button" class="link small" data-bus-route="${i}">운행 정보 ›</button></div>
        <div><b>${esc(a.msg1 || '')}</b> ${badge(a.low1, a.cong1, a.last1)}</div>
        ${a.msg2 && !/운행종료|출발대기/.test(a.msg1) ? `<div class="muted small">다음 버스: ${esc(a.msg2)} ${badge(a.low2, a.cong2)}</div>` : ''}
        ${a.next ? `<div class="muted small">다음 정류장: ${esc(a.next)}</div>` : ''}</li>`).join('') || '<li class="muted">도착 정보 없음</li>'}</ul>
        <p class="muted small">30초마다 새로 고침 · 자료: 서울특별시 버스정보</p><div id="bus-route-info"></div>`;
      more.querySelector('[data-bus-refresh]').onclick = load;
      more.querySelectorAll('[data-bus-route]').forEach((b) => b.addEventListener('click', () => openBusRoute(list[+b.dataset.busRoute], more.querySelector('#bus-route-info'))));
      if (busRouteActive) { const box = more.querySelector('#bus-route-info'); if (box && busRouteActive.html) box.innerHTML = busRouteActive.html, bindBusRouteBox(box); }
    } catch (e) { more.innerHTML = head + `<p class="muted">도착 정보를 가져오지 못했습니다: ${esc(e.message)}</p>`; more.querySelector('[data-bus-refresh]').onclick = load; }
    timer = setTimeout(load, 30000);
  };
  load();
}
async function openBusRoute(a, box) {
  if (!a?.routeId) return;
  stopBusRoute();
  box.innerHTML = `<p class="muted">${esc(a.route)}번 운행 정보 불러오는 중…</p>`;
  try {
    const info = await busRouteInfo(a.routeId);
    const color = busColor(info.type);
    busRoute.setPath(info.path, color, frame, heightAt);
    busRouteActive = { id: a.routeId, info, color };
    const html = `<div class="bus-route" style="border-color:${color}">
      <div class="ba-top"><span class="chip bus" style="background:${color}">${esc(info.name)}</span><b>${esc(busTypeName(info.type))}버스</b><span class="sp"></span><button type="button" class="link small" data-bus-clear>노선 지우기 ✕</button></div>
      <dl><dt>운행 구간</dt><dd>${esc(info.from)} ↔ ${esc(info.to)}</dd>
      <dt>첫차 · 막차</dt><dd>${esc(info.first || a.first || '-')} · ${esc(info.last || a.lastTm || '-')}</dd>
      <dt>배차 간격</dt><dd>${info.term || a.term ? `약 ${info.term || a.term}분` : '-'}</dd>
      ${info.length ? `<dt>노선 길이</dt><dd>${info.length.toLocaleString()} km</dd>` : ''}
      ${info.corp ? `<dt>운수사</dt><dd>${esc(info.corp)}</dd>` : ''}
      <dt>운행 중</dt><dd id="bus-live">…</dd></dl>
      <p class="muted small">지도에 노선과 실시간 버스 위치를 표시합니다 (15초마다 갱신).</p></div>`;
    busRouteActive.html = html;
    box.innerHTML = html;
    bindBusRouteBox(box);
    pollBusPositions();
  } catch (e) { box.innerHTML = `<p class="muted">운행 정보를 가져오지 못했습니다: ${esc(e.message)}</p>`; }
}
function bindBusRouteBox(box) { box.querySelector('[data-bus-clear]')?.addEventListener('click', () => { stopBusRoute(); box.innerHTML = ''; }); }
async function pollBusPositions() {
  clearTimeout(busPosTimer);
  const cur = busRouteActive;
  if (!cur) return;
  try {
    const list = await busPositions(cur.id);
    if (cur !== busRouteActive) return;
    const shown = busRoute.setBuses(list.map((b) => ({ ...b, color: cur.color })), frame, heightAt, (b) => `${cur.info.name}${b.low ? ' ♿' : ''}`);
    const el = $('bus-live');
    if (el) el.textContent = `${list.length}대 (이 지도 영역 안 ${shown}대)`;
  } catch (e) { const el = $('bus-live'); if (el) el.textContent = '위치 정보를 가져오지 못함'; }
  busPosTimer = setTimeout(pollBusPositions, 15000);
}
function stopBusRoute() { clearTimeout(busPosTimer); busRouteActive = null; busRoute.clear(); }

function nearestStation(p) {
  const st = subwayCache.data?.stations || [];
  let best = null, bd = Infinity;
  for (const s of st) { const d = Math.hypot((s.lat - p.lat) * 111000, (s.lon - p.lon) * 88000); if (d < bd) { bd = d; best = s; } }
  return bd < 600 ? best : null;
}
function showSubwayCard(p, more, alive) {
  const st = p.layers.subway === 'subway_exit' ? nearestStation(p) : p;
  if (!st) { more.innerHTML = '<p class="muted">가까운 역 정보가 없습니다.</p>'; return; }
  const chips = (st.lines || []).map((l) => `<span class="chip line" style="background:${esc(l.color)};border-color:${esc(l.color)};color:#fff">${esc(l.label)}</span>`).join('');
  const head = `${p !== st ? `<p class="small">${esc(st.name)} 출입구</p>` : ''}${chips ? `<div class="chips">${chips}</div>` : ''}`;
  more.innerHTML = `${head}<h4>실시간 도착</h4><p class="muted">${esc(t('loc.loading'))}</p>`;
  if (!serverHas('subwayLive')) {
    more.innerHTML = `${head}<p class="muted small">실시간 도착 정보는 서울 열린데이터광장(data.seoul.go.kr)의 '실시간 지하철' 인증키를 서버 .env 의 SEOUL_SUBWAY_KEY 에 넣으면 표시됩니다.</p>`;
    return;
  }
  const load = () => subwayArrivals(st.names?.ko || st.name).then((list) => {
    if (!alive()) return;
    const lineColor = (name) => (st.lines || []).find((l) => l.label === name)?.color || '#8a8f98';
    const rows = list.map((a) => `<li><span class="chip line" style="background:${esc(lineColor(a.line))};color:#fff;border-color:transparent">${esc(a.line)}</span> <b>${esc(a.dir.replace(/\s*-\s*.*$/, ''))}</b> ${esc(a.msg)}${a.express && a.express !== '일반' ? ` <small>(${esc(a.express)})</small>` : ''}${a.last ? ' <small>막차</small>' : ''}</li>`).join('');
    more.innerHTML = `${head}<h4>실시간 도착 <button type="button" class="link" id="sub-refresh">새로고침</button></h4><ul class="fac">${rows || '<li class="muted">도착 정보 없음 (서울·수도권 역만 제공)</li>'}</ul><p class="muted small">출처: 서울특별시 실시간 지하철</p>`;
    more.querySelector('#sub-refresh')?.addEventListener('click', load);
  }).catch((e) => { if (alive()) more.innerHTML = `${head}<p class="muted">도착 정보를 가져오지 못했습니다: ${esc(e.message)}</p>`; });
  load();
}

// ───────────────────────── 길찾기 ─────────────────────────
function openRoute() { $('route-panel').hidden = false; $('route-btn').setAttribute('aria-expanded', 'true'); route.markers.start.visible = !!route.points.start; }
function closeRoute() { $('route-panel').hidden = true; $('route-btn').setAttribute('aria-expanded', 'false'); setPickRoute(null); }
function setPickRoute(which) {
  pickRoute = which;
  $('route-pick-start').textContent = t(which === 'start' ? 'route.picking' : 'route.pick');
  $('route-pick-goal').textContent = t(which === 'goal' ? 'route.picking' : 'route.pick');
  renderer.domElement.style.cursor = which ? 'crosshair' : '';
}
async function updateRouteLabels(which) {
  const p = route.points[which];
  const el = $(which === 'start' ? 'route-start-val' : 'route-goal-val');
  if (!p) { el.textContent = t('route.unset'); return; }
  el.textContent = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  reverseGeocode(p.lat, p.lon).then((a) => { if (route.points[which] === p) el.textContent = a.road || a.parcel || el.textContent; }).catch(() => {});
}
async function runRoute() {
  if (!route.points.start || !route.points.goal) { $('route-status').textContent = !route.points.start ? '출발지를 정하세요.' : '도착지를 정하세요.'; return; }
  $('route-status').textContent = '경로를 찾는 중…';
  $('route-result').hidden = true;
  try {
    const r = await route.compute();
    const km = r.distance >= 1000 ? `${(r.distance / 1000).toFixed(1)} km` : `${Math.round(r.distance)} m`;
    const min = Math.round(r.duration / 60);
    $('route-result').innerHTML = `<b>${km}</b> · ${min >= 60 ? `${Math.floor(min / 60)}시간 ${min % 60}분` : `${min}분`}${r.toll ? ` · 통행료 ${r.toll.toLocaleString()}원` : ''}`;
    $('route-result').hidden = false;
    const inside = r.coords.every(([lon, lat]) => { const q = frame.toLocal(lon, lat); return frame.contains(q.x, q.z); });
    $('route-status').textContent = inside ? '' : '경로 일부가 만든 영역 밖이라 영역 안 구간만 그렸습니다.';
    $('route-credit').textContent = r.source === 'naver' ? '경로 정보: 네이버 길찾기' : r.source === 'osm-foot' ? '경로 정보: OSRM 도보 (OpenStreetMap)' : '경로 정보: OSRM (OpenStreetMap) — 네이버 키를 넣으면 네이버 길찾기';
    updateCredits();
  } catch (e) {
    const msg = { 'route.err.same': '출발지와 도착지가 같습니다.', 'route.err.noRoute': '길을 찾지 못했습니다.', 'route.err.generic': '경로를 찾지 못했습니다.' }[e.message] || `경로를 찾지 못했습니다: ${e.message}`;
    $('route-status').textContent = msg;
  }
}
function clearRoute() { route.clear(); updateRouteLabels('start'); updateRouteLabels('goal'); $('route-result').hidden = true; $('route-status').textContent = ''; updateCredits(); }
$('route-btn').addEventListener('click', () => ($('route-panel').hidden ? openRoute() : closeRoute()));
$('route-close').addEventListener('click', closeRoute);
$('route-pick-start').addEventListener('click', () => setPickRoute(pickRoute === 'start' ? null : 'start'));
$('route-pick-goal').addEventListener('click', () => setPickRoute(pickRoute === 'goal' ? null : 'goal'));
$('route-swap').addEventListener('click', () => { route.swap(); updateRouteLabels('start'); updateRouteLabels('goal'); runRoute(); });
$('route-clear').addEventListener('click', clearRoute);
$('route-mode').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mode]');
  if (!b) return;
  route.mode = b.dataset.mode;
  $('route-mode').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  runRoute();
});
updateRouteLabels('start'); updateRouteLabels('goal');

// ───────────────────────── 검색·위치 ─────────────────────────
async function geocode(q) {
  try {
    const r = await fetch(`/api/geocode?q=${encodeURIComponent(q)}&lat=${state.lat.toFixed(4)}&lon=${state.lon.toFixed(4)}`);
    if (r.ok) return (await r.json()).map((x) => ({ name: x.address && x.address !== x.name ? `${x.name} · ${x.address}` : x.name, short: x.name, lat: x.lat, lon: x.lon }));
  } catch {}
  const r = await fetch(`https://photon.komoot.io/api/?limit=8&q=${encodeURIComponent(q)}`);
  if (!r.ok) throw new Error(`검색 실패 (HTTP ${r.status})`);
  return (await r.json()).features.map((f) => {
    const p = f.properties;
    const name = p.name || [p.street, p.housenumber].filter(Boolean).join(' ');
    return { name: [name, p.district, p.city].filter(Boolean).join(' · '), short: name, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
  });
}
function goTo(lat, lon, name) {
  state.lat = lat; state.lon = lon; state.placeName = name || '';
  return generate();
}
// ── 위치기반 서비스: 내 위치 표시·추적 + 내 주변 정보 ──
const myLoc = { on: false, watch: null, lat: null, lon: null, acc: null, heading: null, lastNear: null };
const myMarker = (() => {
  const g = new THREE.Group(); g.name = 'my-location'; g.visible = false;
  const mk = (geo, color, opacity, order) => { const o = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, side: THREE.DoubleSide })); o.rotation.x = -Math.PI / 2; o.renderOrder = order; o.raycast = () => {}; g.add(o); return o; };
  g.userData.acc = mk(new THREE.CircleGeometry(1, 48), '#2B7BD6', 0.14, 32);
  g.userData.pulse = mk(new THREE.RingGeometry(0.8, 1, 48), '#2B7BD6', 0.5, 33);
  g.userData.edge = mk(new THREE.CircleGeometry(7.5, 32), '#ffffff', 1, 34);
  g.userData.dot = mk(new THREE.CircleGeometry(5.5, 32), '#2B7BD6', 1, 35);
  // 바라보는 방향 부채꼴
  const cone = mk(new THREE.CircleGeometry(26, 24, Math.PI / 2 - 0.45, 0.9), '#2B7BD6', 0.35, 31);
  g.userData.cone = cone; cone.visible = false;
  // 멀리서도 보이는 핀
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  x.fillStyle = '#2B7BD6'; x.strokeStyle = '#fff'; x.lineWidth = 6; x.beginPath(); x.arc(32, 32, 20, 0, Math.PI * 2); x.fill(); x.stroke();
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), sizeAttenuation: false, depthTest: false }));
  sp.scale.set(0.028, 0.028, 1); sp.renderOrder = 36; sp.raycast = () => {}; g.add(sp);
  scene.add(g);
  return g;
})();
function placeMyMarker() {
  if (myLoc.lat == null || !frame) { myMarker.visible = false; return; }
  const p = frame.toLocal(myLoc.lon, myLoc.lat);
  myMarker.visible = frame.contains(p.x, p.z);
  myMarker.position.set(p.x, heightAt(p.x, p.z) + 1.2, p.z);
  const a = Math.max(8, Math.min(myLoc.acc || 20, 2000));
  myMarker.userData.acc.scale.setScalar(a);
  myMarker.userData.cone.visible = myLoc.heading != null;
  if (myLoc.heading != null) myMarker.userData.cone.rotation.z = -THREE.MathUtils.degToRad(myLoc.heading);
  placeMyOnNaver();
  locKey = '';
}
/** 구글 2D 지도에도 내 위치: 파란 점 + 정확도 원 + 방향 화살표 */
function placeMyOnGoogle() {
  if (!gMap || myLoc.lat == null) return;
  const g = window.google.maps, ll = { lat: myLoc.lat, lng: myLoc.lon };
  const first = !gMy;
  gMy ??= {
    acc: new g.Circle({ map: gMap, fillColor: '#2B7BD6', fillOpacity: 0.14, strokeColor: '#2B7BD6', strokeOpacity: 0.45, strokeWeight: 1, clickable: false }),
    dot: new g.Marker({ map: gMap, clickable: false, zIndex: 999, title: '내 위치' }),
  };
  gMy.acc.setCenter(ll);
  gMy.acc.setRadius(THREE.MathUtils.clamp(myLoc.acc || 20, 5, 2000));
  gMy.dot.setPosition(ll);
  gMy.dot.setIcon(myLoc.heading != null
    ? { path: g.SymbolPath.FORWARD_CLOSED_ARROW, scale: 6, rotation: myLoc.heading, fillColor: '#2B7BD6', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }
    : { path: g.SymbolPath.CIRCLE, scale: 7, fillColor: '#2B7BD6', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3 });
  if (nvActive && cur2d === 'google' && myLoc.on && $('near-follow').checked && (first || !gMap.getBounds()?.contains(ll))) gMap.panTo(ll);
}
// ── 내 위치를 네이버 지도(2D 지도 · 위치 지도)에도: 파란 점 + 정확도 원 + 바라보는 방향 ──
const myNv = new Map(); // 네이버 지도 → { dot, acc }
let myNvLast = 0, myNvTimer = 0;
function myNvHtml(h) {
  const cone = h != null ? `<path d="M0,0 L-12,-18 A21,21 0 0 1 12,-18 Z" fill="#2B7BD6" fill-opacity=".35" transform="rotate(${Math.round(h)})"/>` : '';
  return `<div style="width:44px;height:44px"><svg viewBox="-22 -22 44 44" width="44" height="44">${cone}<circle r="7.5" fill="#2B7BD6" stroke="#fff" stroke-width="3"/></svg></div>`;
}
function placeMyOnNaver(now) {
  if (myLoc.lat == null) return;
  // 방향 센서는 초당 수십 번 오므로 0.15초에 한 번만 다시 그린다
  const t = performance.now();
  if (!now && t - myNvLast < 150) { clearTimeout(myNvTimer); myNvTimer = setTimeout(() => placeMyOnNaver(true), 160); return; }
  myNvLast = t;
  placeMyOnGoogle();
  if (!window.naver?.maps) return;
  const N = window.naver.maps, ll = new N.LatLng(myLoc.lat, myLoc.lon);
  for (const m of [nvMap, locMap]) {
    if (!m) continue;
    let o = myNv.get(m);
    const first = !o;
    if (!o) {
      o = {
        acc: new N.Circle({ map: m, center: ll, radius: 20, fillColor: '#2B7BD6', fillOpacity: 0.14, strokeColor: '#2B7BD6', strokeOpacity: 0.45, strokeWeight: 1, clickable: false }),
        dot: new N.Marker({ map: m, position: ll, clickable: false, zIndex: 300, title: '내 위치', icon: { content: myNvHtml(myLoc.heading), anchor: new N.Point(22, 22) } }),
      };
      myNv.set(m, o);
    }
    o.acc.setCenter(ll);
    o.acc.setRadius(THREE.MathUtils.clamp(myLoc.acc || 20, 5, 2000));
    o.dot.setPosition(ll);
    o.dot.setIcon({ content: myNvHtml(myLoc.heading), anchor: new N.Point(22, 22) });
    // 2D 지도: 위치 추적 중(따라가기)이면 내 위치가 화면 밖으로 나갈 때 따라간다
    if (m === nvMap && nvActive && cur2d === 'naver' && myLoc.on && $('near-follow').checked && (first || !m.getBounds().hasLatLng(ll))) m.panTo(ll);
  }
}
function tickMyMarker() {
  if (!myMarker.visible) return;
  const k = (performance.now() % 2000) / 2000, s = Math.max(10, Math.min(myLoc.acc || 20, 80));
  myMarker.userData.pulse.scale.setScalar(6 + k * s);
  myMarker.userData.pulse.material.opacity = 0.55 * (1 - k);
}
const distM = (a, b, c, d) => { const R = 6371000, x = THREE.MathUtils.degToRad(d - b) * Math.cos(THREE.MathUtils.degToRad((a + c) / 2)), y = THREE.MathUtils.degToRad(c - a); return Math.round(R * Math.hypot(x, y)); };
const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);
function onMyPosition(pos) {
  const { latitude: lat, longitude: lon, accuracy, heading } = pos.coords;
  const first = myLoc.lat == null;
  Object.assign(myLoc, { lat, lon, acc: accuracy });
  if (Number.isFinite(heading)) myLoc.heading = heading;
  placeMyMarker();
  if (!myLoc.on) return;
  // 따라가기: 영역 밖으로 거의 나가면 그 자리로 지도를 다시 만든다, 안이면 화면 가운데만 옮긴다
  if ($('near-follow').checked && frame && !first) {
    const p = frame.toLocal(lon, lat);
    if (Math.abs(p.x) > frame.half * 0.75 || Math.abs(p.z) > frame.half * 0.75) goTo(lat, lon, '내 위치');
    else { const d = new THREE.Vector3(p.x, heightAt(p.x, p.z), p.z).sub(controls.target); controls.target.add(d); persp.position.add(d); }
  }
  // 100 m 넘게 움직이면 주변 정보 새로
  if (!myLoc.lastNear || distM(myLoc.lastNear.lat, myLoc.lastNear.lon, lat, lon) > 100) renderNear();
}
function onDeviceOrientation(e) {
  const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null);
  if (h != null) { myLoc.heading = h; placeMyMarker(); }
}
async function startMyLocation(initial) {
  if (!navigator.geolocation) { setStatus('이 브라우저는 위치 서비스를 지원하지 않습니다.'); return; }
  myLoc.on = true;
  $('near-btn').setAttribute('aria-pressed', 'true');
  $('near-panel').hidden = false;
  $('near-body').innerHTML = '<p class="muted">내 위치를 찾는 중… (브라우저가 위치 권한을 물으면 "허용"을 눌러 주세요)</p>';
  if (initial) onMyPosition(initial);
  if (myLoc.watch == null) myLoc.watch = navigator.geolocation.watchPosition(onMyPosition, (e) => {
    if (e.code === 1) { $('near-body').innerHTML = '<p class="muted">위치 사용이 막혀 있습니다. 주소창 왼쪽의 사이트 설정에서 위치를 "허용"으로 바꾼 뒤 다시 눌러 주세요.</p>'; stopMyLocation(true); }
    else if (myLoc.lat == null) $('near-body').innerHTML = `<p class="muted">위치를 가져오지 못했습니다 (${esc(e.message)}). 잠시 뒤 다시 시도해 주세요.</p>`;
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  addEventListener('deviceorientationabsolute', onDeviceOrientation);
  addEventListener('deviceorientation', onDeviceOrientation);
  if (myLoc.lat != null && !initial) { const p = frame?.toLocal(myLoc.lon, myLoc.lat); if (!p || !frame.contains(p.x, p.z)) await goTo(myLoc.lat, myLoc.lon, '내 위치'); renderNear(); }
}
function stopMyLocation(keepPanel) {
  myLoc.on = false;
  if (myLoc.watch != null) navigator.geolocation.clearWatch(myLoc.watch);
  myLoc.watch = null;
  removeEventListener('deviceorientationabsolute', onDeviceOrientation);
  removeEventListener('deviceorientation', onDeviceOrientation);
  $('near-btn').setAttribute('aria-pressed', 'false');
  if (!keepPanel) $('near-panel').hidden = true;
}
let nearToken = 0;
async function renderNear() {
  if (myLoc.lat == null) return;
  const tok = ++nearToken, alive = () => tok === nearToken && !$('near-panel').hidden;
  const { lat, lon } = myLoc;
  myLoc.lastNear = { lat, lon };
  const body = $('near-body');
  body.innerHTML = `<div id="near-addr"><b>현재 위치</b> <small class="muted">${lat.toFixed(5)}, ${lon.toFixed(5)} · 정확도 ±${Math.round(myLoc.acc || 0)} m</small><div class="muted small" id="near-road">주소 찾는 중…</div></div>
    <h4>🚏 가까운 버스 정류장</h4><ul class="near-list" id="near-bus"><li class="muted small">${esc(t('loc.loading'))}</li></ul>
    <h4>🚇 가까운 지하철역</h4><ul class="near-list" id="near-sub"><li class="muted small">${esc(t('loc.loading'))}</li></ul>
    <h4>🏛 주변 관광지</h4><ul class="near-list" id="near-tour"><li class="muted small">${esc(t('loc.loading'))}</li></ul>`;
  reverseGeocode(lat, lon).then((a) => { if (alive()) $('near-road').textContent = a.road || a.parcel || a.name || '주소 정보 없음'; }).catch(() => { if (alive()) $('near-road').textContent = ''; });
  const rowList = (el, items, render, open) => {
    if (!items.length) { el.innerHTML = '<li class="muted small">가까운 곳이 없습니다.</li>'; return; }
    el.innerHTML = items.map((x, i) => `<li><button type="button" class="row-btn" data-i="${i}">${render(x)}</button><div class="near-more" hidden></div></li>`).join('');
    el.querySelectorAll('.row-btn').forEach((b) => b.addEventListener('click', () => {
      const box = b.nextElementSibling, opened = !box.hidden;
      el.querySelectorAll('.near-more').forEach((x) => { x.hidden = true; x.innerHTML = ''; });
      if (!opened) { box.hidden = false; open(items[+b.dataset.i], box, () => alive() && !box.hidden); }
    }));
  };
  // 버스 정류장 (실시간 도착)
  if (serverHas('bus')) nearbyBusStops(lat, lon, 400).then((list) => {
    if (!alive()) return;
    const items = list.map((s) => ({ ...s, d: distM(lat, lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d).slice(0, 5);
    rowList($('near-bus'), items, (s) => `<b>${esc(s.name)}</b> <small class="muted">${esc(s.ars)}</small><span class="d">${fmtDist(s.d)}</span>`, (s, box, al) => showBusCard(s, box, al));
  }).catch((e) => { if (alive()) $('near-bus').innerHTML = `<li class="muted small">정류장 정보를 가져오지 못했습니다: ${esc(e.message)}</li>`; });
  else $('near-bus').innerHTML = '<li class="muted small">서울 버스 공공데이터 키(SEOUL_BUS_KEY)가 있으면 표시됩니다.</li>';
  // 지하철역 (실시간 도착)
  nearbyStations(lat, lon, 1200).then((list) => {
    if (!alive()) return;
    const items = list.map((s) => ({ ...s, d: distM(lat, lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d).slice(0, 3);
    rowList($('near-sub'), items, (s) => `<b>${esc(s.name)}</b><span class="d">${fmtDist(s.d)} · 걸어서 ${Math.max(1, Math.round(s.d / 70))}분</span>`, (s, box, al) => showSubwayCard(s, box, al));
  }).catch((e) => { if (alive()) $('near-sub').innerHTML = `<li class="muted small">지하철역 정보를 가져오지 못했습니다: ${esc(e.message)}</li>`; });
  // 관광지
  if (serverHas('tour')) nearbyTour(lat, lon, 1500).then((list) => {
    if (!alive()) return;
    const items = list.map((s) => ({ ...s, d: distM(lat, lon, s.lat, s.lon) })).sort((a, b) => a.d - b.d).slice(0, 6);
    rowList($('near-tour'), items, (s) => `<b>${esc(s.name)}</b><span class="d">${fmtDist(s.d)}</span>`, (s, box) => {
      box.innerHTML = `${s.image ? `<img class="poi-img" src="${esc(s.image)}" alt="">` : ''}<p class="small">${esc(s.address || '')}${s.tel ? ` · ${esc(s.tel)}` : ''}</p><div class="btns small"><button type="button" data-go>지도에서 보기</button><button type="button" data-route>여기까지 길찾기</button></div>`;
      box.querySelector('[data-go]').onclick = () => goTo(s.lat, s.lon, s.name);
      box.querySelector('[data-route]').onclick = () => { route.set('start', { lat, lon }); route.set('goal', { lat: s.lat, lon: s.lon }); updateRouteLabels('start'); updateRouteLabels('goal'); openRoute(); runRoute(); };
    });
  }).catch((e) => { if (alive()) $('near-tour').innerHTML = `<li class="muted small">관광지 정보를 가져오지 못했습니다: ${esc(e.message)}</li>`; });
  else $('near-tour').innerHTML = '<li class="muted small">공공데이터 키(DATA_GO_KR_KEY)가 있으면 표시됩니다.</li>';
}
$('near-btn').addEventListener('click', () => (myLoc.on ? stopMyLocation() : startMyLocation()));
$('near-close').addEventListener('click', () => stopMyLocation());
$('near-refresh').addEventListener('click', () => renderNear());

const getPosition = (opts) => new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, opts));
async function locateMe() {
  setStatus('현재 위치를 찾는 중…', true);
  if (navigator.geolocation) {
    try {
      const p = await getPosition({ enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
      await goTo(p.coords.latitude, p.coords.longitude, '내 위치');
      startMyLocation(p);
      return;
    } catch (e) {
      if (e.code === 1) { setStatus('위치 사용이 막혀 있습니다. 브라우저 주소창의 사이트 설정에서 위치를 허용해 주세요.'); return; }
    }
  }
  try {
    const j = await fetch('https://get.geojs.io/v1/ip/geo.json').then((r) => r.json());
    if (!Number.isFinite(+j.latitude)) throw new Error();
    setStatus('기기 위치를 못 찾아 인터넷 주소(IP)로 어림한 위치로 갑니다.');
    return goTo(+j.latitude, +j.longitude, `대략 위치 (${j.city || j.region || ''})`);
  } catch { setStatus('현재 위치를 가져오지 못했습니다. 장소를 검색해 주세요.'); }
}
$('locate').addEventListener('click', locateMe);
$('search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('query').value.trim();
  const ul = $('results');
  if (!q) return;
  const coord = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coord) { ul.hidden = true; return goTo(+coord[1], +coord[2], ''); }
  ul.hidden = false;
  ul.innerHTML = `<li class="muted">${esc(t('search.searching'))}</li>`;
  try {
    const res = await geocode(q);
    ul.replaceChildren(...(res.length ? res.map((r) => {
      const li = document.createElement('li');
      li.textContent = r.name;
      li.addEventListener('click', () => { ul.hidden = true; goTo(r.lat, r.lon, r.short); });
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'muted', textContent: t('search.none') })]));
  } catch (err) { ul.innerHTML = `<li class="muted">${esc(err.message)}</li>`; }
});

// ───────────────────────── 저장 (GLB·PDF·링크) ─────────────────────────
async function exportGLB() {
  const exporter = new GLTFExporter();
  const prev = tcontrols.object;
  tcontrols.detach();
  const buf = await new Promise((res, rej) => exporter.parse([world, assetGroup, route.group], res, rej, { binary: true, maxTextureSize: 4096 }));
  if (prev) tcontrols.attach(prev);
  download(new Blob([buf], { type: 'model/gltf-binary' }), `map3d_${state.lat.toFixed(4)}_${state.lon.toFixed(4)}_${state.size}m.glb`);
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** 지금 화면(3D + 번호표·메모)을 캔버스로 */
function captureMap() {
  renderer.render(scene, camera);
  // 화면 위 번호표·메모를 지도 그림에 함께 그린다
  const map = document.createElement('canvas');
  map.width = renderer.domElement.width; map.height = renderer.domElement.height;
  const g = map.getContext('2d');
  g.drawImage(renderer.domElement, 0, 0);
  const sx = map.width / viewport.clientWidth;
  for (const it of overlay.items) {
    if (it.hidden || it.el.style.display === 'none') continue;
    const m = it.el.style.transform.match(/translate\(([-\d.]+)px, ([-\d.]+)px\)/);
    if (!m) continue;
    const x = +m[1] * sx, y = +m[2] * sx;
    if (it.markNo) {
      g.fillStyle = it.el.style.getPropertyValue('--c'); g.beginPath(); g.arc(x, y - 14 * sx, 12 * sx, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#000'; g.font = `bold ${13 * sx}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(it.el.textContent, x, y - 14 * sx);
    } else if (it.memoId) {
      const txt = it.el.textContent.trim();
      if (!txt) continue;
      g.font = `${13 * sx}px sans-serif`;
      const w = g.measureText(txt).width + 14 * sx;
      g.fillStyle = it.el.style.getPropertyValue('--mc') || '#FFF1A6';
      g.fillRect(x - w / 2, y - 44 * sx, w, 24 * sx);
      g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, x, y - 32 * sx);
    }
  }
  return map;
}
/** 이미지로 저장: PNG(무손실) 또는 JPEG(작은 파일). 아래에 출처 띠를 붙인다 */
async function saveImage(type) {
  setStatus(`${type.toUpperCase()} 이미지를 만드는 중…`, true);
  try {
    selectAsset(null);
    const map = captureMap();
    const out = document.createElement('canvas'), band = Math.round(28 * (map.width / viewport.clientWidth));
    out.width = map.width; out.height = map.height + band;
    const g = out.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, out.width, out.height);
    g.drawImage(map, 0, 0);
    g.fillStyle = '#f4f4f2'; g.fillRect(0, map.height, out.width, band);
    g.fillStyle = '#555'; g.font = `${Math.round(band * 0.42)}px sans-serif`; g.textBaseline = 'middle';
    const title = `${state.placeName || `${state.lat.toFixed(5)}, ${state.lon.toFixed(5)}`} · ${new Date().toLocaleString(getLang())}`;
    g.fillText(title, band * 0.4, map.height + band / 2);
    g.textAlign = 'right'; g.fillText($('credits').textContent.slice(0, 160), out.width - band * 0.4, map.height + band / 2);
    const mime = type === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((res) => out.toBlob(res, mime, 0.92));
    if (!blob) throw new Error('이미지를 만들지 못했습니다');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `map3d_${state.lat.toFixed(4)}_${state.lon.toFixed(4)}.${type === 'png' ? 'png' : 'jpg'}`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    setStatus(`${type.toUpperCase()} 이미지를 저장했습니다 (${out.width}×${out.height}, ${(blob.size / 1024 / 1024).toFixed(1)} MB).`);
  } catch (e) { console.error(e); setStatus(`이미지 저장 실패: ${e.message}`); }
}
async function savePdf() {
  setStatus('PDF를 만드는 중…', true);
  try {
    selectAsset(null);
    const map = captureMap();
    const nums = blayer ? blayer.numbers() : [];
    const legends = [];
    if (state.usage && vec) {
      const counts = {};
      for (const b of vec.buildings) counts[b.usage] = (counts[b.usage] || 0) + 1;
      legends.push({ title: '건물 용도', items: USAGE.filter((u) => counts[u.id] && blayer.usageEnabled.has(u.id)).map((u) => ({ color: u.color, label: lname(u), count: counts[u.id] })) });
    }
    for (const [k, ui] of Object.entries(LAYER_UI)) {
      if (!layerOn(k) || !poiLayers[k].items.length) continue;
      const c = poiLayers[k].counts();
      legends.push({ title: { tour: '관광 정보', store: '상가 정보', med: '의료 정보', bus: '교통 정보', subway: '지하철' }[k], items: ui.cats.filter((x) => c[x.id]).map((x) => ({ color: ui.color(x), icon: ui.icon(x), label: lname(x), count: c[x.id] })) });
    }
    const { az, el } = sunPosition(sunTimeMs(), state.lat, state.lon);
    const info = [
      ['중심', `${state.lat.toFixed(5)}, ${state.lon.toFixed(5)}`],
      ['영역', `${state.size} m × ${state.size} m`],
      ['건물', `${vec?.buildings.length ?? 0}동`],
      ['날짜·시각', `${state.date} ${fmtMin(state.minutes)} (태양 고도 ${el.toFixed(0)}°, 방위 ${az.toFixed(0)}°)`],
      ['지면', t(`ground.${state.ground}`)],
    ];
    if (route.result) info.push(['길찾기', `${(route.result.distance / 1000).toFixed(2)} km · ${Math.round(route.result.duration / 60)}분 (${route.mode === 'walk' ? '도보' : '자동차'})`]);
    const lists = [];
    if (nums.length) lists.push({ title: `칠한 건물 (${nums.length}채)`, rows: nums.map(({ i, color, n }) => ({ color: paintColor(color), n, text: buildingLine(blayer.list[i]) })) });
    const memoTexts = memos.list.filter((m) => m.text);
    if (memoTexts.length) lists.push({ title: `핀 메모 (${memoTexts.length})`, rows: memoTexts.map((m) => ({ color: m.color, n: '', text: m.text })) });
    await exportPdf({
      title: state.placeName || `${state.lat.toFixed(4)}, ${state.lon.toFixed(4)}`,
      subtitle: `Map3D Studio · ${new Date().toLocaleString(getLang())}`,
      map, info, legends, lists, credit: $('credits').textContent,
      filename: `map3d_${state.lat.toFixed(4)}_${state.lon.toFixed(4)}.pdf`,
    });
    setStatus('PDF를 저장했습니다.');
  } catch (e) {
    console.error(e);
    setStatus(`PDF 저장 실패: ${e.message}`);
  }
}
function shareUrl() {
  const parts = [`${state.lat.toFixed(5)},${state.lon.toFixed(5)},${state.size}`];
  const c = [...camera.position.toArray(), ...controls.target.toArray()].map((v) => v.toFixed(1));
  parts.push(`c=${c.join(',')}`);
  if (blayer?.paint.size) parts.push(`p=${[...blayer.paint].map(([i, col]) => `${i}.${encodeURIComponent(col)}`).join(',')}`);
  if (state.bmode !== '3d') parts.push(`b=${state.bmode}`);
  parts.push(`g=${state.ground}`, `t=${state.minutes}`, `d=${state.date}`);
  if (state.placeName) parts.push(`n=${encodeURIComponent(state.placeName)}`);
  return `${location.origin}${location.pathname}${location.search}#${parts.join('&')}`;
}
$('export').addEventListener('click', () => exportGLB().catch((e) => setStatus(`저장 실패: ${e.message}`)));
$('export-pdf').addEventListener('click', savePdf);
$('export-png').addEventListener('click', () => saveImage('png'));
$('export-jpg').addEventListener('click', () => saveImage('jpeg'));
$('share').addEventListener('click', async () => {
  const url = shareUrl();
  try { await navigator.clipboard.writeText(url); setStatus(t('share.done')); } catch { prompt('', url); }
});

// ───────────────────────── 왼쪽 패널 조작 ─────────────────────────
$('radius').value = state.size; $('radius-out').textContent = `${state.size} m`;
$('radius').addEventListener('input', () => {
  const v = +$('radius').value;
  $('radius-out').textContent = `${v} m`;
  $('radius-note').hidden = v < 2000;
  $('radius-note').textContent = '2 km 이상은 건물과 지도 글자가 많아 느릴 수 있습니다.';
});
$('radius').addEventListener('change', () => { state.size = +$('radius').value; generate(); });
$('exag').addEventListener('input', () => { $('exag-out').textContent = `×${$('exag').value}`; });
$('exag').addEventListener('change', () => { state.exag = +$('exag').value; refreshHeights(); });
$('ground').value = state.ground;
$('ground').addEventListener('change', () => { state.ground = $('ground').value; rerenderGround(); });
$('labels').addEventListener('change', () => { state.labels = $('labels').checked; $('label-lang').disabled = !state.labels; rerenderGround(); });
$('label-lang').addEventListener('change', () => { state.labelLang = $('label-lang').value; rerenderGround(); });
$('map-source').addEventListener('change', () => { state.mapSource = $('map-source').value; rerenderGround(); });
/** 건물 표시: '3d' 입체 · '2d' 네이버 2D 지도(키가 없으면 지도책처럼 납작한 윤곽) · 'off' */
let groundBefore2d = null;
function setBuildingMode(mode, quiet) {
  const prev = state.bmode;
  const wasNv = nvActive;
  state.bmode = mode;
  state.buildings = mode !== 'off';
  $('bmode').value = mode;
  if (mode === '2d' && map2dOk()) {
    // 네이버 2D 지도가 가운데 화면을 덮는다. 아래 3D는 그대로 둔다(3D로 돌아오면 바로 보이게)
    if (!wasNv) showNaver2D(true, quiet);
    if (blayer?.mesh) blayer.mesh.visible = true;
    syncHash();
    return;
  }
  if (wasNv) showNaver2D(false);
  if (mode === '2d' && prev !== '2d' && state.ground === 'photo') {
    groundBefore2d = 'photo';
    state.ground = 'map'; $('ground').value = 'map'; rerenderGround();
    if (!quiet) setStatus('2D 지도책 모양: 지면을 일반 지도로 바꿨어요 (3D로 돌아가면 위성지도로 되돌아가요).');
  } else if (mode !== '2d' && prev === '2d' && groundBefore2d) {
    // 2D에서 나오면 자동으로 바꿨던 지면(위성)을 되돌린다
    state.ground = groundBefore2d; $('ground').value = groundBefore2d; rerenderGround();
    groundBefore2d = null;
  }
  if (mode !== 'off' && prev !== mode && (mode === '2d' || prev === '2d') && !wasNv) {
    buildBuildings();
    refreshPaintUI();
    for (const k of ['tour', 'store', 'med', 'bus', 'subway']) if (layerOn(k)) enableLayer(k, true); // 아이콘 높이 다시
  }
  if (blayer?.mesh) blayer.mesh.visible = state.buildings;
  if (bLabels) bLabels.visible = state.buildings;
  syncHash();
}
$('bmode').value = state.bmode;
$('bmode').addEventListener('change', () => setBuildingMode($('bmode').value));
$('memo-show').addEventListener('change', () => { state.memos = $('memo-show').checked; memos.setVisible(state.memos); });
$('mark-show').addEventListener('change', () => { state.marks = $('mark-show').checked; for (const it of overlay.items) if (it.markNo) it.hidden = !state.marks; });
$('shadows').addEventListener('change', () => { state.shadows = $('shadows').checked; updateSun(); });
$('sun-date').addEventListener('change', () => { state.date = $('sun-date').value || state.date; updateSun(); });
$('sun-time').addEventListener('input', () => { sunPlay(false); state.minutes = +$('sun-time').value; updateSun(); });
$('sun-play').addEventListener('click', () => sunPlay(!sunTimer));
$('sun-presets').addEventListener('click', (e) => {
  const b = e.target.closest('[data-preset]');
  if (!b) return;
  state.date = PRESETS[b.dataset.preset](state.date.slice(0, 4));
  updateSun();
});
$('sun-manual').addEventListener('change', () => { state.sunManual = $('sun-manual').checked; $('sun-adv').hidden = !state.sunManual; if (state.sunManual) sunPlay(false); updateSun(); });
$('sun-el').addEventListener('input', () => { state.sunEl = +$('sun-el').value; updateSun(); });
$('sun-az').addEventListener('input', () => { state.sunAz = +$('sun-az').value; updateSun(); });
$('generate').addEventListener('click', () => generate());
$('view-toggle').addEventListener('click', () => setView2D(!state.view2d));
$('fit-width').addEventListener('click', fitWidth);
/** 전체화면: 같은 요소면 끄고, 아니면 그 요소를 꽉 채운다(지도 화면 · 거리뷰).
 *  브라우저가 막으면(아이폰 Safari 등) 창 안에서 꽉 채우는 것으로 대신한다 */
let fakeFs = null;
const currentFs = () => document.fullscreenElement || fakeFs;
function setFakeFs(el) {
  fakeFs?.classList.remove('fs-fake');
  fakeFs = el;
  el?.classList.add('fs-fake');
  onFsChange();
}
function toggleFullscreen(el) {
  if (currentFs() === el) { if (fakeFs) setFakeFs(null); else document.exitFullscreen(); return; }
  if (fakeFs) setFakeFs(null);
  const go = () => (el.requestFullscreen ? el.requestFullscreen().catch(() => setFakeFs(el)) : setFakeFs(el));
  if (document.fullscreenElement) document.exitFullscreen().then(go); else go();
}
function onFsChange() {
  const fs = currentFs();
  $('fullscreen-btn').setAttribute('aria-pressed', String(fs === viewport));
  $('nv2d-full').textContent = fs === viewport ? '⛶ 전체화면 끝' : '⛶ 전체화면';
  $('sv-full').setAttribute('aria-pressed', String(fs === $('sv-panel')));
  // 크기가 바뀌었으니 거리뷰·네이버 지도도 다시 맞춘다
  setTimeout(() => { sv.fit(); nvFit(); locResize(); }, 120);
  $('locator-full').textContent = fs === $('locator') ? '✕' : '⤢';
  $('locator-full').title = fs === $('locator') ? '작게 (Esc)' : '위치 지도를 전체화면으로 크게 보기';
  if (fs) setStatus('전체화면입니다. Esc를 누르면 돌아와요.');
}
document.addEventListener('fullscreenchange', onFsChange);
// 창 안 전체화면은 Esc로 끝낸다(거리뷰 닫기 같은 다른 Esc 동작보다 먼저)
addEventListener('keydown', (e) => { if (e.key === 'Escape' && fakeFs) { setFakeFs(null); e.fsHandled = true; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
$('fullscreen-btn').addEventListener('click', () => {
  toggleFullscreen(viewport);
});
$('photo-btn').addEventListener('click', openPhotos);
$('left-toggle').addEventListener('click', () => { const closed = document.body.classList.toggle('left-closed'); $('left-toggle').setAttribute('aria-expanded', String(!closed)); });
/** 에셋 어시스턴트 접기·펴기 (지도를 넓게). 고른 상태는 다음 방문에도 기억한다 */
function setAssistant(open, remember = true) {
  document.body.classList.toggle('right-closed', !open);
  $('right-toggle').setAttribute('aria-expanded', String(open));
  if (remember) try { localStorage.setItem('rea3d.assistant', open ? 'open' : 'closed'); } catch {}
  if (open) setTimeout(() => $('chat-input').focus({ preventScroll: true }), 220);
}
$('right-toggle').addEventListener('click', () => setAssistant(true));
$('right-fold').addEventListener('click', () => setAssistant(false));

let groundBusy = null;
async function rerenderGround() {
  if (!groundMesh) return;
  setStatus(t('st.ground'), true);
  const my = (groundBusy = {});
  try { await applyGround(); if (my === groundBusy) setStatus(groundNote || t('st.done', { n: (vec?.buildings.length ?? 0).toLocaleString() })); }
  catch (e) { setStatus(`오류: ${e.message}`); }
}
function refreshHeights() {
  if (!heights) return;
  buildGroundMesh();
  if (groundTex) { groundMesh.material.map = groundTex; groundMesh.material.emissiveMap = groundTex; groundMesh.material.needsUpdate = true; }
  const paint = blayer ? [...blayer.paint] : [];
  const order = blayer ? [...blayer.paintOrder] : [];
  const usageEnabled = blayer?.usageEnabled;
  buildBuildings();
  if (blayer) { for (const i of order) blayer.setPaint(i, paint.find((x) => x[0] === i)[1]); if (usageEnabled) blayer.usageEnabled = usageEnabled; blayer.recolorAll(); }
  assets.setFrame(frame, heightAt);
  memos.setFrame(frame, heightAt);
  route.setFrame(frame, heightAt);
  refreshPaintUI();
  for (const k of ['tour', 'store', 'med', 'bus', 'subway']) if (layerOn(k)) enableLayer(k, true);
  if (target.set) targetMarker.position.y = heightAt(target.x, target.z) + target.alt + 0.3;
  selectAsset(selectedAsset);
}
window.addEventListener('hashchange', () => { if (readHash()) { $('radius').value = state.size; $('radius-out').textContent = `${state.size} m`; generate(); } });

// ───────────────────────── 사진·도움말·버전·의견·방문자 ─────────────────────────
let photos = [], photoIdx = 0, photoSrc = 'kto', ktoPlaces = null, ktoFor = '';
const PHOTO_STEP = 12; // 장소마다 처음 보여 줄 사진 수 (더 보기로 늘림)
async function openPhotos(src) {
  $('photo-dialog').hidden = false;
  if (typeof src === 'string') photoSrc = src;
  else photoSrc = statusCache?.tour ? photoSrc : 'wiki';
  $('photo-tabs').querySelector('[data-src="kto"]').hidden = !statusCache?.tour;
  for (const b of $('photo-tabs').children) b.classList.toggle('on', b.dataset.src === photoSrc);
  $('photo-view').hidden = true;
  $('photo-grid').hidden = false;
  $('photo-grid').innerHTML = `<p class="muted">${esc(t('loc.loading'))}</p>`;
  $('photo-count').textContent = '';
  try {
    if (photoSrc === 'kto') {
      const key = `${state.lat.toFixed(4)},${state.lon.toFixed(4)},${frame.half}`;
      if (ktoFor !== key || !ktoPlaces) { ktoPlaces = await tourPhotos(state.lat, state.lon, Math.round(frame.half * 1.3)); ktoFor = key; ktoPlaces.forEach((p) => { p.shown = PHOTO_STEP; }); }
      renderKto();
    } else {
      photos = await nearbyPhotos(state.lat, state.lon, frame.half * 1.2, 48);
      $('photo-count').textContent = photos.length ? `사진 ${photos.length}` : '';
      if (!photos.length) { $('photo-grid').innerHTML = '<p class="muted">이 근처에서 찍은 공개 사진이 없습니다.</p>'; return; }
      $('photo-grid').innerHTML = photos.map((p, i) => `<button type="button" data-i="${i}" title="${esc(p.title)}"><img loading="lazy" src="${esc(p.thumb)}" alt="${esc(p.title)}"></button>`).join('') + '<p class="muted small">사진: 위키미디어 공용 (각 사진의 저작자·라이선스를 따릅니다)</p>';
    }
  } catch (e) { $('photo-grid').innerHTML = `<p class="muted">사진을 불러오지 못했습니다: ${esc(e.message)}</p>`; }
}
/** 관광공사 사진: 장소별 묶음 + 더 보기. 사진 목록(photos)은 보이는 순서대로 만들어 넘겨 보기에 쓴다 */
function renderKto() {
  if (!ktoPlaces?.length) { $('photo-grid').innerHTML = '<p class="muted">이 영역에 한국관광공사 사진이 있는 장소가 없습니다. 위키미디어 사진 탭을 눌러 보세요.</p>'; return; }
  photos = [];
  const total = ktoPlaces.reduce((n, p) => n + p.photos.length, 0);
  $('photo-count').textContent = `장소 ${ktoPlaces.length}곳 · 사진 ${total}`;
  let html = '';
  ktoPlaces.forEach((pl, pi) => {
    html += `<h3 class="ph-place"><button type="button" class="link" data-go="${pi}" title="지도에서 보기">${esc(pl.name)}</button> <small class="muted">${pl.photos.length}장 · ${pl.dist.toLocaleString()} m</small></h3>`;
    for (const ph of pl.photos.slice(0, pl.shown)) {
      const i = photos.push({ thumb: ph.url, small: ph.thumb, title: pl.name, author: '한국관광공사', license: '관광공사 이용 조건', page: `https://korean.visitkorea.or.kr/detail/ms_detail.do?cotid=${pl.id}`, place: pl }) - 1;
      html += `<button type="button" data-i="${i}" title="${esc(pl.name)}"><img loading="lazy" src="${esc(ph.thumb)}" alt="${esc(pl.name)}"></button>`;
    }
    if (pl.photos.length > pl.shown) html += `<p class="ph-more"><button type="button" data-more="${pi}">더 보기 (${pl.photos.length - pl.shown}장 남음)</button></p>`;
  });
  html += '<p class="muted small">사진·정보: 한국관광공사</p>';
  $('photo-grid').innerHTML = html;
}
function showPhoto(i) {
  photoIdx = (i + photos.length) % photos.length;
  const p = photos[photoIdx];
  $('photo-grid').hidden = true; $('photo-view').hidden = false;
  $('photo-img').src = p.thumb;
  $('photo-cap').innerHTML = `${esc(p.title)} · ${esc(p.author || '')} · ${esc(p.license || '')} ${p.date ? '· ' + esc(p.date) : ''} · <a href="${esc(p.page)}" target="_blank" rel="noopener">원본 ↗</a>`;
}
$('photo-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-src]'); if (b) openPhotos(b.dataset.src); });
$('photo-grid').addEventListener('click', (e) => {
  const more = e.target.closest('[data-more]');
  if (more) { const y = $('photo-grid').scrollTop; ktoPlaces[+more.dataset.more].shown += 24; renderKto(); $('photo-grid').scrollTop = y; return; }
  const go = e.target.closest('[data-go]');
  if (go) { const pl = ktoPlaces[+go.dataset.go]; $('photo-dialog').hidden = true; goTo(pl.lat, pl.lon, pl.name); return; }
  const b = e.target.closest('[data-i]'); if (b) showPhoto(+b.dataset.i);
});
$('photo-prev').addEventListener('click', () => showPhoto(photoIdx - 1));
$('photo-next').addEventListener('click', () => showPhoto(photoIdx + 1));
$('photo-back').addEventListener('click', () => { $('photo-view').hidden = true; $('photo-grid').hidden = false; });

const HELP = [
  ['돌리기·기울이기', '왼쪽 끌기', '두 손가락 비틀기'],
  ['옮기기', '오른쪽 끌기 · Shift+끌기', '두 손가락 끌기'],
  ['확대·축소', '휠', '두 손가락 벌리기·모으기'],
  ['위치·건물 정보', '누르기', '한 번 탭'],
  ['여러 건물 고르기', 'Ctrl(⌘)+누르기 · 메뉴의 [여러 건물 고르기]', '메뉴의 [여러 건물 고르기]'],
  ['메뉴(건물 색·길찾기·거리 사진)', '오른쪽 클릭', '길게 누르기'],
  ['핀 메모 꽂기', '두 번 누르기', '두 번 탭'],
  ['메모 색·크기·지우기', '메모 오른쪽 클릭', '메모 길게 누르기'],
  ['길찾기 A·B 옮기기', 'A·B 끌기', 'A·B 끌기'],
  ['경로선 색·두께', '선 오른쪽 클릭', '선 길게 누르기'],
  ['에셋 옮기기·돌리기·지우기', '화살표 끌기 · R · Delete', '화살표 끌기'],
  ['닫기·선택 풀기', 'Esc', '×'],
];
const FEATURES = [
  '장소·주소 검색, 내 위치, 좌표 입력(예: 37.5665, 126.978)',
  '영역 크기 200 m~3 km, 지형 수직 과장 ×1~5',
  '지면: 위성지도 / 일반지도(라이트·다크), 지도 글자 언어(현지어·한국어·English·日本語·中文), 지도 출처(공개 지도·브이월드)',
  '건물 3D, 건물 용도별 색상(건축법 용도 분류) — 건물 안 시설·토지이용·OSM 태그로 어림, 공공데이터 키가 있으면 건축물대장',
  '관광·상가·의료·교통(버스) 정보 — 공개 데이터(OSM), 키가 있으면 한국관광공사·소상공인·심평원·서울 버스 자료',
  '태양과 그림자: 날짜(동지·춘분·하지·오늘), 시각, 하루 재생, 해 뜸·해 짐, 각도 직접 맞추기',
  '길찾기(자동차·도보), A·B 끌어 옮기기, 경로선 색·두께',
  '건물 색 칠하기(색마다 1, 2, 3 번호), 여러 건물 고르기, 안내도 PDF',
  '핀 메모(색·크기), 주변 사진(위키미디어 공용), 주변 위키백과',
  'GLB·PDF 저장, 지금 보는 시점·칠한 건물이 열리는 링크 복사, 2D·폭 맞춤·전체화면',
  '오른쪽 대화창: 말로 지도 조작·건물 칠하기·에셋 놓기 ("도움말"로 예시 보기)',
  '7개 언어 화면, 앱 설치(PWA)',
];
function openModal(id) { $(id).hidden = false; }
document.querySelectorAll('.modal').forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('.modal-close')) m.hidden = true; });
});
$('help-open').addEventListener('click', () => {
  $('help-table').innerHTML = `<tr><th>할 일</th><th>마우스</th><th>터치</th></tr>` + HELP.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  $('help-features').innerHTML = FEATURES.map((f) => `<li>${esc(f)}</li>`).join('');
  openModal('help-dialog');
});
$('versions-open').addEventListener('click', () => {
  $('versions-list').innerHTML = [
    ['v0.2 (2026-12-18)', '원본의 기능 전체: 건물 용도·관광·상가·의료·버스, 길찾기, 핀 메모, 건물 칠하기·번호, PDF, 2D·전체화면, 7개 언어, 공공데이터 서버 연결, 의견·방문자, 앱 설치'],
    ['v0.1 (2026-12-18)', '첫 빌드: 지형·건물 3D, 지면 선택, 그림자, GLB, 대화형 에셋'],
  ].map(([v, d]) => `<li><b>${esc(v)}</b> ${esc(d)}</li>`).join('');
  openModal('versions-dialog');
});
$('cheer-open').addEventListener('click', () => { openModal('cheer-dialog'); $('cheer-text').focus(); });
$('cheer-text').addEventListener('input', () => { const n = $('cheer-text').value.length; $('cheer-counter').textContent = `${n} / 500`; $('cheer-send').disabled = !$('cheer-text').value.trim(); });
$('cheer-send').addEventListener('click', async () => {
  $('cheer-send').disabled = true;
  $('cheer-status').textContent = '보내는 중…';
  try {
    const r = await fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: $('cheer-text').value, website: $('cheer-website').value, lang: getLang() }) });
    if (!r.ok) throw new Error();
    $('cheer-status').textContent = t('cheer.ok');
    $('cheer-text').value = '';
  } catch { $('cheer-status').textContent = '보내지 못했습니다. 서버(node server.mjs)로 열었는지 확인해 주세요.'; $('cheer-send').disabled = false; }
});
(async function visitors() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const counted = localStorage.getItem('rea3d.visit') === today;
    const r = await fetch('/api/visitors', { method: counted ? 'GET' : 'POST' });
    if (!r.ok) return;
    if (!counted) localStorage.setItem('rea3d.visit', today);
    $('visitors').textContent = ` · ${t('visitors', { n: (await r.json()).total.toLocaleString() })}`;
  } catch {}
})();

function afterStatus() {
  initLocator();
  // 주소의 b=2d로 열었으면 네이버 2D 지도로 (먼저 납작하게 만든 건물은 3D로 다시)
  syncProvUi();
  if (state.bmode === '2d' && map2dOk() && !nvActive) { showNaver2D(true, true); if (blayer) { buildBuildings(); refreshPaintUI(); } }
  $('map-source').querySelector('[value="vworld"]').disabled = !statusCache.vworldTiles;
  $('map-source').querySelector('[value="naver"]').disabled = !statusCache.naverMap;
  const rows = [
    ['장소 검색·주소', statusCache.vworld ? '브이월드' : 'OpenStreetMap (Nominatim·Photon)'],
    ['건물 모양·높이', 'OpenFreeMap (OpenStreetMap)'],
    ['건물 용도', statusCache.register ? '건축물대장 (누른 건물) + OSM 어림' : 'OSM 어림 (키: 건축물대장)'],
    ['관광 정보', statusCache.tour ? '한국관광공사 TourAPI' : 'OpenStreetMap (키: 한국관광공사)'],
    ['상가 정보', statusCache.store ? '소상공인시장진흥공단' : 'OpenStreetMap (키: 소상공인)'],
    ['의료 정보', statusCache.medical ? '건강보험심사평가원' : 'OpenStreetMap (키: 심평원)'],
    ['버스', statusCache.bus ? '서울 버스정보 (실시간 도착)' : 'OpenStreetMap 정류장·노선 (키: 서울 버스)'],
    ['지하철', statusCache.subwayLive ? 'OpenStreetMap 역·노선 + 서울 실시간 지하철' : 'OpenStreetMap 역·노선 (키: 서울 실시간 지하철)'],
    ['길찾기', statusCache.naverRoute ? '네이버 (자동차) · OSRM (도보)' : 'OSRM (OpenStreetMap)'],
    ['2D 지도', statusCache.googleMap ? '구글 지도 (네이버 지도로 바꿀 수 있음)' : statusCache.naverPano ? '네이버 지도 (키: 구글 지도)' : '지도책 모양 (키: 구글·네이버)'],
    ['거리 사진', statusCache.naverPano ? '네이버 파노라마' : '외부 지도 링크'],
    ['서버', statusCache.feedback ? '연결됨 (의견·방문자)' : '없음 — node server.mjs 로 열어 주세요'],
  ];
  $('sources').innerHTML = rows.map(([k, v]) => `<li><b>${esc(k)}</b> ${esc(v)}</li>`).join('');
}

// ───────────────────────── 오른쪽 패널: 에셋 목록 ─────────────────────────
function renderAssetList() {
  const ul = $('asset-list');
  $('asset-count').textContent = assets.records.length;
  if (!assets.records.length) { ul.innerHTML = '<li class="muted">아직 없음 — 대화창에서 "여기에 나무 5그루"처럼 말해 보세요</li>'; return; }
  ul.replaceChildren(...assets.records.slice().reverse().slice(0, 200).map((r) => {
    const li = document.createElement('li');
    li.className = r.id === selectedAsset ? 'sel' : '';
    const inArea = assets.objects.has(r.id);
    li.innerHTML = `<span class="ic">${ASSET_TYPES[r.type].icon}</span><span class="nm"></span>${r.color ? `<i class="sw" style="background:${esc(r.color)}"></i>` : ''}<button type="button" class="x" title="삭제">✕</button>`;
    li.querySelector('.nm').textContent = assets.label(r) + (inArea ? '' : ' (영역 밖)');
    li.addEventListener('click', (e) => {
      if (e.target.closest('.x')) { if (r.id === selectedAsset) selectAsset(null); assets.remove([r.id]); return; }
      if (inArea) { selectAsset(r.id); controls.target.copy(assets.objects.get(r.id).position); }
    });
    return li;
  }));
}
assets.onChange = () => renderAssetList();
$('assets-clear').addEventListener('click', () => {
  if (assets.records.length && confirm(`에셋 ${assets.records.length}개를 모두 지울까요?`)) { selectAsset(null); assets.remove(assets.records.map((r) => r.id)); }
});
$('assets-export').addEventListener('click', () => download(new Blob([JSON.stringify(assets.records, null, 1)], { type: 'application/json' }), 'assets.json'));
$('assets-import').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const list = JSON.parse(await f.text());
    if (!Array.isArray(list)) throw new Error('배열이 아닙니다');
    for (const r of list) if (ASSET_TYPES[r?.type] && Number.isFinite(r.lon) && Number.isFinite(r.lat)) assets.records.push({ ...r, id: assets.nextId++ });
    assets.save(); assets.setFrame(frame, heightAt);
    chat.add('bot', `에셋 ${list.length}개를 불러왔어요.`);
  } catch (err) { chat.add('bot', `불러오기 실패: ${err.message}`); }
  e.target.value = '';
});

// ───────────────────────── 대화 명령 실행 ─────────────────────────
function placementPoints(where, count, type) {
  const pts = [];
  const h = frame.half * 0.95;
  const base = where === 'center' || !target.set ? { x: 0, z: 0, alt: 0 } : target;
  const spacing = { tree: 7, pine: 6, car: 7, bus: 14, person: 2.5, bench: 4, lamp: 15, house: 16, building: 30, tower: 40, crane: 50, cone: 2, balloon: 10, fountain: 14, sign: 8, label: 25, flag: 6, pin: 20 }[type] ?? 8;
  for (let i = 0; i < count; i++) {
    if (where === 'random') { pts.push({ x: (Math.random() * 2 - 1) * h, z: (Math.random() * 2 - 1) * h, alt: 0 }); continue; }
    if (count === 1) {
      const free = (x, z) => ![...assets.objects.values()].some((o) => Math.hypot(o.position.x - x, o.position.z - z) < spacing * 0.6);
      let p = { ...base };
      for (let k = 1; k <= 24 && !free(p.x, p.z); k++) {
        const r = spacing * 0.8 * Math.sqrt(k), a = k * 2.39996;
        p = { x: THREE.MathUtils.clamp(base.x + Math.cos(a) * r, -h, h), z: THREE.MathUtils.clamp(base.z + Math.sin(a) * r, -h, h), alt: 0 };
      }
      pts.push(p);
      continue;
    }
    const r = spacing * Math.sqrt(i + 0.5) * 0.9;
    const a = i * 2.39996 + Math.random() * 0.3;
    pts.push({ x: THREE.MathUtils.clamp(base.x + Math.cos(a) * r, -h, h), z: THREE.MathUtils.clamp(base.z + Math.sin(a) * r, -h, h), alt: i === 0 ? base.alt : 0 });
  }
  return pts;
}
function assetTargets(a) {
  const tg = a.target || (selectedAsset ? 'selected' : 'last');
  return assets.resolve(tg, selectedAsset, a.count);
}
/** 대화에서 말한 건물 무리: selected | painted | tallest | shortest | all | usage:<id> | 용도 이름 */
function buildingTargets(a) {
  if (!blayer) return [];
  const list = blayer.list;
  const tg = String(a.target || (blayer.selected.size ? 'selected' : 'tallest'));
  let ids;
  if (tg === 'selected') ids = [...blayer.selected];
  else if (tg === 'painted') ids = [...blayer.paint.keys()];
  else if (tg === 'all') ids = list.map((b) => b.i);
  else if (tg === 'shortest') ids = [...list].sort((x, y) => x.h - y.h).map((b) => b.i);
  else if (tg.startsWith('usage:') || USAGE.some((u) => u.ko === tg || u.id === tg)) {
    const key = tg.replace('usage:', '');
    const u = USAGE.find((x) => x.id === key || x.ko === key || x.ko.includes(key));
    ids = u ? list.filter((b) => b.usage === u.id).sort((x, y) => y.h - x.h).map((b) => b.i) : [];
  } else ids = [...list].sort((x, y) => y.h - x.h).map((b) => b.i);
  const n = a.count ?? (['selected', 'painted', 'all'].includes(tg) || tg.startsWith('usage:') ? ids.length : 1);
  return ids.slice(0, Math.min(n, 500));
}
const onOff = (v) => v === true || v === 1 || v === '1' || /^(on|true|켜)/i.test(String(v));

async function execute(actions) {
  const out = [];
  for (const a of actions.slice(0, 20)) {
    const val = a.value ?? a.text;
    try {
      switch (a.cmd) {
        case 'add_asset': {
          if (!ASSET_TYPES[a.type]) { out.push('어떤 에셋인지 모르겠어요.'); break; }
          const count = Math.min(Math.max(a.count ?? 1, 1), 200);
          const where = a.where || (count > 1 ? 'around_target' : 'target');
          const pts = placementPoints(where, count, a.type);
          const heightTypes = ['building', 'tower', 'crane', 'house'];
          let last = null;
          for (const p of pts) last = assets.add({ type: a.type, color: a.color, text: a.text, height: heightTypes.includes(a.type) && a.value ? Math.min(Math.max(a.value, 3), 600) : null }, p);
          assets.save();
          if (count === 1 && last) selectAsset(last.id);
          const ty = ASSET_TYPES[a.type];
          out.push(`${ty.icon} ${ty.name} ${count}개를 ${where === 'random' ? '영역 곳곳에' : target.set && where !== 'center' ? '선택 위치에' : '영역 가운데에'} 놓았어요.`);
          if (!target.set && where !== 'random') out.push('팁: 지도를 클릭하면 그 위치에 놓을 수 있어요.');
          break;
        }
        case 'remove_asset': {
          const list = assetTargets(a);
          if (!list.length) { out.push('지울 에셋이 없어요.'); break; }
          if (list.some((r) => r.id === selectedAsset)) selectAsset(null);
          assets.remove(list.map((r) => r.id));
          out.push(list.length === 1 ? `${assets.label(list[0])}을(를) 지웠어요.` : `에셋 ${list.length}개를 지웠어요.`);
          break;
        }
        case 'recolor': {
          // 에셋이 아니라 건물을 고른 상태면 건물을 칠한다
          if (!selectedAsset && blayer?.selected.size && (!a.target || a.target === 'selected' || a.target === 'last')) {
            const n = paintBuildings([...blayer.selected], nearestPaint(a.color) || a.color);
            out.push(`건물 ${n}채를 칠했어요.`);
            break;
          }
          const list = assetTargets(a);
          if (!list.length || !a.color) { out.push('색을 바꿀 에셋이 없어요.'); break; }
          list.forEach((r) => assets.update(r.id, { color: a.color }, true));
          if (selectedAsset) selectAsset(selectedAsset);
          out.push(`${list.length}개의 색을 바꿨어요.`);
          break;
        }
        case 'resize': {
          const list = assetTargets(a);
          const k = THREE.MathUtils.clamp(Number(a.value) || 1.5, 0.05, 20);
          list.forEach((r) => assets.update(r.id, { scale: THREE.MathUtils.clamp((r.scale ?? 1) * k, 0.1, 30) }));
          selBox?.update();
          out.push(list.length ? `${list.length}개의 크기를 ${k.toFixed(2)}배로 바꿨어요.` : '크기를 바꿀 에셋이 없어요.');
          break;
        }
        case 'rotate': {
          const list = assetTargets(a);
          const d = Number(a.value) || 45;
          list.forEach((r) => assets.update(r.id, { rot: ((r.rot ?? 0) + d) % 360 }));
          selBox?.update();
          out.push(list.length ? `${list.length}개를 ${d}° 돌렸어요.` : '돌릴 에셋이 없어요.');
          break;
        }
        case 'set_text': {
          const list = assetTargets(a).filter((r) => r.type === 'sign' || r.type === 'label');
          list.forEach((r) => assets.update(r.id, { text: a.text }, true));
          out.push(list.length ? `글자를 “${a.text}”(으)로 바꿨어요.` : '글자를 바꿀 표지판·라벨이 없어요.');
          break;
        }
        case 'select':
        case 'focus': {
          const r = assetTargets(a)[0];
          if (!r) { out.push('그 에셋을 찾지 못했어요.'); break; }
          selectAsset(r.id);
          const o = assets.objects.get(r.id);
          if (o) { controls.target.copy(o.position); out.push(`${assets.label(r)}을(를) 선택했어요.`); } else out.push(`${assets.label(r)}은(는) 지금 영역 밖에 있어요.`);
          break;
        }
        case 'list_assets': {
          if (!assets.records.length) { out.push('아직 놓은 에셋이 없어요.'); break; }
          const counts = assets.summary();
          out.push(`에셋 ${assets.records.length}개: ` + Object.entries(counts).map(([ty, n]) => `${ASSET_TYPES[ty].icon}${ASSET_TYPES[ty].name} ${n}`).join(', '));
          break;
        }
        case 'paint_buildings': {
          const ids = buildingTargets(a);
          if (!ids.length) { out.push('칠할 건물을 찾지 못했어요.'); break; }
          const color = a.color ? nearestPaint(a.color) || a.color : PAINT_COLORS[ids.length % PAINT_COLORS.length].id;
          paintBuildings(ids, color);
          out.push(`🎨 건물 ${ids.length}채를 칠했어요. 색마다 1, 2, 3 번호가 붙어요.`);
          break;
        }
        case 'select_buildings': {
          const ids = buildingTargets(a);
          blayer?.select(ids);
          updateMulti();
          out.push(ids.length ? `건물 ${ids.length}채를 골랐어요.` : '해당하는 건물이 없어요.');
          break;
        }
        case 'count_buildings': {
          if (!vec) { out.push('아직 건물이 없어요.'); break; }
          const b = vec.buildings;
          const counts = {};
          for (const x of b) counts[x.usage] = (counts[x.usage] || 0) + 1;
          const top = Object.entries(counts).filter(([k]) => k !== 'unknown').sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, n]) => `${USAGE_BY_ID[k].ko} ${n}`).join(', ');
          const tall = [...b].sort((x, y) => y.h - x.h)[0];
          out.push(`건물 ${b.length.toLocaleString()}동 · 가장 높은 건물 ${tall ? tall.h.toFixed(0) : 0} m${top ? ` · 용도: ${top}` : ''} · 칠한 건물 ${blayer?.paint.size ?? 0}채`);
          break;
        }
        case 'clear_paint': blayer?.clearPaint(); refreshPaintUI(); out.push('칠한 색을 모두 지웠어요.'); break;
        case 'clear_selection': blayer?.select([]); multiMode = false; updateMulti(); selectAsset(null); out.push('선택을 풀었어요.'); break;
        case 'usage': enableUsage(onOff(val)); out.push(`건물 용도 표시를 ${onOff(val) ? '켰어요' : '껐어요'}.`); break;
        case 'tour': case 'store': case 'medical': case 'bus': case 'subway': {
          const k = a.cmd === 'medical' ? 'med' : a.cmd;
          await enableLayer(k, onOff(val));
          out.push(`${{ tour: '관광', store: '상가', med: '의료', bus: '교통', subway: '지하철 역·노선' }[k]} 정보를 ${onOff(val) ? `켰어요 (${poiLayers[k].items.length}곳)` : '껐어요'}.`);
          break;
        }
        case 'memo_pins': state.memos = onOff(val); $('memo-show').checked = state.memos; memos.setVisible(state.memos); out.push(`핀 메모를 ${state.memos ? '보이게 했어요' : '숨겼어요'}.`); break;
        case 'mark_numbers': state.marks = onOff(val); $('mark-show').checked = state.marks; for (const it of overlay.items) if (it.markNo) it.hidden = !state.marks; out.push(`건물 번호를 ${state.marks ? '켰어요' : '껐어요'}.`); break;
        case 'go_to': {
          if (!a.place) { out.push('어디로 갈지 알려 주세요.'); break; }
          const res = await geocode(a.place);
          if (!res.length) { out.push(`“${a.place}”을(를) 찾지 못했어요.`); break; }
          out.push(`📍 ${res[0].name} (으)로 이동해요.`);
          goTo(res[0].lat, res[0].lon, res[0].short);
          break;
        }
        case 'radius': {
          const v = Math.round(THREE.MathUtils.clamp(Number(val) || 700, 200, 3000) / 100) * 100;
          state.size = v; $('radius').value = v; $('radius-out').textContent = `${v} m`;
          out.push(`범위를 ${v} m로 다시 만들어요.`);
          generate();
          break;
        }
        case 'exaggeration':
          state.exag = THREE.MathUtils.clamp(Number(val) || 1, 1, 5);
          $('exag').value = state.exag; $('exag-out').textContent = `×${state.exag}`;
          refreshHeights();
          out.push(`지형을 ${state.exag}배로 과장했어요.`);
          break;
        case 'ground': {
          const g = String(val || '').toLowerCase();
          const key = ['photo', 'dark', 'map'].includes(g) ? g : /위성|sat|photo/.test(g) ? 'photo' : /dark|다크/.test(g) ? 'dark' : 'map';
          state.ground = key; $('ground').value = key;
          await rerenderGround();
          out.push(`지면을 ${t(`ground.${key}`)}(으)로 바꿨어요.`);
          break;
        }
        case 'labels': state.labels = onOff(val); $('labels').checked = state.labels; await rerenderGround(); out.push(`지도 글자를 ${state.labels ? '켰어요' : '껐어요'}.`); break;
        case 'label_lang': {
          const l = String(val || '').toLowerCase();
          const key = /^(ko|한국)/.test(l) ? 'ko' : /^(en|영어)/.test(l) ? 'en' : /^(ja|일본)/.test(l) ? 'ja' : /^(zh|중국)/.test(l) ? 'zh' : 'local';
          state.labelLang = key; $('label-lang').value = key; state.labels = true; $('labels').checked = true;
          await rerenderGround();
          out.push(`지도 글자를 ${$('label-lang').selectedOptions[0].textContent}(으)로 바꿨어요.`);
          break;
        }
        case 'map_source': {
          const v = /v-?world|브이월드/i.test(String(val)) ? 'vworld' : /naver|네이버/i.test(String(val)) ? 'naver' : 'open';
          if (v === 'naver' && !statusCache.naverMap) { out.push('네이버 지도는 서버에 NAVER_CLIENT_ID/SECRET이 있어야 쓸 수 있어요.'); break; }
          if (v === 'vworld' && !statusCache.vworldTiles) { out.push('브이월드 지도는 서버에 VWORLD_KEY가 있어야 쓸 수 있어요.'); break; }
          state.mapSource = v; $('map-source').value = v; await rerenderGround(); out.push(`지도 출처를 바꿨어요.`);
          break;
        }
        case 'buildings': {
          const mode = a.text === '2d' || a.text === '3d' ? a.text : onOff(val) ? (state.bmode === 'off' ? '3d' : state.bmode) : 'off';
          setBuildingMode(mode);
          out.push(mode === 'off' ? '건물을 숨겼어요.' : mode === '2d' ? (nvActive ? `2D ${cur2d === 'naver' ? '네이버' : '구글'} 지도로 보여요.` : '건물을 2D 지도책 모양으로 바꿨어요.') : '건물을 3D 입체로 보여요.');
          break;
        }
        case 'shadows': state.shadows = onOff(val); $('shadows').checked = state.shadows; updateSun(); out.push(`그림자를 ${state.shadows ? '켰어요' : '껐어요'}.`); break;
        case 'sun_time': {
          sunPlay(false);
          state.minutes = Math.round(THREE.MathUtils.clamp(Number(val) || 12, 0, 23.98) * 60);
          if (a.text && /winter|summer|equinox|today/.test(a.text)) state.date = PRESETS[a.text](state.date.slice(0, 4));
          updateSun();
          out.push(`☀️ 시각을 ${fmtMin(state.minutes)}(으)로 맞췄어요.`);
          break;
        }
        case 'sun_date': {
          const key = ['winter', 'summer', 'equinox', 'today'].find((k) => String(val).includes(k));
          if (key) state.date = PRESETS[key](state.date.slice(0, 4)); else if (/^\d{4}-\d\d-\d\d$/.test(String(val))) state.date = String(val);
          updateSun();
          out.push(`📅 날짜를 ${state.date}(으)로 맞췄어요.`);
          break;
        }
        case 'sun_play': sunPlay(onOff(val ?? 1)); out.push(sunTimer ? '해가 움직이는 하루를 재생해요.' : '재생을 멈췄어요.'); break;
        case 'view': {
          const v = String(val);
          if (v === '2d') setView2D(true); else if (v === '3d') setView2D(false); else resetCamera(v === 'top' ? 'top' : 'perspective');
          out.push({ '2d': '2D 지도로 봐요.', '3d': '3D로 돌아왔어요.', top: '위에서 내려다봐요.' }[v] || '기본 시점으로 돌아왔어요.');
          break;
        }
        case 'fit_width': fitWidth(); out.push('지도를 화면 폭에 맞췄어요.'); break;
        case 'photos': openPhotos(); out.push('주변 사진을 열었어요.'); break;
        case 'flight': {
          if (a.text === 'speed') {
            if (!flight.active) { out.push('먼저 비행을 시작해 주세요 ("비행 모드").'); break; }
            const v = Number(a.value);
            if (Number.isFinite(v)) flight.setTarget(v, true); else flight.setTarget(flight.targetKmh + (/(느리|줄|낮)/.test(String(a.place || '')) ? -20 : 20), true);
            out.push(`목표 속도를 ${flight.targetKmh} km/h로 맞췄어요${flight.kind === 'plane' ? ' (속도 유지 켬)' : ''}.`);
            break;
          }
          if (a.text === 'stop') { if (flight.active) flight.stop(); out.push('비행 모드를 끝냈어요.'); }
          else { startFlight(a.text === 'drone' ? 'drone' : 'plane'); out.push(a.text === 'drone' ? '드론 비행을 시작해요. 도움말은 화면 왼쪽 아래에 있어요. (Esc 끝내기)' : '경비행기 비행을 시작해요. W 추력, ↑↓ 기수, ←→ 선회 (Esc 끝내기)'); }
          break;
        }
        case 'guide': $('help-open').click(); out.push('사용법을 열었어요.'); break;
        case 'menu_panel': { const open = onOff(val); document.body.classList.toggle('left-closed', !open); out.push(open ? '메뉴를 열었어요.' : '메뉴를 접었어요.'); break; }
        case 'route_panel': onOff(val ?? 1) ? openRoute() : closeRoute(); out.push('길찾기 창을 ' + (onOff(val ?? 1) ? '열었어요.' : '닫았어요.')); break;
        case 'route': {
          const [from, to] = String(a.text || a.place || '').split(/\s*(?:→|->|\|)\s*/);
          if (!from || !to) { out.push('"강남역 → 역삼역"처럼 출발과 도착을 알려 주세요.'); break; }
          const [r1, r2] = await Promise.all([geocode(from), geocode(to)]);
          if (!r1[0] || !r2[0]) { out.push('출발지나 도착지를 찾지 못했어요.'); break; }
          route.set('start', { lat: r1[0].lat, lon: r1[0].lon }); route.set('goal', { lat: r2[0].lat, lon: r2[0].lon });
          updateRouteLabels('start'); updateRouteLabels('goal'); openRoute(); await runRoute();
          out.push(`🧭 ${r1[0].short} → ${r2[0].short}: ${$('route-result').textContent || $('route-status').textContent}`);
          break;
        }
        case 'export_glb': await exportGLB(); out.push('GLB 파일을 저장했어요.'); break;
        case 'export_pdf': await savePdf(); out.push('PDF 파일을 저장했어요.'); break;
        case 'export_image': await saveImage(a.text === 'png' ? 'png' : 'jpeg'); out.push(`${a.text === 'png' ? 'PNG' : 'JPEG'} 이미지를 저장했어요.`); break;
        case 'help': break;
        default: out.push(`(지원하지 않는 명령: ${a.cmd})`);
      }
    } catch (e) {
      console.error(a, e);
      out.push(`⚠️ ${a.cmd}: ${e.message || e}`);
    }
  }
  return out;
}

function getState() {
  const ll = target.set ? frame.toLonLat(target.x, target.z) : null;
  const b = vec?.buildings ?? [];
  return {
    place: state.placeName, center: { lat: +state.lat.toFixed(5), lon: +state.lon.toFixed(5) }, area_m: state.size,
    ground: state.ground, labels: state.labels, label_lang: state.labelLang, buildings_visible: state.buildings, shadows: state.shadows,
    exaggeration: state.exag, local_time: fmtMin(state.minutes), date: state.date, view: state.view2d ? '2d' : '3d',
    layers: { usage: state.usage, tour: state.tour, store: state.store, medical: state.medical, bus: state.bus, memos: state.memos, numbers: state.marks },
    building_count: b.length, tallest_m: b.length ? Math.round(Math.max(...b.map((x) => x.h))) : 0,
    selected_buildings: blayer?.selected.size ?? 0, painted_buildings: blayer?.paint.size ?? 0,
    clicked_point: ll ? { lat: +ll.lat.toFixed(5), lon: +ll.lon.toFixed(5), on_roof_m: Math.round(target.alt) } : null,
    selected_asset: selectedAsset ? assets.label(assets.get(selectedAsset)) : null,
    asset_counts: assets.summary(),
    recent_assets: assets.records.slice(-15).map((r) => ({ id: r.id, type: r.type, color: r.color, text: r.text, scale: r.scale })),
    route: route.result ? { km: +(route.result.distance / 1000).toFixed(2), minutes: Math.round(route.result.duration / 60), mode: route.mode } : null,
  };
}

// ───────────────────────── 시작 ─────────────────────────
$('ui-lang').innerHTML = LANGS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
$('ui-lang').value = getLang();
$('ui-lang').addEventListener('change', () => { setLang($('ui-lang').value); updateSun(); if (state.usage && vec) renderUsageLegend(); for (const k of Object.keys(LAYER_UI)) if (layerOn(k)) enableLayer(k, true); refreshPaintUI(); });
applyI18n();
if (innerWidth <= 680) { document.body.classList.add('left-closed'); setAssistant(false, false); }
else if (localStorage.getItem('rea3d.assistant') === 'closed') setAssistant(false, false);
const chat = new ChatPanel({ execute, getState });
if (/[?&]debug\b/.test(location.search)) window.__app = { scene, renderer, get groundMesh() { return groundMesh; }, get groundTex() { return groundTex; }, state, controls, persp, sv, heightAt, flight, get frame() { return frame; }, get vec() { return vec; }, get layer() { return blayer; }, startFlight };
renderAssetList();
resize();
generate({ keepCamera: false });
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {});
