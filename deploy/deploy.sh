#!/usr/bin/env bash
# Обновить горничную на VPS: взять код из GitHub, пересобрать образ, перезапустить. Запускать на сервере: /srv/deploy.sh
# Порядок (Б-16, К-09): git pull → проверки уже прошли в GitHub? (тогда на сервере их не гоняем) → работающий образ помечен «prev» →
# сборка → копия базы в СТАРОМ, ещё работающем контейнере (snapshots/pre-deploy-…) → запуск новой версии → ждём «здорова»
# (/healthz, HEALTHCHECK в Dockerfile) до ~2 минут → да: чистим старые образы; нет: возвращаем prev, схема успела поменяться —
# поднимаем копию (deploy/restore.sh), выходим с ошибкой.
# MAID_SERVER_CHECKS=1 /srv/deploy.sh — гонять типы и тесты в сборке на сервере, даже если GitHub их уже прогнал.
# Ревью 03.12.2026, Б-52: файл ключей maid/.env — только для владельца файла (600); свежие Caddy и Node — при каждой выкладке
# (docker compose pull caddy, docker pull основы из Dockerfile). Запускать от root или от пользователя выкладки (deploy/harden-ssh.sh, Б-14).
set -euo pipefail
ROOT="${MAID_ROOT:-/srv}"                # тесты (server/test/deploy-script.test.ts) подставляют свою папку
WAIT_TRIES="${MAID_WAIT_TRIES:-40}"     # × 3 с ≈ 2 минуты ожидания «здорова»
CI_TRIES="${MAID_CI_TRIES:-30}"         # × 20 с ≈ 10 минут ожидания проверок GitHub, если они ещё идут
REPO="${MAID_REPO:-GENKAIx/Maid-Bot}"
# Откуда клонировать в первый раз. Закрытый репозиторий — ключ выкладки GitHub и MAID_REPO_URL=git@github.com:…; уже склонированный
# берёт свой origin (git -C /srv/maid remote set-url origin …).
REPO_URL="${MAID_REPO_URL:-https://github.com/$REPO.git}"
CI_JOB="check"                           # задача в .github/workflows/check.yml: типы и тесты сервера (как этап check в Dockerfile), а также сайта, ПК и скрипта выпуска
cd "$ROOT"
# Б-14: после deploy/harden-ssh.sh prepare код и /srv — пользователя выкладки. Запуск от root (консоль Hostinger, старая команда)
# идёт его именем: иначе git pull от root оставил бы в maid/.git свои папки, и следующая выкладка пользователем упала бы на правах.
OWNER="$(stat -c %U maid 2>/dev/null || echo root)"
if [ "$(id -u)" = 0 ] && [ "$OWNER" != root ] && id "$OWNER" >/dev/null 2>&1; then
  echo "Запущено от root, а $ROOT/maid — пользователя $OWNER (deploy/harden-ssh.sh): выкладываю от его имени."
  exec runuser -u "$OWNER" -- bash "$0" "$@"
fi
if [ -d maid/.git ]; then git -C maid pull --ff-only; else git clone "$REPO_URL" maid; fi
# Сам скрипт в /srv — копия из репозитория: новая версия — заменить себя и запуститься заново.
if ! cmp -s maid/deploy/deploy.sh "$ROOT/deploy.sh"; then cp maid/deploy/deploy.sh "$ROOT/deploy.sh" && chmod +x "$ROOT/deploy.sh" && exec "$ROOT/deploy.sh"; fi
# Ключи приложения: новый файл — сразу 600 (umask), уже лежащий с правами шире — 600. Владелец файла не меняется: его читает
# docker compose того, кто запускает выкладку (env_file читается на сервере, не в контейнере), — root или пользователь выкладки.
if [ ! -f maid/.env ]; then
  (umask 077 && cp maid/.env.example maid/.env) && chmod 600 maid/.env
  echo "Создан $ROOT/maid/.env (права 600) — впишите ключи и запустите снова"; exit 1
fi
if [ "$(stat -c %a maid/.env 2>/dev/null || echo ?)" != 600 ]; then
  chmod 600 maid/.env || echo "ВНИМАНИЕ: не вышло поставить права 600 на $ROOT/maid/.env (файл не ваш?) — сделайте от root: chmod 600 $ROOT/maid/.env" >&2
fi
COMMIT="$(git -C maid rev-parse --short HEAD)"
SHA="$(git -C maid rev-parse HEAD)"

# --- К-09: проверки не на боевой машине, если GitHub уже прогнал их для этого коммита ---
# Итог задачи check для коммита из GitHub API (публичный репозиторий, без ключа): success | failure | pending | unknown.
ci_state() {
  local json
  json="$(curl -fsS --max-time 15 -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$REPO/commits/$1/check-runs?check_name=$CI_JOB&filter=latest" 2>/dev/null)" || { echo unknown; return; }
  local total
  total="$(grep -oE '"total_count": *[0-9]+' <<<"$json" | grep -oE '[0-9]+$' | head -n1)"
  if [ -z "$total" ]; then echo unknown; return; fi
  if [ "$total" = 0 ]; then echo pending; return; fi   # только что отправлено — GitHub ещё не поставил проверку в очередь
  if grep -qE '"conclusion": *"(failure|timed_out)"' <<<"$json"; then echo failure; return; fi
  if grep -qE '"status": *"(queued|in_progress|waiting|requested|pending)"' <<<"$json"; then echo pending; return; fi
  if grep -qE '"conclusion": *"success"' <<<"$json"; then echo success; return; fi
  echo unknown
}
SKIP_CHECKS=0
if [ "${MAID_SERVER_CHECKS:-0}" = 1 ]; then
  echo "Проверки — в сборке на сервере (MAID_SERVER_CHECKS=1)."
else
  for i in $(seq 0 "$CI_TRIES"); do
    st="$(ci_state "$SHA")"
    case "$st" in
      success) SKIP_CHECKS=1; echo "Проверки для $COMMIT уже прошли в GitHub (check.yml) — на сервере их не гоняю."; break ;;
      failure) echo "Проверки для $COMMIT в GitHub не прошли — сервер не обновлён, работает прежняя версия." \
                 "Гонять их на сервере и выложить, если пройдут: MAID_SERVER_CHECKS=1 $ROOT/deploy.sh" >&2; exit 1 ;;
      pending) if [ "$i" -lt "$CI_TRIES" ]; then echo "Проверки для $COMMIT ещё идут в GitHub — жду…"; sleep 20;
               else echo "Проверки в GitHub не закончились за $((CI_TRIES * 20 / 60)) мин — гоняю их в сборке на сервере."; fi ;;
      *) echo "Итог проверок GitHub для $COMMIT не узнать — гоняю их в сборке на сервере."; break ;;
    esac
  done
fi

# --- Б-16: работающий образ — «prev» (до сборки: очистка его не сотрёт, откат — одной меткой) ---
OLD_CID="$(docker compose ps -q maid 2>/dev/null || true)"
IMG="" PREV=""
if [ -n "$OLD_CID" ]; then
  IMG="$(docker inspect -f '{{.Config.Image}}' "$OLD_CID")"
  case "${IMG##*/}" in *:*) PREV="${IMG%:*}:prev" ;; *) PREV="$IMG:prev" ;; esac
  docker tag "$(docker inspect -f '{{.Image}}' "$OLD_CID")" "$PREV"
fi

# Б-52: свежий Caddy (caddy:2-alpine — исправления безопасности второй версии). Сам up -d ниже уже скачанный образ не обновляет;
# новый скачан — up -d пересоздаст Caddy (HTTPS пропадает на секунду-две). Реестр недоступен — работаем на прежнем, выкладка идёт.
docker compose pull caddy || echo "ВНИМАНИЕ: свежий образ Caddy не скачался — остаётся прежний." >&2

# Сначала собрать: в сборке идут проверки (типы, тесты — Dockerfile, этап check; SKIP_CHECKS=1 — уже прошли в GitHub).
# Не прошли — выходим, работает прежняя версия. Коммит и время сборки — в образ (MAID_VERSION, BUILT_AT): их показывает админка.
# Основа образа (node:22-alpine, строки FROM в Dockerfile) — свежая из реестра, а не та, что когда-то легла в кэш: скачиваем её
# сами, до сборки. Не скачалась (Docker Hub лежит, предел скачиваний) — предупреждение, сборка идёт на прежней из кэша: срочная
# правка не ждёт реестр. Не build --pull: с ним сборка без реестра падает, даже когда основа лежит в кэше.
for base in $(awk 'toupper($1) == "FROM" && $2 ~ /:/ { print $2 }' maid/Dockerfile 2>/dev/null | sort -u); do
  docker pull -q "$base" >/dev/null || echo "ВНИМАНИЕ: свежая основа образа $base не скачалась — собираю на прежней из кэша." >&2
done
if ! docker compose build --build-arg MAID_VERSION="$COMMIT" --build-arg BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --build-arg SKIP_CHECKS="$SKIP_CHECKS"; then
  echo "Проверки или сборка не прошли — сервер не обновлён, работает прежняя версия." >&2; exit 1
fi

# Копия базы — в старом контейнере, старым кодом, до шагов схемы новой версии (новый образ сначала обновил бы базу). Отдельное
# имя pre-deploy-…: ночная копия его не перезапишет; хранятся последние 5 (deploy/db-copy.cjs). Не снялась — не обновляем.
COPY="" BEFORE=""
if [ -n "$OLD_CID" ]; then
  NAME="pre-deploy-$(date -u +%Y%m%d-%H%M%S)-$COMMIT.sqlite"
  # Прежняя версия может не работать (падает при запуске — restarting, или остановлена): `ps -q` её всё равно показывает, а exec в
  # такой контейнер не войти. Тогда её останавливаем и копию снимаем отдельным запуском (run, тот же том; нужен только node:sqlite).
  OLD_STATE="$(docker inspect -f '{{.State.Status}}' "$OLD_CID" 2>/dev/null || echo unknown)"
  if [ "$OLD_STATE" = running ]; then
    if ! BEFORE="$(docker compose exec -T --user node maid node --no-warnings - /data/maid.sqlite "/data/snapshots/$NAME" < maid/deploy/db-copy.cjs)"; then
      echo "Копия базы перед выкладкой не снялась — сервер не обновлён, работает прежняя версия." >&2; exit 1
    fi
  else
    echo "Прежняя версия не работает (контейнер: $OLD_STATE) — останавливаю её и снимаю копию базы отдельным запуском."
    docker compose stop maid || true
    if ! BEFORE="$(docker compose run --rm --no-deps -T --user node --entrypoint node maid --no-warnings - /data/maid.sqlite "/data/snapshots/$NAME" < maid/deploy/db-copy.cjs)"; then
      echo "Копия базы перед выкладкой не снялась — сервер не обновлён (прежняя версия и до этого не работала: $OLD_STATE)." \
           "Логи: docker compose logs maid --tail 60" >&2; exit 1
    fi
  fi
  if [ "$BEFORE" != 0 ]; then COPY="/data/snapshots/$NAME"; echo "Копия базы перед выкладкой: snapshots/$NAME (схема $BEFORE)."; fi
fi

wait_healthy() {
  local st i
  for i in $(seq 1 "$WAIT_TRIES"); do
    st="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q maid)" 2>/dev/null || echo none)"
    [ "$st" = healthy ] && return 0
    sleep 3
  done
  return 1
}

# Не запустилась (up упал) или не ответила — откат ниже.
if docker compose up -d --remove-orphans && wait_healthy; then
  # Старые образы и кэш — только когда новая версия ответила «здорова»; prev остаётся (одно поколение) для отката.
  docker image prune -f >/dev/null
  # Кэш сборки копится с каждой выкладкой (было 14 ГБ) — держать не больше 2 ГБ: хватает, чтобы сборка оставалась быстрой.
  docker builder prune -f --max-used-space 2GB >/dev/null
  docker compose ps
  echo "Готово: работает $COMMIT."
  exit 0
fi

# --- Не ожила: откат ---
echo "Новая версия $COMMIT не ответила на /healthz за ~$((WAIT_TRIES * 3 / 60)) мин." >&2
docker compose logs maid --tail 60 >&2 || true
if [ -z "$PREV" ]; then echo "Прежней версии нет (первая выкладка) — откатывать некуда. Логи выше." >&2; exit 1; fi
docker compose stop maid || true
docker tag "$PREV" "$IMG"
# Поменялась ли схема: номер в базе сейчас (прежним образом, без запуска сервера) против номера до выкладки.
NOW="$(docker compose run --rm --no-deps -T --user node --entrypoint node maid --no-warnings - /data/maid.sqlite < maid/deploy/db-copy.cjs || echo "?")"
if [ -n "$COPY" ] && [ "$NOW" != "$BEFORE" ]; then
  echo "Схема базы успела поменяться ($BEFORE → $NOW) — поднимаю копию перед выкладкой $COPY (текущая база останется рядом)." >&2
  if ! bash maid/deploy/restore.sh "$COPY"; then
    echo "Откат не удался: прежняя версия с копией базы не поднялась. Логи: docker compose logs maid --tail 60" >&2; exit 1
  fi
else
  docker compose up -d maid
  if ! wait_healthy; then echo "Откат не удался: прежняя версия тоже не ответила на /healthz. Логи: docker compose logs maid --tail 60" >&2; exit 1; fi
fi
echo "Выкладка $COMMIT не удалась — вернула прежнюю версию, она работает. Логи новой — выше." >&2
exit 1
