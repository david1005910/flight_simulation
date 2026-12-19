# 녹화·재생 전에: source rust/env.sh  (가짜 키 + 시험용 data 폴더, 진짜 .env·data/는 건드리지 않는다)
R="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
export MAP3D_ENV_FILE="$R/app-cases/test.env"
export MAP3D_DATA_DIR="$R/.testdata"
export PATH="$HOME/.cargo/bin:$PATH"
