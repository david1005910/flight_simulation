# Rust 이전 지도

목표: `server.mjs`를 Rust 서버로, Electron을 Tauri로(화면 JS는 그대로). 결정: [DECISIONS.md](DECISIONS.md) ADR-001~012. 용어: [GLOSSARY.md](GLOSSARY.md).

## 단계
| 단계 | 상태 |
|---|---|
| 1. 결정(그릴링) | done (ADR-001~012) |
| 2. 원본 녹화(`rust/app-cases/`) | done (82 cases, 원본 replay 82/82 ×3) |
| 3. 앞문(`rust/app`) + replay 100% | done (82/82, fallback 100%) |
| 4. 경로 묶음 옮기기 | done (2026-12-19): 순수 로직 unit `server/core.mjs`→`core-rs` gate 통과(5173/5173, held-out 1209, size는 ADR-014), 글루 `app/src/units/core.rs`; replay 82/82, fallback 0% |
| 5. lift(Node 없이) | done (2026-12-19): `rust/app` = lib `map3d_server` + bin `map3d-server`, replay 82/82(릴리스), obligations 0 (ADR-016~018), `npm start` → Rust (`start:node`로 원본) |
| 6. Tauri 앱 | done (2026-12-19): `src-tauri/`(서버 lib을 품음), mac arm64·x64 .app/.dmg 로컬 빌드, Windows는 `.github/workflows/desktop.yml`; WebKit에서 지도 확인. Electron 제거는 사용자 결정 대기 |

## 경로 묶음 (ADR-009 순서)
| 묶음 | 경로 | 상태 |
|---|---|---|
| A | 정적 파일, `/api/status`, `/api/feedback`, `/api/visitors`, 404 unknown api | done (Rust, replay 통과) |
| B | 공공데이터: register, tour, tourphotos, store, medical, subway, bus, arrivals, busroute, buspos, route, address, reverse | done (Rust, replay 통과) |
| C | 검색: search, geocode | done (Rust, replay 통과) |
| D | 이미지 프록시 vwtile, nvstatic, Overpass | done (Rust, replay 통과) |

## 범위 밖
`js/`, `css/`, `index.html`, `sw.js`(그대로), 3D 화면 성능.

## 녹화 방법
`python3 rust/app-cases/make_cases.py` (입력·가짜 응답 생성) → `sh rust/app-cases/record.sh` (원본 녹화) → `source rust/env.sh && rust-anything app replay . --build rust/app/target/debug/server`.
