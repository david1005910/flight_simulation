// 분류표: 건물 용도(건축법 용도 분류에 맞춤), 관광·상가·의료 카테고리, 지점(POI) 분류 규칙.
// 공개 데이터(OpenMapTiles poi·landuse, OSM building 태그)와 공공데이터(건축물대장·TourAPI·소상공인·심평원)를 같은 칸으로 모은다.

export const USAGE = [
  { id: 'k01', ko: '단독주택', en: 'Detached house', color: '#FFE6C2' },
  { id: 'k02', ko: '공동주택', en: 'Multi-unit housing', color: '#FFD49E' },
  { id: 'kZ3', ko: '근린생활시설', en: 'Neighbourhood facility', color: '#FFC4B8' },
  { id: 'k05', ko: '문화및집회시설', en: 'Cultural & assembly', color: '#E4D3FF' },
  { id: 'k06', ko: '종교시설', en: 'Religious', color: '#D6CCF7' },
  { id: 'k07', ko: '판매시설', en: 'Retail', color: '#FFCBE4' },
  { id: 'k08', ko: '운수시설', en: 'Transport', color: '#C4DCFF' },
  { id: 'k09', ko: '의료시설', en: 'Medical', color: '#FFBDD3' },
  { id: 'k10', ko: '교육연구시설', en: 'Education & research', color: '#BDE8FF' },
  { id: 'k11', ko: '노유자시설', en: 'Care facility', color: '#C6F3DF' },
  { id: 'k13', ko: '운동시설', en: 'Sports', color: '#D5F3C0' },
  { id: 'k14', ko: '업무시설', en: 'Office', color: '#C9D5FF' },
  { id: 'k15', ko: '숙박시설', en: 'Lodging', color: '#F9D9F1' },
  { id: 'k16', ko: '위락시설', en: 'Entertainment', color: '#EDC9F4' },
  { id: 'k17', ko: '공장', en: 'Factory', color: '#EDE6C0' },
  { id: 'k18', ko: '창고시설', en: 'Warehouse', color: '#F3EADB' },
  { id: 'k20', ko: '자동차관련시설', en: 'Automotive', color: '#D9E0EB' },
  { id: 'k23', ko: '교정및군사시설', en: 'Correctional & military', color: '#D0E2BC' },
  { id: 'k25', ko: '발전시설', en: 'Power', color: '#FFF5BA' },
  { id: 'k27', ko: '관광휴게시설', en: 'Tourist & rest', color: '#C2F2EC' },
  { id: 'k29', ko: '장례시설', en: 'Funeral', color: '#D8DBE2' },
  { id: 'unknown', ko: '정보 없음', en: 'No information', color: '#F3F3F3' },
];
export const USAGE_BY_ID = Object.fromEntries(USAGE.map((u) => [u.id, u]));

/** 건축물대장 주용도 이름 → 용도 칸 */
export function usageFromRegister(name = '') {
  const n = name.replace(/\s/g, '');
  const rules = [
    [/단독주택|다가구|다중주택|공관/, 'k01'], [/공동주택|아파트|연립|다세대|기숙사/, 'k02'],
    [/근린생활/, 'kZ3'], [/문화및집회/, 'k05'], [/종교/, 'k06'], [/판매/, 'k07'], [/운수/, 'k08'],
    [/의료/, 'k09'], [/교육연구/, 'k10'], [/노유자/, 'k11'], [/운동/, 'k13'], [/업무/, 'k14'],
    [/숙박/, 'k15'], [/위락/, 'k16'], [/공장/, 'k17'], [/창고/, 'k18'], [/자동차/, 'k20'],
    [/교정|군사|국방/, 'k23'], [/발전/, 'k25'], [/관광휴게/, 'k27'], [/장례|묘지/, 'k29'],
  ];
  for (const [re, id] of rules) if (re.test(n)) return id;
  return null;
}

/** OSM building 태그 → 용도 칸 (Overpass로 보충할 때) */
export function usageFromOsmTags(t = {}) {
  const b = t.building;
  const map = {
    house: 'k01', detached: 'k01', bungalow: 'k01', semidetached_house: 'k01', farm: 'k01', hut: 'k01',
    apartments: 'k02', residential: 'k02', dormitory: 'k02', terrace: 'k02',
    retail: 'k07', supermarket: 'k07', kiosk: 'kZ3', commercial: 'k14', office: 'k14', government: 'k14', public: 'k14', civic: 'k14', bank: 'k14',
    church: 'k06', cathedral: 'k06', chapel: 'k06', temple: 'k06', mosque: 'k06', shrine: 'k06', synagogue: 'k06', religious: 'k06',
    train_station: 'k08', transportation: 'k08', hospital: 'k09', clinic: 'k09',
    school: 'k10', university: 'k10', college: 'k10', kindergarten: 'k11',
    sports_hall: 'k13', stadium: 'k13', sports_centre: 'k13', hotel: 'k15',
    industrial: 'k17', factory: 'k17', manufacture: 'k17', warehouse: 'k18', storage_tank: 'k18',
    parking: 'k20', garage: 'k20', garages: 'k20', carport: 'k20', military: 'k23', barracks: 'k23',
    power: 'k25', transformer_tower: 'k25', museum: 'k05', theatre: 'k05', cinema: 'k05',
  };
  if (b && map[b]) return map[b];
  const am = t.amenity;
  const amap = { hospital: 'k09', clinic: 'k09', school: 'k10', university: 'k10', college: 'k10', kindergarten: 'k11', place_of_worship: 'k06', townhall: 'k14', police: 'k14', fire_station: 'k14', theatre: 'k05', cinema: 'k05', parking: 'k20' };
  if (am && amap[am]) return amap[am];
  if (t.shop) return t.shop === 'mall' || t.shop === 'department_store' ? 'k07' : 'kZ3';
  if (t.office) return 'k14';
  if (t.tourism === 'hotel' || t.tourism === 'motel' || t.tourism === 'hostel') return 'k15';
  return null;
}

/** OpenMapTiles poi 의 class/subclass → 건물 용도 칸 (건물 안 지점들로 용도를 어림) */
export function usageFromPoi(cls, sub) {
  if (['restaurant', 'fast_food', 'cafe', 'bar', 'beer', 'bakery', 'ice_cream', 'hairdresser', 'laundry', 'shop', 'grocery', 'alcohol_shop', 'pharmacy', 'doctors', 'dentist', 'post', 'clothing_store', 'butcher', 'veterinary'].includes(cls)) {
    if (sub === 'supermarket' || sub === 'department_store' || sub === 'mall') return 'k07';
    return 'kZ3';
  }
  if (cls === 'hospital') return sub === 'clinic' ? 'kZ3' : 'k09';
  if (['museum', 'art_gallery', 'theatre', 'cinema', 'music'].includes(cls) || sub === 'community_centre' || sub === 'arts_centre') return 'k05';
  if (cls === 'place_of_worship') return 'k06';
  if (['school', 'college', 'library'].includes(cls)) return sub === 'kindergarten' ? 'k11' : 'k10';
  if (['office', 'town_hall', 'police', 'bank', 'fire_station'].includes(cls)) return 'k14';
  if (cls === 'lodging') return 'k15';
  if (['sports_centre', 'stadium', 'swimming'].includes(cls)) return 'k13';
  if (cls === 'railway' && sub !== 'subway') return 'k08';
  if (['car', 'fuel'].includes(cls) || sub === 'parking') return 'k20';
  if (cls === 'attraction' || cls === 'castle') return 'k27';
  return null;
}

/** landuse 폴리곤 class → 용도 칸 (건물 안에 지점이 없을 때 쓰는 마지막 어림값) */
export function usageFromLanduse(cls, height) {
  if (cls === 'residential') return height >= 13 ? 'k02' : 'k01';
  if (cls === 'commercial') return 'k14';
  if (cls === 'retail') return 'k07';
  if (cls === 'industrial') return 'k17';
  if (['school', 'university', 'college', 'kindergarten'].includes(cls)) return 'k10';
  if (cls === 'hospital') return 'k09';
  if (cls === 'military') return 'k23';
  if (cls === 'railway') return 'k08';
  if (cls === 'cemetery') return 'k29';
  return null;
}

// ── 지점(POI) 레이어 ──
export const TOUR_CATS = [
  { id: 'attraction', ko: '관광지', en: 'Attractions', icon: '🏞️' },
  { id: 'culture', ko: '문화시설', en: 'Cultural facilities', icon: '🏛️' },
  { id: 'festival', ko: '축제·행사', en: 'Festivals & events', icon: '🎉', govOnly: true },
  { id: 'course', ko: '여행코스', en: 'Tour routes', icon: '🧭', govOnly: true },
  { id: 'leisure', ko: '레포츠', en: 'Leisure & sports', icon: '⛳' },
  { id: 'lodging', ko: '숙박', en: 'Lodging', icon: '🏨' },
  { id: 'shopping', ko: '쇼핑', en: 'Shopping', icon: '🛍️' },
  { id: 'food', ko: '음식점', en: 'Restaurants', icon: '🍴' },
];
export const STORE_CATS = [
  { id: 'food', ko: '음식', en: 'Food & drink', color: '#FFB48F' },
  { id: 'retail', ko: '소매', en: 'Retail', color: '#F7A8C8' },
  { id: 'service', ko: '생활서비스', en: 'Services', color: '#A6C8F0' },
  { id: 'health', ko: '보건의료', en: 'Health', color: '#F4A3A3' },
  { id: 'lodging', ko: '숙박', en: 'Lodging', color: '#E4B5E0' },
  { id: 'realestate', ko: '부동산', en: 'Real estate', color: '#D6CFA2' },
  { id: 'education', ko: '교육', en: 'Education', color: '#B3E0A8' },
  { id: 'leisure', ko: '예술·스포츠', en: 'Arts & sports', color: '#CDB4F0' },
  { id: 'other', ko: '기타', en: 'Other', color: '#CBD2D6' },
];
export const MED_KINDS = [
  { id: 'hospital', ko: '병원', en: 'Hospitals', color: '#F4A3A3', icon: '🏥' },
  { id: 'clinic', ko: '의원', en: 'Clinics', color: '#FFC2A1', icon: '🩺' },
  { id: 'dentist', ko: '치과', en: 'Dentists', color: '#A6C8F0', icon: '🦷' },
  { id: 'oriental', ko: '한의원', en: 'Korean medicine', color: '#B3E0A8', icon: '🌿' },
  { id: 'pharmacy', ko: '약국', en: 'Pharmacies', color: '#9EDFD5', icon: '💊' },
];

/** OpenMapTiles poi → 레이어 분류 { tour, store, med, bus } (해당 없으면 키 없음) */
export function classifyPoi(cls, sub, name = '') {
  const r = {};
  if (['attraction', 'castle', 'monument', 'zoo', 'aquarium'].includes(cls) || sub === 'viewpoint' || sub === 'memorial') r.tour = 'attraction';
  else if (['museum', 'art_gallery', 'theatre', 'cinema', 'music'].includes(cls) || sub === 'arts_centre') r.tour = 'culture';
  else if (['sports_centre', 'stadium', 'swimming', 'golf'].includes(cls) || sub === 'water_park') r.tour = 'leisure';
  else if (cls === 'lodging') r.tour = 'lodging';
  else if (['clothing_store', 'gift'].includes(cls) || ['mall', 'department_store', 'gift', 'souvenir'].includes(sub)) r.tour = 'shopping';
  else if (['restaurant', 'fast_food', 'cafe', 'bar', 'beer', 'bakery', 'ice_cream'].includes(cls)) r.tour = 'food';

  if (['restaurant', 'fast_food', 'cafe', 'bar', 'beer', 'bakery', 'ice_cream'].includes(cls)) r.store = 'food';
  else if (['shop', 'grocery', 'clothing_store', 'alcohol_shop', 'butcher', 'gift'].includes(cls)) r.store = 'retail';
  else if (['hairdresser', 'laundry', 'car', 'post', 'bank'].includes(cls) || sub === 'beauty') r.store = 'service';
  else if (['pharmacy', 'doctors', 'dentist', 'veterinary'].includes(cls) || (cls === 'hospital' && sub === 'clinic')) r.store = 'health';
  else if (cls === 'lodging') r.store = 'lodging';
  else if (cls === 'office' && sub === 'estate_agent') r.store = 'realestate';
  else if (['sports_centre', 'music', 'cinema'].includes(cls)) r.store = 'leisure';

  if (cls === 'pharmacy') r.med = 'pharmacy';
  else if (cls === 'dentist' || /치과/.test(name)) r.med = 'dentist';
  else if (/한의원|한방/.test(name) && (cls === 'doctors' || cls === 'hospital')) r.med = 'oriental';
  else if (cls === 'doctors' || (cls === 'hospital' && sub === 'clinic') || (cls === 'hospital' && /의원$/.test(name))) r.med = 'clinic';
  else if (cls === 'hospital') r.med = 'hospital';

  if (cls === 'bus' && (sub === 'bus_stop' || sub === 'bus_station')) r.bus = sub;
  return r;
}

/** 소상공인 상가정보 대분류 이름 → 상가 칸 */
export function storeCatFromSbiz(large = '') {
  if (/음식/.test(large)) return 'food';
  if (/소매/.test(large)) return 'retail';
  if (/보건|의료/.test(large)) return 'health';
  if (/숙박/.test(large)) return 'lodging';
  if (/부동산/.test(large)) return 'realestate';
  if (/교육/.test(large)) return 'education';
  if (/예술|스포츠|여가/.test(large)) return 'leisure';
  if (/서비스|수리|개인|시설관리|과학/.test(large)) return 'service';
  return 'other';
}

export const PAINT_COLORS = [
  { id: 'violet', ko: '보라', color: '#C9A7F2' }, { id: 'teal', ko: '청록', color: '#8FDCCF' },
  { id: 'blue', ko: '파랑', color: '#9EC5F7' }, { id: 'green', ko: '초록', color: '#A8E0A0' },
  { id: 'gold', ko: '금빛', color: '#F5D58A' }, { id: 'pink', ko: '분홍', color: '#F7AFCF' },
  { id: 'orange', ko: '주황', color: '#FFC49A' }, { id: 'yellow', ko: '노랑', color: '#FFF09A' },
  { id: 'coral', ko: '빨강', color: '#FF9E9E' }, { id: 'white', ko: '흰색', color: '#FFFFFF' },
];

/** 아무 CSS 색 → 가장 가까운 칠하기 색 id (대화창에서 '빨갛게' 등) */
export function nearestPaint(css) {
  const c = document.createElement('canvas').getContext('2d');
  c.fillStyle = '#000'; c.fillStyle = css;
  const hex = c.fillStyle;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const [r, g, b] = rgb(hex);
  let best = null, bd = Infinity;
  for (const p of PAINT_COLORS) {
    const [pr, pg, pb] = rgb(p.color);
    const d = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  if (bd < 20000) return best.id;
  const mix = (v) => Math.round(v + (255 - v) * 0.55).toString(16).padStart(2, '0');
  return `#${mix(r)}${mix(g)}${mix(b)}`;
}
export const paintColor = (id) => PAINT_COLORS.find((p) => p.id === id)?.color ?? id;
