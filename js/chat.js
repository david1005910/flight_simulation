// 우측 패널의 대화형 에셋 어시스턴트.
// 입력 → { reply, actions[] } → app.execute(actions)
// 기본은 브라우저 안의 규칙 해석기(키 없이 동작). 설정에서 Claude API 키를 넣으면 Claude가 해석한다.
import { ASSET_TYPES } from './types.js';

export const CMDS = [
  'add_asset', 'remove_asset', 'recolor', 'resize', 'rotate', 'set_text', 'list_assets', 'select', 'focus',
  'go_to', 'radius', 'ground', 'labels', 'label_lang', 'map_source', 'buildings', 'shadows', 'sun_time', 'sun_date', 'sun_play', 'exaggeration', 'view', 'fit_width',
  'paint_buildings', 'select_buildings', 'count_buildings', 'clear_paint', 'clear_selection',
  'usage', 'tour', 'store', 'medical', 'bus', 'subway', 'memo_pins', 'mark_numbers',
  'route', 'route_panel', 'photos', 'flight', 'guide', 'menu_panel', 'export_glb', 'export_pdf', 'export_image', 'help',
];

// 용도 낱말 → 건물 용도 칸 id (categories.js의 USAGE)
const USAGE_WORDS = [
  [/아파트|공동주택|빌라|연립|다세대/, 'k02'], [/단독주택|주택/, 'k01'], [/상가|근린|가게/, 'kZ3'],
  [/업무|오피스|사무/, 'k14'], [/학교|교육|대학|연구/, 'k10'], [/병원|의료/, 'k09'], [/호텔|숙박/, 'k15'],
  [/판매|백화점|쇼핑|마트/, 'k07'], [/교회|성당|절|종교/, 'k06'], [/공장/, 'k17'], [/창고/, 'k18'],
  [/문화|공연|박물관|미술관|집회/, 'k05'], [/운동|체육|경기장/, 'k13'], [/역사|터미널|운수/, 'k08'],
];

const COLORS = {
  빨갛: 'red', 파랗: '#2f6fe0', 노랗: '#f5c518', 하얗: 'white', 까맣: '#1b1b1b', 초록으: '#2e9d45',
  빨간: 'red', 빨강: 'red', 붉은: 'red', 레드: 'red', 파란: '#2f6fe0', 파랑: '#2f6fe0', 푸른: '#2f6fe0', 블루: '#2f6fe0',
  노란: '#f5c518', 노랑: '#f5c518', 옐로: '#f5c518', 초록: '#2e9d45', 녹색: '#2e9d45', 연두: '#8bc34a', 그린: '#2e9d45',
  하얀: 'white', 흰: 'white', 흰색: 'white', 화이트: 'white', 검은: '#1b1b1b', 검정: '#1b1b1b', 까만: '#1b1b1b', 블랙: '#1b1b1b',
  주황: '#ff7f11', 오렌지: '#ff7f11', 보라: '#8e44ad', 퍼플: '#8e44ad', 분홍: '#ff6fa5', 핑크: '#ff6fa5',
  회색: '#888888', 은색: 'silver', 금색: 'gold', 갈색: '#8b5a2b', 하늘: '#7cc6f0', 남색: '#1f2f6b', 민트: '#3fd0b0',
  red: 'red', blue: '#2f6fe0', yellow: '#f5c518', green: '#2e9d45', white: 'white', black: '#1b1b1b', orange: '#ff7f11',
  purple: '#8e44ad', pink: '#ff6fa5', gray: '#888888', grey: '#888888', silver: 'silver', gold: 'gold', brown: '#8b5a2b',
};
const KO_NUM = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 스무: 20 };
const COUNTER = '(?:개|그루|대|명|채|동|기|마리|곳|줄)';
const ADD_VERB = /(추가|만들|세워|세우|놓|배치|심어|심고|심자|넣어|설치|생성|올려|둬|두자|그려|add|place|put|plant|create|spawn)/i;

const findColor = (s) => {
  const low = s.toLowerCase();
  for (const [k, v] of Object.entries(COLORS)) if (low.includes(k)) return v;
  const hex = s.match(/#[0-9a-f]{6}\b/i);
  return hex ? hex[0] : null;
};

/** 가장 긴 별칭부터 맞춰 종류를 찾는다 */
function findType(s) {
  const low = s.toLowerCase();
  let best = null, bestLen = 0;
  for (const [type, t] of Object.entries(ASSET_TYPES))
    for (const a of t.aliases) if (a.length > bestLen && low.includes(a)) { best = type; bestLen = a.length; }
  return best;
}

const findQuoted = (s) => s.match(/["“”'‘’「『]([^"“”'‘’」』]+)["“”'‘’」』]/)?.[1]?.trim() ?? null;

function findCount(s) {
  let m = s.match(new RegExp(`(\\d+)\\s*${COUNTER}`));
  if (m) return parseInt(m[1], 10);
  m = s.match(new RegExp(`(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)\\s*${COUNTER}`));
  if (m) return KO_NUM[m[1]];
  m = s.match(/\b(\d+)\s+[a-z]/i);
  return m ? parseInt(m[1], 10) : null;
}

const HELP = [
  '이렇게 말해 보세요:',
  '• "가장 높은 건물 5개 파랗게 칠해줘" · "아파트 전부 노랗게" · "선택한 건물 초록으로" · "건물 색 다 지워"',
  '• "건물 용도 보여줘" · "관광 정보 켜줘" · "병원 보여줘" · "버스 정류장 표시" · "상가 꺼"',
  '• "건물 몇 개야?" · "동지 오후 3시" · "하루 재생" · "2D로" · "폭 맞춤"',
  '• "길찾기 강남역 → 역삼역" · "지도 글자 영어로" · "주변 사진" · "PDF 저장"',
  '• "나무 10그루 심어줘" · "빨간 자동차 3대 추가"',
  '• "여기에 100m 타워 세워줘" (지도를 클릭해 위치 지정)',
  '• "\'카페\' 표지판 놓아줘" · "\'집합 장소\' 라벨"',
  '• "선택한 거 파란색으로" · "크게" · "45도 회전" · "마지막 삭제" · "나무 전부 지워"',
  '• "강남역으로 가줘" · "범위 1200m" · "오후 5시" · "다크 지도" · "그림자 꺼"',
  '• "목록" · "GLB 저장"',
].join('\n');

/** 규칙 기반 해석기 — Claude가 없을 때 쓴다 */
export function parseLocal(input) {
  const s = input.trim();
  const low = s.toLowerCase();
  const type = findType(s);
  const color = findColor(s);
  const count = findCount(s);
  const text = findQuoted(s);
  const targetWord = /(선택|고른|이거|이것|그거|selected|this)/.test(low) ? 'selected' : null;
  const A = (cmd, extra = {}) => ({ reply: '', actions: [{ cmd, ...extra }] });

  if (/^(도움|도움말|help|\?|명령어|뭐 할 수)/.test(low)) return { reply: HELP, actions: [] };
  const mapped = parseMap(s, low, { color, count });
  if (mapped) return mapped;
  if (/(목록|리스트|list|몇 개|개수)/.test(low)) return A('list_assets');
  if (/(glb|내보내|export|파일.*저장|저장.*파일|저장해)/.test(low)) return A('export_glb');

  // 삭제
  if (/(삭제|지워|지우|제거|없애|치워|delete|remove|clear)/.test(low) && !/(건물|글자|지명|라벨).*(숨|끄|꺼)/.test(low)) {
    if (/(전부|모두|다 |전체|싹|all|everything)/.test(low) && !type) return A('remove_asset', { target: 'all' });
    if (type && !targetWord) return A('remove_asset', { target: type, count: /(전부|모두|다 |전체|싹|all)/.test(low) ? undefined : count ?? undefined });
    return A('remove_asset', { target: targetWord || 'last' });
  }

  // 지도 설정
  if (/(위성|satellite)/.test(low)) return A('ground', { value: 'photo' });
  if (/(다크|어두운|dark)/.test(low) && !type) return A('ground', { value: 'dark' });
  if (/(라이트|밝은|일반\s*지도|light)/.test(low) && !type) return A('ground', { value: 'map' });
  if (/(지명|지도\s*글자|글자\s*표시|라벨\s*표시)/.test(low) && !ADD_VERB.test(low)) return A('labels', { value: /(숨|끄|꺼|없|off)/.test(low) ? 0 : 1 });
  if (/건물/.test(low) && /(숨|끄|꺼|감춰|안\s*보|off)/.test(low)) return A('buildings', { value: 0 });
  if (/건물/.test(low) && /(보여|켜|표시|on)/.test(low) && !ADD_VERB.test(low)) return A('buildings', { value: 1 });
  if (/(그림자|shadow)/.test(low)) return A('shadows', { value: /(끄|꺼|없|off)/.test(low) ? 0 : 1 });
  let m = low.match(/(범위|영역|반경|구역|area|radius)\D*?(\d+(?:\.\d+)?)\s*(km|킬로|m|미터)?/);
  if (m) return A('radius', { value: parseFloat(m[2]) * (/km|킬로/.test(m[3] || '') ? 1000 : 1) });
  m = low.match(/(지형|과장|exaggerat)\D*?(\d+(?:\.\d+)?)/);
  if (m) return A('exaggeration', { value: parseFloat(m[2]) });
  m = s.match(/(오전|오후|아침|저녁|낮|밤|새벽)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*반)?/);
  if (m && !type) {
    let h = parseInt(m[2], 10);
    if (/(오후|저녁|밤)/.test(m[1] || '') && h < 12) h += 12;
    const min = m[3] ? parseInt(m[3], 10) : /반/.test(m[0]) ? 30 : 0;
    return A('sun_time', { value: h + min / 60 });
  }
  if (/(일출|해\s*뜰)/.test(low)) return A('sun_time', { value: 6.5 });
  if (/(일몰|해\s*질|노을)/.test(low)) return A('sun_time', { value: 18.5 });
  if (/(위에서|탑뷰|평면|top\s*view|2d)/.test(low)) return A('view', { value: 'top', text: 'top' });
  if (/(시점\s*초기화|기본\s*시점|원래\s*시점|3d\s*뷰|reset view)/.test(low)) return A('view', { value: 'perspective', text: 'perspective' });

  // 수정
  if (color && !ADD_VERB.test(low) && /(바꿔|변경|칠해|색으로|색깔|로 해|으로 해|make it)/.test(low))
    return A('recolor', { target: type && !targetWord ? type : targetWord || 'last', color });
  m = low.match(/(\d+(?:\.\d+)?)\s*배/);
  if (/(크게|키워|커지|bigger|larger)/.test(low) || (m && /(크기|키워|크게|사이즈)/.test(low)))
    return A('resize', { target: targetWord || (type && !ADD_VERB.test(low) ? type : 'last'), value: m ? parseFloat(m[1]) : 1.5 });
  if (/(작게|줄여|작아|smaller)/.test(low)) return A('resize', { target: targetWord || (type ? type : 'last'), value: m ? 1 / parseFloat(m[1]) : 0.67 });
  m = low.match(/(-?\d+)\s*(도|°|deg)/);
  if (/(회전|돌려|rotate)/.test(low)) return A('rotate', { target: targetWord || 'last', value: m ? parseFloat(m[1]) : 45 });
  if (text && /(글자|문구|텍스트).*(바꿔|변경)/.test(low)) return A('set_text', { target: targetWord || 'last', text });
  if (/(보여줘|찾아|포커스|focus)/.test(low) && (targetWord || /#\d+/.test(low)))
    return A('focus', { target: low.match(/#\d+/)?.[0] ?? 'selected' });

  // 에셋 추가
  if (type && (ADD_VERB.test(low) || !/(가줘|이동|가자)/.test(low))) {
    const h = low.match(/(\d+(?:\.\d+)?)\s*(m|미터)(?![a-z])/);
    const where = /(곳곳|여기저기|랜덤|무작위|흩어|아무\s*데|전체에|random)/.test(low) ? 'random'
      : (count ?? 1) > 1 ? 'around_target' : 'target';
    let t = text;
    if (!t && (type === 'sign' || type === 'label')) {
      const mm = s.match(/(.+?)\s*(?:라고|이라고|라는|이라는)/);
      if (mm) t = mm[1].replace(/^(여기에?|이곳에?)\s*/, '').trim();
    }
    return A('add_asset', {
      type, count: Math.min(count ?? 1, 200), color: color ?? undefined, text: t ?? undefined,
      value: h ? parseFloat(h[1]) : undefined, where,
    });
  }

  // 장소 이동
  m = s.match(/^(.+?)\s*(?:으로|로|에)?\s*(?:가\s*줘|가줘|가자|가기|이동해\s*줘|이동해줘|이동해|이동|날아가|보여\s*줘|보여줘|검색)\s*[.!?]*$/);
  if (m) return A('go_to', { place: m[1].trim() });
  m = s.match(/^(?:go\s*to|fly\s*to|show me)\s+(.+)$/i);
  if (m) return A('go_to', { place: m[1].trim() });

  return { reply: `무슨 뜻인지 잘 모르겠어요.\n${HELP}`, actions: [] };
}

/** 지도·건물·정보 레이어 명령 (에셋이 아닌 것) */
function parseMap(s, low, { color, count }) {
  const A = (cmd, extra = {}) => ({ reply: '', actions: [{ cmd, ...extra }] });
  const off = /(끄|꺼|숨|감춰|없애|안\s*보|off|hide)/.test(low);
  const on = off ? 0 : 1;
  if (/건물/.test(low) && /(2d|이차원|평면|납작|지도책)/.test(low) && !ADD_VERB.test(low)) return A('buildings', { value: 1, text: '2d' });
  if (/건물/.test(low) && /(3d|입체)/.test(low) && !ADD_VERB.test(low)) return A('buildings', { value: 1, text: '3d' });
  const assetType = findType(s);

  // 건물 칠하기·고르기·세기
  const bWord = /(건물|빌딩|아파트|빌라|주택|상가|오피스|학교|병원|호텔|백화점|교회|공장|창고|building)/.test(low);
  if (/(색|칠).*(지워|지우|없애|초기화|원래)|(칠한|칠하기).*(지워|지우|취소)|clear paint/.test(low)) return A('clear_paint');
  if (/(선택|고른).*(풀어|해제|취소)|deselect/.test(low)) return A('clear_selection');
  if (bWord && /(몇|개수|통계|얼마나|count|how many)/.test(low) && !/에셋/.test(low)) return A('count_buildings');
  if (bWord && (!assetType || !['building', 'house', 'tower'].includes(assetType) || /(칠|색|골라|선택)/.test(low)) && !/(용도|추가|세워|세우|만들)/.test(low)) {
    let target = 'tallest';
    if (/(가장|제일)?\s*(낮은|작은)/.test(low)) target = 'shortest';
    if (/(선택|고른|이 건물|이거)/.test(low)) target = 'selected';
    if (/(칠한|색칠된)/.test(low)) target = 'painted';
    const uw = USAGE_WORDS.find(([re]) => re.test(low));
    if (uw && !/(높은|낮은)/.test(low)) target = `usage:${uw[1]}`;
    else if (uw) target = `usage:${uw[1]}`;
    if (/(모든|전부|전체|다 |all)/.test(low) && target === 'tallest') target = 'all';
    const n = count ?? undefined;
    if (/(칠|색|paint|colou?r)/.test(low) || (color && !/(골라|선택)/.test(low))) return A('paint_buildings', { target, count: n, color: color ?? undefined });
    if (/(골라|선택|select|찾아)/.test(low)) return A('select_buildings', { target, count: n });
  }

  // 정보 레이어
  if (/(용도)/.test(low)) return A('usage', { value: on });
  if (/(관광|명소|tour)/.test(low) && !assetType) return A('tour', { value: on });
  if (/(상가|가게|상점|store|shop)/.test(low) && !assetType) return A('store', { value: on });
  if (/(병원|의료|약국|의원|치과|medical|hospital)/.test(low) && !assetType) return A('medical', { value: on });
  if (/(지하철|전철|subway|metro)/.test(low) && /(역|노선|정보|켜|꺼|끄|표시|보여|숨)/.test(low) && !ADD_VERB.test(low)) return A('subway', { value: on });
  if ((/(정류장|교통\s*정보|bus stop|버스\s*(정보|노선))/.test(low) || (/버스/.test(low) && count == null && /(켜|꺼|끄|표시|보여|숨)/.test(low))) && !ADD_VERB.test(low)) return A('bus', { value: on });
  if (/(메모)/.test(low) && /(숨|보여|켜|꺼|표시)/.test(low)) return A('memo_pins', { value: on });
  if (/(번호)/.test(low) && /(숨|보여|켜|꺼|표시)/.test(low)) return A('mark_numbers', { value: on });

  // 비행 모드 ("비행기 놓아줘" 같은 배치 요청과 구분: 비행 모드·조종·날기·타기만)
  if (/(비행|비행기|드론|flight|plane|drone)/.test(low) && /(속도|속력|speed|빠르게|느리게|천천히)/.test(low)) {
    const n = s.match(/(\d{2,3})\s*(km|킬로|키로)?/);
    return A('flight', { text: 'speed', value: n ? +n[1] : undefined, place: /(느리|천천|줄|낮|slow)/.test(low) ? '느리게' : '빠르게' });
  }
  if (/(비행\s*모드|비행\s*(끝|종료|그만)|조종|날아\s*(보|다니)|날려|비행\s*하|비행기\s*(타|몰)|드론\s*(타|몰|띄|조종)|flight\s*mode|fly)/.test(low)) {
    if (/(끝|종료|그만|멈춰|stop)/.test(low)) return A('flight', { text: 'stop' });
    return A('flight', { text: /(드론|drone)/.test(low) ? 'drone' : 'plane' });
  }

  // 지도
  const lang = low.match(/(한국어|영어|일본어|중국어|현지어|korean|english|japanese|chinese)/);
  if (lang && /(글자|지명|라벨|label|언어)/.test(low)) return A('label_lang', { text: { 한국어: 'ko', korean: 'ko', 영어: 'en', english: 'en', 일본어: 'ja', japanese: 'ja', 중국어: 'zh', chinese: 'zh' }[lang[1]] || 'local' });
  if (/(브이월드|vworld|v-world)/.test(low)) return A('map_source', { text: 'vworld' });
  if (/(네이버|naver)/.test(low) && /(지도|map)/.test(low) && !/(거리뷰|스트리트|길찾)/.test(low)) return A('map_source', { text: 'naver' });
  if (/(공개\s*지도|osm|오픈스트리트맵)/.test(low) && /(출처|바꿔|으로)/.test(low)) return A('map_source', { text: 'open' });
  if (/(2d|평면\s*지도|이차원)/.test(low)) return A('view', { text: '2d' });
  if (/(3d|입체)/.test(low) && !assetType) return A('view', { text: '3d' });
  if (/(폭\s*맞춤|화면에\s*맞|fit)/.test(low)) return A('fit_width');
  if (/(하루\s*재생|재생|play)/.test(low) && !/(멈|정지|stop)/.test(low)) return A('sun_play', { value: 1 });
  if (/(멈춰|정지|stop)/.test(low)) return A('sun_play', { value: 0 });
  const preset = /동지/.test(low) ? 'winter' : /하지/.test(low) ? 'summer' : /(춘분|추분)/.test(low) ? 'equinox' : /오늘/.test(low) && /(날짜|해|태양)/.test(low) ? 'today' : null;
  if (preset) {
    const m = s.match(/(오전|오후|아침|저녁|낮|밤|새벽)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*반)?/);
    if (m) {
      let h = parseInt(m[2], 10);
      if (/(오후|저녁|밤)/.test(m[1] || '') && h < 12) h += 12;
      return A('sun_time', { value: h + (m[3] ? parseInt(m[3], 10) : /반/.test(m[0]) ? 30 : 0) / 60, text: preset });
    }
    return A('sun_date', { text: preset });
  }

  // 길찾기·사진·사용법·PDF
  const rt = s.match(/(?:길찾기|경로|길\s*찾아|route)\s*:?\s*(.+?)\s*(?:→|->|에서)\s*(.+?)(?:까지|으로|로)?\s*(?:가는\s*길|길)?\s*$/);
  if (rt) return A('route', { text: `${rt[1].trim()} → ${rt[2].trim()}` });
  const rt2 = s.match(/^(.+?)에서\s+(.+?)(?:까지|으로|로)\s*(?:가는\s*)?(?:길|경로)/);
  if (rt2) return A('route', { text: `${rt2[1].trim()} → ${rt2[2].trim()}` });
  if (/(길찾기|경로|route)/.test(low)) return A('route_panel', { value: off ? 0 : 1 });
  if (/(사진|photo)/.test(low) && !/(위성)/.test(low)) return A('photos');
  if (/(사용법|조작법|가이드|guide)/.test(low)) return A('guide');
  if (/(메뉴|왼쪽\s*패널)/.test(low) && /(열|닫|접|펼)/.test(low)) return A('menu_panel', { value: /(닫|접)/.test(low) ? 0 : 1 });
  if (/(png|jpe?g|이미지|사진\s*(으로|파일)|그림\s*(으로|파일)|캡처|스크린샷)/.test(low) && /(저장|내보내|다운|캡처|스크린샷|save)/.test(low)) return A('export_image', { text: /png/.test(low) ? 'png' : 'jpeg' });
  if (/pdf|안내도/.test(low)) return A('export_pdf');
  return null;
}

// ───────────────────────── Claude 연결(선택) ─────────────────────────

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: '사용자에게 보여 줄 짧은 답변(사용자 언어)' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          cmd: { type: 'string', enum: CMDS },
          type: { type: 'string', enum: Object.keys(ASSET_TYPES) },
          count: { type: 'integer' },
          color: { type: 'string' },
          text: { type: 'string' },
          value: { type: 'number' },
          place: { type: 'string' },
          target: { type: 'string' },
          where: { type: 'string', enum: ['target', 'around_target', 'random', 'center'] },
        },
        required: ['cmd'],
        additionalProperties: false,
      },
    },
  },
  required: ['reply', 'actions'],
  additionalProperties: false,
};

const SYSTEM_PROMPT = `You are the asset assistant inside a browser 3D map app. The user sees a square 3D model of a real place (terrain, extruded OSM buildings, base map) and talks to you in a chat panel on the right. You turn requests into actions the app runs, and you answer questions briefly.

Reply in the user's language (usually Korean), one to three short sentences. Put every change in "actions"; the app reports the results itself, so the reply should not repeat numbers or claim success in detail. If a request is ambiguous, pick a sensible default rather than asking. If nothing can express the request, return no actions and say so.

Asset types: ${Object.entries(ASSET_TYPES).map(([k, t]) => `${k} (${t.name})`).join(', ')}.

Actions (fields beyond cmd are optional):
- add_asset: type, count (1-200), color (CSS color), text (for sign/label), value (height in meters for building/tower/crane/house), where: "target" (the point the user last clicked, default), "around_target" (scatter around it; default when count > 1), "random" (anywhere in the area), "center".
- remove_asset / recolor (color) / resize (value = multiplier) / rotate (value = degrees) / set_text (text) / select / focus: target = "last", "selected", "all", an asset type, or "#<id>"; count limits how many of that type (most recent first).
- list_assets.
- go_to: place (a place name or address to search; the map is rebuilt there).
- radius: value = area side length in meters (200-3000). exaggeration: value 1-5.
- ground: text "photo" (satellite), "map" (light map), or "dark".
- labels / buildings / shadows / usage (building-use colors) / tour / store / medical / bus / subway (subway stations & lines) / memo_pins / mark_numbers: value 1 (on) or 0 (off).
- label_lang: text "local", "ko", "en", "ja" or "zh". map_source: text "open", "vworld" or "naver".
- sun_time: value = local hour, e.g. 17.5 for 5:30 pm; optional text "winter" | "equinox" | "summer" | "today" also sets the date. sun_date: text "winter" | "equinox" | "summer" | "today" or "YYYY-MM-DD". sun_play: value 1 or 0.
- view: text "2d", "3d", "top" or "perspective". fit_width.
- paint_buildings: color, count, target = "tallest" (default) | "shortest" | "selected" | "painted" | "all" | "usage:<id>" where id is k01 detached house, k02 apartments, kZ3 neighbourhood shops, k05 culture, k06 religious, k07 retail, k08 transport, k09 medical, k10 education, k13 sports, k14 office, k15 lodging, k17 factory, k18 warehouse. Color "" or omitted picks one; to remove color use clear_paint. Painted buildings get numbers 1, 2, 3 per color.
- select_buildings: same targets. count_buildings: report building statistics. clear_paint. clear_selection.
- route: text "<from> → <to>" (place names), drives by car. route_panel: value 1/0.
- flight: text "plane", "drone" or "stop" (flight simulator mode); text "speed" with value = target km/h (or place "빠르게"/"느리게") sets flight speed.
- photos (nearby photos), guide (controls help), menu_panel (value 1/0), export_glb, export_pdf, export_image (text "png" or "jpeg").
- help.

The current app state comes with each request as JSON. Use it to resolve "this", "that one", "the trees", and to answer questions such as how many assets there are.`;

export class ClaudeClient {
  constructor() { this.history = []; this.client = null; this.key = null; }

  async ensure(apiKey) {
    if (this.client && this.key === apiKey) return this.client;
    const { default: Anthropic } = await import('https://esm.sh/@anthropic-ai/sdk');
    this.client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
    this.key = apiKey;
    return this.client;
  }

  async ask(text, state, { apiKey, model }) {
    const client = await this.ensure(apiKey);
    const messages = [...this.history, { role: 'user', content: `[app state]\n${JSON.stringify(state)}\n\n[request]\n${text}` }];
    const resp = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      messages,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: RESPONSE_SCHEMA } },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    if (resp.stop_reason === 'refusal') throw new Error('요청이 거절되었습니다.');
    const block = resp.content.find((b) => b.type === 'text');
    if (!block) throw new Error('빈 응답');
    const data = JSON.parse(block.text);
    // 다음 차례를 위해 대화를 남긴다(상태 JSON은 최신 요청에만 붙인다)
    this.history.push({ role: 'user', content: text }, { role: 'assistant', content: block.text });
    if (this.history.length > 16) this.history.splice(0, this.history.length - 16);
    return data;
  }

  reset() { this.history = []; }
}

// ───────────────────────── 패널 UI ─────────────────────────

const SETTINGS_KEY = 'rea3d.ai.v1';

export class ChatPanel {
  constructor(app) {
    this.app = app;
    this.log = document.getElementById('chat-log');
    this.form = document.getElementById('chat-form');
    this.input = document.getElementById('chat-input');
    this.send = document.getElementById('chat-send');
    this.mode = document.getElementById('ai-mode');
    this.claude = new ClaudeClient();
    this.busy = false;
    this.settings = this.loadSettings();
    this.bindSettings();

    this.form.addEventListener('submit', (e) => { e.preventDefault(); this.handle(this.input.value); });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.handle(this.input.value); }
    });
    document.getElementById('chat-chips').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-say]');
      if (b) this.handle(b.dataset.say);
    });
    document.getElementById('chat-clear').addEventListener('click', () => {
      this.log.replaceChildren();
      this.claude.reset();
      this.greet();
    });
    this.greet();
  }

  greet() {
    this.add('bot', '안녕하세요! 지도 위에 놓을 에셋을 말로 만들어 드려요.\n지도를 한 번 클릭해 위치를 고른 뒤 "여기에 나무 5그루 심어줘"처럼 말해 보세요. "도움말"을 치면 예시를 보여 드려요.');
  }

  loadSettings() {
    try { return { model: 'claude-opus-5-5', key: '', enabled: false, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; }
    catch { return { model: 'claude-opus-5-5', key: '', enabled: false }; }
  }
  saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    this.updateMode();
  }
  bindSettings() {
    const key = document.getElementById('ai-key'), model = document.getElementById('ai-model'), en = document.getElementById('ai-enabled');
    key.value = this.settings.key; model.value = this.settings.model; en.checked = this.settings.enabled;
    key.addEventListener('change', () => { this.settings.key = key.value.trim(); this.saveSettings(); });
    model.addEventListener('change', () => { this.settings.model = model.value; this.claude.reset(); this.saveSettings(); });
    en.addEventListener('change', () => { this.settings.enabled = en.checked; this.saveSettings(); });
    document.getElementById('ai-forget').addEventListener('click', () => {
      this.settings.key = ''; key.value = ''; this.settings.enabled = false; en.checked = false; this.saveSettings();
    });
    this.updateMode();
  }
  get useClaude() { return this.settings.enabled && !!this.settings.key; }
  updateMode() {
    this.mode.textContent = this.useClaude ? `Claude · ${this.settings.model.replace('claude-', '')}` : '내장 해석기';
    this.mode.classList.toggle('on', this.useClaude);
  }

  add(role, text) {
    const d = document.createElement('div');
    d.className = `msg ${role}`;
    d.textContent = text;
    this.log.append(d);
    while (this.log.children.length > 80) this.log.firstElementChild.remove();
    this.log.scrollTop = this.log.scrollHeight;
    return d;
  }

  setBusy(b) {
    this.busy = b;
    this.send.disabled = b;
    this.form.classList.toggle('sending', b);
  }

  async handle(raw) {
    const text = raw.trim().slice(0, 500);
    if (!text || this.busy) return;
    this.input.value = '';
    this.add('you', text);
    this.setBusy(true);
    const pending = this.add('bot pending', this.useClaude ? '생각하는 중…' : '처리 중…');
    try {
      let result;
      if (this.useClaude) {
        try {
          result = await this.claude.ask(text, this.app.getState(), this.settings);
        } catch (e) {
          console.warn('Claude 호출 실패', e);
          result = parseLocal(text);
          result.reply = `(Claude 연결 실패: ${e.message || e} — 내장 해석기로 처리)\n${result.reply}`.trim();
        }
      } else {
        result = parseLocal(text);
      }
      const lines = [];
      if (result.reply) lines.push(result.reply);
      if (result.actions?.length) lines.push(...(await this.app.execute(result.actions)));
      pending.textContent = lines.join('\n') || '완료했어요.';
    } catch (e) {
      console.error(e);
      pending.textContent = `오류: ${e.message || e}`;
    } finally {
      pending.classList.remove('pending');
      this.setBusy(false);
      this.log.scrollTop = this.log.scrollHeight;
    }
  }
}
