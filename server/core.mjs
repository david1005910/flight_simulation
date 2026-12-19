// Map3D Studio 서버의 순수 로직(입출력 없음): .env 해석, 바깥 응답 → 화면 모양 변환, 검색 점수, 정적 경로 판정.
import { join, normalize, sep } from 'node:path';

// server.mjs가 쓰고, Rust 이전(rust/DECISIONS.md ADR-013)에서 함수 단위로 기록·비교한다.

/**
 * .env 본문 → { 이름: 값 } (주석·잘못된 줄은 건너뛰고, 양끝 따옴표 하나씩 벗긴다)
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && !(m[1] in out)) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * 시험용: 바깥 주소 → <base>/<host><path>/~<query> (base가 비면 그대로)
 * @param {string} base
 * @param {string} url
 * @returns {string}
 */
export function upstreamUrl(base, url) {
  if (!base) return url;
  const x = new URL(url);
  return `${base.replace(/\/$/, '')}/${x.host}${x.pathname}${x.search ? '/~' + x.search.slice(1) : ''}`;
}

/**
 * 비어 있지 않은 값만 쿼리 문자열로 (URLSearchParams 인코딩)
 * @param {Record<string, any>} o
 * @returns {string}
 */
export function qs(o) {
  return new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
}

/**
 * 범위 안의 숫자면 그 숫자, 아니면 null
 * @param {string | null} v
 * @param {number} lo
 * @param {number} hi
 * @returns {number | null}
 */
export function num(v, lo, hi) {
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
}

/**
 * 공공데이터 응답의 items. 오류 코드면 던진다(서버가 502로 답한다)
 * @param {any} j
 * @returns {Array<any>}
 */
export function dataGoItems(j) {
  const code = j?.response?.header?.resultCode;
  if (code != null && !/^0+$/.test(String(code))) {
    const msg = String(j.response.header.resultMsg || '');
    throw new Error(/ResourceLimit|pool/i.test(msg) ? '공공데이터 서버가 혼잡합니다(잠시 뒤 다시)' : `공공데이터 오류 ${code}: ${msg.slice(0, 120)}`);
  }
  const items = j?.response?.body?.items?.item ?? j?.body?.items ?? j?.items ?? [];
  return Array.isArray(items) ? items : [items];
}

/**
 * 캐시해도 되는 답인가(공공데이터 resultCode가 없거나 0)
 * @param {any} body
 * @returns {boolean}
 */
export function cacheable(body) {
  const rc = body?.response?.header?.resultCode;
  return rc == null || /^0+$/.test(String(rc));
}

/**
 * 요청 경로(디코딩된 것) → 보낼 파일의 절대 경로, 막을 곳(폴더 밖·점으로 시작·data/)이면 null
 * @param {string} root 앱 폴더(끝의 구분자는 있어도 없어도 된다)
 * @param {string} path
 * @returns {string | null}
 */
export function staticTarget(root, path) {
  const file = normalize(join(root, path.endsWith('/') ? path + 'index.html' : path));
  const base = root.endsWith(sep) ? root : root + sep;
  if (!file.startsWith(base) || /[\\/](\.[^\\/]*|data[\\/])/.test(file.slice(base.length - 1))) return null;
  return file;
}

/**
 * 브이월드 검색 4종 → 결과 목록
 * @param {Array<any>} place
 * @param {Array<any>} district
 * @param {Array<any>} road
 * @param {Array<any>} parcel
 * @returns {Array<any>}
 */
export function adaptSearch(place, district, road, parcel) {
  const out = [];
  for (const it of place) out.push({ name: it.title, address: it.address?.road || it.address?.parcel || '', category: it.category || '', kind: 'place', lat: +it.point?.y, lon: +it.point?.x, source: 'vworld' });
  for (const it of district) out.push({ name: it.title, address: it.title, category: '행정구역', kind: 'district', lat: +it.point?.y, lon: +it.point?.x, source: 'vworld' });
  for (const it of [...road, ...parcel]) {
    const a = it.address?.road || it.address?.parcel || '';
    out.push({ name: [a, it.address?.bldnm].filter(Boolean).join(' '), address: a, category: '주소', kind: 'address', lat: +it.point?.y, lon: +it.point?.x, source: 'vworld' });
  }
  return out.filter((x) => Number.isFinite(x.lat) && x.name);
}

/**
 * 브이월드 검색 응답 → items
 * @param {any} j
 * @returns {Array<any>}
 */
export function vworldItems(j) { return j?.response?.result?.items ?? []; }

/**
 * Nominatim 검색 응답 → 후보
 * @param {any} j
 * @returns {Array<any>}
 */
export function adaptNominatim(j) {
  return j.map((x) => ({ name: x.name || x.display_name.split(',')[0], address: x.display_name.split(', ').slice(0, 5).join(', '), category: `${x.category}/${x.type}`, kind: x.category === 'boundary' || x.category === 'place' ? 'district' : 'place', importance: +x.importance || 0, lat: +x.lat, lon: +x.lon, source: 'osm' }));
}

/**
 * Photon 응답 → 후보 (순위로 유명도)
 * @param {any} j
 * @returns {Array<any>}
 */
export function adaptPhoton(j) {
  return (j.features ?? []).map((x, i, all) => { const pr = x.properties; return { name: pr.name || [pr.street, pr.housenumber].filter(Boolean).join(' '), address: [pr.city || pr.state, pr.district, pr.street, pr.housenumber].filter(Boolean).join(' '), category: `${pr.osm_key}/${pr.osm_value}`, kind: pr.osm_key === 'place' || pr.osm_key === 'boundary' ? 'district' : 'place', importance: 0.5 * (1 - i / Math.max(all.length, 1)), lat: x.geometry.coordinates[1], lon: x.geometry.coordinates[0], source: 'photon' }; });
}

/**
 * 위키백과 검색 응답 → 좌표 있는 문서 후보
 * @param {any} j
 * @param {string} lang
 * @returns {Array<any>}
 */
export function adaptWiki(j, lang) {
  return Object.values(j?.query?.pages ?? {}).filter((p) => p.coordinates?.[0]).sort((a, b) => a.index - b.index)
    .map((p, i) => ({ name: p.title, address: `위키백과(${lang})`, category: 'wikipedia', kind: 'place', wikiRank: i, importance: Math.max(0.15, 0.75 - i * 0.2), lat: p.coordinates[0].lat, lon: p.coordinates[0].lon, source: 'wiki' }));
}

// 흔한 별칭 → 공식 이름 (둘 다 찾는다)
const ALIAS = [
  [/^서울\s*시청$/, '서울특별시청'], [/^(부산|대구|인천|광주|대전|울산)\s*시청$/, '$1광역시청'],
  [/^(남산\s*타워|n\s*서울\s*타워|엔\s*타워|n\s*타워)$/i, '남산서울타워'], [/^롯데\s*타워$/, '롯데월드타워'],
  [/^(63\s*빌딩|육삼\s*빌딩)$/, '63빌딩'], [/^(동대문\s*ddp|ddp)$/i, '동대문디자인플라자'], [/^(코엑스몰)$/, '코엑스'],
];

/**
 * 검색어 → 찾을 이름들(별칭이면 공식 이름도)
 * @param {string} q
 * @returns {string[]}
 */
export function variants(q) {
  const out = [q]; const last = q.split(/\s+/).pop();
  for (const [re, to] of ALIAS) { if (re.test(q)) out.push(q.replace(re, to)); else if (last !== q && re.test(last)) out.push(last.replace(re, to)); }
  return [...new Set(out)];
}

/**
 * 검색어 → 차례로 시도할 검색어(끝 단어부터 하나씩 뺀다)
 * @param {string} q0
 * @returns {string[]}
 */
export function geocodeTries(q0) {
  const words = q0.split(/\s+/);
  const tries = [q0];
  for (let n = words.length - 1; n >= 1; n--) tries.push(words.slice(0, n).join(' '));
  return tries;
}

const norm = (t) => String(t || '').replace(/[\s()·,.\-_]/g, '').toLowerCase();
const bg = (t) => { const c = norm(t); const a = []; for (let i = 0; i < c.length - 1; i++) a.push(c.slice(i, i + 2)); return a; };
const dice = (a, b) => { const qa = bg(a), nb = bg(b); if (!qa.length || !nb.length) return 0; const pool = [...nb]; let hit = 0; for (const x of qa) { const k = pool.indexOf(x); if (k >= 0) { hit++; pool.splice(k, 1); } } return (2 * hit) / (qa.length + nb.length); };
const km = (a, b) => { const r = Math.PI / 180, dl = (b.lat - a.lat) * r, dn = (b.lon - a.lon) * r; const h = Math.sin(dl / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dn / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
const GOOD = /(지하철|철도|역$|관광|명소|문화재|고궁|궁|박물관|미술관|공원|공항|항만|터미널$|대학교|시청|구청|군청|도청|랜드마크|타워|전망|해수욕장|산$|tourism|historic|railway\/station|aeroway|leisure\/park|man_made\/tower|boundary|place\/(city|town|suburb|quarter|neighbourhood|village))/;
const BAD = /(업\s*>|업$|한식|중식|일식|양식|분식|치킨|면형구조시설|선형구조시설|계단|어린이집|정류장|버스|음식|카페|식당|주점|aerialway|information\/|guidepost|bicycle_rental|parking|footway|entrance|진출입시설|소매업|판매업|도매업|서비스업|제조업|임대업|중개업|쇼핑\/편의|편의점|상점|미용|학원|부동산|주차|화장실|ATM|amenity\/(restaurant|cafe|fast_food|bar|atm|parking)|shop\/|highway\/bus_stop)/;

/**
 * 한 번의 시도에서 모은 후보에 점수를 매겨 줄 세운다. 후보가 없으면 null(다음 시도로).
 * 점수 = 이름 닮음 + 유명도 + 분류(역·명소↑, 정류장·가게↓) + 주소 꼴 일치 + 지금 보는 곳과의 거리
 * @param {string} q0 원래 검색어
 * @param {number | null} nearLat
 * @param {number | null} nearLon
 * @param {string[]} QV 이번 시도의 검색어들(variants)
 * @param {Array<any>} all 모은 후보
 * @param {boolean} debug
 * @returns {Array<any> | null}
 */
export function geocodeRank(q0, nearLat, nearLon, QV, all, debug) {
  const near = { lat: nearLat, lon: nearLon };
  const isStation = /(역|station)$/i.test(q0.trim());
  const isAddr = /\d+\s*(-\s*\d+)?\s*$/.test(q0) && /(로|길|동|리|가)\s*\d/.test(q0.replace(/\s+/g, ''));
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
  const core = norm(QV[QV.length - 1].split(/\s+/).pop());
  const items = [...all].map((x) => (x && typeof x === 'object' ? { ...x } : x)); // 받은 목록은 바꾸지 않는다
  for (const x of items) if (x.source === 'vworld' && x.kind === 'place') x.cluster = items.filter((y) => y !== x && y.source === 'vworld' && norm(y.name).includes(core) && km(x, y) < 1).length;
  if (!items.length) return null;
  // 같은 이름이 300 m 안에 겹치면 점수 높은 것 하나만
  const ranked = items.map((x) => ({ ...x, score: score(x) })).sort((a, b) => b.score - a.score);
  const kept = [];
  for (const x of ranked) {
    const w = kept.find((k) => (k.source === 'wiki' || x.source === 'wiki') && km(k, x) < 0.5);
    if (w) { if (w.source === 'wiki' && x.source !== 'wiki' && x.address && /위키백과/.test(w.address)) w.address = x.address; continue; }
    if (!kept.some((k) => (norm(k.name) === norm(x.name) || norm(k.address) === norm(x.address) && x.address) && km(k, x) < 0.3)) kept.push(x);
  }
  if (debug) return kept.slice(0, 8).map((x) => ({ n: x.name, c: x.category, s: +x.score.toFixed(2), i: x.importance, src: x.source, ll: `${(+x.lat).toFixed(3)},${(+x.lon).toFixed(3)}` }));
  return kept.slice(0, 10).map(({ score: _s, importance: _i, kind: _k, ...x }) => x);
}

/**
 * Nominatim 역지오코딩 응답 → 주소
 * @param {any} j
 * @returns {any}
 */
export function adaptReverse(j) {
  const a = j.address || {};
  const road = [a.province || a.state, a.city, a.borough || a.city_district, a.road, a.house_number].filter(Boolean).join(' ');
  return { road: a.road ? road : '', parcel: [a.city || a.province, a.borough, a.quarter || a.suburb, a.neighbourhood].filter(Boolean).join(' '), name: j.name || '', source: 'osm' };
}

/**
 * 브이월드 주소 응답 → 주소
 * @param {any} j
 * @returns {any}
 */
export function adaptAddress(j) {
  const res = j?.response?.result ?? [];
  return { road: res.find((r) => r.type === 'road')?.text || '', parcel: res.find((r) => r.type === 'parcel')?.text || '', source: 'vworld' };
}

/**
 * 브이월드 필지 응답 → { pnu, addr } (없으면 pnu null)
 * @param {any} j
 * @returns {any}
 */
export function parcelInfo(j) {
  const props = j?.response?.result?.featureCollection?.features?.[0]?.properties;
  return { pnu: props?.pnu || null, addr: props?.addr || '' };
}

/**
 * PNU → 건축물대장 조회 쿼리 값
 * PNU: 시군구(5) 법정동(5) 대지구분(1: 1=대지,2=산) 본번(4) 부번(4)
 * @param {string} pnu
 * @returns {any}
 */
export function pnuQuery(pnu) {
  return { sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10), platGbCd: pnu[10] === '2' ? '1' : '0', bun: pnu.slice(11, 15), ji: pnu.slice(15, 19) };
}

/**
 * 건축물대장 표제부 items → 건물 목록
 * @param {Array<any>} items
 * @returns {Array<any>}
 */
export function adaptRegister(items) {
  return items.map((it) => ({
    name: String(it.bldNm || '').trim(), dong: String(it.dongNm || '').trim(), use: it.mainPurpsCdNm || '', useEtc: it.etcPurps || '',
    floors: Number(it.grndFlrCnt) || null, basement: Number(it.ugrndFlrCnt) || null, height: Number(it.heit) || null,
    area: Number(it.totArea) || null, approved: it.useAprDay || '', structure: it.strctCdNm || '', address: it.newPlatPlc || it.platPlc || '',
  }));
}

/**
 * 관광정보 items → 장소 목록
 * @param {Array<any>} items
 * @returns {Array<any>}
 */
export function adaptTour(items) {
  const CAT = { 12: 'attraction', 14: 'culture', 15: 'festival', 25: 'course', 28: 'leisure', 32: 'lodging', 38: 'shopping', 39: 'food' };
  return items.map((it) => ({
    id: `kto:${it.contentid}`, name: it.title, cat: CAT[it.contenttypeid] || 'attraction', lat: +it.mapy, lon: +it.mapx,
    address: [it.addr1, it.addr2].filter(Boolean).join(' '), tel: it.tel || '', image: it.firstimage || it.firstimage2 || '', source: 'kto',
  })).filter((x) => Number.isFinite(x.lat));
}

/**
 * 관광지 목록 → 가까운 순 24곳
 * @param {Array<any>} places
 * @returns {Array<any>}
 */
export function tourPhotoPick(places) {
  return [...places].sort((x, y) => +x.dist - +y.dist).slice(0, 24);
}

/**
 * 관광지 하나 + 그 사진 items → 사진 있는 장소(없으면 null)
 * @param {any} it
 * @param {Array<any>} imgItems
 * @returns {any}
 */
export function tourPhotoPlace(it, imgItems) {
  const imgs = imgItems.map((x) => ({ url: x.originimgurl, thumb: x.smallimageurl || x.originimgurl }));
  const first = it.firstimage ? [{ url: it.firstimage, thumb: it.firstimage2 || it.firstimage }] : [];
  const seen = new Set(), photos = [];
  for (const ph of [...first, ...imgs]) { if (!ph.url || seen.has(ph.url)) continue; seen.add(ph.url); photos.push({ url: ph.url.replace(/^http:/, 'https:'), thumb: ph.thumb.replace(/^http:/, 'https:') }); }
  return photos.length ? { id: it.contentid, name: it.title, lat: +it.mapy, lon: +it.mapx, dist: Math.round(+it.dist), address: [it.addr1, it.addr2].filter(Boolean).join(' '), photos } : null;
}

/**
 * 사진 장소들 → 사진 많은 순, 같으면 가까운 순
 * @param {Array<any>} out
 * @returns {Array<any>}
 */
export function tourPhotoSort(out) {
  return [...out].sort((x, y) => y.photos.length - x.photos.length || x.dist - y.dist);
}

/**
 * 상가 items → 가게 목록
 * @param {Array<any>} all
 * @returns {Array<any>}
 */
export function adaptStore(all) {
  return all.map((it) => ({
    id: `sbiz:${it.bizesId}`, name: [it.bizesNm, it.brchNm].filter(Boolean).join(' '), large: it.indsLclsNm, middle: it.indsMclsNm, small: it.indsSclsNm,
    lat: +it.lat, lon: +it.lon, address: it.rdnmAdr || it.lnoAdr || '', floor: it.flrNo || '', source: 'sbiz',
  })).filter((x) => Number.isFinite(x.lat));
}

/**
 * 병원 items + 약국 items(없으면 null) → 의료기관 목록
 * @param {Array<any>} hosp
 * @param {Array<any> | null} pharm
 * @returns {Array<any>}
 */
export function adaptMedical(hosp, pharm) {
  const kind = (cl) => (/치과/.test(cl) ? 'dentist' : /한방|한의/.test(cl) ? 'oriental' : /병원|종합|요양/.test(cl) && !/의원/.test(cl) ? 'hospital' : 'clinic');
  const list = hosp.map((it) => ({
    id: `hira:${it.ykiho}`, name: it.yadmNm, kind: kind(it.clCdNm || ''), kindName: it.clCdNm || '', lat: +it.YPos, lon: +it.XPos,
    address: it.addr || '', tel: it.telno || '', url: it.hospUrl || '', doctors: Number(it.drTotCnt) || null, source: 'hira',
  }));
  if (pharm) list.push(...pharm.map((it) => ({ id: `hira:${it.ykiho}`, name: it.yadmNm, kind: 'pharmacy', kindName: '약국', lat: +it.YPos, lon: +it.XPos, address: it.addr || '', tel: it.telno || '', source: 'hira' })));
  return list.filter((x) => Number.isFinite(x.lat));
}

/**
 * 역 이름 정리: 괄호·끝의 '역'을 떼고 30자까지
 * @param {string} name
 * @returns {string}
 */
export function stationName(name) {
  return name.replace(/\(.*?\)/g, '').replace(/역$/, '').trim().slice(0, 30);
}

/**
 * 실시간 지하철 응답 → 도착 목록. 오류 코드면 던지고, 자료 없음(INFO-200)은 빈 목록
 * @param {any} j
 * @returns {Array<any>}
 */
export function adaptSubway(j) {
  const code = j?.errorMessage?.code || j?.code;
  if (code && code !== 'INFO-000') { if (code === 'INFO-200') return []; throw new Error(j?.errorMessage?.message || j?.message || code); }
  const LINE = { 1001: '1호선', 1002: '2호선', 1003: '3호선', 1004: '4호선', 1005: '5호선', 1006: '6호선', 1007: '7호선', 1008: '8호선', 1009: '9호선', 1061: '중앙선', 1063: '경의중앙선', 1065: '공항철도', 1067: '경춘선', 1075: '수인분당선', 1077: '신분당선', 1081: '경강선', 1092: '우이신설선', 1093: '서해선', 1032: 'GTX-A' };
  return (j?.realtimeArrivalList ?? []).map((a) => ({ line: LINE[a.subwayId] || a.subwayId, dir: a.trainLineNm || '', updn: a.updnLine || '', msg: a.arvlMsg2 || '', at: a.arvlMsg3 || '', express: a.btrainSttus || '', last: a.lstcarAt === '1', sec: +a.barvlDt || 0 }));
}

/**
 * 버스 정류소 응답 → 정류소 목록
 * @param {any} j
 * @returns {Array<any>}
 */
export function adaptBus(j) {
  return (j?.msgBody?.itemList ?? []).map((it) => ({ id: `ars:${it.arsId}`, ars: it.arsId, name: it.stationNm, lat: +it.gpsY, lon: +it.gpsX, source: 'seoulbus' }));
}

/**
 * 정류소 도착 응답 → 노선별 도착
 * @param {any} j
 * @returns {Array<any>}
 */
export function adaptArrivals(j) {
  const tm = (x) => { const v = String(x || '').trim(); return /^\d{4}/.test(v) ? `${v.slice(0, 2)}:${v.slice(2, 4)}` : /^\d{12,14}$/.test(v) ? `${v.slice(8, 10)}:${v.slice(10, 12)}` : ''; };
  return (j?.msgBody?.itemList ?? []).map((it) => ({
    route: it.rtNm, routeId: it.busRouteId, type: +it.routeType || 0, dir: it.adirection || '', next: it.nxtStn || '',
    msg1: it.arrmsg1, msg2: it.arrmsg2, sec1: +it.arrmsgSec1 || null, sec2: +it.arrmsgSec2 || null,
    low1: it.busType1 === '1', low2: it.busType2 === '1', cong1: +it.congestion1 || 0, cong2: +it.congestion2 || 0,
    last1: it.isLast1 === '1', plate1: it.plainNo1 || '', first: tm(it.firstTm), lastTm: tm(it.lastTm), term: +it.term || null, stId: it.stId,
  }));
}

/**
 * 노선 정보·경로 응답 → 노선(정보가 없으면 null)
 * @param {string} id
 * @param {any} info
 * @param {any} path
 * @returns {any}
 */
export function adaptBusroute(id, info, path) {
  const it = info?.msgBody?.itemList?.[0];
  if (!it) return null;
  const tm = (x) => { const v = String(x || '').trim(); return /^\d{12,14}$/.test(v) ? `${v.slice(8, 10)}:${v.slice(10, 12)}` : ''; };
  return {
    id, name: it.busRouteNm, type: +it.routeType || 0, from: it.stStationNm, to: it.edStationNm, term: +it.term || null,
    first: tm(it.firstBusTm), last: tm(it.lastBusTm), length: +it.length || null, corp: it.corpNm || '',
    path: (path?.msgBody?.itemList ?? []).map((q) => [+q.gpsX, +q.gpsY]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)),
  };
}

/**
 * 노선 버스 위치 응답 → 버스 목록
 * @param {any} j
 * @returns {Array<any>}
 */
export function adaptBuspos(j) {
  return (j?.msgBody?.itemList ?? []).map((b) => ({ id: b.vehId, plate: b.plainNo, lat: +b.gpsY, lon: +b.gpsX, low: b.busType === '1', cong: +b.congetion || 0, full: b.isFullFlag === '1', last: b.islastyn === '1', stopped: b.stopFlag === '1' })).filter((b) => Number.isFinite(b.lat));
}

/**
 * 길찾기 응답 → 경로. 경로가 없으면 던진다(메시지 = 네이버 메시지 또는 '경로 없음')
 * @param {any} j
 * @returns {any}
 */
export function adaptRoute(j) {
  const r = j?.route?.trafast?.[0];
  if (!r) throw new Error(j?.message || '경로 없음');
  return { coords: r.path, distance: r.summary.distance, duration: r.summary.duration / 1000, toll: r.summary.tollFare, source: 'naver' };
}

/**
 * Overpass 답 본문 → JSON. 실패 꼴이면 던진다(메시지에 호스트)
 * @param {string} host
 * @param {number} status
 * @param {string} text
 * @returns {any}
 */
export function overpassBody(host, status, text) {
  if (!(status >= 200 && status < 300) || !text.trimStart().startsWith('{')) throw new Error(`${host} ${status}`);
  const body = JSON.parse(text);
  if (body.remark && /error|timed out/i.test(body.remark) && !body.elements?.length) throw new Error(`${host} ${body.remark.slice(0, 80)}`);
  return body;
}
