# 용어

| 원본(JS) | 뜻 | Rust 이름 |
|---|---|---|
| `K` | .env에서 읽은 키 묶음 | `Keys` |
| `upstream()` | 캐시·하루 한도가 있는 바깥 JSON 호출 | `Upstream::get_json` |
| `bucket` | 하루 한도를 세는 묶음(vworld, datago, nominatim…) | `bucket` |
| `api.<name>` | `/api/<name>` 경로 처리 함수 | `api::<name>` |
| `send()` | JSON 응답(no-store) | `json_response` |
| `num()` | 범위 안 숫자 또는 null | `num` |
| `dataGoItems()` | 공공데이터 응답의 items 꺼내기 + 오류 코드 처리 | `data_go_items` |
| `MAP3D_UPSTREAM` | 시험용: 바깥 호출을 가짜 응답 서버로 | `upstream_url` |
