#!/usr/bin/env bash
# Меняет одну группу настроек в .env, не трогая остальное (перед этим делает копию .env.bak.*).
#   bash deploy/set-env.sh smtp     — почта; после сохранения приложение перезапускается
#   bash deploy/set-env.sh vk       — ВКонтакте (бот сообщества); после сохранения приложение перезапускается
#   bash deploy/set-env.sh cron     — секрет для cron-напоминаний; после сохранения приложение перезапускается
#   bash deploy/set-env.sh livekit  — LiveKit; после сохранения выполняется пересборка
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

warn() { echo -e "\033[1;33m[!] $*\033[0m"; }
die()  { echo -e "\033[1;31m[x] $*\033[0m" >&2; exit 1; }

MODE="${1:-}"
[[ $MODE == "smtp" || $MODE == "vk" || $MODE == "cron" || $MODE == "livekit" ]] || \
  die "Использование: bash deploy/set-env.sh smtp|vk|cron|livekit"
[[ -f .env ]] || die "Нет .env — сначала bash deploy/init-env.sh"

# Next.js раскрывает \$ как $; без экранирования символ $ в значении был бы потерян
esc() { printf '%s' "$1" | sed 's/\$/\\$/g'; }
check() {
  local v
  for v in "$@"; do
    [[ $v != *'"'* && $v != *$'\n'* && $v != *'\'* ]] || die "Значения не должны содержать \" \\ и переводы строк."
  done
}
# replace_block 'regex-имён-переменных' < новые-строки : удаляет старые строки и дописывает новые
replace_block() {
  local re="$1" tmp
  umask 077
  cp .env ".env.bak.$(date +%s)"
  tmp="$(mktemp ./.env.tmp.XXXXXX)"
  grep -Ev "$re" .env > "$tmp" || true
  [[ -z "$(tail -c1 "$tmp")" ]] || echo >> "$tmp"
  cat >> "$tmp"
  mv "$tmp" .env
  chmod 600 .env
}

restart_pm2() {
  if command -v pm2 &>/dev/null; then
    pm2 restart taskmanager --update-env >/dev/null && echo "✔ Приложение перезапущено."
  else
    warn "pm2 не найден — перезапустите приложение вручную."
  fi
}

if [[ $MODE == "smtp" ]]; then
  echo "Настройки SMTP (например, SMTP.bz: connect.smtp.bz, порт 465 SSL)."
  read -r -p "SMTP_HOST [connect.smtp.bz]: " H; H="${H:-connect.smtp.bz}"
  read -r -p "SMTP_PORT (465 = SSL, 587 = STARTTLS) [465]: " P; P="${P:-465}"
  read -r -p "Логин SMTP (SMTP_USER): " U
  read -rs -p "Пароль / API-ключ SMTP (SMTP_PASS): " PW; echo
  read -r -p "Адрес отправителя (From) [notification@ddm-team.ru]: " F; F="${F:-notification@ddm-team.ru}"
  [[ -n $U && -n $PW ]] || die "Логин и пароль SMTP обязательны."
  [[ $P =~ ^[0-9]+$ ]] || die "Порт должен быть числом."
  [[ $F =~ ^[^[:space:]@\"\'\<\>]+@[^[:space:]@\"\'\<\>]+\.[^[:space:]@\"\'\<\>]+$ ]] || \
    die "Укажите корректный адрес отправителя, например notification@ddm-team.ru."
  check "$H" "$U" "$PW" "$F"
  SECURE="true"; [[ $P == "465" ]] || SECURE="false"
  replace_block '^(SMTP_HOST|SMTP_PORT|SMTP_SECURE|SMTP_USER|SMTP_PASS|SMTP_FROM)=' <<ENV
SMTP_HOST="$(esc "$H")"
SMTP_PORT="$P"
SMTP_SECURE="$SECURE"
SMTP_USER="$(esc "$U")"
SMTP_PASS="$(esc "$PW")"
SMTP_FROM='"Task Manager" <$F>'
ENV
  echo "✔ Настройки почты сохранены."
  restart_pm2
  echo
  echo "Проверка отправки:  node deploy/test-mail.js ваш-адрес@example.com"

elif [[ $MODE == "vk" ]]; then
  echo "Настройки сообщества ВКонтакте (Callback API v5.199)."
  read -r -p "VK_GROUP_ID (только цифры ID группы): " GID
  [[ $GID =~ ^[0-9]+$ ]] || die "VK_GROUP_ID должен состоять только из цифр."
  read -rs -p "VK_GROUP_TOKEN (ключ доступа сообщества): " TOKEN; echo
  [[ -n $TOKEN ]] || die "VK_GROUP_TOKEN обязателен."
  read -r -p "VK_CONFIRMATION_CODE (строка подтверждения из Callback API ВК): " CONF
  [[ -n $CONF ]] || die "VK_CONFIRMATION_CODE обязателен."
  read -r -p "VK_SECRET_KEY (секретный ключ, пусто = сгенерировать автоматически): " SEC
  [[ -n $SEC ]] || { SEC="$(openssl rand -hex 16)"; echo "Сгенерирован VK_SECRET_KEY: $SEC (вставьте его в настройки Callback API ВКонтакте)"; }
  read -r -p "VK_GROUP_URL [https://vk.com/club${GID}]: " GURL
  GURL="${GURL:-https://vk.com/club${GID}}"
  check "$GID" "$TOKEN" "$CONF" "$SEC" "$GURL"

  replace_block '^(VK_GROUP_ID|VK_GROUP_TOKEN|VK_CONFIRMATION_CODE|VK_SECRET_KEY|VK_GROUP_URL)=' <<ENV
VK_GROUP_ID="$GID"
VK_GROUP_TOKEN="$(esc "$TOKEN")"
VK_CONFIRMATION_CODE="$(esc "$CONF")"
VK_SECRET_KEY="$(esc "$SEC")"
VK_GROUP_URL="$(esc "$GURL")"
ENV
  echo "✔ Настройки ВКонтакте сохранены."
  restart_pm2
  echo "Теперь нажмите «Подтвердить» в настройках Callback API сообщества ВК (URL: https://ddm-team.ru/api/vk/callback)."

elif [[ $MODE == "cron" ]]; then
  CRON_SEC="$(openssl rand -hex 32)"
  replace_block '^CRON_SECRET=' <<ENV
CRON_SECRET="$CRON_SEC"
ENV
  echo "✔ Сгенерирован новый CRON_SECRET и сохранён в .env."
  restart_pm2

else
  read -r -p "LIVEKIT_URL (wss://xxx.livekit.cloud): " URL
  [[ $URL =~ ^wss://[A-Za-z0-9.-]+$ ]] || die "Адрес должен выглядеть как wss://имя-проекта.livekit.cloud"
  read -r -p "LIVEKIT_API_KEY: " KEY
  read -rs -p "LIVEKIT_API_SECRET: " SECRET; echo
  [[ -n $KEY && -n $SECRET ]] || die "Ключ и секрет обязательны."
  check "$URL" "$KEY" "$SECRET"
  replace_block '^(LIVEKIT_URL|NEXT_PUBLIC_LIVEKIT_URL|LIVEKIT_API_KEY|LIVEKIT_API_SECRET)=' <<ENV
LIVEKIT_URL="$URL"
NEXT_PUBLIC_LIVEKIT_URL="$URL"
LIVEKIT_API_KEY="$(esc "$KEY")"
LIVEKIT_API_SECRET="$(esc "$SECRET")"
ENV
  echo "✔ Настройки LiveKit сохранены. Запускаю пересборку (несколько минут)..."
  bash "$APP_DIR/deploy/deploy.sh" --no-pull
fi