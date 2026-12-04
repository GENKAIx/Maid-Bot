#!/usr/bin/env bash
# Поднять базу горничной из снимка (snapshots/maid-ГГГГ-ММ-ДД.sqlite или копии с ПК — deploy/pull-backup.ps1).
# Запускать на сервере от root или пользователя выкладки (deploy/harden-ssh.sh): bash /srv/maid/deploy/restore.sh /путь/к/снимку.sqlite
# Копия, что уже лежит в томе базы (копии «перед выкладкой» и «перед обновлением схемы», ночные), — путём внутри контейнера:
#   bash /srv/maid/deploy/restore.sh /data/snapshots/pre-deploy-….sqlite   (так её поднимает откат в deploy/deploy.sh)
# Сжатая копия (….sqlite.gz) распаковывается сама. Зашифрованная (….sqlite.gz.enc — ночная копия из Telegram или с ПК, ревью Б-13):
# закрытый ключ — через stdin, на диск сервера он не ложится (вторым аргументом — «-»):
#   ssh пользователь@сервер "bash /srv/maid/deploy/restore.sh /путь/maid-….sqlite.gz.enc -" < путь\к\закрытому-ключу.pem
# Расшифрованная или распакованная копия — временный файл в томе базы (/data/.restore-<время>.sqlite), после подмены стирается.
# Текущая база не удаляется: остаётся рядом как maid.sqlite.before-restore-<время> (ночная чистка стирает такие через 30 дней).
set -euo pipefail
SRC="${1:?укажите файл копии: .sqlite, .sqlite.gz или зашифрованный .sqlite.gz.enc}"
KEY="${2:-}"
case "$SRC" in
  *.enc) KIND=enc ;;
  *.gz) KIND=gz ;;
  *) KIND=plain ;;
esac
if [ "$KIND" = enc ] && [ "$KEY" != - ]; then
  echo "Копия зашифрована: нужен закрытый ключ через stdin — вторым аргументом «-»:" >&2
  echo "  ssh пользователь@сервер \"bash /srv/maid/deploy/restore.sh $SRC -\" < закрытый-ключ.pem" >&2
  echo "Или расшифруйте копию на ПК (npm --workspace server run backup-key -- open <копия> <ключ>) и поднимите .sqlite." >&2
  exit 2
fi
if [[ "$SRC" == /data/* ]]; then
  MOUNT=() IN="$SRC"
else
  FILE="$(realpath "$SRC")"
  TARGET=/restore.sqlite
  [ "$KIND" = plain ] || TARGET="/restore.$KIND"
  MOUNT=(-v "$FILE:$TARGET:ro") IN="$TARGET"
fi
cd "${MAID_ROOT:-/srv}"
STAMP="$(date +%Y%m%d-%H%M%S)"
if [ "$KIND" != plain ]; then
  OUT="/data/.restore-$STAMP.sqlite"
  # Временный файл с открытой базой — стереть при любом исходе (удачном, ошибке, прерывании).
  trap 'docker compose run --rm --no-deps -T --entrypoint rm maid -f "$OUT" >/dev/null 2>&1 || true' EXIT
  if [ "$KIND" = enc ]; then
    echo "Расшифровываю копию…"
    docker compose run --rm --no-deps -T "${MOUNT[@]}" --entrypoint node maid \
      --import tsx server/src/backup-crypt.ts open "$IN" - "$OUT"
  else
    echo "Распаковываю копию…"
    docker compose run --rm --no-deps -T "${MOUNT[@]}" --entrypoint sh maid -c "gunzip -c '$IN' > '$OUT'" </dev/null
  fi
  MOUNT=() IN="$OUT"
fi
echo "Проверяю снимок…"
docker compose run --rm --no-deps -T "${MOUNT[@]}" --entrypoint node maid \
  --import tsx server/src/snapshot.ts check "$IN" </dev/null
docker compose stop maid
docker compose run --rm --no-deps -T "${MOUNT[@]}" --entrypoint sh maid -c "
  set -e
  for f in maid.sqlite maid.sqlite-wal maid.sqlite-shm; do [ -f /data/\$f ] && mv /data/\$f /data/\$f.before-restore-$STAMP || true; done
  cp '$IN' /data/maid.sqlite
  chown node:node /data/maid.sqlite" </dev/null
docker compose up -d maid
for i in $(seq 1 40); do
  st="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q maid)" 2>/dev/null || echo none)"
  [ "$st" = healthy ] && { echo "База поднята из $SRC. Прежняя — /data/maid.sqlite.before-restore-$STAMP"; exit 0; }
  sleep 3
done
echo "Сервер не ответил на /healthz. Логи: docker compose logs maid --tail 60. Вернуть прежнюю базу — тем же скриптом с файлом before-restore." >&2
exit 1
