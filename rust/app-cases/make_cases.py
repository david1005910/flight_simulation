#!/usr/bin/env python3
"""녹화 입력과 가짜 바깥 응답을 만든다 (rust/DECISIONS.md ADR-003).
실행: python3 rust/app-cases/make_cases.py  →  fixtures/*.json, inputs.jsonl, record.sh"""
import json, os, urllib.parse as up
D = os.path.dirname(os.path.abspath(__file__))
F = os.path.join(D, 'fixtures'); os.makedirs(F, exist_ok=True)
def fx(name, obj):
    with open(os.path.join(F, name), 'w', encoding='utf-8') as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False))
    return f'@rust/app-cases/fixtures/{name}'
def dg(items, code='00', msg='NORMAL SERVICE.'):
    return {"response": {"header": {"resultCode": code, "resultMsg": msg}, "body": {"items": {"item": items}, "totalCount": 1}}}

rules = []   # (method path pattern, status, body)  — 먼저 맞는 규칙이 이긴다
def rule(pat, status, body): rules.append(f'{pat}={status} {body}')

# ── 공통 실패 꼴 ──
rule('GET /*ZZNONE*', 200, '{}')
rule('GET /*ZZ500*', 500, 'internal error page')
rule('GET /*ZZHTML*', 200, '<html>not json</html>')
# ── 브이월드 ──
rule('GET /api.vworld.kr/req/search*type=place*', 200, fx('vw-place.json', {"response": {"status": "OK", "result": {"items": [
    {"title": "서울역", "category": "교통시설>철도시설>기차역", "address": {"road": "서울특별시 용산구 한강대로 405", "parcel": "서울특별시 용산구 동자동 43-205"}, "point": {"x": "126.970833", "y": "37.554722"}},
    {"title": "서울역 버스환승센터", "category": "교통시설>버스>버스정류장", "address": {"road": "서울특별시 중구 한강대로 410"}, "point": {"x": "126.9722", "y": "37.5558"}},
    {"title": "서울역 롯데마트", "category": "쇼핑>대형마트", "address": {"parcel": "서울특별시 중구 봉래동2가 122"}, "point": {"x": "126.9701", "y": "37.5562"}},
    {"title": "좌표없음", "category": "기타", "address": {}, "point": {}}]}}}))
rule('GET /api.vworld.kr/req/search*type=district*', 200, fx('vw-district.json', {"response": {"status": "OK", "result": {"items": [{"title": "서울특별시 중구 회현동", "point": {"x": "126.98", "y": "37.557"}}]}}}))
rule('GET /api.vworld.kr/req/search*category=road*', 200, fx('vw-road.json', {"response": {"status": "OK", "result": {"items": [{"address": {"road": "서울특별시 중구 세종대로 110", "bldnm": "서울특별시청"}, "point": {"x": "126.978388", "y": "37.566610"}}]}}}))
rule('GET /api.vworld.kr/req/search*category=parcel*', 200, fx('vw-parcel.json', {"response": {"status": "NOT_FOUND"}}))
rule('GET /api.vworld.kr/req/address*point=126.1%2C33.1*', 500, 'vworld down')
rule('GET /api.vworld.kr/req/address*', 200, fx('vw-address.json', {"response": {"status": "OK", "result": [{"type": "road", "text": "서울특별시 중구 세종대로 110"}, {"type": "parcel", "text": "서울특별시 중구 태평로1가 31"}]}}))
rule('GET /api.vworld.kr/req/data*POINT%28126.9+37.1%29*', 200, fx('vw-nopnu.json', {"response": {"status": "NOT_FOUND", "result": {"featureCollection": {"features": []}}}}))
rule('GET /api.vworld.kr/req/data*POINT%28126.9+37.2%29*', 200, fx('vw-pnu-limit.json', {"response": {"result": {"featureCollection": {"features": [{"properties": {"pnu": "4113510900100010000", "addr": "경기도 성남시 분당구 정자동 1"}}]}}}}))
rule('GET /api.vworld.kr/req/data*POINT%28126.9+37.3%29*', 200, fx('vw-pnu-busy.json', {"response": {"result": {"featureCollection": {"features": [{"properties": {"pnu": "2611010100200010001", "addr": "부산광역시 중구 중앙동1가 산1-1"}}]}}}}))
rule('GET /api.vworld.kr/req/data*', 200, fx('vw-pnu.json', {"response": {"result": {"featureCollection": {"features": [{"properties": {"pnu": "1114010300100310000", "addr": "서울특별시 중구 태평로1가 31"}}]}}}}))
rule('GET /api.vworld.kr/req/wmts/*/Base/17/*', 302, '')
rule('GET /api.vworld.kr/req/wmts/*', 200, fx('tile.png', '\x89PNG fake'))
# ── 공공데이터포털 ──
rule('GET /apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo*sigunguCd=41135*', 200, fx('reg-limit.json', dg([], '22', 'LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR')))
rule('GET /apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo*sigunguCd=26110*', 200, fx('reg-busy.json', dg([], '99', 'ResourceLimit: connection pool exhausted')))
rule('GET /apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo*', 200, fx('reg-ok.json', dg({"bldNm": "서울특별시청 ", "dongNm": " ", "mainPurpsCdNm": "업무시설", "etcPurps": "청사", "grndFlrCnt": "13", "ugrndFlrCnt": "5", "heit": "68.6", "totArea": "90787.3", "useAprDay": "20120831", "strctCdNm": "철골철근콘크리트구조", "platPlc": "서울특별시 중구 태평로1가 31번지"})))
rule('GET /apis.data.go.kr/B551011/KorService2/locationBasedList2*contentTypeId=15*', 200, fx('tour-empty.json', {"response": {"header": {"resultCode": "0000", "resultMsg": "OK"}, "body": {"items": ""}}}))
rule('GET /apis.data.go.kr/B551011/KorService2/locationBasedList2*mapY=35.1*', 200, fx('tour-err.json', dg([], '30', 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR')))
rule('GET /apis.data.go.kr/B551011/KorService2/locationBasedList2*', 200, fx('tour.json', dg([
    {"contentid": "126508", "contenttypeid": "12", "title": "경복궁", "mapx": "126.9770162", "mapy": "37.5788407", "addr1": "서울특별시 종로구 사직로 161", "addr2": "", "tel": "02-3700-3900", "firstimage": "http://tong.visitkorea.or.kr/a.jpg", "firstimage2": "http://tong.visitkorea.or.kr/a_s.jpg", "dist": "850.5"},
    {"contentid": "264337", "contenttypeid": "39", "title": "토속촌", "mapx": "126.9706", "mapy": "37.5778", "addr1": "서울특별시 종로구 자하문로5길 5", "addr2": "(체부동)", "tel": "", "firstimage": "", "firstimage2": "http://tong.visitkorea.or.kr/b_s.jpg", "dist": "120.2"},
    {"contentid": "999", "contenttypeid": "77", "title": "좌표없음", "mapx": "", "mapy": "x", "dist": "5"}])))
rule('GET /apis.data.go.kr/B551011/KorService2/detailImage2*contentId=126508*', 200, fx('img1.json', dg([{"originimgurl": "http://tong.visitkorea.or.kr/a.jpg", "smallimageurl": "http://tong.visitkorea.or.kr/a_s.jpg"}, {"originimgurl": "https://tong.visitkorea.or.kr/c.jpg", "smallimageurl": ""}])))
rule('GET /apis.data.go.kr/B551011/KorService2/detailImage2*', 200, fx('img-none.json', {"response": {"header": {"resultCode": "0000"}, "body": {"items": ""}}}))
rule('GET /apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius*', 200, fx('store.json', {"header": {"resultCode": "00"}, "body": {"items": [
    {"bizesId": "MA0101", "bizesNm": "스타벅스", "brchNm": "시청점", "indsLclsNm": "음식", "indsMclsNm": "비알코올", "indsSclsNm": "카페", "lat": "37.5665", "lon": "126.978", "rdnmAdr": "서울 중구 세종대로 110", "flrNo": "1"},
    {"bizesId": "MA0102", "bizesNm": "김밥천국", "brchNm": "", "indsLclsNm": "음식", "indsMclsNm": "분식", "indsSclsNm": "김밥", "lat": "37.5661", "lon": "126.9771", "lnoAdr": "서울 중구 태평로1가 12"}]}}))
rule('GET /apis.data.go.kr/B551182/pharmacyInfoService/getParmacyBasisList*radius=999*', 200, fx('pharm-err.json', dg([], '99', 'pool busy')))
rule('GET /apis.data.go.kr/B551182/pharmacyInfoService/getParmacyBasisList*', 200, fx('pharm.json', dg([{"ykiho": "P1", "yadmNm": "시청약국", "YPos": "37.566", "XPos": "126.977", "addr": "서울 중구", "telno": "02-1"}])))
rule('GET /apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList*radius=888*', 200, fx('hosp-busy.json', dg([], '99', 'ResourceLimit')))
rule('GET /apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList*', 200, fx('hosp.json', dg([
    {"ykiho": "H1", "yadmNm": "서울대학교병원", "clCdNm": "상급종합", "YPos": "37.5797", "XPos": "126.9990", "addr": "서울 종로구 대학로 101", "telno": "1588-5700", "hospUrl": "http://www.snuh.org", "drTotCnt": "1500"},
    {"ykiho": "H2", "yadmNm": "미소치과의원", "clCdNm": "치과의원", "YPos": "37.566", "XPos": "126.978", "drTotCnt": "0"},
    {"ykiho": "H3", "yadmNm": "경희한의원", "clCdNm": "한의원", "YPos": "37.567", "XPos": "126.979"},
    {"ykiho": "H4", "yadmNm": "연세내과의원", "clCdNm": "의원", "YPos": "37.568", "XPos": "126.976"},
    {"ykiho": "H5", "yadmNm": "좌표없음병원", "clCdNm": "병원"}])))
# ── 서울 지하철·버스 ──
rule('GET /swopenapi.seoul.go.kr/*/%EC%97%86%EB%8A%94', 200, fx('subway-none.json', {"errorMessage": {"status": 200, "code": "INFO-200", "message": "해당하는 데이터가 없습니다."}}))
rule('GET /swopenapi.seoul.go.kr/*/ERRCASE', 200, fx('subway-err.json', {"status": 500, "code": "ERROR-337", "message": "데이터로딩 오류입니다."}))
rule('GET /swopenapi.seoul.go.kr/*', 200, fx('subway-ok.json', {"errorMessage": {"status": 200, "code": "INFO-000", "message": "정상 처리되었습니다."}, "realtimeArrivalList": [
    {"subwayId": "1002", "updnLine": "내선", "trainLineNm": "성수행 - 을지로입구방면", "btrainSttus": "일반", "barvlDt": "120", "arvlMsg2": "2분 후", "arvlMsg3": "충정로", "lstcarAt": "0"},
    {"subwayId": "1032", "updnLine": "상행", "trainLineNm": "운정중앙행", "btrainSttus": "급행", "barvlDt": "0", "arvlMsg2": "서울역 도착", "arvlMsg3": "서울역", "lstcarAt": "1"},
    {"subwayId": "1099", "barvlDt": "x"}]}))
rule('GET /ws.bus.go.kr/api/rest/stationinfo/getStationByPos*', 200, fx('bus-stops.json', {"msgHeader": {"headerCd": "0"}, "msgBody": {"itemList": [{"arsId": "02001", "stationNm": "시청앞", "gpsX": "126.9779", "gpsY": "37.5651"}, {"arsId": "02002", "stationNm": "좌표없음", "gpsX": "", "gpsY": ""}]}}))
rule('GET /ws.bus.go.kr/api/rest/stationinfo/getStationByUid*', 200, fx('bus-arr.json', {"msgBody": {"itemList": [
    {"rtNm": "402", "busRouteId": "100100063", "routeType": "3", "adirection": "광화문", "nxtStn": "서울역", "arrmsg1": "3분후[1번째 전]", "arrmsg2": "12분후[6번째 전]", "arrmsgSec1": "180", "arrmsgSec2": "720", "busType1": "1", "busType2": "0", "congestion1": "3", "congestion2": "0", "isLast1": "0", "plainNo1": "서울74사1234", "firstTm": "0430  ", "lastTm": "20261219223000", "term": "8", "stId": "100000001"},
    {"rtNm": "N26", "busRouteId": "100100500", "routeType": "x", "arrmsg1": "출발대기", "arrmsg2": "운행종료", "arrmsgSec1": "0", "firstTm": "", "lastTm": "abc", "isLast1": "1"}]}}))
rule('GET /ws.bus.go.kr/api/rest/busRouteInfo/getRouteInfo*busRouteId=999*', 200, fx('route-none.json', {"msgBody": {"itemList": []}}))
rule('GET /ws.bus.go.kr/api/rest/busRouteInfo/getRouteInfo*', 200, fx('route-info.json', {"msgBody": {"itemList": [{"busRouteNm": "402", "routeType": "3", "stStationNm": "장지공영차고지", "edStationNm": "광화문", "term": "8", "firstBusTm": "20261219040000", "lastBusTm": "2230", "length": "37.5", "corpNm": "송파상운"}]}}))
rule('GET /ws.bus.go.kr/api/rest/busRouteInfo/getRoutePath*', 200, fx('route-path.json', {"msgBody": {"itemList": [{"gpsX": "127.12", "gpsY": "37.48"}, {"gpsX": "126.97", "gpsY": "37.57"}, {"gpsX": "", "gpsY": "37.5"}]}}))
rule('GET /ws.bus.go.kr/api/rest/buspos/getBusPosByRtid*', 200, fx('bus-pos.json', {"msgBody": {"itemList": [{"vehId": "111", "plainNo": "서울74사1234", "gpsX": "126.98", "gpsY": "37.56", "busType": "1", "congetion": "4", "isFullFlag": "0", "islastyn": "1", "stopFlag": "1"}, {"vehId": "112", "gpsY": "nope"}]}}))
# ── 네이버 ──
rule('GET /maps.apigw.ntruss.com/map-direction/v1/driving*goal=127%2C37*', 200, fx('drive-none.json', {"code": 1, "message": "출발지와 도착지가 동일합니다. 확인 후 다시 지정해주세요."}))
rule('GET /maps.apigw.ntruss.com/map-direction/v1/driving*goal=128%2C36*', 200, fx('drive-nomsg.json', {"code": 2}))
rule('GET /maps.apigw.ntruss.com/map-direction/v1/driving*', 200, fx('drive.json', {"code": 0, "route": {"trafast": [{"summary": {"distance": 4321, "duration": 754321, "tollFare": 0}, "path": [[126.9707, 37.5547], [126.978, 37.5665]]}]}}))
rule('GET /maps.apigw.ntruss.com/map-static/*', 200, fx('static.png', '\x89PNG fake'))
# ── OSM·위키 ──
rule('GET /nominatim.openstreetmap.org/reverse*', 200, fx('nomi-rev.json', {"name": "중문관광단지", "address": {"province": "제주특별자치도", "city": "서귀포시", "road": "중문관광로", "house_number": "72", "suburb": "중문동", "neighbourhood": "대포동"}}))
rule('GET /nominatim.openstreetmap.org/search*', 200, fx('nomi.json', [
    {"name": "서울역", "display_name": "서울역, 한강대로, 동자동, 용산구, 서울특별시, 04320, 대한민국", "category": "railway", "type": "station", "importance": 0.62, "lat": "37.5546", "lon": "126.9706"},
    {"name": "", "display_name": "서울역 버스환승센터, 한강대로, 서울특별시", "category": "highway", "type": "bus_stop", "importance": "0.1", "lat": "37.5557", "lon": "126.9721"},
    {"name": "중구", "display_name": "중구, 서울특별시, 대한민국", "category": "boundary", "type": "administrative", "lat": "37.5641", "lon": "126.9979"}]))
rule('GET /photon.komoot.io/api/*osm_tag=railway*', 200, fx('photon-rail.json', {"features": [{"properties": {"name": "Seoul Station", "osm_key": "railway", "osm_value": "station", "city": "서울특별시", "district": "용산구"}, "geometry": {"coordinates": [126.9707, 37.5548]}}]}))
rule('GET /photon.komoot.io/api/*', 200, fx('photon.json', {"features": [
    {"properties": {"name": "서울역", "osm_key": "railway", "osm_value": "station", "city": "서울특별시", "district": "용산구", "street": "한강대로", "housenumber": "405"}, "geometry": {"coordinates": [126.97066, 37.55465]}},
    {"properties": {"osm_key": "building", "osm_value": "yes", "state": "경기도", "street": "서울로", "housenumber": "3"}, "geometry": {"coordinates": [127.1, 37.3]}},
    {"properties": {"name": "남산서울타워", "osm_key": "man_made", "osm_value": "tower", "city": "서울특별시"}, "geometry": {"coordinates": [126.98815, 37.55117]}}]}))
rule('GET /ko.wikipedia.org/w/api.php*', 200, fx('wiki-ko.json', {"query": {"pages": {"2": {"index": 2, "title": "서울역 (경의선)", "coordinates": [{"lat": 37.5568, "lon": 126.9719}]}, "1": {"index": 1, "title": "서울역", "coordinates": [{"lat": 37.5547, "lon": 126.9707}]}, "3": {"index": 3, "title": "좌표없는 문서"}}}}))
rule('GET /en.wikipedia.org/w/api.php*', 200, fx('wiki-en.json', {"query": {"pages": {"9": {"index": 1, "title": "N Seoul Tower", "coordinates": [{"lat": 37.5512, "lon": 126.9882}]}}}}))
# ── Overpass: 첫 미러는 JSON 아닌 답(실패) → 둘째 미러가 답한다 ──
rule('POST /overpass-api.de/*', 504, '<html>Gateway Timeout</html>')
rule('POST /overpass.private.coffee/*', 200, fx('overpass.json', {"version": 0.6, "elements": [{"type": "node", "id": 1, "lat": 37.55, "lon": 126.97, "tags": {"railway": "station", "name": "서울역"}}]}))

def q(path, **kw): return path + ('?' + up.urlencode(kw) if kw else '')
cases = []
def c(name, method, path, body=None, headers=None):
    x = {"name": name, "method": method, "path": path}
    if headers: x["headers"] = headers
    if body is not None: x["body"] = body
    cases.append(x)
J = {"Content-Type": "application/json"}
# A: 정적·상태·의견·방문자
c('a01-index', 'GET', '/'); c('a02-index-html', 'GET', '/index.html'); c('a03-manifest', 'GET', '/manifest.webmanifest')
c('a04-icon', 'GET', '/icons/icon.svg'); c('a05-sw', 'GET', '/sw.js'); c('a06-missing', 'GET', '/nope.html')
c('a07-dotenv', 'GET', '/.env'); c('a08-data', 'GET', '/data/visitors.json'); c('a09-dotdir', 'GET', '/.git/config')
c('a10-traversal', 'GET', '/%2e%2e/%2e%2e/etc/passwd'); c('a11-dir', 'GET', '/js/'); c('a12-unknown-ext', 'GET', '/icons/icon.png')
c('a13-encoded', 'GET', '/%EC%97%86%EC%9D%8C.html'); c('a14-query', 'GET', '/sw.js?v=1')
c('b01-status', 'GET', '/api/status'); c('b02-unknown', 'GET', '/api/nope'); c('b03-api-root', 'GET', '/api/')
c('b04-visitors', 'GET', '/api/visitors'); c('b05-visit', 'POST', '/api/visitors'); c('b06-visit2', 'POST', '/api/visitors'); c('b07-visitors-after', 'GET', '/api/visitors')
c('b08-feedback', 'POST', '/api/feedback', json.dumps({"text": "  좋아요 😀  ", "lang": "ko"}), J)
c('b09-feedback-bad', 'POST', '/api/feedback', '{not json', J); c('b10-feedback-empty', 'POST', '/api/feedback', json.dumps({"text": "   "}), J)
c('b11-feedback-bot', 'POST', '/api/feedback', json.dumps({"text": "spam", "website": "x"}), J)
c('b12-feedback-get', 'GET', '/api/feedback'); c('b13-feedback-long', 'POST', '/api/feedback', json.dumps({"text": "가" * 600}), J)
c('b14-feedback-null', 'POST', '/api/feedback', 'null', J)
# B: 공공데이터·좌표
c('c01-address', 'GET', q('/api/address', lat='37.5665', lon='126.978'))
c('c02-reverse', 'GET', q('/api/reverse', lat='37.5665', lon='126.978'))
c('c03-reverse-fallback', 'GET', q('/api/reverse', lat='33.1', lon='126.1'))
c('c04-reverse-bad', 'GET', q('/api/reverse', lat='abc', lon='126'))
c('c05-reverse-range', 'GET', q('/api/reverse', lat='91', lon='126'))
c('c06-register', 'GET', q('/api/register', lat='37.5665', lon='126.978'))
c('c07-register-nopnu', 'GET', q('/api/register', lat='37.1', lon='126.9'))
c('c08-register-limit', 'GET', q('/api/register', lat='37.2', lon='126.9'))
c('c09-register-busy', 'GET', q('/api/register', lat='37.3', lon='126.9'))
c('c10-tour', 'GET', q('/api/tour', lat='37.57', lon='126.97', radius='1500', type='12'))
c('c11-tour-default-radius', 'GET', q('/api/tour', lat='37.57', lon='126.97'))
c('c12-tour-err', 'GET', q('/api/tour', lat='35.1', lon='129.0'))
c('c13-tour-empty', 'GET', q('/api/tour', lat='37.57', lon='126.97', type='15'))
c('c14-tourphotos', 'GET', q('/api/tourphotos', lat='37.57', lon='126.97', radius='900'))
c('c15-store', 'GET', q('/api/store', lat='37.5665', lon='126.978', radius='300'))
c('c16-medical', 'GET', q('/api/medical', lat='37.5665', lon='126.978'))
c('c17-medical-noph', 'GET', q('/api/medical', lat='37.5665', lon='126.978', radius='999'))
c('c18-medical-busy', 'GET', q('/api/medical', lat='37.5665', lon='126.978', radius='888'))
c('c19-subway', 'GET', q('/api/subway', name='서울역(1호선)'))
c('c20-subway-none', 'GET', q('/api/subway', name='없는역'))
c('c21-subway-err', 'GET', q('/api/subway', name='ERRCASE'))
c('c22-subway-empty', 'GET', q('/api/subway', name='  역 '))
c('c23-bus', 'GET', q('/api/bus', lat='37.5651', lon='126.9779', radius='5000'))
c('c24-arrivals', 'GET', q('/api/arrivals', ars='02-001x'))
c('c25-busroute', 'GET', q('/api/busroute', id='100100063'))
c('c26-busroute-none', 'GET', q('/api/busroute', id='999'))
c('c27-buspos', 'GET', q('/api/buspos', id='100100063'))
c('c28-route', 'GET', q('/api/route', start='126.9707,37.5547', goal='126.978,37.5665'))
c('c29-route-none', 'GET', q('/api/route', start='126.9707,37.5547', goal='127,37'))
c('c30-route-nomsg', 'GET', q('/api/route', start='126.9707,37.5547', goal='128,36'))
c('c31-route-bad', 'GET', q('/api/route', start='seoul', goal='126,37'))
c('c32-upstream-500', 'GET', q('/api/subway', name='ZZ500'))
c('c33-upstream-html', 'GET', q('/api/subway', name='ZZHTML'))
c('c34-cache-hit', 'GET', q('/api/subway', name='서울역(1호선)'))
c('c35-tour-cache', 'GET', q('/api/tour', lat='37.57', lon='126.97', radius='1500', type='12'))
# C: 검색
c('d01-search', 'GET', q('/api/search', q='서울역'))
c('d02-geocode-station', 'GET', q('/api/geocode', q='서울역', lat='37.55', lon='126.97'))
c('d03-geocode-alias', 'GET', q('/api/geocode', q='남산 타워'))
c('d04-geocode-en', 'GET', q('/api/geocode', q='Seoul Tower', lat='35', lon='129'))
c('d05-geocode-addr', 'GET', q('/api/geocode', q='세종대로 110'))
c('d06-geocode-empty', 'GET', q('/api/geocode', q='   '))
c('d07-geocode-none', 'GET', q('/api/geocode', q='ZZNONE 어딘가'))
c('d08-geocode-debug', 'GET', q('/api/geocode', q='서울 시청', debug='1'))
c('d09-search-empty', 'GET', q('/api/search'))
# D: 이미지 프록시·Overpass
c('e01-vwtile', 'GET', '/api/vwtile/Satellite/16/25385/55870')
c('e10-vwtile-redirect', 'GET', '/api/vwtile/Base/17/1/2')
c('e02-vwtile-badlayer', 'GET', '/api/vwtile/Other/16/1/2')
c('e03-nvstatic', 'GET', q('/api/nvstatic', maptype='basic', level='16', w='512', h='512', center='126.978,37.5665', lang='en'))
c('e04-nvstatic-bad', 'GET', q('/api/nvstatic', maptype='hybrid', level='16', w='512', h='512', center='126.978,37.5665'))
c('e05-nvstatic-size', 'GET', q('/api/nvstatic', maptype='satellite', level='16', w='2000', h='512', center='126.978,37.5665'))
c('e06-overpass', 'GET', '/api/overpass?' + up.urlencode({"q": '[out:json][timeout:25];node["railway"="station"](37.5,126.9,37.6,127.0);out;'}))
c('e07-overpass-again', 'GET', '/api/overpass?' + up.urlencode({"q": '[out:json][timeout:25];node["railway"="station"](37.5,126.9,37.6,127.0);out;'}))
c('e08-overpass-bad', 'GET', '/api/overpass?' + up.urlencode({"q": 'node(1);out;'}))
c('e09-overpass-post', 'POST', '/api/overpass?' + up.urlencode({"q": '[out:json];way(1);out;'}))
with open(os.path.join(D, 'inputs.jsonl'), 'w', encoding='utf-8') as f:
    for x in cases: f.write(json.dumps(x, ensure_ascii=False) + '\n')
sh = ['#!/bin/sh', '# 원본 녹화: sh rust/app-cases/record.sh  (make_cases.py가 만든다)', 'set -e', 'cd "$(dirname "$0")/../.."', '. rust/env.sh',
      'rust-anything app record . --http --no-traps --normalize timestamps --timeout 300 --inputs rust/app-cases/inputs.jsonl \\',
      '  --effect-env MAP3D_UPSTREAM=http-url \\']
for r in rules: sh.append("  --effect-response '" + r.replace("'", "'\\''") + "' \\")
sh += ['  --db-reset "rm -rf \\"$MAP3D_DATA_DIR\\"" \\',
       '  --db-dump "cat \\"$MAP3D_DATA_DIR\\"/visitors.json \\"$MAP3D_DATA_DIR\\"/feedback.jsonl 2>/dev/null; true" \\',
       '  "$@" -- node server.mjs']
with open(os.path.join(D, 'record.sh'), 'w') as f: f.write('\n'.join(sh) + '\n')
print(len(cases), 'cases,', len(rules), 'rules')
