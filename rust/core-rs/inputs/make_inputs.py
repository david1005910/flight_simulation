#!/usr/bin/env python3
"""server-core 함수 기록용 실제 꼴 입력: 녹화 fixture + 경계값. 실행하면 inputs.jsonl을 쓴다."""
import json, os, glob
D = os.path.dirname(os.path.abspath(__file__))
FX = os.path.join(D, '..', '..', 'app-cases', 'fixtures')
def fx(n):
    with open(os.path.join(FX, n), encoding='utf-8') as f: return json.load(f)
U = {"$undefined": True}
out = []
def c(fn, *args): out.append({"fn": fn, "args": list(args)})
def dgitems(j):
    it = (((j.get('response') or {}).get('body') or {}).get('items') or {})
    it = it.get('item', []) if isinstance(it, dict) else it
    return it if isinstance(it, list) else [it]
# parseEnv
for t in ["", "A=1", "VWORLD_KEY = abc \nDATA_GO_KR_KEY=\"q\"\n# X=1\n  #Y=2\nlower=1\nA=1\r\nA=2", "K='v'\nE=\nQ=\"'\n Z_9 =  a b  ", "X=\"a\"b\"\nY==1\nNAVER_CLIENT_ID=id\r\n", "﻿A=1\nB= x "]: c("parseEnv", t)
# upstreamUrl
for b, u in [("", "https://a.b/c?x=1"), ("http://127.0.0.1:9/", "https://api.vworld.kr/req/search?q=%EC%84%9C&x=1"), ("http://s", "https://overpass-api.de/api/interpreter"), ("http://s", "http://swopenapi.seoul.go.kr/api/subway/K/json/x/0/30/%EC%84%9C"), ("http://s/", "https://x.org:8443/p?"), ("http://s", "https://X.ORG/a b?q=a b#frag")]: c("upstreamUrl", b, u)
# qs
for o in [{}, {"a": 1, "b": "", "c": None, "d": U, "e": "한 글&=?", "f": 0, "g": False, "h": 1.5, "i": "a+b c"}, {"q": "서울역", "limit": 10, "lat": 37.55, "lon": U}, {"x": [1, 2], "y": {"z": 1}, "n": {"$num": "NaN"}, "t": True}, {"point": "126.9,37.5", "geomFilter": "POINT(126.9 37.1)", "k": "~!*()'"}]: c("qs", o)
# num
for v, lo, hi in [("37.5", -90, 90), ("91", -90, 90), (None, -90, 90), ("", 0, 10), ("  12 ", 0, 20), ("0x10", 0, 100), ("1e3", 0, 2000), ("abc", 0, 1), ("-0", -1, 1), ("Infinity", 0, 1e400 if False else 1e308), ("1,5", 0, 9), (U, 0, 1)]: c("num", v, lo, hi)
# dataGoItems
for n in ['reg-ok.json', 'reg-limit.json', 'reg-busy.json', 'tour.json', 'tour-empty.json', 'store.json', 'img1.json', 'img-none.json', 'pharm-err.json']: c("dataGoItems", fx(n))
for j in [{}, {"items": [1]}, {"items": {"a": 1}}, {"response": {"header": {"resultCode": 0}}}, {"response": {"header": {"resultCode": "000"}, "body": {"items": {"item": {"x": 1}}}}}, {"response": {"header": {"resultCode": "3", "resultMsg": "x" * 200}}}, {"response": {"header": {"resultCode": "99"}}}, {"response": {"header": {"resultCode": None}}, "body": {"items": None}, "items": [2]}, None, "str"]: c("dataGoItems", j)
for j in [{}, {"response": {"header": {"resultCode": "00"}}}, {"response": {"header": {"resultCode": "22"}}}, {"response": {"header": {"resultCode": 0}}}, {"response": {"header": {"resultCode": ""}}}, None]: c("cacheable", j)
# staticTarget
for r, p in [("a/", "b"), ("a", "/b"), ("", "b"), ("a", ".."), ("", ""), ("/", "/x"), ("", "/"), ("a", "../a/x"), ("./a", "/b/"), ("a//", "c"), ("/a/", "")]: c("staticTarget", r, p)
for r in ["/app/", "/app"]:
    for p in ["/", "/index.html", "/js/", "/.env", "/data/visitors.json", "/data", "/js/data/x.js", "/../etc/passwd", "/a/../../app/index.html", "/a/../index.html", "/.git/config", "/js/.hidden", "/x\\..\\..\\y", "//double//slash.js", "/icons/./icon.svg", "/dataset/x", "/data.json", "/a/.", "/.well-known/x"]: c("staticTarget", r, p)
vp, vd, vr, vpa = [fx(n)['response'].get('result', {}).get('items', []) for n in ['vw-place.json', 'vw-district.json', 'vw-road.json', 'vw-parcel.json']]
c("adaptSearch", vp, vd, vr, vpa); c("adaptSearch", [], [], [], [])
c("adaptSearch", [{"title": "", "point": {"x": "1", "y": "2"}}, {"title": "a", "address": "str", "point": {"x": "", "y": ""}}, {"title": 5, "category": 0, "address": {"parcel": "p"}, "point": {"y": "1e2", "x": "x"}}], [{"title": None, "point": {"y": "3"}}], [{"address": {"bldnm": "B"}, "point": {"y": "4"}}], [{"address": {"road": "", "parcel": "P", "bldnm": ""}, "point": {"y": " 5 "}}])
for n in ['vw-place.json', 'vw-parcel.json']: c("vworldItems", fx(n))
c("vworldItems", {}); c("vworldItems", None); c("vworldItems", {"response": {"result": {"items": None}}})
c("adaptNominatim", fx('nomi.json')); c("adaptNominatim", [])
c("adaptNominatim", [{"name": "", "display_name": "A,B, C, D, E, F, G", "category": "place", "type": "city", "importance": "x", "lat": "1", "lon": "2"}, {"display_name": "Solo", "importance": 0.5}])
c("adaptPhoton", fx('photon.json')); c("adaptPhoton", fx('photon-rail.json')); c("adaptPhoton", {}); c("adaptPhoton", {"features": []})
c("adaptPhoton", {"features": [{"properties": {"name": "", "street": "S", "housenumber": 0, "state": "ST", "osm_key": "place"}, "geometry": {"coordinates": ["1", 2]}}, {"properties": {}, "geometry": {"coordinates": []}}]})
c("adaptWiki", fx('wiki-ko.json'), "ko"); c("adaptWiki", fx('wiki-en.json'), "en"); c("adaptWiki", {}, "ko")
c("adaptWiki", {"query": {"pages": {"5": {"index": 3, "title": "c", "coordinates": [{"lat": 1, "lon": 2}]}, "4": {"index": 1, "title": "a", "coordinates": [{"lat": 3, "lon": 4}]}, "7": {"index": 2, "title": "b", "coordinates": []}, "9": {"index": 2, "title": "d", "coordinates": [{"lat": 5, "lon": 6}]}, "10": {"index": 9, "title": "e", "coordinates": [{"lat": 0, "lon": 0}]}, "11": {"index": 7, "title": "f", "coordinates": [{"lat": 7, "lon": 8}]}}}}, "en")
qs_ = ["서울역", "서울 시청", "서울시청", "남산 타워", "N 서울 타워", "엔타워", "부산 시청", "롯데타워", "63빌딩", "육삼 빌딩", "ddp", "동대문 DDP", "코엑스몰", "여기 롯데 타워", "Seoul Tower", "  a  b ", "", "세종대로 110", "강남역 2번 출구", "n타워"]
for q in qs_: c("variants", q); c("geocodeTries", q)
def gen_all(q0):
    al = []
    for it in [{"name": "서울역", "address": "서울특별시 용산구 한강대로 405", "category": "교통시설>철도시설>기차역", "kind": "place", "lat": 37.554722, "lon": 126.970833, "source": "vworld"},
               {"name": "서울역 버스환승센터", "address": "서울특별시 중구 한강대로 410", "category": "교통시설>버스>버스정류장", "kind": "place", "lat": 37.5558, "lon": 126.9722, "source": "vworld"},
               {"name": "서울특별시 중구 회현동", "address": "서울특별시 중구 회현동", "category": "행정구역", "kind": "district", "lat": 37.557, "lon": 126.98, "source": "vworld"},
               {"name": "서울특별시 중구 세종대로 110 서울특별시청", "address": "서울특별시 중구 세종대로 110", "category": "주소", "kind": "address", "lat": 37.56661, "lon": 126.978388, "source": "vworld"},
               {"name": "서울역", "address": "서울역, 한강대로", "category": "railway/station", "kind": "place", "importance": 0.62, "lat": 37.5546, "lon": 126.9706, "source": "osm"},
               {"name": "서울역", "address": "위키백과(ko)", "category": "wikipedia", "kind": "place", "wikiRank": 0, "importance": 0.75, "lat": 37.5547, "lon": 126.9707, "source": "wiki"},
               {"name": "남산서울타워", "address": "서울특별시", "category": "man_made/tower", "kind": "place", "importance": 0.1666, "lat": 37.55117, "lon": 126.98815, "source": "photon"},
               {"name": "서울로 3", "address": "경기도 서울로 3", "category": "building/yes", "kind": "place", "importance": 0.333, "lat": 37.3, "lon": 127.1, "source": "photon"},
               {"name": "부산역", "address": "부산", "category": "railway/station", "kind": "place", "importance": 0.2, "lat": 35.115, "lon": 129.04, "source": "osm"},
               {"name": "중구", "address": "중구, 서울특별시", "category": "boundary/administrative", "kind": "district", "importance": 0, "lat": 37.5641, "lon": 126.9979, "source": "osm"},
               {"name": "아파트 서울", "address": "", "category": "주거용공동주택", "kind": "place", "lat": 37.5, "lon": 127.0, "source": "vworld"},
               {"name": "Far Place", "address": "x", "category": "tourism/attraction", "kind": "place", "importance": 0.1, "lat": 48.85, "lon": 2.35, "source": "photon"}]:
        al.append(dict(it))
    return al
for q0, la, lo, qv, dbg in [("서울역", 37.55, 126.97, ["서울역"], False), ("서울역", None, None, ["서울역"], True), ("서울 시청", 37.56, 126.97, ["서울 시청", "서울특별시청"], False),
                            ("세종대로 110", None, None, ["세종대로 110"], False), ("중구", 37.5, 127.0, ["중구"], True), ("Seoul Station", 35.0, 129.0, ["Seoul Station"], False), ("남산 타워", None, None, ["남산 타워", "남산서울타워"], False)]:
    c("geocodeRank", q0, la, lo, qv, gen_all(q0), dbg)
c("geocodeRank", "x", None, None, ["x"], [], False)
c("geocodeRank", "a b", 1.0, 2.0, ["a"], [{"name": "a", "address": "", "category": "", "kind": "district", "lat": 1, "lon": 2, "source": "osm"}, {"name": "A", "address": "", "category": "", "kind": "place", "lat": 1.001, "lon": 2, "source": "photon"}, {"name": None, "address": None, "category": "x", "kind": "address", "lat": "1", "lon": "2", "source": "vworld"}], False)
c("adaptReverse", fx('nomi-rev.json')); c("adaptReverse", {}); c("adaptReverse", {"name": "n", "address": {"state": "S", "city_district": "CD", "road": "R", "quarter": "Q", "suburb": "SB"}}); c("adaptReverse", {"address": {"city": "C", "house_number": "1"}})
c("adaptAddress", fx('vw-address.json')); c("adaptAddress", {}); c("adaptAddress", {"response": {"result": [{"type": "parcel", "text": ""}, {"type": "road"}]}})
for n in ['vw-pnu.json', 'vw-nopnu.json', 'vw-pnu-busy.json']: c("parcelInfo", fx(n))
c("parcelInfo", {}); c("parcelInfo", {"response": {"result": {"featureCollection": {"features": [{"properties": {"pnu": "", "addr": None}}]}}}})
for p in ["1114010300100310000", "2611010100200010001", "123", "", "41135109001000100001234"]: c("pnuQuery", p)
c("adaptRegister", dgitems(fx('reg-ok.json'))); c("adaptRegister", []); c("adaptRegister", [{"bldNm": 12, "grndFlrCnt": "", "heit": "0", "totArea": "1e3", "ugrndFlrCnt": " 3 ", "newPlatPlc": "N", "platPlc": "P"}, {}])
c("adaptTour", dgitems(fx('tour.json'))); c("adaptTour", []); c("adaptTour", [{"contentid": 1, "contenttypeid": 32, "title": "t", "mapy": "1", "mapx": "x", "addr1": "", "addr2": "b", "firstimage2": ""}])
pl = dgitems(fx('tour.json')) + [{"contentid": str(i), "dist": str(30 - i), "title": f"p{i}"} for i in range(30)]
c("tourPhotoPick", pl); c("tourPhotoPick", []); c("tourPhotoPick", [{"dist": "x", "contentid": "a"}, {"dist": "3", "contentid": "b"}, {"contentid": "c"}, {"dist": "1", "contentid": "d"}])
t0 = dgitems(fx('tour.json'))
c("tourPhotoPlace", t0[0], dgitems(fx('img1.json'))); c("tourPhotoPlace", t0[1], []); c("tourPhotoPlace", t0[2], [])
c("tourPhotoPlace", {"contentid": "9", "title": "x", "firstimage": "http://a/1.jpg", "dist": "10.5", "mapx": "1", "mapy": "2"}, [{"originimgurl": "http://a/1.jpg", "smallimageurl": "http://a/1s.jpg"}, {"originimgurl": "", "smallimageurl": "s"}, {"originimgurl": "http://b/2.jpg"}, {"originimgurl": "HTTP://c/3.jpg", "smallimageurl": "http://c/3s.jpg"}])
c("tourPhotoPlace", {"contentid": "8", "dist": "2.5"}, [{"originimgurl": "https://z"}])
c("tourPhotoSort", [{"id": "a", "dist": 5, "photos": [1]}, {"id": "b", "dist": 2, "photos": [1, 2]}, {"id": "c", "dist": 1, "photos": [1]}, {"id": "d", "dist": 1, "photos": [1]}]); c("tourPhotoSort", [])
c("adaptStore", fx('store.json')['body']['items']); c("adaptStore", []); c("adaptStore", [{"bizesId": None, "bizesNm": "", "brchNm": "B", "lat": "", "lon": "1"}, {"lat": "1.5", "lon": "2"}])
hp = dgitems(fx('hosp.json')); ph = dgitems(fx('pharm.json'))
c("adaptMedical", hp, ph); c("adaptMedical", hp, None); c("adaptMedical", [], []); c("adaptMedical", [{"clCdNm": "요양병원", "YPos": "1"}, {"clCdNm": "종합병원", "YPos": "1"}, {"clCdNm": "한방병원", "YPos": "1"}, {"clCdNm": "치과병원", "YPos": "1"}, {"clCdNm": "병의원", "YPos": "1"}, {"YPos": "1", "drTotCnt": "x"}], [{"YPos": "", "ykiho": 1}])
for n in ["서울역(1호선)", "서울역", "  역 ", "(a)b(c)역", "역역", "가" * 40 + "역", "역삼", "서울역 (경의선)"]: c("stationName", n)
for n in ['subway-ok.json', 'subway-none.json', 'subway-err.json']: c("adaptSubway", fx(n))
c("adaptSubway", {}); c("adaptSubway", {"code": "INFO-000", "realtimeArrivalList": [{"subwayId": 1065, "lstcarAt": 1, "barvlDt": "-5"}]}); c("adaptSubway", {"errorMessage": {"code": "ERROR-500"}}); c("adaptSubway", {"code": "X", "message": ""})
c("adaptBus", fx('bus-stops.json')); c("adaptBus", {}); c("adaptBus", {"msgBody": {"itemList": None}})
c("adaptArrivals", fx('bus-arr.json')); c("adaptArrivals", {}); c("adaptArrivals", {"msgBody": {"itemList": [{"firstTm": "123", "lastTm": "12345678901", "routeType": "0", "term": "x", "arrmsgSec1": "", "firstTm2": 1}, {"firstTm": 2130, "lastTm": "20261219223000123"}]}})
c("adaptBusroute", "100", fx('route-info.json'), fx('route-path.json')); c("adaptBusroute", "999", fx('route-none.json'), {}); c("adaptBusroute", "1", {"msgBody": {"itemList": [{"busRouteNm": "N", "length": "0", "firstBusTm": "202612190400", "lastBusTm": "2026121904000012"}]}}, None)
c("adaptBuspos", fx('bus-pos.json')); c("adaptBuspos", {}); 
c("adaptRoute", fx('drive.json')); c("adaptRoute", fx('drive-none.json')); c("adaptRoute", fx('drive-nomsg.json')); c("adaptRoute", {}); c("adaptRoute", {"route": {"trafast": [{"summary": {"distance": 1, "duration": 1234, "tollFare": 100}}]}})
ov = json.dumps(fx('overpass.json'))
for h, s, t in [("overpass-api.de", 200, ov), ("overpass-api.de", 504, "<html>x</html>"), ("a.b", 200, "<html>"), ("a.b", 200, "  \n" + ov), ("a.b", 200, json.dumps({"remark": "runtime error: Query timed out", "elements": []})), ("a.b", 200, json.dumps({"remark": "Timed Out " + "x" * 100})), ("a.b", 200, json.dumps({"remark": "error", "elements": [1]})), ("a.b", 200, json.dumps({"remark": "ok"})), ("a.b", 299, "{}"), ("a.b", 300, "{}"), ("a.b", 200, "")]: c("overpassBody", h, s, t)
with open(os.path.join(D, 'inputs.jsonl'), 'w', encoding='utf-8') as f:
    for x in out: f.write(json.dumps(x, ensure_ascii=False) + '\n')
print(len(out), 'inputs')
