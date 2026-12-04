#!/usr/bin/env bash
# Вход на сервер без root и без пароля (ревью 03.12.2026, Б-14). Запускает владелец сам, по шагам в docs/ВЫКЛАДКА.md, «Вход на сервер».
#
#   bash /srv/maid/deploy/harden-ssh.sh            от root: всё по порядку — prepare, ждать проверки с ПК, lock
#   bash /srv/maid/deploy/harden-ssh.sh prepare    от root: пользователь выкладки (maid) с теми же ключами, что у root, группа docker, /srv
#   bash /srv/maid/deploy/harden-ssh.sh check      от пользователя выкладки, по SSH с ПК: вход по ключу, docker, /srv, git — работают
#   bash /srv/maid/deploy/harden-ssh.sh lock       от root: только после свежего check — запретить вход root и по паролю
#   bash /srv/maid/deploy/harden-ssh.sh undo       от root (эта же сессия или консоль Hostinger): вернуть вход как был
#
# Безопасность самого шага: настройка sshd проверяется (sshd -t) до применения; применяется перезагрузкой настроек (reload) —
# открытые сессии, и эта тоже, не рвутся. После lock скрипт ждёт ещё одной проверки с ПК (check) — не дождался за
# MAID_CONFIRM_MIN минут (10) — сам возвращает вход как был (прежний 10-maid.conf из .bak или без него), чтобы не остаться без
# доступа. Та же страховка — отдельным таймером systemd (systemd-run, на минуту позже): оборвётся сессия root и скрипт с ней —
# таймер вернёт вход сам, если проверки с ПК не было.
# После prepare выкладку и выпуск от root не запускать: deploy.sh и https.sh сами идут от имени пользователя выкладки, а если в
# /srv всё же остались файлы root, check это скажет — от root ещё раз prepare (снова отдаёт /srv пользователю).
# Имя пользователя — MAID_DEPLOY_USER (maid), ключи — MAID_DEPLOY_KEYS (файл, по умолчанию /root/.ssh/authorized_keys).
# Пользователь в группе docker — по сути тот же root (Docker может всё), но вход под ним не открывает систему напрямую, а
# пароль на сервере больше не подобрать. Ключ ночной копии с ПК можно ещё сузить — см. docs/ВЫКЛАДКА.md.
set -euo pipefail
U="${MAID_DEPLOY_USER:-maid}"
KEYS="${MAID_DEPLOY_KEYS:-/root/.ssh/authorized_keys}"
SRV="${MAID_ROOT:-/srv}"
WAIT_MIN="${MAID_WAIT_MIN:-15}"
CONFIRM_MIN="${MAID_CONFIRM_MIN:-10}"
SSHD_DIR="${MAID_SSHD_DIR:-/etc/ssh}"   # тесты (server/test/deploy-script.test.ts) подставляют свою папку
CONF="$SSHD_DIR/sshd_config.d/10-maid.conf"
MARK=".maid-ssh-ok"
UNIT="maid-ssh-rollback"                # таймер страховки lock (systemd-run)
# Всё, что в /srv пишет выкладка (код, deploy.sh, настройки Caddy и compose, папка выпусков), — пользователю выкладки.
OWNED="maid deploy.sh docker-compose.yml Caddyfile .env Caddyfile.bak docker-compose.yml.bak desktop-release deploy.log"

fail() { echo "Остановлено: $*" >&2; exit 1; }
need_root() { [ "$(id -u)" = 0 ] || fail "запускайте от root (шаг «$1»)."; }
[[ "$U" =~ ^[a-z_][a-z0-9_-]*$ ]] || fail "имя пользователя «$U» не подходит (MAID_DEPLOY_USER)."
home_of() { getent passwd "$1" | cut -d: -f6; }
pc_cmd() { echo "ssh -i ~/.ssh/maid_vps $U@<адрес сервера> bash $SRV/maid/deploy/harden-ssh.sh check"; }

prepare() {
  need_root prepare
  [ -s "$KEYS" ] || fail "нет ключей в $KEYS — сначала вход по ключу (MAID_DEPLOY_KEYS — другой файл с открытыми ключами)."
  getent group docker >/dev/null || fail "нет группы docker — Docker не установлен?"
  if id "$U" >/dev/null 2>&1; then echo "Пользователь $U уже есть."; else useradd --create-home --shell /bin/bash "$U"; echo "Создан пользователь $U."; fi
  passwd -l "$U" >/dev/null 2>&1 || true   # без пароля: вход только по ключу
  local home ak k added=0
  home="$(home_of "$U")"
  install -d -m 700 -o "$U" -g "$U" "$home/.ssh"
  ak="$home/.ssh/authorized_keys"
  touch "$ak"
  while IFS= read -r k || [ -n "$k" ]; do
    case "$k" in ''|'#'*) continue ;; esac
    grep -qxF -- "$k" "$ak" || { printf '%s\n' "$k" >> "$ak"; added=$((added + 1)); }
  done < "$KEYS"
  chown "$U:$U" "$ak"; chmod 600 "$ak"
  echo "Ключи для входа: добавлено $added (из $KEYS)."
  usermod -aG docker "$U"
  # /srv: папка и всё, что пишет выкладка (код, deploy.sh, настройки Caddy и compose, папка выпусков) — пользователю выкладки.
  # Ключи приложения maid/.env остаются 600 — теперь его (их читает docker compose того, кто запускает выкладку).
  chown "$U:$U" "$SRV"
  local f
  for f in $OWNED; do
    if [ -e "$SRV/$f" ]; then chown -R "$U:$U" "$SRV/$f"; fi
  done
  [ -f "$SRV/maid/.env" ] && chmod 600 "$SRV/maid/.env"
  # git не работает в чужой папке («dubious ownership»): код теперь принадлежит $U, а выкладку может запустить и root.
  git config --system --get-all safe.directory 2>/dev/null | grep -qxF "$SRV/maid" || git config --system --add safe.directory "$SRV/maid"
  echo "Пользователь $U: группа docker, $SRV — его. Вход root пока НЕ закрыт."
}

check() {
  [ "$(id -u)" != 0 ] || fail "check — от пользователя выкладки ($U), не от root: $(pc_cmd)"
  [ -n "${SSH_CONNECTION:-}" ] || fail "check — по SSH с ПК, а не из этой сессии: $(pc_cmd)"
  id -nG | tr ' ' '\n' | grep -qx docker || fail "у $(id -un) нет группы docker (prepare не прошёл?)."
  docker compose -f "$SRV/docker-compose.yml" ps >/dev/null || fail "docker compose в $SRV не отвечает пользователю $(id -un)."
  [ -w "$SRV" ] || fail "в $SRV нельзя писать пользователю $(id -un)."
  [ ! -e "$SRV/maid/.env" ] || [ -r "$SRV/maid/.env" ] || fail "$SRV/maid/.env не читается пользователю $(id -un)."
  git -C "$SRV/maid" status --porcelain >/dev/null || fail "git в $SRV/maid не работает у $(id -un)."
  local other
  other="$(foreign)"
  [ -z "$other" ] || fail "в $SRV есть файлы не пользователя $U (например, $other) — выкладка от root? От root: bash $SRV/maid/deploy/harden-ssh.sh prepare (снова отдаст $SRV), потом check."
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SSH_CONNECTION" > "$HOME/$MARK"
  echo "Вход $(id -un) по ключу работает: docker, $SRV, ключи приложения, git — доступны."
}

# Первый файл из того, что пишет выкладка ($OWNED), не принадлежащий $U (выкладка от root после prepare); всё его — пусто.
foreign() {
  local f
  for f in $OWNED; do
    if [ -e "$SRV/$f" ]; then find "$SRV/$f" -printf '%u %p\n' 2>/dev/null; fi
  done | awk -v u="$U" '$1 != u { sub(/^[^ ]+ /, ""); print; exit }' || true
}

# Ждать файла-отметки check новее $1 (файл-время) не дольше $2 минут.
wait_check() {
  local mark i
  mark="$(home_of "$U")/$MARK"
  for i in $(seq 1 $(( $2 * 12 ))); do
    if [ -f "$mark" ] && [ "$mark" -nt "$1" ] && [ "$(stat -c %U "$mark")" = "$U" ]; then return 0; fi
    sleep 5
  done
  return 1
}

reload_sshd() {
  if systemctl is-active --quiet ssh 2>/dev/null; then systemctl reload ssh
  elif systemctl is-active --quiet sshd 2>/dev/null; then systemctl reload sshd
  elif [ -f /run/sshd.pid ]; then kill -HUP "$(cat /run/sshd.pid)"
  fi   # иначе (ssh.socket без запущенной службы) новые входы и так прочтут настройку заново
}

undo() {
  need_root undo
  stop_timer
  rm -f "$CONF" "$CONF.bak"
  sshd -t || fail "sshd -t не принимает настройку и без $CONF — смотрите $SSHD_DIR/sshd_config."
  reload_sshd
  echo "Вход как был: $CONF убран, настройки sshd перечитаны."
}

# Откат lock: как было ДО него — прежний 10-maid.conf (вход уже закрывали раньше) из .bak, нет его — без файла.
restore_prev() {
  rm -f "$CONF"
  if [ -f "$CONF.bak" ]; then mv "$CONF.bak" "$CONF"; fi
  sshd -t || fail "sshd -t не принимает прежнюю настройку — смотрите $SSHD_DIR/sshd_config и $CONF."
  reload_sshd
  if [ -f "$CONF" ]; then echo "Вход как был до этого запуска: прежний $CONF на месте, настройки sshd перечитаны."
  else echo "Вход как был: $CONF убран, настройки sshd перечитаны."; fi
}

# Страховка на случай обрыва этой сессии: таймер systemd через $1 минут сам делает то же, что restore_prev, если проверки с ПК
# (отметка пользователя $U новее $2) так и не было. Без systemd-run — только эта сессия (не закрывать; лучше в tmux или screen).
start_timer() {
  local mark
  mark="$(home_of "$U")/$MARK"
  command -v systemd-run >/dev/null 2>&1 || { echo "ВНИМАНИЕ: нет systemd-run — откат держится только на этой сессии." >&2; return 0; }
  q() { printf '%q' "$1"; }
  systemd-run --quiet --unit="$UNIT" --on-active="${1}min" /bin/bash -c \
    "if [ -f $(q "$mark") ] && [ $(q "$mark") -nt $(q "$2") ] && [ \"\$(stat -c %U $(q "$mark"))\" = $(q "$U") ]; then rm -f $(q "$CONF.bak");
     else rm -f $(q "$CONF"); if [ -f $(q "$CONF.bak") ]; then mv $(q "$CONF.bak") $(q "$CONF"); fi;
       systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true; fi; rm -f $(q "$2")" \
    || echo "ВНИМАНИЕ: таймер страховки не поставлен — откат держится только на этой сессии." >&2
}
# Снять таймер; оставшийся с прошлого раза (упавший) — забыть, иначе systemd-run с тем же именем не поставит новый.
stop_timer() { systemctl stop "$UNIT.timer" >/dev/null 2>&1 || true; systemctl reset-failed "$UNIT.timer" "$UNIT.service" >/dev/null 2>&1 || true; }

lock() {
  need_root lock
  local mark stamp
  mark="$(home_of "$U")/$MARK"
  [ -f "$mark" ] && [ "$(stat -c %U "$mark")" = "$U" ] || fail "вход пользователем $U ещё не проверен. С ПК: $(pc_cmd)"
  [ -n "$(find "$mark" -mmin -1440)" ] || fail "проверка входа старше суток — повторите с ПК: $(pc_cmd)"
  grep -qiE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/\*\.conf' "$SSHD_DIR/sshd_config" \
    || fail "$SSHD_DIR/sshd_config не читает sshd_config.d — настройте вход руками (PermitRootLogin no, PasswordAuthentication no)."
  [ -f "$CONF" ] && cp "$CONF" "$CONF.bak"
  cat > "$CONF.new" <<EOF
# deploy/harden-ssh.sh (ревью 03.12.2026, Б-14): вход только по ключу, root — нельзя. Вернуть: bash $SRV/maid/deploy/harden-ssh.sh undo
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
EOF
  chmod 644 "$CONF.new"
  mv "$CONF.new" "$CONF"
  if ! sshd -t; then
    rm -f "$CONF"; [ -f "$CONF.bak" ] && mv "$CONF.bak" "$CONF"
    fail "sshd -t не принял настройку — ничего не поменяно."
  fi
  local eff
  eff="$(sshd -T 2>/dev/null | grep -iE '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication) ' | sort | tr '\n' ' ')"
  if [ "$eff" != "kbdinteractiveauthentication no passwordauthentication no permitrootlogin no " ]; then
    rm -f "$CONF"; [ -f "$CONF.bak" ] && mv "$CONF.bak" "$CONF"
    fail "другой файл в $SSHD_DIR/sshd_config.d или sshd_config перебивает настройку (сейчас: $eff) — ничего не поменяно; посмотрите: grep -ri -e permitroot -e passwordauth $SSHD_DIR/"
  fi
  stamp="$(mktemp)"
  stop_timer
  start_timer "$((CONFIRM_MIN + 1))" "$stamp"
  reload_sshd
  echo "Вход root и по паролю выключен (открытые сессии не рвутся). НЕ закрывайте эту сессию."
  echo "Проверьте вход заново с ПК за $CONFIRM_MIN мин: $(pc_cmd)"
  if wait_check "$stamp" "$CONFIRM_MIN"; then
    stop_timer
    rm -f "$stamp" "$CONF.bak"
    echo "Готово: вход только пользователем $U по ключу. На ПК в tools/server.local: MAID_SSH_USER=$U."
  else
    stop_timer
    rm -f "$stamp"
    echo "Проверки с ПК за $CONFIRM_MIN мин не было — возвращаю вход как был." >&2
    restore_prev
    exit 1
  fi
}

case "${1:-all}" in
  prepare) prepare ;;
  check) check ;;
  lock) lock ;;
  undo) undo ;;
  all)
    need_root all
    START="$(mktemp)"
    prepare
    echo "Теперь с ПК, в другом окне (эту сессию не закрывайте), за $WAIT_MIN мин: $(pc_cmd)"
    if ! wait_check "$START" "$WAIT_MIN"; then rm -f "$START"; fail "проверки с ПК за $WAIT_MIN мин не было — вход root не трогала. Потом: check с ПК, затем lock."; fi
    rm -f "$START"
    echo "Проверка с ПК прошла."
    lock ;;
  *) fail "неизвестный шаг «$1»: prepare | check | lock | undo (без шага — всё по порядку)." ;;
esac
