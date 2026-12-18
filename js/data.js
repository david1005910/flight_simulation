// 데이터 출처 고르기: 서버에 공공데이터 키가 있으면 /api/* (공공데이터), 없으면 공개 데이터(OSM·위키) — 결과 모양은 같게.
import { usageFromOsmTags, usageFromRegister, storeCatFromSbiz } from './categories.js';

let statusPromise = null;
export const serverStatus = () =>
  (statusPromise ??= fetch('/api/status').then((r) => (r.ok ? r.json() : {})).catch(() => ({})));

async function api(name, params, signal) {
  const r = await fetch(`/api/${name}?${new URLSearchParams(params)}`, { signal });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

// ── 주소 ──
export async function reverseGeocode(lat, lon) {
  try { return await api('reverse', { lat, lon }); } catch {}
  const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}&limit=1`);
  const f = (await r.json()).features?.[0]?.properties || {};
  return { road: [f.city, f.district, f.street, f.housenumber].filter(Boolean).join(' '), parcel: '', name: f.name || '', source: 'photon' };
}

// ── 건축물대장 (키 있을 때) ──
export async function buildingRegister(lat, lon) {
  const st = await serverStatus();
  if (!st.register) return null;
  const j = await api('register', { lat, lon });
  for (const it of j.items) it.usageId = usageFromRegister(it.use);
  return j;
}

// ── OSM building 태그로 용도 보충 (Overpass, 느릴 수 있어 뒤에서) ──
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
async function overpass(q, signal) {
  let last;
  // 먼저 우리 서버 프록시(미러 전환·캐시), 안 되면 브라우저에서 직접
  try {
    const r = await fetch(`/api/overpass?${new URLSearchParams({ q })}`, { signal });
    if (r.ok) return await r.json();
    last = new Error((await r.json().catch(() => ({}))).error || `Overpass 프록시 ${r.status}`);
    if (r.status === 502) throw last; // 서버가 이미 모든 미러를 시도함
  } catch (e) { if (signal?.aborted || e === last) throw e; }
  for (const ep of OVERPASS) {
    try {
      // 서버 하나가 느리거나 막히면(406·429·504) 오래 기다리지 않고 다음 서버로
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(new Error('timeout')), 25000);
      const onAbort = () => ac.abort(signal.reason);
      signal?.addEventListener('abort', onAbort);
      try {
        const r = await fetch(ep, { method: 'POST', body: new URLSearchParams({ data: q }), signal: ac.signal });
        if (!r.ok) throw new Error(`Overpass HTTP ${r.status}`);
        return await r.json();
      } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
    } catch (e) { if (signal?.aborted) throw e; last = e; }
  }
  throw last;
}
export async function osmBuildingTags(frame, index, signal) {
  const b = frame.nb();
  const sw = frame.toLonLat(-frame.half, frame.half), ne = frame.toLonLat(frame.half, -frame.half);
  void b;
  const bbox = `${sw.lat.toFixed(6)},${sw.lon.toFixed(6)},${ne.lat.toFixed(6)},${ne.lon.toFixed(6)}`;
  const q = `[out:json][timeout:40];(way["building"]["building"!="yes"](${bbox});way["building"]["amenity"](${bbox});way["building"]["shop"](${bbox});way["building"]["office"](${bbox});way["building"]["name"](${bbox});relation["building"](${bbox}););out center tags qt;`;
  const j = await overpass(q, signal);
  const out = [];
  for (const e of j.elements || []) {
    if (!e.center) continue;
    const p = frame.toLocal(e.center.lon, e.center.lat);
    const i = index.find(p.x, p.z);
    if (i === null) continue;
    out.push({ i, usage: usageFromOsmTags(e.tags), name: e.tags['name:ko'] || e.tags.name || '', levels: Number(e.tags['building:levels']) || null, tags: e.tags });
  }
  return out;
}

// ── 지점 레이어: 관광·상가·의료·버스 ──
// 공개 데이터 지점(OSM poi)을 기본으로, 키가 있으면 공공데이터로 바꾼다.
export async function layerPois(kind, frame, osmPois, signal) {
  const st = await serverStatus();
  const c = { lat: frame.lat, lon: frame.lon, radius: Math.round(frame.half * 1.42) };
  const local = (list) => list.map((p) => ({ ...p, ...frame.toLocal(p.lon, p.lat) })).filter((p) => frame.contains(p.x, p.z));
  try {
    if (kind === 'tour' && st.tour) return { source: 'kto', list: local((await api('tour', c, signal)).map((p) => ({ ...p, layers: { tour: p.cat } }))) };
    if (kind === 'store' && st.store) return { source: 'sbiz', list: local((await api('store', c, signal)).map((p) => ({ ...p, layers: { store: storeCatFromSbiz(p.large) } }))) };
    if (kind === 'med' && st.medical) return { source: 'hira', list: local((await api('medical', c, signal)).map((p) => ({ ...p, layers: { med: p.kind } }))) };
    if (kind === 'bus' && st.bus) return { source: 'seoulbus', list: local((await api('bus', c, signal)).map((p) => ({ ...p, layers: { bus: 'bus_stop' } }))) };
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    console.warn(`공공데이터 ${kind} 실패 → 공개 데이터`, e);
    return { source: 'osm', error: e.message, list: osmPois.filter((p) => p.layers[kind]) };
  }
  return { source: 'osm', list: osmPois.filter((p) => p.layers[kind]) };
}

// ── 버스: 정류장 노선(OSM) / 실시간 도착(키) ──
export async function busRoutesAt(lat, lon) {
  const q = `[out:json][timeout:20];node(around:25,${lat},${lon})["highway"="bus_stop"]->.s;rel(bn.s)["route"="bus"];out tags;`;
  const j = await overpass(q);
  const seen = new Set();
  return (j.elements || []).map((e) => ({ ref: e.tags.ref || e.tags.name || '?', name: e.tags.name || '', from: e.tags.from || '', to: e.tags.to || '', colour: e.tags.colour || '' }))
    .filter((r) => !seen.has(r.ref) && seen.add(r.ref)).sort((a, b) => a.ref.localeCompare(b.ref, 'ko', { numeric: true }));
}
export async function busArrivals(ars) { return api('arrivals', { ars }); }
export async function busRouteInfo(id) { return api('busroute', { id }); }
export async function busPositions(id) { return api('buspos', { id }); }

// ── 위키백과·위키미디어 공용 ──
export async function wikiSummary(name, lang = 'ko') {
  if (!name) return null;
  const s = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(name)}&srlimit=1&format=json&origin=*`).then((r) => r.json());
  const title = s.query?.search?.[0]?.title;
  if (!title) return null;
  const j = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`).then((r) => r.json());
  return { title: j.title, extract: j.extract, url: j.content_urls?.desktop?.page, image: j.thumbnail?.source };
}
export async function nearbyWiki(lat, lon, radius = 500, lang = 'ko') {
  const j = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=${lat}|${lon}&gsradius=${Math.min(10000, Math.round(radius))}&gslimit=8&format=json&origin=*`).then((r) => r.json());
  return (j.query?.geosearch || []).map((g) => ({ title: g.title, dist: g.dist, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(g.title)}` }));
}
export async function nearbyPhotos(lat, lon, radius = 500, limit = 40) {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lon}&ggsradius=${Math.min(10000, Math.round(radius))}&ggslimit=${limit}&ggsnamespace=6&prop=imageinfo|coordinates&iiprop=url|extmetadata|mime&iiurlwidth=1280&format=json&origin=*`;
  const j = await fetch(u).then((r) => r.json());
  const strip = (h = '') => h.replace(/<[^>]+>/g, '').trim();
  return Object.values(j.query?.pages || {})
    .map((p) => {
      const ii = p.imageinfo?.[0];
      if (!ii || !/^image\/(jpeg|png|webp)/.test(ii.mime)) return null;
      const md = ii.extmetadata || {};
      return {
        title: strip(md.ObjectName?.value) || p.title.replace(/^File:|\.\w+$/g, ''),
        thumb: ii.thumburl, page: ii.descriptionurl, author: strip(md.Artist?.value), license: strip(md.LicenseShortName?.value),
        date: strip(md.DateTimeOriginal?.value || md.DateTime?.value).slice(0, 10), lat: p.coordinates?.[0]?.lat, lon: p.coordinates?.[0]?.lon,
      };
    }).filter(Boolean);
}

// ── 지하철·철도: 역·출입구·노선(색) — OpenStreetMap(Overpass) ──
const LINE_COLORS = { '1': '#0052A4', '2': '#00A84D', '3': '#EF7C1C', '4': '#00A5DE', '5': '#996CAC', '6': '#CD7C2F', '7': '#747F00', '8': '#E6186C', '9': '#BDB092', 신분당: '#D4003B', 수인분당: '#F5A200', 분당: '#F5A200', 경의중앙: '#77C4A3', 공항: '#0090D2', 경춘: '#0C8E72', 우이신설: '#B0CE18', 서해: '#81A914', 신림: '#6789CA', 김포골드: '#A17800', 경강: '#003DA5', GTX: '#9A6292' };
export function subwayLineColor(tags) {
  if (tags.colour && /^#?[0-9a-f]{6}$/i.test(tags.colour)) return tags.colour.startsWith('#') ? tags.colour : `#${tags.colour}`;
  const n = `${tags.ref || ''} ${tags.name || ''}`.replace(/·/g, '').replace(/AREX/i, '공항');
  for (const [k, c] of Object.entries(LINE_COLORS)) if (new RegExp(/^\d$/.test(k) ? `(^|\\D)${k}(호선|$|\\s)` : k).test(n)) return c;
  return '#8a8f98';
}
export function shortLine(tags) {
  const n = tags.ref || tags.name || '';
  const m = n.match(/(\d)\s*호선/) || (/^\d$/.test(n) ? [n, n] : null);
  if (m) return `${m[1]}호선`;
  // 같은 노선의 다른 이름을 하나로: AREX = 공항철도, 경의·중앙선 = 경의중앙
  const all = `${tags.name || ''} ${tags.ref || ''}`;
  if (/AREX|공항철도/i.test(all)) return '공항철도';
  const x = n.replace(/^(수도권\s*전철|서울\s*지하철|도시철도|광역철도)\s*/, '').replace(/\s*\(.*$/, '').replace(/:.*$/, '').replace(/·/g, '').trim();
  return (x.length > 2 ? x.replace(/선$/, '') : x).slice(0, 10) || '노선';
}
/** 노선 관계가 지하철·광역전철인지(역 노선 표시) 장거리 열차 운행 계통인지(회색 철도선 하나로) */
export function lineKind(tags) {
  if (tags.route === 'subway' || tags.route === 'light_rail') return 'metro';
  const n = `${tags.name || ''} ${tags.ref || ''} ${tags.network || ''}`;
  if (/KTX|SRT|ITX|무궁화|새마을|누리로|관광|화물|intercity|express/i.test(n) || /long_distance|high_speed|night/.test(tags.service || '')) return 'rail';
  if (/수도권|광역|전철|호선|공항|AREX|경의|중앙|경춘|서해|경강|GTX|수인|분당|신림|우이|김포/i.test(n)) return 'metro';
  return 'rail';
}
export async function subwayData(frame, signal) {
  const s = frame.toLonLat(-frame.half, frame.half), n = frame.toLonLat(frame.half, -frame.half);
  const bb = `${Math.min(s.lat, n.lat)},${Math.min(s.lon, n.lon)},${Math.max(s.lat, n.lat)},${Math.max(s.lon, n.lon)}`;
  const q = `[out:json][timeout:25];
(nwr["railway"="station"]["station"~"subway|light_rail|train"](${bb});nwr["public_transport"="station"]["subway"="yes"](${bb});node["railway"="subway_entrance"](${bb}););out center tags;
rel["route"~"^(subway|light_rail|train)$"](${bb});out geom(${bb});`;
  const j = await overpass(q, signal);
  const stations = [], exits = [], lines = [], seen = new Map();
  const rels = (j.elements || []).filter((e) => e.type === 'relation');
  for (const e of j.elements || []) {
    if (e.type === 'relation') continue;
    const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (lat == null) continue;
    if (t.railway === 'subway_entrance') { exits.push({ id: `osm:${e.type}${e.id}`, name: t.ref ? `${t.ref}번 출구` : (t.name || '출입구'), exit: t.ref || '', lat, lon, layers: { subway: 'subway_exit' }, source: 'osm' }); continue; }
    const name = t['name:ko'] || t.name;
    if (!name) continue;
    const key = name.replace(/\s|역$/g, '');
    const kind = /subway|light_rail/.test(t.station || '') || t.subway === 'yes' ? 'subway_station' : 'rail_station';
    if (seen.has(key)) { const o = seen.get(key); if (kind === 'subway_station') o.layers.subway = kind; continue; } // 같은 역 여러 점은 하나로
    const p = { id: `osm:${e.type}${e.id}`, name: /역$/.test(name) ? name : `${name}역`, names: { ko: name, en: t['name:en'] }, lat, lon, layers: { subway: kind }, source: 'osm', lines: [] };
    seen.set(key, p); stations.push(p);
  }
  const mPer = 111320, mLon = mPer * Math.cos((frame.toLonLat(0, 0).lat * Math.PI) / 180);
  for (const r of rels) {
    const t = r.tags || {};
    const metro = lineKind(t) === 'metro';
    // 장거리 열차(KTX·ITX·무궁화…)는 운행 계통이 여럿이라 회색 '철도' 하나로 합치고 역 노선에는 넣지 않는다
    const color = metro ? subwayLineColor(t) : '#8a8f98', label = metro ? shortLine(t) : '철도';
    const paths = (r.members || []).filter((m) => m.type === 'way' && m.geometry?.length > 1 && !m.role?.startsWith('platform') && m.role !== 'stop').map((m) => m.geometry.filter(Boolean).map((g) => [g.lon, g.lat]));
    if (paths.length) lines.push({ id: r.id, label, color, route: metro ? 'subway' : 'train', paths });
    if (!metro) continue;
    // 정차 지점마다 가장 가까운 역(400 m 안) 하나에만 이 노선을 붙인다
    for (const m of r.members || []) if (/stop|station/.test(m.role || '') || m.type === 'node') {
      const g = m.lat != null ? m : m.geometry?.[0];
      if (!g) continue;
      let best = null, bd = 400; // 큰 역은 승강장이 역 중심에서 300 m 넘게 떨어지기도 한다
      for (const st of stations) { const d = Math.hypot((st.lat - g.lat) * mPer, (st.lon - g.lon) * mLon); if (d < bd) { bd = d; best = st; } }
      if (best && !best.lines.some((l) => l.label === label)) best.lines.push({ label, color });
    }
  }
  // 1호선·2호선… 순, 그다음 이름 순으로(역 이름표의 노선 점 순서)
  const order = (l) => (/^(\d)호선$/.test(l.label) ? +l.label[0] : 50);
  for (const st of stations) st.lines.sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label, 'ko'));
  // 같은 노선(상·하행 두 관계)은 한 번만 그리기
  const uniq = new Map();
  for (const l of lines) { const k = l.label; if (!uniq.has(k)) uniq.set(k, l); else uniq.get(k).paths.push(...l.paths); }
  return { stations, exits, lines: [...uniq.values()] };
}
export async function subwayArrivals(name) { return api('subway', { name }); }

// ── 건물 원본 윤곽(OSM, 단순화 전) — 지도 타일의 단순화된 모양을 실제 모양으로 바꿀 때 ──
export async function osmBuildingOutlines(frame, signal) {
  const s = frame.toLonLat(-frame.half, frame.half), n = frame.toLonLat(frame.half, -frame.half);
  const bb = `${s.lat.toFixed(6)},${s.lon.toFixed(6)},${n.lat.toFixed(6)},${n.lon.toFixed(6)}`;
  const j = await overpass(`[out:json][timeout:40];way["building"](${bb});out geom;`, signal);
  return (j.elements || []).filter((e) => e.geometry?.length >= 4).map((e) => e.geometry.map((g) => [g.lon, g.lat]));
}

/** 한국관광공사 관광 사진: 영역 안 관광지별 사진 묶음 */
export async function tourPhotos(lat, lon, radius, signal) {
  return api('tourphotos', { lat, lon, radius }, signal);
}

// ── 내 주변(위치기반) ──
/** 가까운 버스 정류장 (서울 버스 키) */
export async function nearbyBusStops(lat, lon, radius = 400) { return api('bus', { lat, lon, radius }); }
/** 가까운 관광지 (관광공사 키) */
export async function nearbyTour(lat, lon, radius = 1500) { return api('tour', { lat, lon, radius }); }
/** 가까운 지하철역 (OSM, 서버 프록시·캐시) */
export async function nearbyStations(lat, lon, radius = 1200, signal) {
  const q = `[out:json][timeout:20];(nwr["railway"="station"]["station"~"subway|light_rail"](around:${radius},${lat.toFixed(5)},${lon.toFixed(5)});nwr["public_transport"="station"]["subway"="yes"](around:${radius},${lat.toFixed(5)},${lon.toFixed(5)}););out center tags;`;
  const j = await overpass(q, signal);
  const seen = new Map();
  for (const e of j.elements || []) {
    const t = e.tags || {}, la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
    const name = (t['name:ko'] || t.name || '').replace(/\s*\(.*\)$/, '').replace(/역$/, '');
    if (!name || !Number.isFinite(la)) continue;
    if (!seen.has(name)) seen.set(name, { name: `${name}역`, names: { ko: name }, lat: la, lon: lo, lines: [], layers: { subway: 'subway_station' } });
  }
  return [...seen.values()];
}
