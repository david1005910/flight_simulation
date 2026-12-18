// Map3D Studio 서버: 정적 파일 + 공공데이터 API 프록시(키는 서버에만 둔다) + 의견·방문자.
//   node server.mjs → http://localhost:5173
// 키는 같은 폴더의 .env 파일에 적는다(.env.example 참고). 키가 없는 기능은 화면이 공개 데이터(OSM 등)로 대신한다.
import { createServer } from 'node:http';
import { readFile, appendFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT) || 5173;

// ── .env 읽기 ──
// 데스크톱 앱은 사용자 설정 폴더의 .env·data를 쓴다(MAP3D_ENV_FILE · MAP3D_DATA_DIR). 없으면 이 폴더.
const envFile = process.env.MAP3D_ENV_FILE || join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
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

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const send = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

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
  const r = await fetch(url, { headers: { Accept: 'application/json', Referer: K.referer, ...headers }, signal: AbortSignal.timeout(timeout) });
  const text = await r.text();
  if (!r.ok) { const e = new Error(`upstream HTTP ${r.status}: ${text.slice(0, 200)}`); e.status = 502; throw e; }
  let body;
  try { body = JSON.parse(text); } catch { const e = new Error(`upstream returned non-JSON: ${text.slice(0, 200)}`); e.status = 502; throw e; }
  const rc = body?.response?.header?.resultCode;
  if (rc == null || /^0+$/.test(String(rc))) cache.set(url, { body, until: Date.now() + ttl });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return body;
}
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
const dataGoItems = (j) => {
  const code = j?.response?.header?.resultCode;
  if (code != null && !/^0+$/.test(String(code))) {
    const msg = String(j.response.header.resultMsg || '');
    const e = new Error(/ResourceLimit|pool/i.test(msg) ? '공공데이터 서버가 혼잡합니다(잠시 뒤 다시)' : `공공데이터 오류 ${code}: ${msg.slice(0, 120)}`);
    e.status = 502; throw e;
  }
  const items = j?.response?.body?.items?.item ?? j?.body?.items ?? j?.items ?? [];
  return Array.isArray(items) ? items : [items];
};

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
      .then((j) => j?.response?.result?.items ?? []).catch((e) => { console.warn('vworld', type, e.message); return []; });
    const [place, district, road, parcel] = await Promise.all([
      vw('place'), vw('district', { category: 'L4' }), vw('address', { category: 'road' }), vw('address', { category: 'parcel' }),
    ]);
    const out = [];
    for (const it of place) out.push({ name: it.title, address: it.address?.road || it.address?.parcel || '', category: it.category || '', kind: 'place', lat: +it.point?.y, lon: +it.point?.x, source: 'vworld' });
    for (const it of district) out.push({ name: it.title, address: it.title, category: '행정구역', kind: 'district', lat: +it.point?.y, lon: +it.point?.x, source: 'vworld' });
    for (const it of [...road, ...parcel]) {
      const a = it.address?.road || it.address?.parcel || '';
      out.push({ name: [a, it.address?.bldnm].filter(Boolean).join(' '), address: a, category: '주소', kind: 'address', lat: +it.point?.y, lon: +it.point?.x, source: 'vworld' });
    }
    return out.filter((x) => Number.isFinite(x.lat) && x.name);
  },

  // 통합 검색: 브이월드 + OSM(Nominatim)을 함께 받아 점수로 줄 세운다.
  // 점수 = 이름 닮음 + 유명도(OSM importance) + 분류(역·명소↑, 정류장·가게↓) + 주소 꼴 일치 + 지금 보는 곳과의 거리
  geocode: async (p) => {
    const q0 = String(p.q || '').trim().slice(0, 100);
    if (!q0) return [];
    const near = { lat: num(p.lat, -90, 90), lon: num(p.lon, -180, 180) };
    const UA = { 'User-Agent': 'Map3DStudio/0.2 (self-hosted map viewer)', 'Accept-Language': 'ko,en' };
    const nominatim = (q) => nominatimGate(() => upstream(`https://nominatim.openstreetmap.org/search?${qs({ format: 'jsonv2', limit: 10, 'accept-language': 'ko', q })}`, { headers: UA, bucket: 'nominatim', limit: 3000, ttl: 3_600_000, timeout: 7000 })
      .then((j) => j.map((x) => ({ name: x.name || x.display_name.split(',')[0], address: x.display_name.split(', ').slice(0, 5).join(', '), category: `${x.category}/${x.type}`, kind: x.category === 'boundary' || x.category === 'place' ? 'district' : 'place', importance: +x.importance || 0, lat: +x.lat, lon: +x.lon, source: 'osm' })))
      ).catch((e) => { console.warn('nominatim', e.message); if (/HTTP (403|429|629)/.test(e.message)) nominatimPausedUntil = Date.now() + 15 * 60_000; return []; });
    // Photon(OSM 기반): 지금 보는 곳 기준 위치 가중. 결과 순서가 곧 유명도 순서라 순위로 유명도를 매긴다
    const photon = (q, extra = {}) => Date.now() < photonPausedUntil ? Promise.resolve([]) : upstream(`https://photon.komoot.io/api/?${qs({ q, limit: 10, lat: near.lat ?? undefined, lon: near.lon ?? undefined, ...extra })}`, { headers: UA, bucket: 'photon', limit: 5000, ttl: 3_600_000, timeout: 5000 })
      .then((j) => (j.features ?? []).map((x, i, all) => { const pr = x.properties; return { name: pr.name || [pr.street, pr.housenumber].filter(Boolean).join(' '), address: [pr.city || pr.state, pr.district, pr.street, pr.housenumber].filter(Boolean).join(' '), category: `${pr.osm_key}/${pr.osm_value}`, kind: pr.osm_key === 'place' || pr.osm_key === 'boundary' ? 'district' : 'place', importance: 0.5 * (1 - i / Math.max(all.length, 1)), lat: x.geometry.coordinates[1], lon: x.geometry.coordinates[0], source: 'photon' }; }))
      .catch((e) => { console.warn('photon', e.message); photonPausedUntil = Date.now() + 60_000; return []; });

    const wiki = (q, lang) => upstream(`https://${lang}.wikipedia.org/w/api.php?${qs({ action: 'query', format: 'json', generator: 'search', gsrsearch: q, gsrlimit: 5, prop: 'coordinates', colimit: 5, redirects: 1 })}`, { headers: UA, bucket: 'wiki', limit: 20000, ttl: 86_400_000, timeout: 5000 })
      .then((j) => Object.values(j?.query?.pages ?? {}).filter((p) => p.coordinates?.[0]).sort((a, b) => a.index - b.index)
        .map((p, i) => ({ name: p.title, address: `위키백과(${lang})`, category: 'wikipedia', kind: 'place', wikiRank: i, importance: Math.max(0.15, 0.75 - i * 0.2), lat: p.coordinates[0].lat, lon: p.coordinates[0].lon, source: 'wiki' })))
      .catch((e) => { console.warn('wiki', e.message); return []; });
    // 흔한 별칭 → 공식 이름 (둘 다 찾는다)
    const ALIAS = [
      [/^서울\s*시청$/, '서울특별시청'], [/^(부산|대구|인천|광주|대전|울산)\s*시청$/, '$1광역시청'],
      [/^(남산\s*타워|n\s*서울\s*타워|엔\s*타워|n\s*타워)$/i, '남산서울타워'], [/^롯데\s*타워$/, '롯데월드타워'],
      [/^(63\s*빌딩|육삼\s*빌딩)$/, '63빌딩'], [/^(동대문\s*ddp|ddp)$/i, '동대문디자인플라자'], [/^(코엑스몰)$/, '코엑스'],
    ];
    const variants = (q) => { const out = [q]; const last = q.split(/\s+/).pop(); for (const [re, to] of ALIAS) { if (re.test(q)) out.push(q.replace(re, to)); else if (last !== q && re.test(last)) out.push(last.replace(re, to)); } return [...new Set(out)]; };
    const isStation = /(역|station)$/i.test(q0.trim());
    const isAddr = /\d+\s*(-\s*\d+)?\s*$/.test(q0) && /(로|길|동|리|가)\s*\d/.test(q0.replace(/\s+/g, ''));
    const norm = (t) => String(t || '').replace(/[\s()·,.\-_]/g, '').toLowerCase();
    const bg = (t) => { const c = norm(t); const a = []; for (let i = 0; i < c.length - 1; i++) a.push(c.slice(i, i + 2)); return a; };
    const dice = (a, b) => { const qa = bg(a), nb = bg(b); if (!qa.length || !nb.length) return 0; const pool = [...nb]; let hit = 0; for (const x of qa) { const k = pool.indexOf(x); if (k >= 0) { hit++; pool.splice(k, 1); } } return (2 * hit) / (qa.length + nb.length); };
    const km = (a, b) => { const r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lon - a.lon) * r; const h = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
    const GOOD = /(지하철|철도|역$|관광|명소|문화재|고궁|궁|박물관|미술관|공원|공항|항만|터미널$|대학교|시청|구청|군청|도청|랜드마크|타워|전망|해수욕장|산$|tourism|historic|railway\/station|aeroway|leisure\/park|man_made\/tower|boundary|place\/(city|town|suburb|quarter|neighbourhood|village))/;
    const BAD = /(업\s*>|업$|한식|중식|일식|양식|분식|치킨|면형구조시설|선형구조시설|계단|어린이집|정류장|버스|음식|카페|식당|주점|aerialway|information\/|guidepost|bicycle_rental|parking|footway|entrance|진출입시설|소매업|판매업|도매업|서비스업|제조업|임대업|중개업|쇼핑\/편의|편의점|상점|미용|학원|부동산|주차|화장실|ATM|amenity\/(restaurant|cafe|fast_food|bar|atm|parking)|shop\/|highway\/bus_stop)/;

    let QV = [q0];
    const score = (x) => {
      const nn = norm(x.name);
      let sc = -Infinity;
      for (const qv of QV) {
        const nq = norm(qv);
        let t = dice(qv, x.name) * 1.4;
        if (nn === nq) t += 0.7; else if (nn.startsWith(nq) || nq.endsWith(nn)) t += 0.25;
        sc = Math.max(sc, t);
      }
      if (x.wikiRank === 0) sc = Math.max(sc, 1.2);
      if (x.cluster) sc += Math.min(x.cluster, 8) * 0.07; // 같은 이름 들어간 장소가 주변에 많으면 유명한 곳
      const bad = BAD.test(x.category);
      if (x.importance) sc += Math.min(x.importance, 0.8) * 1.5;
      if (GOOD.test(x.category) || (!bad && GOOD.test(x.name))) sc += 0.35;
      if (bad) sc -= 0.65;
      if (/주거용공동주택|아파트|오피스텔/.test(x.category)) sc -= 0.35;
      if (x.kind === 'district') { const last = norm(q0.split(/\s+/).pop()); const dl = norm(String(x.name).split(/\s+/).pop()); if (last && dl.startsWith(last) && dl.length - last.length <= 1) sc += 0.5; }
      if (isStation && /railway\/(station|halt)|철도\/지하철|지하철역|철도역/.test(x.category)) sc += 0.5;
      // 지금 보는 곳에서 아주 먼 이름 같은 무명 장소는 뒤로 (유명한 곳은 예외)
      if (Number.isFinite(near.lat) && km(near, x) > 1500 && (x.importance || 0) < 0.3) sc -= 0.6;
      if (x.kind === 'district') sc += q0.split(/\s+/).length >= 2 ? 0.45 : 0.15;
      if (x.kind === 'address') sc += isAddr ? 0.9 : -0.4;
      if (Number.isFinite(near.lat)) sc += 0.35 * Math.exp(-km(near, x) / 60); // 지금 보는 곳 근처를 조금 우선
      return sc;
    };

    const words = q0.split(/\s+/);
    const tries = [q0];
    for (let n = words.length - 1; n >= 1; n--) tries.push(words.slice(0, n).join(' '));
    for (const q of tries) {
      QV = variants(q);
      const jobs = [];
      if (K.vworld) for (const qv of QV) jobs.push(api.search({ q: qv }).catch(() => []));
      jobs.push(photon(QV[QV.length - 1]));
      jobs.push(nominatim(QV[QV.length - 1]));
      jobs.push(wiki(QV[QV.length - 1], 'ko'));
      if (/[a-z]{3}/i.test(q)) jobs.push(wiki(q, 'en'));
      if (isStation) jobs.push(photon(q.replace(/\s*station$/i, ' station'), { osm_tag: 'railway' }));
      const all = (await Promise.all(jobs)).flat();
      const core = norm(QV[QV.length - 1].split(/\s+/).pop());
      for (const x of all) if (x.source === 'vworld' && x.kind === 'place') x.cluster = all.filter((y) => y !== x && y.source === 'vworld' && norm(y.name).includes(core) && km(x, y) < 1).length;
      if (!all.length) continue;
      // 같은 이름이 300 m 안에 겹치면 점수 높은 것 하나만
      const ranked = all.map((x) => ({ ...x, score: score(x) })).sort((a, b) => b.score - a.score);
      const kept = [];
      for (const x of ranked) {
        const w = kept.find((k) => (k.source === 'wiki' || x.source === 'wiki') && km(k, x) < 0.5);
        if (w) { if (w.source === 'wiki' && x.source !== 'wiki' && x.address && /위키백과/.test(w.address)) w.address = x.address; continue; }
        if (!kept.some((k) => (norm(k.name) === norm(x.name) || norm(k.address) === norm(x.address) && x.address) && km(k, x) < 0.3)) kept.push(x);
      }
      if (p.debug) return kept.slice(0, 8).map((x) => ({ n: x.name, c: x.category, s: +x.score.toFixed(2), i: x.importance, src: x.source, ll: `${(+x.lat).toFixed(3)},${(+x.lon).toFixed(3)}` }));
      return kept.slice(0, 10).map(({ score: _s, importance: _i, kind: _k, ...x }) => x);
    }
    return [];
  },

  // 좌표 → 주소: 브이월드 → Nominatim 역지오코딩
  reverse: async (p) => {
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
    if (lat === null || lon === null) throw Object.assign(new Error('좌표'), { status: 400 });
    if (K.vworld) { try { return await api.address({ lat, lon }); } catch (e) { console.warn('vworld address', e.message); } }
    const j = await upstream(`https://nominatim.openstreetmap.org/reverse?${qs({ format: 'jsonv2', lat: lat.toFixed(6), lon: lon.toFixed(6), zoom: 18, 'accept-language': 'ko' })}`, { headers: { 'User-Agent': 'Map3DStudio/0.2 (self-hosted map viewer)' }, bucket: 'nominatim', limit: 3000, ttl: 86_400_000 });
    const a = j.address || {};
    const road = [a.province || a.state, a.city, a.borough || a.city_district, a.road, a.house_number].filter(Boolean).join(' ');
    return { road: a.road ? road : '', parcel: [a.city || a.province, a.borough, a.quarter || a.suburb, a.neighbourhood].filter(Boolean).join(' '), name: j.name || '', source: 'osm' };
  },

  // 좌표 → 주소 (브이월드 주소 API)
  address: async (p) => {
    if (!K.vworld) throw Object.assign(new Error('VWORLD_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
    const j = await upstream(`https://api.vworld.kr/req/address?${qs({ service: 'address', request: 'getAddress', version: '2.0', crs: 'epsg:4326', point: `${lon},${lat}`, type: 'both', format: 'json', key: K.vworld })}`, { bucket: 'vworld' });
    const res = j?.response?.result ?? [];
    return { road: res.find((r) => r.type === 'road')?.text || '', parcel: res.find((r) => r.type === 'parcel')?.text || '', source: 'vworld' };
  },

  // 좌표의 건물 → 건축물대장 표제부 (브이월드 필지로 PNU를 얻고, 건축HUB 건축물대장 조회)
  register: async (p) => {
    if (!K.vworld || !K.dataGo) throw Object.assign(new Error('VWORLD_KEY·DATA_GO_KR_KEY 필요'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180);
    const parcel = await upstream(`https://api.vworld.kr/req/data?${qs({ service: 'data', request: 'GetFeature', data: 'LP_PA_CBND_BUBUN', geomFilter: `POINT(${lon} ${lat})`, geometry: 'false', attribute: 'true', crs: 'EPSG:4326', format: 'json', key: K.vworld })}`, { bucket: 'vworld', ttl: 86_400_000 });
    const props = parcel?.response?.result?.featureCollection?.features?.[0]?.properties;
    const pnu = props?.pnu;
    if (!pnu) return { pnu: null, items: [], source: 'register' };
    // PNU: 시군구(5) 법정동(5) 대지구분(1: 1=대지,2=산) 본번(4) 부번(4)
    const j = await upstream(`https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?${qs({ serviceKey: K.dataGo, sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10), platGbCd: pnu[10] === '2' ? '1' : '0', bun: pnu.slice(11, 15), ji: pnu.slice(15, 19), numOfRows: 30, pageNo: 1, _type: 'json' })}`, { bucket: 'datago', ttl: 86_400_000, limit: 9000 });
    const items = dataGoItems(j).map((it) => ({
      name: String(it.bldNm || '').trim(), dong: String(it.dongNm || '').trim(), use: it.mainPurpsCdNm || '', useEtc: it.etcPurps || '',
      floors: Number(it.grndFlrCnt) || null, basement: Number(it.ugrndFlrCnt) || null, height: Number(it.heit) || null,
      area: Number(it.totArea) || null, approved: it.useAprDay || '', structure: it.strctCdNm || '', address: it.newPlatPlc || it.platPlc || '',
    }));
    return { pnu, address: props.addr || '', items, source: 'register' };
  },

  // 관광정보 (한국관광공사 TourAPI 4.0 국문 KorService2 위치기반)
  tour: async (p) => {
    if (!K.dataGo) throw Object.assign(new Error('DATA_GO_KR_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180), radius = num(p.radius, 100, 20000) ?? 1000;
    const j = await upstream(`https://apis.data.go.kr/B551011/KorService2/locationBasedList2?${qs({ serviceKey: K.dataGo, MobileOS: 'ETC', MobileApp: 'Map3DStudio', _type: 'json', mapX: lon, mapY: lat, radius, arrange: 'E', numOfRows: 200, pageNo: 1, contentTypeId: p.type })}`, { bucket: 'datago', limit: 9000 });
    const CAT = { 12: 'attraction', 14: 'culture', 15: 'festival', 25: 'course', 28: 'leisure', 32: 'lodging', 38: 'shopping', 39: 'food' };
    return dataGoItems(j).map((it) => ({
      id: `kto:${it.contentid}`, name: it.title, cat: CAT[it.contenttypeid] || 'attraction', lat: +it.mapy, lon: +it.mapx,
      address: [it.addr1, it.addr2].filter(Boolean).join(' '), tel: it.tel || '', image: it.firstimage || it.firstimage2 || '', source: 'kto',
    })).filter((x) => Number.isFinite(x.lat));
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
    places.sort((x, y) => +x.dist - +y.dist);
    const pick = places.slice(0, 24);
    const out = [];
    for (let i = 0; i < pick.length; i += 6) {
      await Promise.all(pick.slice(i, i + 6).map(async (it) => {
        const j = await upstream(`https://apis.data.go.kr/B551011/KorService2/detailImage2?${qs({ ...base, contentId: it.contentid, imageYN: 'Y', numOfRows: 100, pageNo: 1 })}`, { bucket: 'datago', limit: 9000, ttl: 86_400_000 }).catch(() => null);
        const imgs = (j ? dataGoItems(j) : []).map((x) => ({ url: x.originimgurl, thumb: x.smallimageurl || x.originimgurl }));
        const first = it.firstimage ? [{ url: it.firstimage, thumb: it.firstimage2 || it.firstimage }] : [];
        const seen = new Set(), photos = [];
        for (const ph of [...first, ...imgs]) { if (!ph.url || seen.has(ph.url)) continue; seen.add(ph.url); photos.push({ url: ph.url.replace(/^http:/, 'https:'), thumb: ph.thumb.replace(/^http:/, 'https:') }); }
        if (photos.length) out.push({ id: it.contentid, name: it.title, lat: +it.mapy, lon: +it.mapx, dist: Math.round(+it.dist), address: [it.addr1, it.addr2].filter(Boolean).join(' '), photos });
      }));
    }
    return out.sort((x, y) => y.photos.length - x.photos.length || x.dist - y.dist);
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
    return all.map((it) => ({
      id: `sbiz:${it.bizesId}`, name: [it.bizesNm, it.brchNm].filter(Boolean).join(' '), large: it.indsLclsNm, middle: it.indsMclsNm, small: it.indsSclsNm,
      lat: +it.lat, lon: +it.lon, address: it.rdnmAdr || it.lnoAdr || '', floor: it.flrNo || '', source: 'sbiz',
    })).filter((x) => Number.isFinite(x.lat));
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
    const kind = (cl) => (/치과/.test(cl) ? 'dentist' : /한방|한의/.test(cl) ? 'oriental' : /병원|종합|요양/.test(cl) && !/의원/.test(cl) ? 'hospital' : 'clinic');
    const list = dataGoItems(h).map((it) => ({
      id: `hira:${it.ykiho}`, name: it.yadmNm, kind: kind(it.clCdNm || ''), kindName: it.clCdNm || '', lat: +it.YPos, lon: +it.XPos,
      address: it.addr || '', tel: it.telno || '', url: it.hospUrl || '', doctors: Number(it.drTotCnt) || null, source: 'hira',
    }));
    if (ph) list.push(...dataGoItems(ph).map((it) => ({ id: `hira:${it.ykiho}`, name: it.yadmNm, kind: 'pharmacy', kindName: '약국', lat: +it.YPos, lon: +it.XPos, address: it.addr || '', tel: it.telno || '', source: 'hira' })));
    return list.filter((x) => Number.isFinite(x.lat));
  },

  // 서울 버스 정류소 (서울특별시 버스정보시스템: 좌표 주변 정류소)
  // 서울 지하철 실시간 도착 (swopenapi.seoul.go.kr)
  subway: async (p) => {
    const name = String(p.name || '').replace(/\(.*?\)/g, '').replace(/역$/, '').trim().slice(0, 30);
    if (!name) return [];
    if (!K.subway) throw Object.assign(new Error('SEOUL_SUBWAY_KEY 없음'), { status: 503 });
    const key = K.subway;
    const j = await upstream(`http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(key)}/json/realtimeStationArrival/0/30/${encodeURIComponent(name)}`, { bucket: 'subway', ttl: 20_000, timeout: 8000 });
    const code = j?.errorMessage?.code || j?.code;
    if (code && code !== 'INFO-000') { if (code === 'INFO-200') return []; throw new Error(j?.errorMessage?.message || j?.message || code); }
    const LINE = { 1001: '1호선', 1002: '2호선', 1003: '3호선', 1004: '4호선', 1005: '5호선', 1006: '6호선', 1007: '7호선', 1008: '8호선', 1009: '9호선', 1061: '중앙선', 1063: '경의중앙선', 1065: '공항철도', 1067: '경춘선', 1075: '수인분당선', 1077: '신분당선', 1081: '경강선', 1092: '우이신설선', 1093: '서해선', 1032: 'GTX-A' };
    return (j?.realtimeArrivalList ?? []).map((a) => ({ line: LINE[a.subwayId] || a.subwayId, dir: a.trainLineNm || '', updn: a.updnLine || '', msg: a.arvlMsg2 || '', at: a.arvlMsg3 || '', express: a.btrainSttus || '', last: a.lstcarAt === '1', sec: +a.barvlDt || 0 }));
  },

  bus: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const lat = num(p.lat, -90, 90), lon = num(p.lon, -180, 180), radius = Math.min(num(p.radius, 50, 1500) ?? 700, 1500);
    const j = await upstream(`http://ws.bus.go.kr/api/rest/stationinfo/getStationByPos?${qs({ serviceKey: K.bus, tmX: lon, tmY: lat, radius, resultType: 'json' })}`, { bucket: 'bus', ttl: 3_600_000 });
    return (j?.msgBody?.itemList ?? []).map((it) => ({ id: `ars:${it.arsId}`, ars: it.arsId, name: it.stationNm, lat: +it.gpsY, lon: +it.gpsX, source: 'seoulbus' }));
  },
  // 정류소 도착 정보 (ARS 번호)
  arrivals: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const ars = String(p.ars || '').replace(/\D/g, '').slice(0, 5);
    const j = await upstream(`http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?${qs({ serviceKey: K.bus, arsId: ars, resultType: 'json' })}`, { bucket: 'bus', ttl: 20_000 });
    const tm = (x) => { const v = String(x || '').trim(); return /^\d{4}/.test(v) ? `${v.slice(0, 2)}:${v.slice(2, 4)}` : /^\d{12,14}$/.test(v) ? `${v.slice(8, 10)}:${v.slice(10, 12)}` : ''; };
    return (j?.msgBody?.itemList ?? []).map((it) => ({
      route: it.rtNm, routeId: it.busRouteId, type: +it.routeType || 0, dir: it.adirection || '', next: it.nxtStn || '',
      msg1: it.arrmsg1, msg2: it.arrmsg2, sec1: +it.arrmsgSec1 || null, sec2: +it.arrmsgSec2 || null,
      low1: it.busType1 === '1', low2: it.busType2 === '1', cong1: +it.congestion1 || 0, cong2: +it.congestion2 || 0,
      last1: it.isLast1 === '1', plate1: it.plainNo1 || '', first: tm(it.firstTm), lastTm: tm(it.lastTm), term: +it.term || null, stId: it.stId,
    }));
  },
  // 버스 노선 운행 정보 + 노선 경로 (하루 캐시)
  busroute: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const id = String(p.id || '').replace(/\D/g, '').slice(0, 12);
    const [info, path] = await Promise.all([
      upstream(`http://ws.bus.go.kr/api/rest/busRouteInfo/getRouteInfo?${qs({ serviceKey: K.bus, busRouteId: id, resultType: 'json' })}`, { bucket: 'bus', ttl: 86_400_000 }),
      upstream(`http://ws.bus.go.kr/api/rest/busRouteInfo/getRoutePath?${qs({ serviceKey: K.bus, busRouteId: id, resultType: 'json' })}`, { bucket: 'bus', ttl: 86_400_000 }),
    ]);
    const it = info?.msgBody?.itemList?.[0];
    if (!it) throw Object.assign(new Error('노선 정보 없음'), { status: 404 });
    const tm = (x) => { const v = String(x || '').trim(); return /^\d{12,14}$/.test(v) ? `${v.slice(8, 10)}:${v.slice(10, 12)}` : ''; };
    return {
      id, name: it.busRouteNm, type: +it.routeType || 0, from: it.stStationNm, to: it.edStationNm, term: +it.term || null,
      first: tm(it.firstBusTm), last: tm(it.lastBusTm), length: +it.length || null, corp: it.corpNm || '',
      path: (path?.msgBody?.itemList ?? []).map((q) => [+q.gpsX, +q.gpsY]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)),
    };
  },
  // 노선의 실시간 버스 위치 (10초 캐시)
  buspos: async (p) => {
    if (!K.bus) throw Object.assign(new Error('SEOUL_BUS_KEY 없음'), { status: 503 });
    const id = String(p.id || '').replace(/\D/g, '').slice(0, 12);
    const j = await upstream(`http://ws.bus.go.kr/api/rest/buspos/getBusPosByRtid?${qs({ serviceKey: K.bus, busRouteId: id, resultType: 'json' })}`, { bucket: 'bus', ttl: 10_000 });
    return (j?.msgBody?.itemList ?? []).map((b) => ({ id: b.vehId, plate: b.plainNo, lat: +b.gpsY, lon: +b.gpsX, low: b.busType === '1', cong: +b.congetion || 0, full: b.isFullFlag === '1', last: b.islastyn === '1', stopped: b.stopFlag === '1' })).filter((b) => Number.isFinite(b.lat));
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
        const r = await fetch(ep, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': 'Map3DStudio/0.2 (self-hosted map viewer)', Accept: 'application/json' }, signal: AbortSignal.timeout(40000) });
        const text = await r.text();
        if (!r.ok || !text.trimStart().startsWith('{')) throw new Error(`${new URL(ep).host} ${r.status}`);
        const body = JSON.parse(text);
        if (body.remark && /error|timed out/i.test(body.remark) && !body.elements?.length) throw new Error(`${new URL(ep).host} ${body.remark.slice(0, 80)}`);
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
    const r = j?.route?.trafast?.[0];
    if (!r) throw Object.assign(new Error(j?.message || '경로 없음'), { status: 404 });
    return { coords: r.path, distance: r.summary.distance, duration: r.summary.duration / 1000, toll: r.summary.tollFare, source: 'naver' };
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
      const r = await fetch(`https://maps.apigw.ntruss.com/map-static/v2/raster?${qs({ maptype, level, w, h, center, scale: 2, format: maptype.startsWith('satellite') ? 'jpg' : 'png', lang })}`, {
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
      const r = await fetch(`https://api.vworld.kr/req/wmts/1.0.0/${K.vworld}/${vt[1]}/${vt[2]}/${vt[3]}/${vt[4]}.${ext}`, { headers: { Referer: K.referer }, signal: AbortSignal.timeout(15000), redirect: 'manual' });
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
  const file = normalize(join(root, path.endsWith('/') ? path + 'index.html' : path));
  const base = root.endsWith(sep) ? root : root + sep;
  if (!file.startsWith(base) || /[\\/](\.[^\\/]*|data[\\/])/.test(file.slice(base.length - 1))) { res.writeHead(403).end(); return; }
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
