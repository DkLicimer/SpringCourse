#!/usr/bin/env bash
# Внесерверный зашифрованный бэкап на Яндекс.Диск (вторник и четверг в 03:15).
# Шифрование: AES-256-CBC (PBKDF2) с ключом из ~/.backup_passphrase.
set -euo pipefail
export PATH="/usr/local/bin:/usr/bin:/bin:$PATH"

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$HOME/backups}"
RCLONE_REMOTE="${BACKUP_RCLONE_REMOTE:-yadisk:taskmanager-backups}"
PASS_FILE="${BACKUP_PASS_FILE:-$HOME/.backup_passphrase}"
KEEP_REMOTE_DAYS="${KEEP_REMOTE_DAYS:-90}"

umask 077
mkdir -p "$BACKUP_DIR"

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

on_error() {
  local line="$1"
  echo "$(date '+%F %T') ERROR at line $line" >&2
  cd "$APP_DIR" && node deploy/notify-backup.js fail "Сбой ночного бэкапа на Яндекс.Диск (строка $line). Проверьте ~/backups/offsite-backup.log на сервере." || true
  exit 1
}
trap 'on_error $LINENO' ERR

command -v rclone >/dev/null 2>&1 || {
  echo "rclone не установлен" >&2
  false
}

[[ -s "$PASS_FILE" ]] || {
  echo "Файл ключа шифрования $PASS_FILE не найден или пуст" >&2
  false
}

# 1. Создаём свежий локальный дамп и проверяем его через pg_restore -l
if command -v taskmanager-backup >/dev/null 2>&1; then
  taskmanager-backup
else
  bash "$APP_DIR/deploy/backup.sh"
fi

LATEST_DUMP="$(ls -1t "$BACKUP_DIR"/*.dump 2>/dev/null | head -n1 || true)"
[[ -n "$LATEST_DUMP" && -f "$LATEST_DUMP" ]] || {
  echo "Не найден .dump в $BACKUP_DIR" >&2
  false
}

BASE_NAME="$(basename "$LATEST_DUMP")"
ENC_NAME="${BASE_NAME}.enc"
ENC_PATH="$TMP_DIR/$ENC_NAME"

# 2. Шифруем дамп БД
openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt \
  -in "$LATEST_DUMP" \
  -out "$ENC_PATH" \
  -pass "file:$PASS_FILE"

(cd "$TMP_DIR" && sha256sum "$ENC_NAME" > "${ENC_NAME}.sha256")
SHA256="$(awk '{print $1}' "$TMP_DIR/${ENC_NAME}.sha256")"
SIZE_BYTES="$(stat -c%s "$ENC_PATH")"

# 3. Загружаем на Яндекс.Диск и удаляем старые копии старше KEEP_REMOTE_DAYS (годовые в /annual/ не трогаются)
rclone copy "$ENC_PATH" "${RCLONE_REMOTE}/db/"
rclone copy "$TMP_DIR/${ENC_NAME}.sha256" "${RCLONE_REMOTE}/db/"
rclone delete --min-age "${KEEP_REMOTE_DAYS}d" "${RCLONE_REMOTE}/db/" || true

# 4. Если изменился .env — шифруем и загружаем резервную копию конфигурации
if [[ -f "$APP_DIR/.env" ]]; then
  ENV_SHA="$(sha256sum "$APP_DIR/.env" | awk '{print $1}')"
  LAST_ENV_FILE="$HOME/.last_env_sha256"
  PREV_ENV_SHA="$(cat "$LAST_ENV_FILE" 2>/dev/null || true)"
  if [[ "$ENV_SHA" != "$PREV_ENV_SHA" ]]; then
    ENV_ENC_NAME="env_$(date +%F_%H%M%S).enc"
    openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt \
      -in "$APP_DIR/.env" \
      -out "$TMP_DIR/$ENV_ENC_NAME" \
      -pass "file:$PASS_FILE"
    rclone copy "$TMP_DIR/$ENV_ENC_NAME" "${RCLONE_REMOTE}/env/"
    printf '%s' "$ENV_SHA" > "$LAST_ENV_FILE"
    chmod 600 "$LAST_ENV_FILE"
    echo "$(date '+%F %T') OK: обновлён зашифрованный бэкап .env -> ${RCLONE_REMOTE}/env/${ENV_ENC_NAME}"
  fi
fi

# 5. Фиксируем успешный внесерверный бэкап в журнале БД
cd "$APP_DIR" && node deploy/notify-backup.js ok "$ENC_NAME" "$SIZE_BYTES" "$SHA256"
echo "$(date '+%F %T') OK OFFSITE: ${RCLONE_REMOTE}/db/${ENC_NAME} (${SIZE_BYTES} bytes)"