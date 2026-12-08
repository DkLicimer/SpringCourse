#!/usr/bin/env bash
# Восстановление БД из обычного или зашифрованного бэкапа:
#   bash deploy/restore.sh ~/backups/task_manager_db_2026-11-22_030001.dump
#   bash deploy/restore.sh ~/backups/task_manager_db_2026-11-22_030001.dump.enc
# ВНИМАНИЕ: текущие данные в базе будут заменены данными из бэкапа.
set -euo pipefail
DB_NAME="${DB_NAME:-task_manager_db}"; DB_USER="${DB_USER:-taskapp}"
FILE="${1:-}"
die() { echo -e "\033[1;31m[x] $*\033[0m" >&2; exit 1; }
[[ -f $FILE ]] || die "Использование: bash deploy/restore.sh /путь/к/бэкапу.dump[.enc]"

TMP_DUMP=""
cleanup() {
  [[ -n $TMP_DUMP ]] && rm -f "$TMP_DUMP"
}
trap cleanup EXIT

TARGET_DUMP="$FILE"
if [[ $FILE == *.enc ]]; then
  umask 077
  TMP_DUMP="$(mktemp /tmp/tm-restore-XXXXXX.dump)"
  PASS_FILE="${BACKUP_PASS_FILE:-$HOME/.backup_passphrase}"
  if [[ -s $PASS_FILE ]]; then
    echo "Расшифровка с использованием $PASS_FILE..."
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in "$FILE" -out "$TMP_DUMP" -pass "file:$PASS_FILE"
  else
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in "$FILE" -out "$TMP_DUMP"
  fi
  TARGET_DUMP="$TMP_DUMP"
fi

pg_restore -l "$TARGET_DUMP" >/dev/null || die "Файл не является корректным бэкапом."

echo "Будет ПЕРЕЗАПИСАНА база '$DB_NAME' данными из: $FILE"
read -r -p "Для подтверждения введите имя базы ($DB_NAME): " a
[[ $a == "$DB_NAME" ]] || die "Отменено."

pm2 stop taskmanager 2>/dev/null || true
pg_restore -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner "$TARGET_DUMP"
pm2 start taskmanager 2>/dev/null || true
echo "Готово. Проверьте работу сайта."