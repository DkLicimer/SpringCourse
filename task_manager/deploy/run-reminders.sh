#!/usr/bin/env bash
# Вызов cron-напоминаний:  bash deploy/run-reminders.sh morning|evening|all
set -euo pipefail
export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

MODE="${1:-all}"
SECRET="$(node -e 'const { loadEnvConfig } = require("@next/env"); loadEnvConfig(process.cwd()); process.stdout.write(process.env.CRON_SECRET || "");')"
if [[ -z $SECRET ]]; then
  echo "$(date '+%F %T') ERROR: CRON_SECRET не задан в .env" >&2
  exit 1
fi

curl -fsS -X POST \
  -H "Authorization: Bearer ${SECRET}" \
  "http://127.0.0.1:3000/api/cron/reminders?mode=${MODE}"
echo