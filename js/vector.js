// OpenFreeMap(OpenMapTiles) 벡터 타일 z14 → 건물·지점(POI)·토지이용 + 건물 레이어(건물마다 색을 바꿀 수 있는 합친 메시)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { usageFromPoi, usageFromLanduse, classifyPoi, USAGE_BY_ID, paintColor } from './categories.js';

const TILEJSON = 'https://tiles.openfreemap.org/planet';
let tplPromise = null;
const getTemplate = () =>
  (tplPromise ??= fetch(TILEJSON).then((r) => r.json()).then((j) => {
    if (!j.tiles?.[0]) throw new Error('타일 주소를 받지 못했습니다');
    return j.tiles[0];
  }).catch((e) => { tplPromise = null; throw e; }));

const LANDUSE_KEEP = new Set(['residential', 'commercial', 'retail', 'industrial', 'school', 'university', 'college', 'kindergarten', 'hospital', 'military', 'railway', 'cemetery']);

export function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}
const inPoly = (x, z, rings) => pointInRing(x, z, rings[0]) && !rings.slice(1).some((h) => pointInRing(x, z, h));

/** 영역 안 벡터 데이터 */
export async function loadVector(frame, signal) {
  const tpl = await getTemplate();
  const tr = frame.tileRange(14);
  const buildings = [], pois = [], landuse = [];
  const ringsOf = (geom) => {
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    return polys.map((poly) => poly.map((ring) => {
      const pts = ring.map(([lon, lat]) => frame.toLocal(lon, lat));
      const a = pts[0], b = pts[pts.length - 1];
      if (pts.length > 1 && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6) pts.pop();
      return pts;
    }).filter((r) => r.length >= 3)).filter((r) => r.length);
  };
  const jobs = [];
  for (let ty = tr.ty1; ty <= tr.ty2; ty++)
    for (let tx = tr.tx1; tx <= tr.tx2; tx++)
      jobs.push((async () => {
        const url = tpl.replace('{z}', 14).replace('{x}', tx).replace('{y}', ty);
        const r = await fetch(url, { signal });
        if (!r.ok) return;
        const vt = new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer())));
        const gx1 = tx / tr.n, gx2 = (tx + 1) / tr.n, gy1 = ty / tr.n, gy2 = (ty + 1) / tr.n;
        const ownTile = (x, z) => {
          const gx = frame.gx0 + x / frame.k, gy = frame.gy0 + z / frame.k;
          return gx >= gx1 && gx < gx2 && gy >= gy1 && gy < gy2;
        };
        const B = vt.layers.building;
        for (let i = 0; B && i < B.length; i++) {
          const f = B.feature(i), p = f.properties;
          if (p.hide_3d === true || p.hide_3d === 'true') continue;
          // 높이 자료가 없으면(OSM에 높이·층수 없음) 땅 넓이로 층수를 짐작한다 — 모두 8 m로 같으면 납작해 보인다
          const known = Number(p.render_height) > 0, mh = Number(p.render_min_height) || 0;
          for (const rings of ringsOf(f.toGeoJSON(tx, ty, 14).geometry)) {
            let cx = 0, cz = 0;
            for (const q of rings[0]) { cx += q.x; cz += q.z; }
            cx /= rings[0].length; cz /= rings[0].length;
            if (!frame.contains(cx, cz) || !ownTile(cx, cz)) continue;
            const h = known ? Number(p.render_height) : estimateHeight(rings[0], cx, cz);
            buildings.push({ rings, h: Math.max(h, mh + 1), mh, cx, cz, pois: [], colour: typeof p.colour === 'string' ? p.colour : null, hEst: !known });
          }
        }
        const P = vt.layers.poi;
        for (let i = 0; P && i < P.length; i++) {
          const f = P.feature(i), p = f.properties;
          const g = f.toGeoJSON(tx, ty, 14).geometry;
          if (g.type !== 'Point') continue;
          const [lon, lat] = g.coordinates;
          const q = frame.toLocal(lon, lat);
          if (!frame.contains(q.x, q.z) || !ownTile(q.x, q.z)) continue;
          const name = p['name:nonlatin'] || p.name || '';
          pois.push({
            id: `omt:${tx}/${ty}/${i}`, name, names: { ko: p['name:ko'] || name, en: p['name:en'] || p.name_en || p['name:latin'] || '', ja: p['name:ja'] || '', zh: p['name:zh'] || '' },
            cls: p.class, sub: p.subclass, x: q.x, z: q.z, lon, lat, layers: classifyPoi(p.class, p.subclass, name), source: 'osm',
          });
        }
        const LU = vt.layers.landuse;
        for (let i = 0; LU && i < LU.length; i++) {
          const f = LU.feature(i), cls = f.properties.class;
          if (!LANDUSE_KEEP.has(cls)) continue;
          for (const rings of ringsOf(f.toGeoJSON(tx, ty, 14).geometry)) landuse.push({ cls, rings });
        }
      })().catch((e) => { if (e.name === 'AbortError') throw e; console.warn('vector tile', e); }));
  await Promise.all(jobs);
  // 타일 도착 순서와 상관없이 같은 번호가 되도록 정렬 (공유 링크의 건물 번호가 안정되게)
  buildings.sort((a, b) => a.cz - b.cz || a.cx - b.cx);
  buildings.forEach((b, i) => { b.i = i; });
  const index = new GridIndex(buildings);
  for (const p of pois) {
    const bi = index.find(p.x, p.z);
    if (bi !== null) { p.building = bi; buildings[bi].pois.push(p); }
  }
  const BLDG_NAME = /(빌딩|타워|센터|호텔|플라자|사옥|청사|병원|학교|대학교?|교회|성당|아파트|오피스텔|스퀘어|백화점|은행|미술관|박물관|도서관|극장|회관|본점|본사|역|Tower|Building|Hotel|Center|Centre|Plaza|Museum)$/i;
  for (const b of buildings) {
    // 건물 이름: 건물다운 이름의 지점, 없으면 1층 가게 대신 핵심 시설 이름
    const named = b.pois.find((p) => p.name && BLDG_NAME.test(p.name.trim())) || b.pois.find((p) => p.name && ['lodging', 'hospital', 'school', 'college', 'museum', 'town_hall', 'place_of_worship', 'office', 'attraction', 'theatre'].includes(p.cls));
    if (named) b.name = named.name;
    // 용도: 핵심 시설(호텔·병원·학교·업무…) 1곳 = 1층 가게 4곳
    const votes = {};
    for (const p of b.pois) { const u = usageFromPoi(p.cls, p.sub); if (u) votes[u] = (votes[u] || 0) + (u === 'kZ3' ? 1 : 4); }
    const lu = landuse.find((l) => inPoly(b.cx, b.cz, l.rings));
    const best = Object.entries(votes).sort((a, c) => c[1] - a[1])[0];
    if (best) {
      // 높은 건물의 1층 가게만 보이면 근린생활시설보다 업무(상업지)·공동주택(주거지)일 가능성이 크다
      b.usage = best[0] === 'kZ3' && b.h >= 35 ? (lu?.cls === 'residential' ? 'k02' : 'k14') : best[0];
      b.usageSrc = 'poi';
      continue;
    }
    const u = lu && usageFromLanduse(lu.cls, b.h);
    b.usage = u || 'unknown';
    b.usageSrc = u ? 'landuse' : null;
  }
  return { buildings, pois, landuse, index };
}

const hashUnit = (x) => { const s = Math.sin(x * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };

/** 겉면 양식: 1 유리 커튼월(업무·상업 고층), 2 아파트, 3 낮은 집, 0 일반 */
function buildingStyle(b, area, rnd) {
  const u = b.usage || '';
  if (b.h < 12 && area < 400) return 3;
  if (u === 'k02' || u === 'k01') return b.h >= 15 ? 2 : 3; // 공동주택·단독주택
  if (u === 'k14' || u === 'k07' || u === 'k15') return b.h >= 30 || rnd > 0.5 ? 1 : 0; // 업무·판매·숙박
  if (b.h >= 70) return 1;
  if (b.h >= 25 && rnd > 0.6) return 1;
  return 0;
}

/** 외곽선을 가장 긴 변에 맞춘 사각형: 중심·방향·폭(w, 긴 변 방향)·깊이(d) */
function orientedBox(r) {
  let best = 0, ang = 0;
  for (let k = 0; k < r.length - 1; k++) { const dx = r[k + 1].x - r[k].x, dz = r[k + 1].z - r[k].z, L = dx * dx + dz * dz; if (L > best) { best = L; ang = Math.atan2(dz, dx); } }
  const c = Math.cos(ang), s = Math.sin(ang);
  let u1 = Infinity, u2 = -Infinity, v1 = Infinity, v2 = -Infinity;
  for (const q of r) { const u = q.x * c + q.z * s, v = -q.x * s + q.z * c; u1 = Math.min(u1, u); u2 = Math.max(u2, u); v1 = Math.min(v1, v); v2 = Math.max(v2, v); }
  const uc = (u1 + u2) / 2, vc = (v1 + v2) / 2;
  return { ang, w: u2 - u1, d: v2 - v1, cx: uc * c - vc * s, cz: uc * s + vc * c };
}
/** 사각형 좌표계(ox: 긴 변 방향, oz: 짧은 변 방향)에 놓기 */
function placeOn(geo, o, ox, oz, y) {
  geo.rotateY(-o.ang);
  const c = Math.cos(o.ang), s = Math.sin(o.ang);
  geo.translate(o.cx + ox * c - oz * s, y, o.cz + ox * s + oz * c);
  return geo;
}
/** 경사 지붕: 맞배(gable) 또는 모임(hip) */
function pitchedRoof(o, y, kind) {
  const ov = 0.35, W = o.w / 2 + ov, D = o.d / 2 + ov, rise = Math.min(o.d * 0.38, 3.2), ridge = kind === 'hip' ? Math.max(W - D, 0.2) : W;
  const P = [[-W, 0, -D], [W, 0, -D], [W, 0, D], [-W, 0, D], [-ridge, rise, 0], [ridge, rise, 0]];
  // 바깥(위)에서 볼 때 반시계 방향 — 반대로 감기면 법선이 아래를 향해 지붕이 어둡고 칙칙해진다
  const T = [[0, 5, 1], [0, 4, 5], [2, 4, 3], [2, 5, 4], [1, 5, 2], [3, 4, 0]];
  const pos = new Float32Array(T.length * 9);
  T.forEach((t, i) => t.forEach((k, j) => pos.set(P[k], i * 9 + j * 3)));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return placeOn(g, o, 0, 0, y);
}
/** 평지붕 가장자리 난간벽: 변마다 얇은 벽 (짧은 변은 건너뜀) */
function parapet(r, y, hgt) {
  const out = [];
  const n = r.length - 1;
  if (n > 120) return out;
  for (let k = 0; k < n; k++) {
    const a = r[k], b = r[k + 1], dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
    if (L < 1.5) continue;
    const g = new THREE.BoxGeometry(L + 0.3, hgt, 0.3);
    g.rotateY(-Math.atan2(dz, dx));
    // 안쪽으로 살짝(외곽선이 시계·반시계 어느 쪽이든 벽 두께만큼 겹치게 가운데)
    g.translate((a.x + b.x) / 2, y + hgt / 2, (a.z + b.z) / 2);
    out.push(g);
  }
  return out;
}

/** 건물 찾기용 격자 색인 */
export class GridIndex {
  constructor(list, cell = 40) {
    this.list = list; this.cell = cell; this.map = new Map();
    for (const b of list) {
      let x1 = Infinity, x2 = -Infinity, z1 = Infinity, z2 = -Infinity;
      for (const q of b.rings[0]) { x1 = Math.min(x1, q.x); x2 = Math.max(x2, q.x); z1 = Math.min(z1, q.z); z2 = Math.max(z2, q.z); }
      for (let gx = Math.floor(x1 / cell); gx <= Math.floor(x2 / cell); gx++)
        for (let gz = Math.floor(z1 / cell); gz <= Math.floor(z2 / cell); gz++) {
          const k = `${gx},${gz}`;
          if (!this.map.has(k)) this.map.set(k, []);
          this.map.get(k).push(b.i);
        }
    }
  }
  find(x, z) {
    const ids = this.map.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`) || [];
    for (const i of ids) if (inPoly(x, z, this.list[i].rings)) return i;
    return null;
  }
}

const tmp = new THREE.Color();
const SELECT = new THREE.Color('#FFD25E'); // 선택: 황금빛
const WHITE = new THREE.Color('#ffffff');

/**
 * 건물 겉면 재질: 기본 재질에 셰이더를 덧붙여
 * 벽에는 층마다 창문 줄·층 경계선, 1층은 넓은 상가 유리, 꼭대기는 처마 띠를 그린다.
 * 멀리서는 창 무늬가 자글거리지 않게 화면 크기에 따라 흐리게 사라진다. 밤에는 창 일부에 불이 켜진다.
 */
/** 높이 자료가 없는 건물의 높이 짐작(m): 작은 집 2~3층, 다세대·빌라 3~5층, 큰 건물 4~6층. 위치로 정해지는 값이라 매번 같다 */
function estimateHeight(ring, cx, cz) {
  let a = 0;
  for (let k = 0; k < ring.length; k++) { const p = ring[k], q = ring[(k + 1) % ring.length]; a += p.x * q.z - q.x * p.z; }
  a = Math.abs(a / 2);
  const r = hashUnit(cx * 3.17 + cz * 5.91);
  const floors = a < 60 ? 1 + Math.floor(r * 2.2)       // 1~3층
    : a < 150 ? 2 + Math.floor(r * 2.6)                 // 2~4층
    : a < 400 ? 3 + Math.floor(r * 2.8)                 // 3~5층
    : 4 + Math.floor(r * 2.6);                          // 4~6층
  return floors * 3 + 1.2; // 층 3 m + 지붕·기초
}

function facadeMaterial(uniforms) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aInfo;\nattribute float aSel;\nattribute vec2 aStyle;\nvarying vec2 vStyle;\nvarying float vSel;\nvarying vec4 vInfo;\nvarying vec3 vWPos;\nvarying vec3 vWNorm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInfo = aInfo;\nvStyle = aStyle;\nvSel = aSel;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNorm = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
uniform float uTime;
uniform float uUsage; // 건물 용도 색 보기: 창 무늬를 옅게, 제 색으로 살짝 빛나게
varying float vSel;
varying vec2 vStyle;
varying vec4 vInfo;
varying vec3 vWPos;
varying vec3 vWNorm;
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float winGlow = 0.0;
if (vInfo.w < 2.5) {
  vec3 n = normalize(vWNorm);
  float h = vWPos.y - vInfo.x, H = vInfo.y - vInfo.x, fh = max(vInfo.z, 2.5);
  if (abs(n.y) < 0.35 && vInfo.w < 0.5 || abs(n.y) < 0.35 && vInfo.w > 1.5) {
    bool low = vInfo.w > 1.5;
    float along = dot(vWPos.xz, normalize(vec2(-n.z, n.x)));
    // 겉면 양식: 0 일반(조적·타일), 1 유리 커튼월(업무), 2 아파트(발코니 띠), 3 낮은 집
    float st = vStyle.x, sr = vStyle.y;
    bool glassy = st > 0.5 && st < 1.5, apt = st > 1.5 && st < 2.5;
    float ww = low ? 4.2 : glassy ? 1.5 + sr * 0.4 : apt ? 2.6 + sr * 0.8 : 2.6 + sr * 1.2;
    float u = along / ww, v = h / fh;
    float fu = fract(u), fv = fract(v);
    // 화면에서 창이 너무 작아지면(먼 곳) 무늬를 흐리게 → 자글거림 방지
    float lod = 1.0 - smoothstep(0.35, 0.9, max(fwidth(u), fwidth(v)));
    float aa = 0.06;
    float ground = step(v, 1.0) * step(9.0, H);       // 1층(높은 건물만): 상가 유리
    float top = step(H - 0.9, h);                       // 꼭대기 처마 띠
    float x0 = glassy ? 0.06 : apt ? 0.10 : 0.18 + sr * 0.08, x1 = 1.0 - x0;
    float y0 = glassy ? 0.10 : apt ? 0.34 : 0.28 + sr * 0.06, y1 = glassy ? 0.95 : apt ? 0.90 : 0.84;
    float wx = smoothstep(x0 - aa, x0, fu) * (1.0 - smoothstep(x1, x1 + aa, fu));
    float wy = smoothstep(y0 - aa, y0, fv) * (1.0 - smoothstep(y1, y1 + aa, fv));
    float gx = smoothstep(0.05, 0.08, fu) * (1.0 - smoothstep(0.92, 0.95, fu));
    float gy = smoothstep(0.12, 0.16, fv) * (1.0 - smoothstep(0.88, 0.92, fv));
    float win = mix(wx * wy, gx * gy, ground) * (1.0 - top) * lod;
    if (low) win *= step(0.35, hash2(floor(vec2(u, v)) + 3.1)); // 낮은 집은 창이 드문드문
    float rnd = hash2(floor(vec2(u, v)));
    vec3 tint = glassy ? mix(vec3(0.36, 0.52, 0.58), vec3(0.42, 0.50, 0.66), sr) : vec3(0.30, 0.38, 0.47);
    vec3 glass = mix(tint, tint + vec3(0.2), rnd * (glassy ? 0.25 : 0.6)) * (0.75 + 0.25 * smoothstep(-0.2, 0.6, n.x * 0.3 + n.z * 0.5));
    // 커튼월은 위로 갈수록 하늘이 비쳐 밝아진다
    if (glassy) glass = mix(glass, vec3(0.70, 0.80, 0.88), 0.35 * clamp(h / max(H, 1.0), 0.0, 1.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, glass, win * (glassy ? 0.9 : 0.78) * (1.0 - 0.6 * uUsage));
    // 아파트: 층마다 흰 발코니 난간 띠
    if (apt) { float rail = smoothstep(0.02, 0.05, fv) * (1.0 - smoothstep(0.24, 0.27, fv)) * (1.0 - ground) * lod; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.93, 0.90), rail * 0.75); }
    // 벽 아래는 땅에 가려 어둡고(주변광 가림), 위로 갈수록 하늘빛을 더 받는다
    // 낮은 건물일수록 벽 전체에 걸쳐 아래→위 밝기 차이를 크게 줘서 높이가 느껴지게
    float hr = clamp(h / max(H, 1.0), 0.0, 1.0);
    diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.0, min(4.0, H * 0.6), h)) * mix(0.9, 1.06, hr);
    // 벽 방향에 따라 밝기를 달리해(남·서쪽 밝게, 북·동쪽 어둡게) 해가 낮거나 그늘이어도 모서리가 또렷하다
    float face = dot(normalize(n.xz + vec2(1e-4)), normalize(vec2(-0.55, 0.83)));
    diffuseColor.rgb *= 0.8 + 0.2 * face;
    // 층 경계(슬래브) 선과 처마 띠
    float slab = (1.0 - smoothstep(0.0, 0.05, fv)) * (1.0 - ground) * lod;
    diffuseColor.rgb *= 1.0 - slab * 0.12;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.08 + 0.04, top);
    // 밤: 창 일부에 따뜻한 불빛
    winGlow = win * step(0.45, rnd) * uNight * (0.6 + 0.4 * hash2(floor(vec2(u, v)) + 7.7));
  } else if (vSel < 0.5 && vStyle.x > 2.5 && vInfo.w > 0.5 && vInfo.w < 1.5 && n.y > 0.25) {
    // 작은 집의 경사 지붕: 벽과 확실히 다른 기와·강판 색(주황 기와, 청회색, 녹색, 짙은 갈색)
    float rk = hash2(vec2(vStyle.y * 57.0, 1.7)); // 지붕 모양(맞배·모임)과 따로 고른다
    vec3 roof = rk < 0.4 ? vec3(0.70, 0.40, 0.28) : rk < 0.7 ? vec3(0.42, 0.48, 0.58) : rk < 0.85 ? vec3(0.50, 0.37, 0.30) : vec3(0.42, 0.55, 0.46);
    diffuseColor.rgb = roof * (0.85 + 0.3 * smoothstep(0.3, 1.0, n.y));
  } else if (n.y > 0.7) {
    if (vInfo.w > 0.5 && vInfo.w < 1.5) diffuseColor.rgb *= 0.86; // 옥상 설비는 어둡게
    else if (vSel < 0.5) {
      // 평지붕: 밝은 콘크리트, 낮은 건물의 일부는 초록 방수 페인트 — 벽과 지붕이 또렷이 갈린다
      float rk = hash2(vec2(vStyle.y * 91.0, 3.3));
      vec3 slab = mix(vec3(0.80, 0.80, 0.77), diffuseColor.rgb, 0.35);
      if (vInfo.y - vInfo.x < 20.0 && rk < 0.22) slab = vec3(0.50, 0.66, 0.56);
      diffuseColor.rgb = slab * 1.05;
    }
  } else if (vInfo.w > 0.5 && vInfo.w < 1.5) {
    diffuseColor.rgb *= 0.9; // 옥상 기계실 벽
  }
}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * 0.28 * uUsage;\ntotalEmissiveRadiance += vec3(1.0, 0.78, 0.45) * winGlow * 0.9;\ntotalEmissiveRadiance += vec3(1.0, 0.7, 0.15) * (1.0 - step(1.5, vSel)) * vSel * (0.12 + 0.38 * (0.5 + 0.5 * sin(uTime * 6.0)));');
  };
  m.customProgramCacheKey = () => 'facade-v9';
  return m;
}

/** 다음 화면 그리기까지 기다린다(탭이 가려져 그리기가 멈춰도 50 ms 뒤에는 넘어간다) */
const nextFrame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 50); });

/** 건물 전체를 하나로 합친 메시. 건물마다 정점 범위를 기억해 색을 따로 바꾼다 */
export class BuildingLayer {
  /** opts.flat: 2D 지도책 모양(납작한 건물 윤곽). lazy면 만들지 않고 비워 둔다(BuildingLayer.create가 나눠서 만든다) */
  constructor(list, heightAt, opts = {}, lazy = false) {
    if (!lazy) for (const _ of this._build(list, heightAt, opts)); // eslint-disable-line no-unused-vars
  }
  /**
   * 화면이 멈추지 않게 조금씩 나눠 만든다: 한 번에 budget ms만 일하고 다음 화면 그리기를 기다린다.
   * (비행 중 다음 구역을 미리 만들 때 — 건물 수천 동을 한 번에 만들면 1초 가까이 멈춘다)
   */
  static async create(list, heightAt, opts = {}, { budget = 8, signal } = {}) {
    const L = new BuildingLayer(list, heightAt, opts, true);
    const it = L._build(list, heightAt, opts);
    let t = performance.now();
    while (!it.next().done) {
      if (performance.now() - t < budget) continue;
      await nextFrame();
      if (signal?.aborted) { L.dispose(); throw new DOMException('aborted', 'AbortError'); }
      t = performance.now();
    }
    return L;
  }
  /** 실제로 만드는 부분(제너레이터): 건물 하나마다, 합치기·윤곽선 앞에서 쉬어 갈 틈을 준다 */
  *_build(list, heightAt, opts) {
    this.list = list;
    this.flat = !!opts.flat;
    const flat = this.flat;
    this.paint = new Map();      // 건물 번호 → 색 id 또는 CSS 색
    this.paintOrder = [];        // 칠한 순서 (번호 매기기)
    this.selected = new Set();
    this.usageOn = false; // set usageOn: 셰이더에도 알린다
    this.usageEnabled = new Set();
    const geos = [], edgeParts = [];
    let edgeLen = 0;
    this.starts = [];
    let offset = 0;
    for (const b of list) {
      yield;
      const shape = new THREE.Shape(b.rings[0].map((q) => new THREE.Vector2(q.x, -q.z)));
      for (let i = 1; i < b.rings.length; i++) shape.holes.push(new THREE.Path(b.rings[i].map((q) => new THREE.Vector2(q.x, -q.z))));
      let base = Infinity, hiG = -Infinity;
      for (const q of b.rings[0]) { const y = heightAt(q.x, q.z); base = Math.min(base, y); hiG = Math.max(hiG, y); }
      if (flat) base = hiG; // 납작한 판은 땅에 묻히지 않게 가장 높은 땅 위에
      b.base = base;
      b.top = base + (flat ? 0.6 : b.h);
      let g;
      if (flat && b.mh > 0) { b.start = offset; b.count = 0; this.starts.push(offset); continue; } // 2D: 위층 부분(part)은 그리지 않음
      try { g = new THREE.ExtrudeGeometry(shape, { depth: flat ? 0.6 : b.h - b.mh, bevelEnabled: false }); } catch { g = null; }
      if (!g || !g.attributes.position.count) { b.start = offset; b.count = 0; this.starts.push(offset); continue; }
      g.rotateX(-Math.PI / 2);
      g.translate(0, flat ? base : base + b.mh - 0.3, 0);
      g.deleteAttribute('uv');
      // 층 높이: 높이를 층수로 나눠 창문 줄이 꼭대기와 맞게 (낮은 집 2.9 m, 상가·사무 3.3~4 m)
      const floors = Math.max(1, Math.round(b.h / (b.h < 12 ? 2.9 : 3.5)));
      const floorH = b.h / floors;
      const info = (geo, kind) => {
        const k = geo.attributes.position.count, a = new Float32Array(k * 4);
        for (let v = 0; v < k; v++) { a[v * 4] = base - 0.3; a[v * 4 + 1] = base + b.h; a[v * 4 + 2] = floorH; a[v * 4 + 3] = kind; }
        geo.setAttribute('aInfo', new THREE.BufferAttribute(a, 4));
      };
      const area = Math.abs(THREE.ShapeUtils.area(b.rings[0].map((q) => new THREE.Vector2(q.x, q.z))));
      const rnd = hashUnit(b.cx * 7.13 + b.cz * 3.71);
      b.style = flat ? 0 : buildingStyle(b, area, rnd);
      b.rnd = rnd;
      info(g, flat ? 3 : b.h >= 7 ? 0 : 2); // 2 = 아주 낮은 건물(창 크게·드문드문), 3 = 2D(무늬 없음)
      const parts = [g];
      if (!flat && b.rings.length === 1) {
        const obb = orientedBox(b.rings[0]);
        const top = base + b.h - 0.05;
        const add = (geo) => { geo = geo.index ? geo.toNonIndexed() : geo; geo.deleteAttribute('uv'); info(geo, 1); parts.push(geo); };
        if (b.style === 3 && area < 260 && area / (obb.w * obb.d) > 0.78) {
          // 작은 집: 경사 지붕(맞배 또는 모임), 처마가 조금 나온다
          add(pitchedRoof(obb, top, rnd > 0.5 ? 'hip' : 'gable'));
        } else if (b.h >= 7) {
          // 평지붕: 가장자리 난간벽(파라펫)
          for (const geo of parapet(b.rings[0], top, b.h >= 25 ? 1.1 : 0.8)) add(geo);
          if (b.h >= 20 && area >= 250 && inPoly(b.cx, b.cz, b.rings)) {
            // 옥상 설비: 계단·엘리베이터 기계실(코어), 냉각탑·실외기, 물탱크 — 건물 크기에 맞춰
            const core = Math.sqrt(area);
            const pw = THREE.MathUtils.clamp(core * 0.28, 3.5, 14), pd = THREE.MathUtils.clamp(pw * (0.45 + rnd * 0.3), 3, 9), ph = b.h >= 60 ? 4.5 : 3.2;
            add(placeOn(new THREE.BoxGeometry(pw, ph, pd), obb, 0, 0, top + ph / 2));
            const sx = Math.min(obb.w, 60) * 0.5, sz = Math.min(obb.d, 60) * 0.5;
            if (obb.w > pw + 8) {
              const k = THREE.MathUtils.clamp(Math.round(area / 900), 1, 4);
              for (let t = 0; t < k; t++) {
                const ox = ((t + 1) / (k + 1) - 0.5) * sx * 1.4, oz = (rnd > 0.5 ? 1 : -1) * Math.min(sz * 0.5, pd / 2 + 2.5);
                if (Math.abs(ox) < pw / 2 + 1.5) continue;
                const cw = 2.2 + hashUnit(t + rnd) * 1.8;
                add(placeOn(new THREE.BoxGeometry(cw, 1.6, cw), obb, ox, oz, top + 0.8)); // 실외기·냉각탑
              }
            }
            const tr = THREE.MathUtils.clamp(core * 0.05, 1.2, 2.6);
            add(placeOn(new THREE.CylinderGeometry(tr, tr, 2.4, 14), obb, (rnd - 0.5) * pw * 0.6, 0, top + ph + 1.2)); // 물탱크(기계실 위)
          }
        }
      }
      if (parts.length > 1) g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
      const styleArr = new Float32Array(g.attributes.position.count * 2);
      for (let v = 0; v < styleArr.length; v += 2) { styleArr[v] = b.style; styleArr[v + 1] = rnd; }
      g.setAttribute('aStyle', new THREE.BufferAttribute(styleArr, 2));
      const n = g.attributes.position.count;
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      b.start = offset; b.count = n;
      this.starts.push(offset);
      offset += n;
      geos.push(g);
      // 모서리 윤곽선은 건물마다 구해 두었다 끝에 잇는다(전체를 한 번에 구하면 1초 가까이 멈춘다)
      const e = new THREE.EdgesGeometry(g, 30);
      edgeParts.push(e.attributes.position.array); edgeLen += e.attributes.position.array.length;
      e.dispose();
    }
    this.mesh = null;
    if (!geos.length) return;
    yield;
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    this.colorAttr = merged.attributes.color;
    this.selAttr = new THREE.BufferAttribute(new Float32Array(merged.attributes.position.count), 1);
    merged.setAttribute('aSel', this.selAttr);
    this.mesh = new THREE.Mesh(merged, facadeMaterial(this.uniforms = { uNight: { value: 0 }, uTime: { value: 0 }, uUsage: { value: this._usageOn ? 1 : 0 } }));
    // 모서리 윤곽선: 건물 모양이 또렷하게 (클릭 판정에서는 빠짐)
    // 화면 기준 굵기(약 1.5 px)의 윤곽선 — 1 px 선보다 건물 모서리가 또렷하다
    yield;
    const edgePos = new Float32Array(edgeLen);
    { let o = 0; for (const a of edgeParts) { edgePos.set(a, o); o += a.length; } }
    const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.BufferAttribute(edgePos, 3));
    yield;
    this.edgeMat = new LineMaterial(flat ? { color: 0x8c7a62, linewidth: 1.3, transparent: true, opacity: 0.95 } : { color: 0x2f3842, linewidth: 1.5, transparent: true, opacity: 0.55 });
    this.edgeMat.resolution.set(innerWidth, innerHeight);
    const edges = new LineSegments2(new LineSegmentsGeometry().fromEdgesGeometry(eg), this.edgeMat);
    eg.dispose();
    edges.raycast = () => {};
    edges.name = 'building-edges';
    this.mesh.add(edges);
    this.edges = edges;
    this.mesh.castShadow = !flat; this.mesh.receiveShadow = true;
    if (flat) { this.mesh.material.polygonOffset = true; this.mesh.material.polygonOffsetFactor = -2; this.mesh.material.polygonOffsetUnits = -2; }
    this.mesh.name = 'buildings';
    this.recolorAll();
  }

  baseColor(b) {
    if (this.flat) return tmp.set('#E9DDC7'); // 지도책의 연한 베이지 건물
    const r = b.rnd ?? 0.5;
    if (b.colour && /^#?[0-9a-f]{6}$/i.test(b.colour)) return tmp.set(b.colour.startsWith('#') ? b.colour : '#' + b.colour).lerp(WHITE, 0.35);
    // 양식마다 다른 파스텔 계열: 업무 = 청회색, 아파트 = 흰·크림, 낮은 집 = 벽돌·베이지, 일반 = 모래·회색
    if (b.style === 1) return tmp.setHSL(0.55 + r * 0.06, 0.10 + r * 0.08, 0.78 + r * 0.08);
    if (b.style === 2) return tmp.setHSL(0.10 + r * 0.04, 0.18 + r * 0.12, 0.88 + r * 0.06);
    if (b.style === 3) return r < 0.35 ? tmp.setHSL(0.04 + r * 0.05, 0.35, 0.74 + r * 0.1) : tmp.setHSL(0.09 + r * 0.05, 0.22 + r * 0.1, 0.80 + r * 0.08);
    return tmp.setHSL(0.07 + r * 0.06, 0.12 + r * 0.14, 0.80 + r * 0.1);
  }

  get usageOn() { return !!this._usageOn; }
  set usageOn(v) { this._usageOn = !!v; if (this.uniforms?.uUsage) this.uniforms.uUsage.value = v ? 1 : 0; }

  colorOf(b) {
    if (this.selected.has(b.i)) return SELECT;
    const p = this.paint.get(b.i);
    // 그늘·톤 매핑에 눌려 진해지지 않도록 흰색 쪽으로 조금 올려 파스텔 느낌을 지킨다
    if (p) return tmp.set(paintColor(p)).lerp(WHITE, 0.18);
    if (this.usageOn && this.usageEnabled.has(b.usage)) return tmp.set(USAGE_BY_ID[b.usage].color); // 밝은 파스텔 그대로(셰이더가 제 색으로 살짝 밝힌다)
    return this.baseColor(b);
  }

  recolor(i) {
    const b = this.list[i];
    if (!this.colorAttr || !b?.count) return;
    const c = this.colorOf(b);
    const a = this.colorAttr.array;
    for (let v = b.start; v < b.start + b.count; v++) { a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
    this.colorAttr.needsUpdate = true;
    // aSel: 0 기본, 1 선택(깜빡임), 2 칠한 색·용도 색(지붕도 그 색 그대로)
    const own = this.paint.has(b.i) || (this.usageOn && this.usageEnabled.has(b.usage));
    if (this.selAttr) { this.selAttr.array.fill(this.selected.has(b.i) ? 1 : own ? 2 : 0, b.start, b.start + b.count); this.selAttr.needsUpdate = true; }
  }
  recolorAll() { for (const b of this.list) this.recolor(b.i); }

  /** 광선이 맞은 삼각형 → 건물 번호 */
  pick(faceIndex) {
    const v = faceIndex * 3;
    let lo = 0, hi = this.list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.list[mid].start <= v) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  setPaint(i, color) {
    if (color) { this.paint.set(i, color); this.paintOrder = this.paintOrder.filter((x) => x !== i); this.paintOrder.push(i); }
    else { this.paint.delete(i); this.paintOrder = this.paintOrder.filter((x) => x !== i); }
    this.recolor(i);
  }
  clearPaint() { const ids = [...this.paint.keys()]; this.paint.clear(); this.paintOrder = []; ids.forEach((i) => this.recolor(i)); }

  /** 색마다 1, 2, 3 … 번호 */
  numbers() {
    const per = {}, out = [];
    for (const i of this.paintOrder) {
      const c = this.paint.get(i);
      per[c] = (per[c] || 0) + 1;
      out.push({ i, color: c, n: per[c] });
    }
    return out;
  }

  select(ids, add = false) {
    const prev = [...this.selected];
    if (!add) this.selected.clear();
    for (const i of ids) {
      if (add && this.selected.has(i)) this.selected.delete(i); else this.selected.add(i);
    }
    new Set([...prev, ...this.selected]).forEach((i) => this.recolor(i));
    this.updateSelOutline();
  }

  /** 선택한 건물에 굵은 금빛 윤곽(깜빡임은 tick에서) */
  updateSelOutline() {
    if (this.selLine) { this.selLine.geometry.dispose(); this.selLine.removeFromParent(); this.selLine = null; }
    if (!this.mesh || !this.selected.size) return;
    const src = this.mesh.geometry.attributes.position.array, parts = [];
    for (const i of this.selected) { const b = this.list[i]; if (b?.count) parts.push(src.subarray(b.start * 3, (b.start + b.count) * 3)); }
    if (!parts.length) return;
    const pos = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { pos.set(p, o); o += p.length; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const eg = new THREE.EdgesGeometry(g, 30); g.dispose();
    this.selMat ??= new LineMaterial({ color: 0xffc83d, linewidth: 3.5, transparent: true, opacity: 1, depthTest: false });
    this.selMat.resolution.copy(this.edgeMat?.resolution || new THREE.Vector2(innerWidth, innerHeight));
    this.selLine = new LineSegments2(new LineSegmentsGeometry().fromEdgesGeometry(eg), this.selMat);
    eg.dispose();
    this.selLine.renderOrder = 35;
    this.selLine.raycast = () => {};
    this.mesh.add(this.selLine);
  }

  /** 매 프레임: 선택 건물 깜빡임 */
  tick(t) {
    if (this.uniforms) this.uniforms.uTime.value = t;
    if (this.selLine) { this.selMat.opacity = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 6)); if (this.edgeMat) this.selMat.resolution.copy(this.edgeMat.resolution); }
  }

  /** 0 = 낮, 1 = 밤(창에 불이 켜짐) */
  setNight(v) { if (this.uniforms) this.uniforms.uNight.value = v; }

  dispose() {
    if (!this.mesh) return;
    this.edges?.geometry.dispose(); this.edges?.material.dispose();
    this.selLine?.geometry.dispose(); this.selMat?.dispose();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** 2D 지도책 모드: 이름 있는 건물에 이름표(큰 건물 우선, 최대 80개) */
export function buildingLabels(list, lang = 'ko') {
  const group = new THREE.Group();
  group.name = 'building-labels';
  const named = list.filter((b) => b.name && b.count).map((b) => {
    const r = b.rings[0];
    let a = 0; for (let k = 0; k < r.length - 1; k++) a += r[k].x * r[k + 1].z - r[k + 1].x * r[k].z;
    return { b, area: Math.abs(a / 2) };
  }).sort((p, q) => q.area - p.area).slice(0, 80);
  for (const { b } of named) {
    const text = (b.names?.[lang] || b.name).slice(0, 16);
    const c = document.createElement('canvas'), g = c.getContext('2d');
    const font = '600 26px "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
    g.font = font;
    c.width = Math.ceil(g.measureText(text).width + 12); c.height = 36;
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,0.95)'; g.strokeText(text, c.width / 2, 19);
    g.fillStyle = '#5a4a36'; g.fillText(text, c.width / 2, 19);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true }));
    const h = 0.02;
    sp.scale.set(h * (c.width / c.height), h, 1);
    sp.position.set(b.cx, b.top + 1, b.cz);
    sp.renderOrder = 29;
    sp.raycast = () => {};
    group.add(sp);
  }
  group.dispose = () => group.children.forEach((sp) => { sp.material.map.dispose(); sp.material.dispose(); });
  return group;
}

/**
 * 지도 타일의 단순화된 건물 모양을 OSM 원본 윤곽으로 바꾼다.
 * 같은 건물인지: 원본 윤곽의 중심이 타일 건물 안에 있고 넓이가 비슷(0.6~1.6배)할 때. 높이·이름·용도는 그대로.
 */
export function applyDetailedOutlines(vec, frame, outlines) {
  const ringArea = (r) => { let a = 0; for (let k = 0; k < r.length - 1; k++) a += r[k].x * r[k + 1].z - r[k + 1].x * r[k].z; return Math.abs(a / 2); };
  const best = new Map();
  for (const ll of outlines) {
    const ring = ll.map(([lon, lat]) => frame.toLocal(lon, lat));
    if (ring.length < 4) continue;
    let cx = 0, cz = 0; for (let k = 0; k < ring.length - 1; k++) { cx += ring[k].x; cz += ring[k].z; }
    cx /= ring.length - 1; cz /= ring.length - 1;
    if (!pointInRing(cx, cz, ring)) continue; // ㄷ자 등 중심이 밖이면 건너뜀
    const i = vec.index.find(cx, cz);
    if (i == null) continue;
    const b = vec.buildings[i];
    if (b.rings.length > 1) continue; // 안뜰(구멍) 있는 건물은 그대로
    const a0 = ringArea(b.rings[0]), a1 = ringArea(ring), ratio = a1 / Math.max(a0, 1);
    if (ratio < 0.6 || ratio > 1.6) continue;
    const score = Math.abs(Math.log(ratio));
    if (!best.has(i) || best.get(i).score > score) best.set(i, { ring, score, cx, cz });
  }
  let n = 0;
  for (const [i, { ring, cx, cz }] of best) {
    const b = vec.buildings[i];
    if (ring.length <= b.rings[0].length) continue; // 원본이 더 자세할 때만
    b.rings = [ring]; b.cx = cx; b.cz = cz; b.detailed = true;
    n++;
  }
  if (n) vec.index = new GridIndex(vec.buildings);
  return n;
}
