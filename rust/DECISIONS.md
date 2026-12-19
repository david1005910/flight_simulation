# 결정 기록 (ADR)

Map3D Studio를 Rust로 옮기는 작업의 결정 사항. 번호는 바꾸지 않고, 바뀐 결정은 새 ADR이 대신한다.

## ADR-001: 서버와 데스크톱 틀을 Rust로, 화면은 JS 그대로
Status: accepted (2026-12-19)
Context: `server.mjs`(Node HTTP 서버)는 rust-anything이 검증한 "Node 서버 → Rust" 경로에 맞는다. `js/`(three.js 3D 화면)는 브라우저 WebGL·DOM에 묶여 함수 단위로 옮길 수 없다(analyze 준비도 0).
Decision: `server.mjs`를 Rust 서버로 완전히 바꾸고(ADR-010), Electron은 Tauri로 바꾼다(ADR-011). `js/`, `css/`, `index.html`, `sw.js`는 그대로 쓴다.
Consequences: Node 없이 동작한다. 3D 화면 성능은 달라지지 않는다.

## ADR-002: 응답을 바이트 단위로 같게
Status: accepted (2026-12-19)
Context: 화면이 서버의 오류 문구(예: "VWORLD_KEY 없음")를 상태 줄에 그대로 보여 준다.
Decision: 상태 코드, Content-Type·Cache-Control 헤더, 본문(JSON 키 순서 포함), 오류 본문을 모두 그대로 비교한다(`--error-bodies exact`). 서버 콘솔 로그는 비교하지 않는다.
Consequences: JSON은 키 순서를 지키는 직렬화(serde_json `preserve_order`)와 JS 숫자 표기(`JSON.stringify`)를 따라야 한다.

## ADR-003: 외부 API는 가짜 응답으로 녹화
Status: accepted (2026-12-19)
Context: 거의 모든 경로가 외부 API를 부른다. 실제로 부르면 키가 기록에 남고, 하루 한도를 쓰고, 결과가 매번 다르다.
Decision: 원본에 시험용 스위치 `MAP3D_UPSTREAM`을 넣는다(설정되면 모든 바깥 호출을 `<MAP3D_UPSTREAM>/<host><path>/~<query>`로 보낸다, http — 가짜 응답 서버가 경로로만 규칙을 고르므로 쿼리를 경로에 붙인다). 녹화는 `--effect-env MAP3D_UPSTREAM=http-url`과 `--effect-response`의 미리 정한 응답으로 하고, 키는 가짜 키 파일(`rust/app-cases/test.env`)을 쓴다. Rust도 같은 스위치를 둔다. 실제 키 동작은 마지막에 따로 확인한다.
Consequences: 원본에 동작과 무관한 시험용 코드가 조금 들어간다(설정 안 하면 그대로). 기록에는 가짜 키만 남는다.

## ADR-004: 경로·설정·파일 형식 유지
Status: accepted (2026-12-19)
Decision: 모든 경로·쿼리 이름·상태 코드, `.env` 형식과 찾는 순서, 환경변수 `PORT`·`MAP3D_ENV_FILE`·`MAP3D_DATA_DIR`·`MAP3D_HOST`, `data/feedback.jsonl`·`data/visitors.json` 형식을 그대로 둔다. 시작할 때 찍는 두 줄도 같은 모양으로 찍는다.
Consequences: 화면 코드는 고치지 않는다.

## ADR-005: 서버 안 규칙 유지
Status: accepted (2026-12-19)
Decision: URL별 메모리 캐시(TTL, 2000개 넘으면 가장 오래된 것 삭제), 버킷별 하루 호출 한도(UTC 날짜), Nominatim 1.1초 간격 줄 세우기와 403/429/629 때 15분 멈춤, Photon 실패 시 1분 멈춤, 브이월드 점검 감지 5분, Overpass 미러 순서·6시간 캐시(200개)를 같은 규칙으로 옮긴다.

## ADR-006: Rust 부품
Status: accepted (2026-12-19)
Decision: tokio + axum(서버), reqwest + rustls(바깥 호출, 환경변수 프록시는 쓰지 않음 — Node fetch와 같게), serde_json(`preserve_order`).

## ADR-007: 만들 대상과 윈도우 빌드
Status: accepted (2026-12-19)
Decision: macOS arm64·x64는 이 Mac에서, Windows x64는 GitHub Actions에서 만든다(Tauri 윈도우 교차 빌드가 불안정).

## ADR-008: 바꾸는 방식
Status: accepted (2026-12-19)
Decision: Rust 앞문(axum)이 아직 안 옮긴 경로를 원래 Node 서버로 넘기며 하나씩 옮기고, 다 옮기면 Node 없이 Rust만으로 바꾼다(`app lift`). `server.mjs`는 참고용으로 남긴다. `npm start`는 마지막에 Rust 서버로 바꾼다.

## ADR-009: 중간 보고
Status: accepted (2026-12-19)
Decision: (1) 앞문 + 기록 비교 100% (2) 경로 묶음마다: 정적·의견·방문자 → 공공데이터 API → 검색 → 이미지 프록시·Overpass (3) Rust만으로 바꾼 뒤 (4) Tauri 앱 확인 뒤.

## ADR-010: Rust 서버는 라이브러리 + 실행 파일
Status: accepted (2026-12-19)
Decision: 서버를 라이브러리로 만들어 Tauri 앱 안에 넣고(프로그램 하나), 같은 코드로 브라우저용 단독 실행 파일(`npm start`)도 만든다.

## ADR-011: Tauri로 데스크톱 틀 교체
Status: accepted (2026-12-19)
Decision: Tauri 창은 앱 안 Rust 서버의 `http://localhost:5173`을 연다(지도 키가 이 주소로 등록됨; 쓰고 있으면 빈 포트 + 안내). Electron의 메뉴(키 파일 열기·설정 폴더·다시 실행·새로고침·전체화면·확대축소·개발자 도구), 한 번만 실행, 바깥 링크는 기본 브라우저, 내 위치·전체화면 권한, 설정 폴더 `map3d-studio`의 `.env`를 그대로 옮긴다. 맥 WebKit에서 WebGL·지도·거리뷰·내 위치·전체화면을 직접 확인하고, 윈도우 WebView2는 사용자가 확인한다.

## ADR-012: Electron 정리 시점
Status: accepted (2026-12-19)
Decision: Tauri 설치 파일을 맥에서 확인할 때까지 `desktop/`와 `electron`을 남기고, 확인되면 사용자에게 물어 지운다.

## ADR-013: 순수 로직을 `server/core.mjs`로 꺼내 함수 단위로 옮긴다
Status: accepted (2026-12-19)
Context: `server.mjs`는 내보내는 함수가 없어 rust-anything의 함수 단위 bridge·gate를 쓸 수 없다(`bridge` 거부). 앞문 replay만으로는 lift가 받아 주지 않는다(연결된 unit이 필요).
Decision: 입출력이 없는 로직(.env 해석, 바깥 응답 → 화면 모양 변환, 검색 점수, 정적 경로 판정, 시험용 주소 변환)을 그대로 `server/core.mjs`의 JSDoc 붙은 함수로 옮기고 `server.mjs`가 그것을 부른다(원본 replay 82/82 유지 확인). `server/core.mjs`를 unit `server-core`(end state scaffold)로 bridge·record·gate하고, 네트워크·캐시·파일·라우팅은 앞문 glue(`rust/app/src/units/`)에서 Rust로 쓰고 82개 HTTP 기록으로 검증한다.
Consequences: 원본 파일이 둘로 나뉜다(동작은 같다). 순수 로직은 함수 단위 기록으로, 입출력은 앱 단위 기록으로 이중 검증된다.

## ADR-014: unit `server/core.mjs`(crate `core-rs`)의 크기 한도 예외
Status: accepted (2026-12-19, 사용자 승인)
Context: `core-rs` 포트는 원본이 기대는 JS 기본 동작(`+x`, `||`, `?.`, `String()`, `toFixed`, V8 정렬 순서, URLSearchParams, path.join, JSON 키 순서)을 Rust에서 다시 만들어야 하고(약 350줄), 필드가 10~19개인 객체를 rustfmt가 한 줄씩 펼친다. 그 결과 1535줄로 gate의 size 기준(3배+50, 734줄)을 넘는다(6.7배). 동작은 기록 5173건 + held-out 입력으로 검증된다.
Decision: unit `server/core.mjs`에 한해 원본 대비 8배까지 허용한다(`rust/obligations-decisions.toml`의 `[[size]]`).
Consequences: 다른 unit에는 적용되지 않는다. 줄 수가 8배를 넘으면 다시 결정한다.

## ADR-015: 잘못된 `%` 경로는 400으로 답한다
Status: accepted (2026-12-19, 사용자 승인)
Context: server.mjs는 `decodeURIComponent`가 실패하는 경로(`/%E0%A4%A` 등)를 받으면 비동기 처리기 안에서 예외가 나 Node 프로세스가 끝난다. 녹화된 case에는 없다.
Decision: Rust 서버는 꺼지지 않고 `400 {"error":"URI malformed"}`로 답한다.
Consequences: 원본과 다른 의도된 차이. 한 요청으로 서버 전체가 멈추던 문제가 사라진다.

## ADR-016: Waive 239 obligations
Status: accepted (2026-12-19)
Context: no recorded case exercises 239 obligations: `error:js/assets.js#AssetManager.add:throw new Error(`알 수 없는 에셋 종류: ${type}`);`, `error:js/chat.js#ClaudeClient.ask:throw new Error('빈 응답');`, `error:js/chat.js#ClaudeClient.ask:throw new Error('요청이 거절되었습니다.');`, `error:js/data.js#api:throw new Error(j.error || `HTTP ${r.status}`);`, `error:js/data.js#layerPois:throw e;`, `error:js/data.js#overpass:throw e;`, `error:js/data.js#overpass:throw e;~2`, `error:js/data.js#overpass:throw last;`, `error:js/data.js#overpass:throw last;~2`, `error:js/data.js#overpass:throw new Error(`Overpass HTTP ${r.status}`);` and 229 more, listed in rust/obligations-decisions.toml
Decision: waived, because 브라우저 UI(js/)는 JS로 남는다(사용자 결정, ADR-001~012의 범위): Rust로 옮기는 것은 서버뿐이고 브라우저는 같은 파일을 그대로 받는다. 사용자 승인 2026-12-19
Consequences: `app lift` no longer stops on them, and nothing proves the lifted program reproduces them; delete the entry from the decisions file to make them block again

## ADR-017: Waive 43 obligations
Status: accepted (2026-12-19)
Context: no recorded case exercises 43 obligations: `env:DATA_GO_KR_KEY`, `env:GOOGLE_MAPS_KEY`, `env:MAP3D_DATA_DIR`, `env:MAP3D_ENV_FILE`, `env:MAP3D_HOST`, `env:MAP3D_SNAPSHOT`, `env:MAP3D_SNAPSHOT_WAIT`, `env:MAP3D_UPSTREAM`, `env:NAVER_CLIENT_ID`, `env:NAVER_CLIENT_SECRET` and 33 more, listed in rust/obligations-decisions.toml
Decision: waived, because 녹화는 테스트 키(test.env)로만 했다. 키 없는 설정(빈 env 파일, 바깥 호출 막음)으로 Node와 Rust에 26개 경로(status, 모든 키 필요 API, vwtile, nvstatic, reverse, overpass, geocode, 없는 api, visitors)를 보내 상태 코드·본문·Content-Type이 모두 같음을 확인했다(2026-12-19). MAP3D_HOST는 lift 뒤 Rust 바이너리가 같은 뜻으로 읽는다. MAP3D_SNAPSHOT(_WAIT)은 데스크톱 앱 것으로 Tauri 단계에서 옮긴다. 사용자 승인 2026-12-19
Consequences: `app lift` no longer stops on them, and nothing proves the lifted program reproduces them; delete the entry from the decisions file to make them block again

## ADR-018: Attest 6 families: export, command, flag, route, env, error-path
Status: accepted (2026-12-19)
Context: the ledger cannot prove these families complete (`export`: partial, 244 listed, 31 not listed; `command`: unknown, 0 listed, 32 not listed; `flag`: unknown, 0 listed, 32 not listed; `route`: unknown, 0 listed, 35 not listed; `env`: partial, 15 listed, 33 not listed; `error-path`: partial, 58 listed, 31 not listed)
Decision: attested by a person, because 목록을 다 셀 수 없는 곳은 desktop/main.cjs(Electron)의 31~35곳으로, Tauri 단계에서 따로 옮기고 그때 확인한다. 서버의 경로는 MAP.md의 묶음 A~D(정적 파일, status, feedback, visitors, 공공데이터 API, search, geocode, vwtile, nvstatic, overpass)가 전부이고 82개 녹화와 키 없음 비교로 다룬다. 서버의 명령줄 플래그는 없고, 환경 변수는 PORT, MAP3D_HOST/ROOT/ENV_FILE/DATA_DIR/UPSTREAM과 .env 키들이다. 사용자 승인 2026-12-19
Consequences: `app lift` accepts the families as they are listed today; the attestation stops holding as soon as the ledger of any of them changes, and a new one is then needed
