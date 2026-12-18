// 내장 해석기 점검: node test/parser.test.mjs
import { parseLocal } from '../js/chat.js';

const cases = [
  ['png로 저장해줘', { cmd: 'export_image', text: 'png' }],
  ['지도를 jpeg 이미지로 저장', { cmd: 'export_image', text: 'jpeg' }],
  ['비행 속도 200으로 해줘', { cmd: 'flight', text: 'speed', value: 200 }],
  ['비행기 속도 느리게', { cmd: 'flight', text: 'speed', place: '느리게' }],
  ['건물을 2D로 보여줘', { cmd: 'buildings', text: '2d' }],
  ['건물 3D 입체로', { cmd: 'buildings', text: '3d' }],
  ['지하철 역과 노선을 표시해줘', { cmd: 'subway', value: 1 }],
  ['지하철 노선 꺼줘', { cmd: 'subway', value: 0 }],
  ['비행 모드 시작', { cmd: 'flight', text: 'plane' }],
  ['드론 날려줘', { cmd: 'flight', text: 'drone' }],
  ['비행기 타고 날아보자', { cmd: 'flight', text: 'plane' }],
  ['비행 모드 끝내줘', { cmd: 'flight', text: 'stop' }],
  ['나무 10그루 심어줘', { cmd: 'add_asset', type: 'tree', count: 10, where: 'around_target' }],
  ['빨간 자동차 3대 추가', { cmd: 'add_asset', type: 'car', count: 3, color: 'red' }],
  ['여기에 100m 타워 세워줘', { cmd: 'add_asset', type: 'tower', value: 100, count: 1 }],
  ["'카페' 표지판 놓아줘", { cmd: 'add_asset', type: 'sign', text: '카페' }],
  ['만남의 장소라고 라벨 붙여줘', { cmd: 'add_asset', type: 'label', text: '만남의 장소' }],
  ['소나무 다섯 그루 곳곳에 심어', { cmd: 'add_asset', type: 'pine', count: 5, where: 'random' }],
  ['파란 버스 두 대', { cmd: 'add_asset', type: 'bus', count: 2 }],
  ['선택한 거 파란색으로 바꿔', { cmd: 'recolor', target: 'selected' }],
  ['나무 전부 지워', { cmd: 'remove_asset', target: 'tree' }],
  ['모두 삭제', { cmd: 'remove_asset', target: 'all' }],
  ['마지막 거 지워줘', { cmd: 'remove_asset', target: 'last' }],
  ['크게', { cmd: 'resize', value: 1.5 }],
  ['90도 회전', { cmd: 'rotate', value: 90 }],
  ['강남역으로 가줘', { cmd: 'go_to', place: '강남역' }],
  ['부산 해운대 이동', { cmd: 'go_to', place: '부산 해운대' }],
  ['범위 1.2km', { cmd: 'radius', value: 1200 }],
  ['오후 5시 반', { cmd: 'sun_time', value: 17.5 }],
  ['다크 지도', { cmd: 'ground', value: 'dark' }],
  ['위성으로', { cmd: 'ground', value: 'photo' }],
  ['그림자 꺼', { cmd: 'shadows', value: 0 }],
  ['건물 숨겨', { cmd: 'buildings', value: 0 }],
  ['지형 3배', { cmd: 'exaggeration', value: 3 }],
  ['목록', { cmd: 'list_assets' }],
  ['GLB 저장', { cmd: 'export_glb' }],
  ['위에서 보기', { cmd: 'view', value: 'top' }],
  ['add 5 trees', { cmd: 'add_asset', type: 'tree', count: 5 }],
  ['가장 높은 건물 5개 파랗게 칠해줘', { cmd: 'paint_buildings', target: 'tallest', count: 5, color: '#2f6fe0' }],
  ['아파트 전부 노랗게 칠해', { cmd: 'paint_buildings', target: 'usage:k02' }],
  ['선택한 건물 초록으로 칠해', { cmd: 'paint_buildings', target: 'selected' }],
  ['가장 낮은 건물 3개 골라줘', { cmd: 'select_buildings', target: 'shortest', count: 3 }],
  ['건물 색 다 지워', { cmd: 'clear_paint' }],
  ['건물 몇 개야?', { cmd: 'count_buildings' }],
  ['건물 용도 보여줘', { cmd: 'usage', value: 1 }],
  ['관광 정보 켜줘', { cmd: 'tour', value: 1 }],
  ['병원 보여줘', { cmd: 'medical', value: 1 }],
  ['상가 꺼', { cmd: 'store', value: 0 }],
  ['버스 정류장 표시', { cmd: 'bus', value: 1 }],
  ['지도 글자 영어로', { cmd: 'label_lang', text: 'en' }],
  ['2D로 보여줘', { cmd: 'view', text: '2d' }],
  ['동지 오후 3시', { cmd: 'sun_time', value: 15, text: 'winter' }],
  ['하지', { cmd: 'sun_date', text: 'summer' }],
  ['하루 재생', { cmd: 'sun_play', value: 1 }],
  ['길찾기 강남역 → 역삼역', { cmd: 'route', text: '강남역 → 역삼역' }],
  ['서울역에서 시청까지 가는 길', { cmd: 'route', text: '서울역 → 시청' }],
  ['주변 사진 보여줘', { cmd: 'photos' }],
  ['PDF 저장', { cmd: 'export_pdf' }],
  ['일반지도로', { cmd: 'ground', value: 'map' }],
  ['여기에 빌딩 세워줘', { cmd: 'add_asset', type: 'building' }],
];

let fail = 0;
for (const [input, want] of cases) {
  const got = parseLocal(input).actions[0] ?? {};
  const bad = Object.entries(want).filter(([k, v]) => got[k] !== v);
  if (bad.length) { fail++; console.log(`✗ ${input}\n   want ${JSON.stringify(want)}\n   got  ${JSON.stringify(got)}`); }
  else console.log(`✓ ${input}`);
}
console.log(`\n${cases.length - fail}/${cases.length} 통과`);
process.exit(fail ? 1 : 0);
