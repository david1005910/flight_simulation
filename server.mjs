// Map3D Studio 서버: 정적 파일 + 공공데이터 API 프록시(키는 서버에만 둔다) + 의견·방문자.
//   node server.mjs → http://localhost:5173
// 키는 같은 폴더의 .env 파일에 적는다(.env.example 참고). 키가 없는 기능은 화면이 공개 데이터(OSM 등)로 대신한다.
import { createServer } from 'node:http';
import { readFile, appendFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as core from './server/core.mjs';
const { qs, num } = core;
const dataGoItems = (j) => { try { return core.dataGoItems(j); } catch (e) { e.status = 502; throw e; } };

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT) || 5173;

// ── .env 읽기 ──
// 데스크톱 앱은 사용자 설정 폴더의 .env·data를 쓴다(MAP3D_ENV_FILE · MAP3D_DATA_DIR). 없으면 이 폴더.
const envFile = process.env.MAP3D_ENV_FILE || join(root, '.env');
if (existsSync(envFile)) {
  for (const [k, v] of Object.entries(core.parseEnv(readFileSync(envFile, 'utf8')))) if (process.env[k] === undefined) process.env[k] = v;
}
const K = {
  vworld: process.env.VWORLD_KEY || '',            // 브이월드 오픈API (검색·주소·필지)
  dataGo: process.env.DATA_GO_KR_KEY || '',        // 공공데이터포털 일반 인증키(Decoding 값): 건축물대장·관광·상가·병원
  subway: process.env.SEOUL_SUBWAY_KEY || '', // 서울 열린데이터광장 '실시간 지하철' 인증키
  bus: process.env.SEOUL_BUS_KEY || process.env.DATA_GO_KR_KEY || '', // 서울 버스(공공데이터포털 키)
  naverId: process.env.NAVER_CLIENT_ID || '',      // 네이버 클라우드 Maps (길찾기·스트리트뷰)
  naverSecret: process.env.NAVER_CLIENT_SECRET || '',
  google: process.env.GOOGLE_MAPS_KEY || '',        // 구글 지도 JS API 브라우저 키(리퍼러 제한 필수) — 2D 지도
  referer: process.env.VWORLD_DOMAIN || 'http://localhost', // 브이월드 키에 등록한 도메인
};

// 시험용(Rust 이전 녹화, rust/DECISIONS.md ADR-003): MAP3D_UPSTREAM이 있으면 모든 바깥 호출을
// <MAP3D_UPSTREAM>/<host><path>/~<query> 로 보낸다(가짜 응답 서버가 경로로만 규칙을 고르므로 쿼리를 경로에 붙인다).
// 설정하지 않으면 아무것도 바뀌지 않는다.
const UPSTREAM = process.env.MAP3D_UPSTREAM || '';
const out = (u) => core.upstreamUrl(UPSTREAM, u);
// 시험 중에는 동시에 나가는 호출이 도착 순서로 섞이지 않게, 부른 순서대로 하나씩 보낸다.
let outQueue = Promise.resolve();
const xfetch = (u, o) => {
  if (!UPSTREAM) return fetch(u, o);
  const run = outQueue.then(async () => { const r = await fetch(out(u), o); return new Response(await r.arrayBuffer(), { status: r.status, headers: r.headers }); });
  outQueue = run.catch(() => {});
  return run;
};

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const send = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

// 짧은 메모리 캐시 + 키별 하루 호출 수 제한(공공 API 한도 보호)
const cache = new Map();
const daily = new Map();
const overpassCache = new Map();
async function upstream(url, { headers = {}, ttl = 600_000, bucket = 'default', limit = 5000, timeout = 15000 } = {}) {
  const hit = cache.get(url);
  if (hit && hit.until > Date.now()) return hit.body;
  const day = new Date().toISOString().slice(0, 10);
  const key = `${bucket}:${day}`;
  const n = (daily.get(key) || 0) + 1;
  if (n > limit) { const e = new Error('daily limit'); e.status = 429; throw e; }
  daily.set(key, n);
  const r = await xfetch(url, { headers: { Accept: 'application/json', Referer: K.referer, ...headers }, signal: AbortSignal.timeout(timeout) });
  const text = await r.text();
  if (!r.ok) { const e = new Error(`upstream HTTP ${r.status}: ${text.slice(0, 200)}`); e.status = 502; throw e; }
  let body;
  try { body = JSON.parse(text); } catch { const e = new Error(`upstream returned non-JSON: ${text.slice(0, 200)}`); e.status = 502; throw e; }
  if (core.cacheable(body)) cache.set(url, { body, until: Date.now() + ttl });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return body;
}

// Nominatim 이용 정책: 초당 1회. 막히면 잠시 쉰다
let photonPausedUntil = 0, nominatimPausedUntil = 0, nominatimChain = Promise.resolve();
function nominatimGate(fn) {
  if (Date.now() < nominatimPausedUntil) return Promise.resolve([]);
  const run = nominatimChain.then(fn);
  nominatimChain = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 1100)));
  return run;
}

// ── 공공데이터 API 어댑터 ── 응답을 화면이 쓰는 공통 모양으로 바꾼다.
const api = {
  status: async () => ({
    vworld: !!K.vworld, vworldTiles: !!K.vworld, register: !!(K.dataGo && K.vworld), tour: !!K.dataGo, store: !!K.dataGo,
    medical: !!K.dataGo, bus: !!K.bus, naverRoute: !!(K.naverId && K.naverSecret), naverPano: !!K.naverId, naverMap: !!(K.naverId && K.naverSecret), subwayLive: !!K.subway,
    naverClientId: K.naverId || null, googleMap: !!K.google, googleMapsKey: K.google || null, feedback: true, visitors: true,
  }),

  // 장소 검색 (브이월드 검색 API 2.0)
  // 브이월드 원자료: 장소(POI)·행정구역·도로명/지번 주소를 한꺼번에
  search: async (p) => {
    if (!K.vworld) throw Object.assign(new Error('VWORLD_KEY 없음'), { status: 503 });
    const q = String(p.q || '').slice(0, 80);
    const vw = (type, extra) => upstream(`https://api.vworld.kr/req/search?${qs({ service: 'search', request: 'search', version: '2.0', crs: 'EPSG:4326', size: 25, page: 1, query: q, type, format: 'json', key: K.vworld, ...extra })}`, { bucket: 'vworld', ttl: 3_600_000, timeout: 6000 })
      .then(core.vworldItems).catch((e) => { console.warn('vworld', type, e.message); return []; });
    const [place, district, road, parcel] = await Promise.all([
      vw('place'), vw('district', { category: 'L4' }), vw('address', { category: 'road' }), vw('address', { category: 'parcel' }),
    ]);
    return core.adaptSearch(place, district, road, parcel);
  },

  // 통합 검색: 브이월드 + OSM(Nominatim)을 함께 받아 점수로 줄 세운다.
  // 점수 = 이름 닮음 + 유명도(OSM importance) + 분류(역·명소↑, 정류장·가게↓) + 주소 꼴 일치 + 지금 보는 곳과의 거리
  geocode: async (p) => {
    const q0 = String(p.q || '').trim().slice(0, 100);
    if (!q0) return [];
    const near = { lat: num(p.lat, -90, 90), lon: num(p.lon, -180, 180) };
    const UA = { 'User-Agent': 'Map3DStudio/0.2 (self-hosted map viewer)', 'Accept-Language': 'ko,en' };
    const nominatim = (q) => nominatimGate(() => upstream(`https://nominatim.openstreetmap.org/search?${qs({ format: 'jsonv2', limit: 10, 'accept-language': 'ko', q })}`, { headers: UA, bucket: 'nominatim', limit: 3000, ttl: 3_600_000, timeout: 7000 })
      .then(core.adaptNominatim)
      ).catch((e) => { console.warn('nominatim', e.message); if (/HTTP (403|429|629)/.test(e.message)) nominatimPausedUntil = Date.now() + 15 * 60_000; return []; });
    // Photon(OSM 기반): 지금 보는 곳 기준 위치 가중. 결과 순서가 곧 유명도 순서라 순위로 유명도를 매긴다
    const photon = (q, extra = {}) => Date.now() < photonPausedUntil ? Promise.resolve([]) : upstream(`https://photon.komoot.io/api/?${qs({ q, limit: 10, lat: near.lat ?? undefined, lon: near.lon ?? undefined, ...extra })}`, { headers: UA, bucket: 'photon', limit: 5000, ttl: 3_600_000, timeout: 5000 })
      .then(core.adaptPhoton)
      .catch((e) => { console.warn('photon', e.message); photonPausedUntil = Date.now() + 60_000; return []; });

    const wiki = (q, lang) => upstream(`https://${lang}.wikipedia.org/w/api.php?${qs({ action: 'query', format: 'json', generator: 'search', gsrsearch: q, gsrlimit: 5, prop: 'coordinates', colimit: 5, redirects: 1 })}`, { headers: UA, bucket: 'wiki', limit: 20000, ttl: 86_400_000, timeout: 5000 })
      .then((j) => core.adaptWiki(j, lang))
      .catch((e) => { console.warn('wiki', e.message); return []; });
    const isStation = /(역|station)$/i.test(q0.trim());
    for (const q of core.geocodeTries(q0)) {
      const QV = core.variants(q);
      const jobs = [];
      if (K.vworld) for (const qv of QV) jobs.push(api.search({ q: qv }).catch(() => []));
      jobs.push(photon(QV[QV.length - 1]));
      jobs.push(nominatim(QV[QV.length - 1]));
      jobs.push(wiki(QV[QV.length - 1], 'ko'));
      if (/[a-z]{3}/i.test(q)) jobs.push(wiki(q, 'en'));
      if (isStation) jobs.push(photon(q.replace(/\s*station$/i, ' station'), { osm_tag: 'railway' }));
      const all = (await Promise.all(jobs)).flat();
      const kept = core.geocodeRank(q0, near.lat, near.lon, QV, all, !!p.debug);
      if (kept) return kept;
    }
    return [];
  },

  // 좌표 → 주소: 브이월드 → Nominatim 역지오코딩
  reverse: async (p) => {
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
    if (lat === null || lon === null) throw Object.assign(new Error('좌표'), { status: 400 });
    if (K.vworld) { try { return await api.address({ lat, lon }); } catch (e) { console.warn('vworld address', e.message); } }
    const j = await upstream(`https://nominatim.openstreetmap.org/reverse?${qs({ format: 'jsonv2', lat: lat.toFixed(6), lon: lon.toFixed(6), zoom: 18, 'accept-language': 'ko' })}`, { headers: { 'User-Agent': 'Map3DStudio/0.2 (self-hosted map viewer)' }, bucket: 'nominatim', limit: 3000, ttl: 86_400_000 });
    return core.adaptReverse(j);
  },

  // 좌표 → 주소 (브이월드 주소 API)
  address: async (p) => {
    if (!K.vworld) throw Object.assign(new Error('VWORLD_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
    const j = await upstream(`https://api.vworld.kr/req/address?${qs({ service: 'address', request: 'getAddress', version: '2.0', crs: 'epsg:4326', point: `${lon},${lat}`, type: 'both', format: 'json', key: K.vworld })}`, { bucket: 'vworld' });
    return core.adaptAddress(j);
  },

  // 좌표의 건물 → 건축물대장 표제부 (브이월드 필지로 PNU를 얻고, 건축HUB 건축물대장 조회)
  register: async (p) => {
    if (!K.vworld || !K.dataGo) throw Object.assign(new Error('VWORLD_KEY·DATA_GO_KR_KEY 필요'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
    const parcel = await upstream(`https://api.vworld.kr/req/data?${qs({ service: 'data', request: 'GetFeature', data: 'LP_PA_CBND_BUBUN', geomFilter: `POINT(${lon} ${lat})`, geometry: 'false', attribute: 'true', crs: 'EPSG:4326', format: 'json', key: K.vworld })}`, { bucket: 'vworld', ttl: 86_400_000 });
    const { pnu, addr } = core.parcelInfo(parcel);
    if (!pnu) return { pnu: null, items: [], source: 'register' };
    const j = await upstream(`https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?${qs({ serviceKey: K.dataGo, ...core.pnuQuery(pnu), numOfRows: 30, pageNo: 1, _type: 'json' })}`, { bucket: 'datago', ttl: 86_400_000, limit: 9000 });
    return { pnu, address: addr, items: core.adaptRegister(dataGoItems(j)), source: 'register' };
  },

  // 관광정보 (한국관광공사 TourAPI 4.0 국문 KorService2 위치기반)
  tour: async (p) => {
    if (!K.dataGo) throw Object.assign(new Error('DATA_GO_KR_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180), radius = num(p.radius, 100, 20000) ?? 1000;
    const j = await upstream(`https://apis.data.go.kr/B551011/KorService2/locationBasedList2?${qs({ serviceKey: K.dataGo, MobileOS: 'ETC', MobileApp: 'Map3DStudio', _type: 'json', mapX: lon, mapY: lat, radius, arrange: 'E', numOfRows: 200, pageNo: 1, contentTypeId: p.type })}`, { bucket: 'datago', limit: 9000 });
    return core.adaptTour(dataGoItems(j));
  },

  // 관광 사진 (한국관광공사 TourAPI: 위치기반 관광지 → 장소마다 detailImage2 사진)
  tourphotos: async (p) => {
    if (!K.dataGo) throw Object.assign(new Error('DATA_GO_KR_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180), radius = Math.min(num(p.radius, 100, 5000) ?? 800, 5000);
    const base = { serviceKey: K.dataGo, MobileOS: 'ETC', MobileApp: 'Map3DStudio', _type: 'json' };
    const places = [];
    for (const type of [12, 14, 15]) { // 관광지 · 문화시설 · 축제/행사
      const j = await upstream(`https://apis.data.go.kr/B551011/KorService2/locationBasedList2?${qs({ ...base, mapX: lon, mapY: lat, radius, arrange: 'E', numOfRows: 30, pageNo: 1, contentTypeId: type })}`, { bucket: 'datago', limit: 9000, ttl: 86_400_000 }).catch(() => null);
      for (const it of j ? dataGoItems(j) : []) places.push(it);
    }
    const pick = core.tourPhotoPick(places);
    const out = [];
    for (let i = 0; i < pick.length; i += 6) {
      await Promise.all(pick.slice(i, i + 6).map(async (it) => {
        const j = await upstream(`https://apis.data.go.kr/B551011/KorService2/detailImage2?${qs({ ...base, contentId: it.contentid, imageYN: 'Y', numOfRows: 100, pageNo: 1 })}`, { bucket: 'datago', limit: 9000, ttl: 86_400_000 }).catch(() => null);
        const place = core.tourPhotoPlace(it, j ? dataGoItems(j) : []);
        if (place) out.push(place);
      }));
    }
    return core.tourPhotoSort(out);
  },

  // 상가정보 (소상공인시장진흥공단 상가(상권)정보 반경 조회)
  store: async (p) => {
    if (!K.dataGo) throw Object.assign(new Error('DATA_GO_KR_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180), radius = Math.min(num(p.radius, 50, 2000) ?? 500, 2000);
    const all = [];
    for (let page = 1; page <= 5; page++) {
      const j = await upstream(`https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius?${qs({ serviceKey: K.dataGo, radius, cx: lon, cy: lat, type: 'json', numOfRows: 1000, pageNo: page })}`, { bucket: 'datago', limit: 9000 });
      const items = dataGoItems(j);
      all.push(...items);
      if (items.length < 1000) break;
    }
    return core.adaptStore(all);
  },

  // 병원·약국 (건강보험심사평가원 병원정보서비스 / 약국정보서비스)
  medical: async (p) => {
    if (!K.dataGo) throw Object.assign(new Error('DATA_GO_KR_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180), radius = Math.min(num(p.radius, 50, 5000) ?? 700, 5000);
    const base = { serviceKey: K.dataGo, xPos: lon, yPos: lat, radius, numOfRows: 500, pageNo: 1, _type: 'json' };
    // 심평원 서버가 자주 혼잡(resultCode 99)하므로 한 번 더 시도
    const retry = async (fn) => { try { return await fn(); } catch (e) { if (!/혼잡/.test(e.message)) throw e; await new Promise((r) => setTimeout(r, 2000)); return fn(); } };
    const hospUrl = `https://apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList?${qs(base)}`;
    const h0 = await retry(async () => { const j = await upstream(hospUrl, { bucket: 'datago', limit: 9000, timeout: 45000, ttl: 3_600_000 }); dataGoItems(j); return j; });
    const [h, ph] = await Promise.all([
      h0,
      upstream(`https://apis.data.go.kr/B551182/pharmacyInfoService/getParmacyBasisList?${qs(base)}`, { bucket: 'datago', limit: 9000, timeout: 45000, ttl: 3_600_000 }).then((j) => { dataGoItems(j); return j; }).catch((e) => { console.warn('pharmacy', e.message); return null; }),
    ]);
    return core.adaptMedical(dataGoItems(h), ph ? dataGoItems(ph) : null);
  },

  // 서울 버스 정류소 (서울특별시 버스정보시스템: 좌표 주변 정류소)
  // 서울 지하철 실시간 도착 (swopenapi.seoul.go.kr)
  subway: async (p) => {
    const name = core.stationName(String(p.name || ''));
    if (!name) return [];
    if (!K.subway) throw Object.assign(new Error('SEOUL_SUBWAY_KEY 없음'), { status: 503 });
    const key = K.subway;
    const j = await upstream(`http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(key)}/json/realtimeStationArrival/0/30/${encodeURIComponent(name)}`, { bucket: 'subway', ttl: 20_000, timeout: 8000 });
    return core.adaptSubway(j);
  },

  bus: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180), radius = Math.min(num(p.radius, 50, 1500) ?? 700, 1500);
    const j = await upstream(`http://ws.bus.go.kr/api/rest/stationinfo/getStationByPos?${qs({ serviceKey: K.bus, tmX: lon, tmY: lat, radius, resultType: 'json' })}`, { bucket: 'bus', ttl: 3_600_000 });
    return core.adaptBus(j);
  },
  // 정류소 도착 정보 (ARS 번호)
  arrivals: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const ars = String(p.ars || '').replace(/\D/g, '').slice(0, 5);
    const j = await upstream(`http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?${qs({ serviceKey: K.bus, arsId: ars, resultType: 'json' })}`, { bucket: 'bus', ttl: 20_000 });
    return core.adaptArrivals(j);
  },
  // 버스 노선 운행 정보 + 노선 경로 (하루 캐시)
  busroute: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const id = String(p.id || '').replace(/\D/g, '').slice(0, 12);
    const [info, path] = await Promise.all([
      upstream(`http://ws.bus.go.kr/api/rest/busRouteInfo/getRouteInfo?${qs({ serviceKey: K.bus, busRouteId: id, resultType: 'json' })}`, { bucket: 'bus', ttl: 86_400_000 }),
      upstream(`http://ws.bus.go.kr/api/rest/busRouteInfo/getRoutePath?${qs({ serviceKey: K.bus, busRouteId: id, resultType: 'json' })}`, { bucket: 'bus', ttl: 86_400_000 }),
    ]);
    const r = core.adaptBusroute(id, info, path);
    if (!r) throw Object.assign(new Error('노선 정보 없음'), { status: 404 });
    return r;
  },
  // 노선의 실시간 버스 위치 (10초 캐시)
  buspos: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const id = String(p.id || '').replace(/\D/g, '').slice(0, 12);
    const j = await upstream(`http://ws.bus.go.kr/api/rest/buspos/getBusPosByRtid?${qs({ serviceKey: K.bus, busRouteId: id, resultType: 'json' })}`, { bucket: 'bus', ttl: 10_000 });
    return core.adaptBuspos(j);
  },

  // OpenStreetMap Overpass 프록시: 미러를 차례로, JSON이 아닌 답(200 + 오류 HTML)은 실패로 보고, 6시간 캐시
  overpass: async (p) => {
    const q = String(p.q || '');
    if (!q.startsWith('[out:json]') || q.length > 4000) throw Object.assign(new Error('잘못된 질의'), { status: 400 });
    const hit = overpassCache.get(q);
    if (hit && hit.until > Date.now()) return hit.body;
    const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
    let last;
    for (const ep of MIRRORS) {
      try {
        const r = await xfetch(ep, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'Map3DStudio/0.2 (self-hosted map viewer)', Accept: 'application/json' }, signal: AbortSignal.timeout(40000) });
        const body = core.overpassBody(new URL(ep).host, r.status, await r.text());
        if (overpassCache.size > 200) overpassCache.delete(overpassCache.keys().next().value);
        overpassCache.set(q, { body, until: Date.now() + 6 * 3600_000 });
        return body;
      } catch (e) { last = e; console.warn('[overpass]', e.message); }
    }
    throw Object.assign(new Error(`Overpass 서버 모두 실패 (${last?.message})`), { status: 502 });
  },

  // 자동차 길찾기 (네이버 클라우드 Directions 5)
  route: async (p) => {
    if (!K.naverId || !K.naverSecret) throw Object.assign(new Error('NAVER_CLIENT_ID/SECRET 없음'), { status: 503 });
    const s = String(p.start || ''), g = String(p.goal || '');
    if (!/^-?[\d.]+,-?[\d.]+$/.test(s) || !/^-?[\d.]+,-?[\d.]+$/.test(g)) throw Object.assign(new Error('좌표 형식'), { status: 400 });
    const j = await upstream(`https://maps.apigw.ntruss.com/map-direction/v1/driving?${qs({ start: s, goal: g, option: 'trafast' })}`, {
      headers: { 'X-NCP-APIGW-API-KEY-ID': K.naverId, 'X-NCP-APIGW-API-KEY': K.naverSecret }, bucket: 'naver', ttl: 300_000,
    });
    try { return core.adaptRoute(j); } catch (e) { e.status = 404; throw e; }
  },
};

// ── 의견·방문자 (서버 data/ 폴더에 저장) ──
const dataDir = process.env.MAP3D_DATA_DIR || join(root, 'data');
let vworldDownUntil = 0; // 브이월드 점검 감지 시각 + 5분
async function feedback(req, res) {
  let body = '';
  for await (const c of req) { body += c; if (body.length > 8000) break; }
  let j;
  try { j = JSON.parse(body); } catch { return send(res, 400, { error: 'bad json' }); }
  if (j.website) return send(res, 200, { ok: true }); // 로봇 함정
  const text = String(j.text || '').trim().slice(0, 500);
  if (!text) return send(res, 400, { error: 'empty' });
  await mkdir(dataDir, { recursive: true });
  await appendFile(join(dataDir, 'feedback.jsonl'), JSON.stringify({ at: new Date().toISOString(), text, lang: j.lang || '' }) + '\n');
  send(res, 200, { ok: true });
}
let visitors = null;
async function visit(req, res, count) {
  await mkdir(dataDir, { recursive: true });
  const f = join(dataDir, 'visitors.json');
  if (!visitors) visitors = existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) : { total: 0 };
  if (count) { visitors.total++; await writeFile(f, JSON.stringify(visitors)); }
  send(res, 200, { total: visitors.total });
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = decodeURIComponent(url.pathname);
  // 브이월드 WMTS 타일 프록시: /api/vwtile/{Base|Satellite|midnight|white|Hybrid}/{z}/{y}/{x}
  const vt = path.match(/^\/api\/vwtile\/(Base|Satellite|midnight|white|Hybrid)\/(\d{1,2})\/(\d+)\/(\d+)$/);
  // 네이버 Static Map 프록시(공식 NCP API, 키는 서버에만): /api/nvstatic?maptype=&level=&center=lon,lat&w=&h=&lang=
  if (path === '/api/nvstatic') {
    if (!K.naverId || !K.naverSecret) return send(res, 503, { error: 'NAVER_CLIENT_ID/SECRET 없음' });
    const q = url.searchParams;
    const maptype = q.get('maptype'), level = +q.get('level'), w = +q.get('w'), h = +q.get('h'), center = q.get('center') || '';
    if (!['basic', 'satellite', 'satellite_base', 'terrain'].includes(maptype) || !(level >= 1 && level <= 20) || !(w >= 16 && w <= 1024) || !(h >= 16 && h <= 1024) || !/^-?[\d.]+,-?[\d.]+$/.test(center))
      return send(res, 400, { error: '잘못된 요청' });
    const lang = ['ko', 'en', 'ja', 'zh'].includes(q.get('lang')) ? q.get('lang') : 'ko';
    try {
      const r = await xfetch(`https://maps.apigw.ntruss.com/map-static/v2/raster?${qs({ maptype, level, w, h, center, scale: 2, format: maptype.startsWith('satellite') ? 'jpg' : 'png', lang })}`, {
        headers: { 'X-NCP-APIGW-API-KEY-ID': K.naverId, 'X-NCP-APIGW-API-KEY': K.naverSecret }, signal: AbortSignal.timeout(15000),
      });
      const buf = Buffer.from(await r.arrayBuffer());
      const ct = r.headers.get('content-type') || '';
      if (!r.ok || !ct.startsWith('image/')) return send(res, 502, { error: `naver static ${r.status} ${buf.toString('utf8', 0, 160)}` });
      res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400' });
      return res.end(buf);
    } catch (e) { return send(res, 502, { error: e.message }); }
  }
  if (vt) {
    if (!K.vworld) return send(res, 503, { error: 'VWORLD_KEY 없음' });
    if (Date.now() < vworldDownUntil) return send(res, 503, { error: '브이월드 서비스 점검 중' });
    const ext = vt[1] === 'Satellite' ? 'jpeg' : 'png';
    try {
      const r = await xfetch(`https://api.vworld.kr/req/wmts/1.0.0/${K.vworld}/${vt[1]}/${vt[2]}/${vt[3]}/${vt[4]}.${ext}`, { headers: { Referer: K.referer }, signal: AbortSignal.timeout(15000), redirect: 'manual' });
      // 점검 중이면 브이월드가 모든 요청을 안내 페이지(serviceNotice)로 돌린다 → 5분 동안은 묻지 않고 바로 실패
      if (r.status >= 300 && r.status < 400) {
        if (/notice/i.test(r.headers.get('location') || '')) { vworldDownUntil = Date.now() + 5 * 60_000; console.warn('브이월드 점검 중(서비스 중단 안내로 이동) — 5분 동안 공개 지도로 대신'); }
        return send(res, 503, { error: '브이월드 서비스 점검 중' });
      }
      const buf = Buffer.from(await r.arrayBuffer());
      const ct = r.headers.get('content-type') || '';
      if (!r.ok || !ct.startsWith('image/')) return send(res, 502, { error: `vworld tile ${r.status} ${buf.toString('utf8', 0, 120)}` });
      res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'public, max-age=86400' });
      return res.end(buf);
    } catch (e) { return send(res, 502, { error: e.message }); }
  }
  if (path.startsWith('/api/')) {
    const name = path.slice(5);
    try {
      if (name === 'feedback' && req.method === 'POST') return await feedback(req, res);
      if (name === 'visitors') return await visit(req, res, req.method === 'POST');
      const fn = api[name];
      if (!fn) return send(res, 404, { error: 'unknown api' });
      return send(res, 200, await fn(Object.fromEntries(url.searchParams)));
    } catch (e) {
      console.warn(`[api/${name}]`, e.message);
      return send(res, e.status || 500, { error: e.message });
    }
  }
  const file = core.staticTarget(root, path);
  if (file === null) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}).listen(port, process.env.MAP3D_HOST || undefined, async () => { // 데스크톱 앱은 127.0.0.1(이 컴퓨터에서만)
  const s = await api.status();
  console.log(`Map3D Studio: http://localhost:${port}/`);
  console.log('공공데이터 키:', Object.entries(s).filter(([k]) => !['feedback', 'visitors', 'naverClientId', 'googleMapsKey'].includes(k)).map(([k, v]) => `${k}=${v ? '있음' : '없음(공개 데이터로 대체)'}`).join(', '));
});
