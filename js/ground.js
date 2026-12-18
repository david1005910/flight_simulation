// 지면 텍스처: 위성(Esri 또는 브이월드) + 벡터 지도(OpenFreeMap 스타일을 MapLibre로 그려 지도 글자 언어를 바꾼다)
import { fetchBitmap } from './geo.js';

export const GROUNDS = {
  photo: { label: 'ground.photo', raster: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`, maxZ: 18, labelStyle: 'dark', credit: 'Imagery © Esri, Maxar, Earthstar Geographics' },
  dark: { label: 'ground.dark', style: 'dark', fallback: (z, x, y) => `https://a.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}.png`, credit: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors' },
  map: { label: 'ground.map', style: 'positron', fallback: (z, x, y) => `https://a.basemaps.cartocdn.com/light_all/${z}/${x}/${y}.png`, credit: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors' },
};
// 브이월드 키가 있으면 서버 프록시(/api/vwtile)로 브이월드 영상·기본지도를 쓴다
export const VWORLD_GROUNDS = {
  photo: { raster: (z, x, y) => `/api/vwtile/Satellite/${z}/${y}/${x}`, maxZ: 18, labelStyle: 'dark', credit: '© 브이월드 (국토교통부)' },
  map: { raster: (z, x, y) => `/api/vwtile/Base/${z}/${y}/${x}`, maxZ: 18, credit: '© 브이월드 (국토교통부)' },
  dark: { raster: (z, x, y) => `/api/vwtile/midnight/${z}/${y}/${x}`, maxZ: 18, credit: '© 브이월드 (국토교통부)' },
};

let mlPromise = null;
function loadMapLibre() {
  return (mlPromise ??= new Promise((res, rej) => {
    if (window.maplibregl) return res(window.maplibregl);
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/maplibre-gl.js';
    s.onload = () => res(window.maplibregl);
    s.onerror = () => { mlPromise = null; rej(new Error('MapLibre를 불러오지 못했습니다')); };
    document.head.append(s);
  }));
}

function labelExpr(lang) {
  if (lang === 'local') return ['coalesce', ['get', 'name:nonlatin'], ['get', 'name']];
  const alt = lang === 'en' ? [['get', 'name_en'], ['get', 'name:latin']] : [];
  return ['coalesce', ['get', `name:${lang}`], ...alt, ['get', 'name']];
}

/** OpenFreeMap 스타일을 영역에 딱 맞게 그린 캔버스 */
async function renderVector(frame, styleName, { lang, labels, labelsOnly, W }) {
  const ml = await loadMapLibre();
  const b = frame.nb();
  const span = b.gx2 - b.gx1;
  const zoom = Math.log2(W / (512 * span));
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-${W + 100}px;top:0;width:${W}px;height:${W}px;pointer-events:none;`;
  document.body.append(host);
  const style = await fetch(`https://tiles.openfreemap.org/styles/${styleName}`).then((r) => r.json());
  for (const layer of style.layers) {
    const isSymbol = layer.type === 'symbol';
    if (labelsOnly && !isSymbol) { layer.layout = { ...(layer.layout || {}), visibility: 'none' }; continue; }
    if (isSymbol) {
      if (!labels) layer.layout = { ...(layer.layout || {}), visibility: 'none' };
      else if (layer.layout?.['text-field']) layer.layout['text-field'] = labelExpr(lang);
    }
  }
  const map = new ml.Map({
    container: host, style, center: [frame.lon, frame.lat], zoom, bearing: 0, pitch: 0,
    interactive: false, attributionControl: false, preserveDrawingBuffer: true, fadeDuration: 0, pixelRatio: 1,
    maxZoom: 24, renderWorldCopies: false,
  });
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('지도 그리기 시간 초과')), 25000);
      map.once('idle', () => { clearTimeout(t); res(); });
      map.once('error', (e) => console.warn('maplibre', e.error?.message || e));
    });
    const out = document.createElement('canvas');
    out.width = out.height = W;
    out.getContext('2d').drawImage(map.getCanvas(), 0, 0, W, W);
    return out;
  } finally {
    map.remove();
    host.remove();
  }
}

/** 래스터 타일 모자이크를 영역에 맞게 자른 캔버스 */
async function renderRaster(frame, url, maxZ, limit, signal, fill = '#5b6650') {
  let z = maxZ;
  const pxAt = (zz) => (frame.size * 256 * 2 ** zz) / frame.k;
  while (z > 10 && pxAt(z) > limit) z--;
  const tr = frame.tileRange(z);
  const b = frame.nb();
  const scale = tr.n * 256;
  const x0 = b.gx1 * scale, y0 = b.gy1 * scale;
  const W = Math.round((b.gx2 - b.gx1) * scale), H = Math.round((b.gy2 - b.gy1) * scale);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = fill; ctx.fillRect(0, 0, W, H);
  let ok = 0, total = 0;
  const jobs = [];
  for (let ty = tr.ty1; ty <= tr.ty2; ty++)
    for (let tx = tr.tx1; tx <= tr.tx2; tx++) {
      total++;
      jobs.push(fetchBitmap(url(z, tx, ty), signal)
        .then((bmp) => { ctx.drawImage(bmp, Math.round(tx * 256 - x0), Math.round(ty * 256 - y0), 256, 256); ok++; })
        .catch((e) => { if (e.name === 'AbortError') throw e; }));
    }
  await Promise.all(jobs);
  return { canvas: cv, ok, total };
}

/**
 * 네이버 지도(공식 Static Map API, 서버 프록시) — 영역을 n×n 칸으로 나눠 칸마다 한 장씩 받아 이어 붙인다.
 * 각 장의 네이버 로고·저작권 표시는 그대로 둔다.
 */
async function renderNaver(frame, ground, { labels, lang, W }, signal) {
  const b = frame.nb();
  const span = b.gx2 - b.gx1;
  const n = W >= 4096 ? 4 : 2;
  const cell = span / n;
  const L = Math.min(20, Math.floor(Math.log2(1024 / (256 * cell)))); // 칸 하나가 1024px 이하가 되는 가장 큰 레벨
  const px = Math.max(16, Math.round(cell * 256 * 2 ** L));
  const maptype = ground === 'photo' ? (labels ? 'satellite' : 'satellite_base') : 'basic';
  const cv = document.createElement('canvas');
  cv.width = cv.height = W;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#e8e6e1'; ctx.fillRect(0, 0, W, W);
  const toLonLat = (gx, gy) => [gx * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * gy))) * 180) / Math.PI];
  let ok = 0;
  const jobs = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const [lon, lat] = toLonLat(b.gx1 + (i + 0.5) * cell, b.gy1 + (j + 0.5) * cell);
    const url = `/api/nvstatic?maptype=${maptype}&level=${L}&w=${px}&h=${px}&center=${lon.toFixed(7)},${lat.toFixed(7)}&lang=${['ko', 'en', 'ja', 'zh'].includes(lang) ? lang : 'ko'}`;
    jobs.push(fetchBitmap(url, signal).then((bm) => { ctx.drawImage(bm, (i * W) / n, (j * W) / n, W / n, W / n); ok++; }).catch((e) => console.warn('naver static', e.message)));
  }
  await Promise.all(jobs);
  if (ground === 'dark') { const t = document.createElement('canvas'); t.width = t.height = W; const c2 = t.getContext('2d'); c2.filter = 'invert(0.92) hue-rotate(180deg) saturate(0.6) brightness(0.9)'; c2.drawImage(cv, 0, 0); return { canvas: t, ok, total: n * n }; }
  return { canvas: cv, ok, total: n * n };
}

/** 지면 캔버스. opts: { ground, labels, lang, vworld, naver, maxTex } */
export async function loadGround(frame, opts, signal) {
  const limit = Math.min(opts.maxTex, 4096);
  const W = frame.size > 1200 ? Math.min(4096, limit) : 2048;
  let src = opts.vworld && VWORLD_GROUNDS[opts.ground] ? VWORLD_GROUNDS[opts.ground] : GROUNDS[opts.ground] ?? GROUNDS.photo;
  let canvas, credit = src.credit, note = '';
  if (src.raster && opts.vworld) {
    // 브이월드: 점검·키 문제로 타일이 절반 넘게 안 오면 공개 지도로 바꿔 그린다(빈 지면 대신)
    const r = await renderRaster(frame, src.raster, src.maxZ, limit, signal);
    if (r.ok >= r.total * 0.5) canvas = r.canvas;
    else { r.canvas.width = 0; src = GROUNDS[opts.ground] ?? GROUNDS.photo; credit = src.credit; note = 'vworldDown'; }
  }
  if (opts.naver) {
    const r = await renderNaver(frame, opts.ground, { labels: opts.labels, lang: opts.lang === 'local' ? 'ko' : opts.lang, W }, signal);
    if (r.ok) return { canvas: r.canvas, credit: '© NAVER Corp.', note: r.ok < r.total ? 'groundFail' : '' };
    note = 'groundFail'; // 네이버 실패 → 아래 공개 지도로
  }
  if (src.raster) {
    if (!canvas) {
      const r = await renderRaster(frame, src.raster, src.maxZ, limit, signal);
      if (!r.ok) note = 'groundFail';
      canvas = r.canvas;
    }
    if (opts.labels && src.labelStyle) {
      try {
        const lab = await renderVector(frame, src.labelStyle, { lang: opts.lang, labels: true, labelsOnly: true, W });
        canvas.getContext('2d').drawImage(lab, 0, 0, canvas.width, canvas.height);
        credit += ' · 지도 글자 © OpenFreeMap © OpenStreetMap contributors';
      } catch (e) { console.warn('labels', e); }
    }
  } else {
    try {
      canvas = await renderVector(frame, src.style, { lang: opts.lang, labels: opts.labels, labelsOnly: false, W });
    } catch (e) {
      console.warn('벡터 지도 실패 → 래스터', e);
      canvas = (await renderRaster(frame, src.fallback, 19, limit, signal, opts.ground === 'dark' ? '#1d2328' : '#eceae4')).canvas;
      credit = '© OpenStreetMap contributors © CARTO';
      note = 'groundFallback';
    }
  }
  return { canvas, credit, note };
}
