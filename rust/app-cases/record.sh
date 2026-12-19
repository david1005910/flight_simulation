#!/bin/sh
# 원본 녹화: sh rust/app-cases/record.sh  (make_cases.py가 만든다)
set -e
cd "$(dirname "$0")/../.."
. rust/env.sh
rust-anything app record . --http --no-traps --normalize timestamps --timeout 300 --inputs rust/app-cases/inputs.jsonl \
  --effect-env MAP3D_UPSTREAM=http-url \
  --effect-response 'GET /*ZZNONE*=200 {}' \
  --effect-response 'GET /*ZZ500*=500 internal error page' \
  --effect-response 'GET /*ZZHTML*=200 <html>not json</html>' \
  --effect-response 'GET /api.vworld.kr/req/search*type=place*=200 @rust/app-cases/fixtures/vw-place.json' \
  --effect-response 'GET /api.vworld.kr/req/search*type=district*=200 @rust/app-cases/fixtures/vw-district.json' \
  --effect-response 'GET /api.vworld.kr/req/search*category=road*=200 @rust/app-cases/fixtures/vw-road.json' \
  --effect-response 'GET /api.vworld.kr/req/search*category=parcel*=200 @rust/app-cases/fixtures/vw-parcel.json' \
  --effect-response 'GET /api.vworld.kr/req/address*point=126.1%2C33.1*=500 vworld down' \
  --effect-response 'GET /api.vworld.kr/req/address*=200 @rust/app-cases/fixtures/vw-address.json' \
  --effect-response 'GET /api.vworld.kr/req/data*POINT%28126.9+37.1%29*=200 @rust/app-cases/fixtures/vw-nopnu.json' \
  --effect-response 'GET /api.vworld.kr/req/data*POINT%28126.9+37.2%29*=200 @rust/app-cases/fixtures/vw-pnu-limit.json' \
  --effect-response 'GET /api.vworld.kr/req/data*POINT%28126.9+37.3%29*=200 @rust/app-cases/fixtures/vw-pnu-busy.json' \
  --effect-response 'GET /api.vworld.kr/req/data*=200 @rust/app-cases/fixtures/vw-pnu.json' \
  --effect-response 'GET /api.vworld.kr/req/wmts/*/Base/17/*=302 ' \
  --effect-response 'GET /api.vworld.kr/req/wmts/*=200 @rust/app-cases/fixtures/tile.png' \
  --effect-response 'GET /apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo*sigunguCd=41135*=200 @rust/app-cases/fixtures/reg-limit.json' \
  --effect-response 'GET /apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo*sigunguCd=26110*=200 @rust/app-cases/fixtures/reg-busy.json' \
  --effect-response 'GET /apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo*=200 @rust/app-cases/fixtures/reg-ok.json' \
  --effect-response 'GET /apis.data.go.kr/B551011/KorService2/locationBasedList2*contentTypeId=15*=200 @rust/app-cases/fixtures/tour-empty.json' \
  --effect-response 'GET /apis.data.go.kr/B551011/KorService2/locationBasedList2*mapY=35.1*=200 @rust/app-cases/fixtures/tour-err.json' \
  --effect-response 'GET /apis.data.go.kr/B551011/KorService2/locationBasedList2*=200 @rust/app-cases/fixtures/tour.json' \
  --effect-response 'GET /apis.data.go.kr/B551011/KorService2/detailImage2*contentId=126508*=200 @rust/app-cases/fixtures/img1.json' \
  --effect-response 'GET /apis.data.go.kr/B551011/KorService2/detailImage2*=200 @rust/app-cases/fixtures/img-none.json' \
  --effect-response 'GET /apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius*=200 @rust/app-cases/fixtures/store.json' \
  --effect-response 'GET /apis.data.go.kr/B551182/pharmacyInfoService/getParmacyBasisList*radius=999*=200 @rust/app-cases/fixtures/pharm-err.json' \
  --effect-response 'GET /apis.data.go.kr/B551182/pharmacyInfoService/getParmacyBasisList*=200 @rust/app-cases/fixtures/pharm.json' \
  --effect-response 'GET /apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList*radius=888*=200 @rust/app-cases/fixtures/hosp-busy.json' \
  --effect-response 'GET /apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList*=200 @rust/app-cases/fixtures/hosp.json' \
  --effect-response 'GET /swopenapi.seoul.go.kr/*/%EC%97%86%EB%8A%94=200 @rust/app-cases/fixtures/subway-none.json' \
  --effect-response 'GET /swopenapi.seoul.go.kr/*/ERRCASE=200 @rust/app-cases/fixtures/subway-err.json' \
  --effect-response 'GET /swopenapi.seoul.go.kr/*=200 @rust/app-cases/fixtures/subway-ok.json' \
  --effect-response 'GET /ws.bus.go.kr/api/rest/stationinfo/getStationByPos*=200 @rust/app-cases/fixtures/bus-stops.json' \
  --effect-response 'GET /ws.bus.go.kr/api/rest/stationinfo/getStationByUid*=200 @rust/app-cases/fixtures/bus-arr.json' \
  --effect-response 'GET /ws.bus.go.kr/api/rest/busRouteInfo/getRouteInfo*busRouteId=999*=200 @rust/app-cases/fixtures/route-none.json' \
  --effect-response 'GET /ws.bus.go.kr/api/rest/busRouteInfo/getRouteInfo*=200 @rust/app-cases/fixtures/route-info.json' \
  --effect-response 'GET /ws.bus.go.kr/api/rest/busRouteInfo/getRoutePath*=200 @rust/app-cases/fixtures/route-path.json' \
  --effect-response 'GET /ws.bus.go.kr/api/rest/buspos/getBusPosByRtid*=200 @rust/app-cases/fixtures/bus-pos.json' \
  --effect-response 'GET /maps.apigw.ntruss.com/map-direction/v1/driving*goal=127%2C37*=200 @rust/app-cases/fixtures/drive-none.json' \
  --effect-response 'GET /maps.apigw.ntruss.com/map-direction/v1/driving*goal=128%2C36*=200 @rust/app-cases/fixtures/drive-nomsg.json' \
  --effect-response 'GET /maps.apigw.ntruss.com/map-direction/v1/driving*=200 @rust/app-cases/fixtures/drive.json' \
  --effect-response 'GET /maps.apigw.ntruss.com/map-static/*=200 @rust/app-cases/fixtures/static.png' \
  --effect-response 'GET /nominatim.openstreetmap.org/reverse*=200 @rust/app-cases/fixtures/nomi-rev.json' \
  --effect-response 'GET /nominatim.openstreetmap.org/search*=200 @rust/app-cases/fixtures/nomi.json' \
  --effect-response 'GET /photon.komoot.io/api/*osm_tag=railway*=200 @rust/app-cases/fixtures/photon-rail.json' \
  --effect-response 'GET /photon.komoot.io/api/*=200 @rust/app-cases/fixtures/photon.json' \
  --effect-response 'GET /ko.wikipedia.org/w/api.php*=200 @rust/app-cases/fixtures/wiki-ko.json' \
  --effect-response 'GET /en.wikipedia.org/w/api.php*=200 @rust/app-cases/fixtures/wiki-en.json' \
  --effect-response 'POST /overpass-api.de/*=504 <html>Gateway Timeout</html>' \
  --effect-response 'POST /overpass.private.coffee/*=200 @rust/app-cases/fixtures/overpass.json' \
  --db-reset "rm -rf \"$MAP3D_DATA_DIR\"" \
  --db-dump "cat \"$MAP3D_DATA_DIR\"/visitors.json \"$MAP3D_DATA_DIR\"/feedback.jsonl 2>/dev/null; true" \
  "$@" -- node server.mjs
