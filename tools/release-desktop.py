"""Выпуск новой версии программы на ПК: проверить, поднять номер, собрать установщик, проверить сборку, выложить на сервер, отметить в git.

После выпуска кнопка «Обновить» в настройках (раздел «Виджет» → «Программа») скачает её и поставит сама.

    python tools/release-desktop.py --notes "пункт 1 | пункт 2 | пункт 3"   # 0.1.0 → 0.1.1, сразу всем
    python tools/release-desktop.py 0.2.0 --notes-file заметки.txt         # свой номер; заметки — пункт на строку
    python tools/release-desktop.py --no-upload                            # только собрать (у себя), без git
    python tools/release-desktop.py --percent=20 --notes "…"               # поэтапно: начать с 20% (только если владелец просит)
    python tools/release-desktop.py --precheck                             # только проверки до сборки: правки, метка, тесты
    python tools/release-desktop.py --from-tag v0.1.120 --notes "…"        # «выпуск сломан»: код метки v0.1.120 под новым номером

Порядок выпуска (каталог, глава 07 «Выпуски и падения» → «Как выпускать и что делать, если выпуск сломан»):
 1. До сборки: в desktop/ нет незакоммиченных и неотслеживаемых файлов (собирается ровно то, что в коммите; правка одной строки
    "version" в desktop/package.json — остаток сборки «только у себя» — не в счёт), номер новее нынешнего, метки vX ещё нет, проходят
    тесты (TESTS): программы (desktop/test и desktop/test/stress) и те тесты сайта и сервера, что читают файлы desktop/renderer
    (web/test целиком; server/test look, preview, rina). У каждого теста предел 2 мин (--test-timeout), у каждой команды — TESTS_LIMIT_S:
    зависший тест не вешает выпуск. Сайт в сборку не входит: главное окно грузит его с сервера.
 2. Номер в desktop/package.json, сборка electron-builder (через диск M:).
 3. Проверка собранного (check_build): установщик и latest.yml той же версии (путь, размер, sha512), dist/win-unpacked с exe и
    app-update.yml, app.asar читается, версия в нём та же, main и зависимости на месте, все файлы src/ renderer/ assets/ в сборке,
    каждый .js из src/ и renderer/ проходит node --check; предохранители Electron в exe стоят как в desktop/fuses.cjs (FUSES_WANT), а
    отпечаток app.asar в exe совпадает с самим app.asar (иначе программа с проверкой целостности не запустится; ревью Б-25).
    Исключение — выпуск-откат на код старше предохранителей (в метке нет desktop/fuses.cjs, до 0.1.134): такой код их не ставит,
    exe собирается как раньше, без них; скрипт предупреждает и предохранители не сверяет (tag_has_fuses). Откат на старый код
    снимает и защиту Б-25 до следующего обычного выпуска; пропуск «Витрины» в админке (куки) придётся ввести заново.
    Окно не запускается (без экрана это ненадёжно) — запуск проверяет владелец у себя.
    Не прошло что-то из 1–3 — номер в package.json возвращается, на сервер ничего не идёт. sha512 в latest.yml сверяется с самим
    установщиком (иначе electron-updater у людей скачает файл и откажет: sha512 mismatch).
 4. Выгрузка: на сервере остаются новый и прошлый установщик (прошлый — для ручной установки, если новый сломан), остальное убирается.
    Куда — tools/server.local (адрес, пользователь, ключ; в git не идёт, образец — tools/server.local.example) или переменные
    MAID_SSH_HOST / MAID_SSH_USER / MAID_SSH_KEY. Адреса нет — остановка ещё до тестов (с подсказкой, куда вписать).
 5. git: коммит «Выпуск X» только с desktop/package.json и метка vX (локально; отправить — git push origin vX, скрипт сам не шлёт).
    --no-upload git не трогает.

По умолчанию выпуск идёт сразу всем (stagingPercentage 100) — решение владельца 26.11.2026: «делай всегда для 100%, если только я
не прошу об обратном». Поэтапно — только с явным --percent=N (N меньше 100).

«Что нового» (--notes "а | б | в" или --notes-file путь: UTF-8, пункт на строку, «- » в начале можно): 3–7 коротких строк простыми
словами для владельца, не больше 12, пункт до 200 знаков, без HTML. Кладутся рядом с latest.yml файлом notes-<версия>.json; сервер,
впервые увидев версию, переносит их в историю выпусков (админка «Выпуски» → «Что нового», server/src/releases.ts). Без заметок выпуск
всё равно идёт, но скрипт предупреждает.

Сервер отдаёт файлы из /data/desktop контейнера maid (server/src/api/static.ts, serveDesktop; notes-*.json наружу не отдаются).

Доля выпуска (server/src/releases.ts): сервер, увидев новую версию, берёт stagingPercentage из latest.yml; дальше процент и паузу меняют
в админке «Выпуски» (файл на диске не трогается: процент подставляется при отдаче). Если падений больше, чем у прошлой версии (или при
малом числе людей падает больше половины), выпуск сам встаёт на паузу (правило release_crash, server/src/alerts.ts).

--from-tag vX: код метки vX собирается во временной папке .release-tree (git worktree, node_modules — ссылки на нынешние) под новым
номером, проходит те же тесты и проверку сборки, выкладывается; коммит с номером и метка нового номера ставятся на код vX (вне main),
а в main коммитится только новый номер в desktop/package.json — следующий обычный выпуск будет старше отката.
Зависимости при этом нынешние (node_modules не переустанавливаются), поэтому до сборки они сверяются с package-lock.json метки
(dep_drift: прямые зависимости desktop/package.json и всё, что тянут dependencies, — то, что идёт в установщик). Расходятся — выпуск
останавливается: откат с новыми зависимостями мог бы унести ту же поломку. Сознательно собрать с нынешними — --current-deps.
Метки нет (выпуски до 04.12.2026 метки не ставили) — скрипт ищет коммит «Выпуск X» и подсказывает команду git tag.
"""
import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"
PKG = DESKTOP / "package.json"
TREE = ".release-tree"  # временная папка для --from-tag (в .gitignore)
# Сервер (ревью 03.12.2026, Б-14, Б-15): адрес, пользователь и ключ — не в git, а в tools/server.local (образец — server.local.example)
# или в переменных окружения MAID_SSH_HOST / MAID_SSH_USER / MAID_SSH_KEY (важнее файла). Пользователь по умолчанию — root.
SERVER_LOCAL = "tools/server.local"
SSH_KEYS = ("MAID_SSH_HOST", "MAID_SSH_USER", "MAID_SSH_KEY")
SSH_OPTS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20"]
REMOTE = "/srv/desktop-release"
SERVED = "/data/desktop"  # папка обновлений в контейнере maid (DESKTOP_DIR)
START_PERCENT = 100  # server/src/releases.ts RELEASE_START_PERCENT
NOTES_MAX_ITEMS = 12  # server/src/releases.ts NOTES_MAX_ITEMS
NOTE_MAX_LEN = 200  # server/src/releases.ts NOTE_MAX_LEN
HTML_TAG = re.compile(r"<[a-z!/?]", re.I)
CWD = Path.cwd()  # до os.chdir(ROOT): --notes-file считается от папки, где запустили
# Тесты до сборки (подпапка от корня, где запускать; что запускать). Программа — обычные и стресс (главный процесс в заглушке Electron);
# сайт и сервер — те, что читают файлы установщика (desktop/renderer: ссылки виджета, настройки, вид, Рина, витрина). tsx — из корневых
# node_modules (во временной папке --from-tag это ссылка на них). У каждого теста предел TEST_TIMEOUT_MS, как в desktop/package.json.
TEST_TIMEOUT_MS = 120_000
TESTS_LIMIT_S = 900  # одна команда — не дольше 15 мин (обычно весь шаг ~2,5 мин)
_TSX = "../node_modules/tsx/dist/cli.mjs"
TESTS = (
    (".", ["node", "--test", f"--test-timeout={TEST_TIMEOUT_MS}", "desktop/test/*.test.cjs"]),
    (".", ["node", "--test", f"--test-timeout={TEST_TIMEOUT_MS}", "desktop/test/stress/*.test.cjs"]),
    ("web", ["node", _TSX, "--test", f"--test-timeout={TEST_TIMEOUT_MS}", "test/*.test.ts"]),
    ("server", ["node", _TSX, "--test", f"--test-timeout={TEST_TIMEOUT_MS}", "test/look.test.ts", "test/preview.test.ts", "test/rina.test.ts"]),
)
MIN_EXE_BYTES = 20_000_000  # установщик меньше — точно не собрался целиком (обычно ~200 МБ)
PACKED = ("src/", "renderer/", "assets/")  # что из desktop/ идёт в app.asar (package.json build.files)
# Предохранители Electron (ревью Б-25): метка в exe, за ней байт версии, число предохранителей и по байту на каждый ("0", "1", "r").
# Ставит их desktop/fuses.cjs (build.afterPack); здесь — те же значения: собранный exe сверяется с ними.
FUSE_SENTINEL = b"dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"
FUSE_ORDER = ("RunAsNode", "EnableCookieEncryption", "EnableNodeOptionsEnvironmentVariable", "EnableNodeCliInspectArguments",
              "EnableEmbeddedAsarIntegrityValidation", "OnlyLoadAppFromAsar", "LoadBrowserProcessSpecificV8Snapshot",
              "GrantFileProtocolExtraPrivileges", "WasmTrapHandlers")
FUSES_WANT = {
    "RunAsNode": False,
    "EnableCookieEncryption": True,
    "EnableNodeOptionsEnvironmentVariable": False,
    "EnableNodeCliInspectArguments": False,
    "EnableEmbeddedAsarIntegrityValidation": True,
    "OnlyLoadAppFromAsar": True,
}
VERSION_RE = re.compile(r'"version":\s*"[^"]*"')


def bump(v: str) -> str:
    a, b, c = (int(x) for x in v.split("."))
    return f"{a}.{b}.{c + 1}"


def vkey(v: str) -> tuple[int, ...]:
    return tuple(int(x) for x in v.split("."))


def tag_name(version: str) -> str:
    return f"v{version}"


def with_staging(yml: str, percent: int) -> str:
    """latest.yml со строкой stagingPercentage (прежняя убирается). 100 тоже пишется явно — так видно, что выпуск всем намеренно;
    при отдаче строку 100 сервер сам убирает (server/src/releases.ts servedPercent)."""
    lines = [x for x in yml.splitlines() if not x.startswith("stagingPercentage:")]
    lines.append(f"stagingPercentage: {percent}")
    return "\n".join(lines) + "\n"


def percent_type(v: str) -> int:
    if not v.isdigit() or not 1 <= int(v) <= 100:
        raise argparse.ArgumentTypeError(f"--percent — целое от 1 до 100, а не «{v}»")
    return int(v)


def clean_notes(lines: list[str]) -> list[str]:
    """Пункты: пробелы по краям и «- »/«• »/«* » в начале убираются, пустые строки выбрасываются. Не годятся — SystemExit с причиной
    (те же пределы, что на сервере, server/src/releases.ts cleanNotes)."""
    notes = [re.sub(r"^\s*(?:[-•*]\s+)?", "", x).strip() for x in lines]
    notes = [x for x in notes if x]
    if len(notes) > NOTES_MAX_ITEMS:
        sys.exit(f"Заметок — не больше {NOTES_MAX_ITEMS} пунктов, а их {len(notes)}")
    for i, x in enumerate(notes, 1):
        if len(x) > NOTE_MAX_LEN:
            sys.exit(f"Пункт {i} длиннее {NOTE_MAX_LEN} знаков ({len(x)})")
        if HTML_TAG.search(x):
            sys.exit(f"Пункт {i}: без HTML, только простой текст")
    return notes


def read_notes(notes: str | None, notes_file: str | None) -> list[str]:
    """--notes "а | б" (пункты через «|») или --notes-file (UTF-8, пункт на строку); оба сразу — ошибка; ни одного — пустой список."""
    if notes is not None and notes_file is not None:
        sys.exit("Заметки — либо --notes, либо --notes-file, не оба сразу")
    if notes_file is not None:
        p = Path(notes_file) if Path(notes_file).is_absolute() else CWD / notes_file
        if not p.is_file():
            sys.exit(f"Нет файла заметок «{notes_file}»")
        return clean_notes(p.read_text(encoding="utf-8-sig").splitlines())
    return clean_notes(notes.split("|")) if notes is not None else []


def parse_args(argv: list[str]) -> argparse.Namespace:
    ap = argparse.ArgumentParser(prog="release-desktop.py", description="Выпуск программы на ПК (по умолчанию — сразу всем).")
    ap.add_argument("version", nargs="?", help="номер вида 1.2.3; без него — следующий после нынешнего")
    ap.add_argument("--no-upload", action="store_true", help="только собрать, на сервер не класть, git не трогать")
    ap.add_argument("--percent", type=percent_type, default=START_PERCENT,
                    help="доля людей в начале выпуска, 1…100; по умолчанию 100 — сразу всем; меньше — только если владелец просит")
    ap.add_argument("--notes", help="«что нового»: пункты через «|»")
    ap.add_argument("--notes-file", help="«что нового»: файл UTF-8, пункт на строку")
    ap.add_argument("--precheck", action="store_true", help="только проверки до сборки (правки в desktop/, метка, тесты) — ничего не меняет")
    ap.add_argument("--skip-tests", action="store_true", help="без тестов — только вместе с --no-upload (сборка у себя)")
    ap.add_argument("--from-tag", metavar="vX", help="выпустить код метки vX под новым номером («выпуск сломан» — вернуть прежний)")
    ap.add_argument("--current-deps", action="store_true",
                    help="с --from-tag: собрать с нынешними зависимостями, хотя у метки в package-lock.json они другие")
    a = ap.parse_args(argv)
    if a.skip_tests and not a.no_upload:
        ap.error("--skip-tests — только вместе с --no-upload: на сервер без тестов не выпускаем")
    if a.from_tag is not None:
        if not re.fullmatch(r"v\d+\.\d+\.\d+", a.from_tag):
            ap.error(f"--from-tag — метка вида v0.1.120, а не «{a.from_tag}»")
        if a.no_upload:
            ap.error("--from-tag вместе с --no-upload не поддерживается: откат собирается во временной папке и сразу выкладывается")
    elif a.current_deps:
        ap.error("--current-deps — только вместе с --from-tag")
    a.notes_list = read_notes(a.notes, a.notes_file)
    return a


def notes_json(version: str, notes: list[str]) -> str:
    """Содержимое notes-<версия>.json (его читает сервер: server/src/releases.ts notesFile)."""
    return json.dumps({"version": version, "notes": notes}, ensure_ascii=False, indent=1) + "\n"


def notes_warning(notes: list[str]) -> str | None:
    if not notes:
        return "ВНИМАНИЕ: выпуск без «что нового» (--notes или --notes-file) — в админке «Выпуски» будет пусто, допишите там."
    if not 3 <= len(notes) <= 7:
        return f"Заметок {len(notes)}: лучше 3–7 коротких пунктов."
    return None


# ——— Запуск внешних команд: одна точка, тесты её подменяют.

def sh(cmd, cwd=None, shell=False, check=True, capture=False, timeout=None) -> subprocess.CompletedProcess:
    """timeout (с) — не дождались: процесс убит, CompletedProcess с кодом 124 и тем, что успело выйти."""
    try:
        if capture:
            return subprocess.run(cmd, cwd=cwd, shell=shell, check=check, capture_output=True, encoding="utf-8", errors="replace",
                                  timeout=timeout)
        return subprocess.run(cmd, cwd=cwd, shell=shell, check=check, timeout=timeout)
    except subprocess.TimeoutExpired as e:
        txt = lambda x: x.decode("utf-8", "replace") if isinstance(x, bytes) else (x or "")
        return subprocess.CompletedProcess(cmd, 124, txt(e.stdout), txt(e.stderr) + f"\nне закончилось за {timeout} с — прервано\n")


def git(*args: str, cwd: Path | None = None) -> str | None:
    """Вывод git (как есть, без обрезки) или None, если git ответил ошибкой."""
    r = sh(["git", "-c", "core.quotepath=off", *args], cwd=str(cwd or ROOT), check=False, capture=True)
    return r.stdout if r.returncode == 0 else None


# ——— 1. До сборки.

def only_version_changed(head: str, work: str) -> bool:
    """package.json отличается от коммита только строкой "version" (остаток сборки --no-upload)."""
    norm = lambda t: VERSION_RE.sub('"version": ""', t.replace("\r\n", "\n"), count=1)
    return norm(head) == norm(work)


def dirty_desktop(root: Path) -> list[str]:
    """Незакоммиченные и неотслеживаемые файлы в desktop/ (строки git status). Сборка берёт файлы с диска, поэтому выпуск — только из
    чистого состояния: иначе в установщик попадёт то, чего нет в коммите, и по метке его не восстановить."""
    out = git("status", "--porcelain=v1", "--untracked-files=all", "--", "desktop", cwd=root)
    if out is None:
        return ["git status не ответил — это точно папка с git?"]
    left = []
    for line in out.splitlines():
        if not line.strip():
            continue
        if line[3:] == "desktop/package.json" and line[:2].strip() == "M":
            head = git("show", "HEAD:desktop/package.json", cwd=root)
            if head is not None and only_version_changed(head, (root / "desktop" / "package.json").read_text(encoding="utf-8")):
                continue
        left.append(line)
    return left


def tag_exists(tag: str, root: Path | None = None) -> bool:
    return git("rev-parse", "-q", "--verify", f"refs/tags/{tag}", cwd=root) is not None


def release_commit(version: str, root: Path | None = None) -> str | None:
    """Коммит «Выпуск X…» (так выпуски записывались до меток, по 04.12.2026): «хеш тема» последнего такого или None."""
    out = git("log", "-n1", "-E", f"--grep=^Выпуск {re.escape(version)}([: ]|$)", "--format=%h %s", cwd=root)
    return out.strip() or None if out is not None else None


def no_tag_hint(tag: str, root: Path | None = None) -> str:
    """Почему метки нет и что сделать: выпуски до 04.12.2026 меток не ставили — метку можно поставить на коммит «Выпуск X»."""
    c = release_commit(tag[1:], root)
    msg = f"Метки {tag} нет (git tag — список меток)."
    if c:
        h, _, subj = c.partition(" ")
        msg += (f"\nВыпуск {tag[1:]} записан коммитом {h} «{subj}». Сверьте, что код desktop/ там тот, что выпускали, и поставьте метку:"
                f'\n  git tag -a {tag} {h} -m "Выпуск {tag[1:]}"\nпотом запустите снова.')
    return msg


def lock_key(pkgs: dict, base: str, name: str) -> str | None:
    """Где name лежит для пакета base по package-lock.json (как ищет node): base/node_modules/name, выше по дереву, корень."""
    cur = base
    while True:
        k = f"{cur}/node_modules/{name}" if cur else f"node_modules/{name}"
        if k in pkgs:
            return k
        if not cur:
            return None
        i = cur.rfind("/node_modules/")
        cur = cur[:i] if i >= 0 else ""


def disk_version(root: Path, base: str, name: str) -> str | None:
    """Версия name, установленная сейчас (тот же поиск по папкам на диске)."""
    cur = base
    while True:
        f = root / (f"{cur}/node_modules/{name}" if cur else f"node_modules/{name}") / "package.json"
        if f.is_file():
            try:
                return json.loads(f.read_text(encoding="utf-8")).get("version")
            except (OSError, ValueError):
                return None
        if not cur:
            return None
        i = cur.rfind("/node_modules/")
        cur = cur[:i] if i >= 0 else ""


def dep_drift(tree: Path, root: Path) -> list[str]:
    """--from-tag: зависимости кода метки (tree: desktop/package.json и package-lock.json метки) против установленных в root.
    Сверяются прямые зависимости desktop/package.json (и dev: electron — это сама среда программы) и всё, что тянут dependencies
    (оно идёт в app.asar). Пусто — совпадает; иначе строки «имя: у метки X, установлено Y»."""
    lock_f = tree / "package-lock.json"
    if not lock_f.is_file():
        return ["у метки нет package-lock.json — зависимости не сверить"]
    pkgs = json.loads(lock_f.read_text(encoding="utf-8")).get("packages") or {}
    desk = json.loads((tree / "desktop" / "package.json").read_text(encoding="utf-8"))
    bad: list[str] = []
    seen: set[str] = set()

    def check(base: str, name: str, walk: bool) -> None:
        k = lock_key(pkgs, base, name)
        if k is None or k in seen:
            return
        seen.add(k)
        e = pkgs[k]
        if e.get("link"):
            return
        have = disk_version(root, base, name)
        if have is None and e.get("optional"):
            return  # необязательная под другую систему (koffi под Linux, macOS…) — и не ставится
        if have != e.get("version"):
            bad.append(f"{name}: у метки {e.get('version')}, установлено {have or 'нет'}")
        if walk:
            for d in {**(e.get("dependencies") or {}), **(e.get("optionalDependencies") or {})}:
                check(k, d, True)

    for name in desk.get("dependencies") or {}:
        check("desktop", name, True)
    for name in desk.get("devDependencies") or {}:
        check("desktop", name, False)
    return bad


def test_label(sub: str, cmd: list[str]) -> str:
    """Подпись команды тестов: «desktop/test/*.test.cjs», «web: test/*.test.ts»."""
    files = " ".join(cmd[cmd.index("--test") + 2:])
    return files if sub == "." else f"{sub}: {files}"


def run_tests(cwd: Path) -> str | None:
    """Тесты до сборки (TESTS) от корня cwd. None — прошли; иначе текст: какие не прошли и хвост вывода."""
    for sub, cmd in TESTS:
        what = test_label(sub, cmd)
        print(f"Тесты: {what} …", flush=True)
        r = sh(cmd, cwd=str(cwd if sub == "." else cwd / sub), check=False, capture=True, timeout=TESTS_LIMIT_S)
        out = (r.stdout or "") + (r.stderr or "")
        if r.returncode != 0:
            bad = [x.strip() for x in out.splitlines() if x.lstrip().startswith("not ok")]
            tail = "\n".join(out.splitlines()[-30:])
            return f"Тесты {what} не прошли (код {r.returncode}).\n" + ("\n".join(bad[:20]) + "\n" if bad else "") + tail
        m = re.search(r"^# pass (\d+)", out, re.M)
        print(f"  прошли: {m.group(1) if m else 'да'}")
    return None


def set_version(pkg: Path, old: str, new: str) -> str:
    """Номер правим строкой — остальной файл не переформатируется. Возвращает прежний текст (чтобы вернуть при неудаче)."""
    text = pkg.read_text(encoding="utf-8")
    if f'"version": "{old}"' not in text:
        sys.exit(f'В {pkg} нет строки "version": "{old}"')
    pkg.write_text(text.replace(f'"version": "{old}"', f'"version": "{new}"', 1), encoding="utf-8")
    return text


# ——— 2. Сборка.

def build(rel: str) -> None:
    """electron-builder из папки ROOT/rel. Он не работает из папки с русским именем — через диск M:, как build-installer.cmd."""
    sh(["subst", "M:", str(ROOT)], check=False)
    try:
        sh("npx electron-builder --win nsis", cwd="M:\\" + rel.replace("/", "\\"), shell=True)
    finally:
        sh(["subst", "M:", "/d"], check=False)


# ——— 3. Проверка собранного.

def asar_index(path: Path) -> tuple[dict[str, dict], int]:
    """Оглавление app.asar: путь → запись ({size, offset} или {unpacked: true}) и смещение начала данных.
    Формат: uint32 4, uint32 размер заголовка, uint32 (размер − 4), uint32 длина JSON, JSON; данные — с 8 + размер заголовка."""
    with path.open("rb") as f:
        head = f.read(16)
        if len(head) < 16:
            raise ValueError("файл короче заголовка")
        one, size, _, jl = struct.unpack("<4I", head)
        if one != 4 or jl > size:
            raise ValueError("не похоже на asar")
        header = json.loads(f.read(jl).decode("utf-8"))
    out: dict[str, dict] = {}

    def walk(node: dict, prefix: str) -> None:
        for name, e in (node.get("files") or {}).items():
            if "files" in e:
                walk(e, f"{prefix}{name}/")
            elif "link" not in e:
                out[f"{prefix}{name}"] = e
    walk(header, "")
    return out, 8 + size


def asar_read(path: Path, base: int, name: str, e: dict) -> bytes:
    if e.get("unpacked"):
        return (path.parent / (path.name + ".unpacked") / name).read_bytes()
    with path.open("rb") as f:
        f.seek(base + int(e["offset"]))
        data = f.read(int(e["size"]))
    if len(data) != int(e["size"]):
        raise ValueError(f"{name}: файл в app.asar обрезан")
    return data


def sha512_b64(path: Path) -> str:
    """sha512 файла в base64 — так его пишет electron-builder в latest.yml и сверяет electron-updater."""
    h = hashlib.sha512()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return base64.b64encode(h.digest()).decode("ascii")


def exe_fuses(data: bytes) -> dict[str, object] | None:
    """Предохранители exe: имя → True / False / "r" (убран). Метки нет — None."""
    i = data.find(FUSE_SENTINEL)
    if i < 0:
        return None
    at = i + len(FUSE_SENTINEL)
    if data[at] != 1:
        return {"?": f"версия формата {data[at]}"}
    out: dict[str, object] = {}
    for k in range(data[at + 1]):
        c = chr(data[at + 2 + k])
        out[FUSE_ORDER[k] if k < len(FUSE_ORDER) else f"fuse{k}"] = True if c == "1" else False if c == "0" else c
    return out


def exe_asar_hash(data: bytes) -> str | None:
    """Отпечаток resources/app.asar, зашитый в exe (ресурс INTEGRITY/ELECTRONASAR — JSON, его пишет electron-builder); нет — None."""
    i = data.find(b'[{"file":"resources\\\\app.asar"')
    if i < 0:
        return None
    j = data.find(b"]", i)
    try:
        items = json.loads(data[i:j + 1].decode("utf-8"))
        return next(x["value"].lower() for x in items if x.get("file") == "resources\\app.asar" and x.get("alg") == "SHA256")
    except (ValueError, KeyError, StopIteration):
        return None


def asar_header_hash(path: Path) -> str:
    """sha256 оглавления app.asar (JSON заголовка) — так Electron сверяет архив с отпечатком в exe."""
    with path.open("rb") as f:
        _, _, _, jl = struct.unpack("<4I", f.read(16))
        return hashlib.sha256(f.read(jl)).hexdigest()


def check_fuses(exe: Path, asar: Path) -> list[str]:
    """Предохранители exe как FUSES_WANT и отпечаток app.asar в exe тот же, что у app.asar. Пусто — так."""
    data = exe.read_bytes()
    got = exe_fuses(data)
    if got is None:
        return [f"в {exe.name} не найдены предохранители Electron"]
    bad = [f"предохранитель {name} в {exe.name}: {got.get(name)}, а нужен {want} (desktop/fuses.cjs не сработал?)"
           for name, want in FUSES_WANT.items() if got.get(name) is not want]
    if FUSES_WANT.get("EnableEmbeddedAsarIntegrityValidation"):
        h = exe_asar_hash(data)
        if h is None:
            bad.append(f"в {exe.name} нет отпечатка app.asar — с проверкой целостности программа не запустится")
        else:
            try:
                mine = asar_header_hash(asar)
            except (OSError, struct.error):
                mine = None  # app.asar не читается — об этом скажет check_build
            if mine is not None and h != mine:
                bad.append(f"отпечаток app.asar в {exe.name} не от этого app.asar — с проверкой целостности программа не запустится")
    return bad


def tag_has_fuses(desk: Path) -> bool:
    """Код программы ставит предохранители сам (desktop/fuses.cjs, build.afterPack — ревью Б-25)? У кода старше 0.1.134 их нет."""
    return (desk / "fuses.cjs").is_file()


def check_build(dist: Path, version: str, pkg: dict, src: Path, fuses: bool = True) -> list[str]:
    """Быстрая проверка собранного без запуска окна. Пусто — всё на месте; иначе список бед.
    fuses=False — только для выпуска-отката на код без desktop/fuses.cjs: предохранители не сверяются."""
    bad: list[str] = []
    exe = dist / f"Gornichnaya-Setup-{version}.exe"
    if not exe.is_file():
        bad.append(f"нет установщика {exe.name}")
    elif exe.stat().st_size < MIN_EXE_BYTES:
        bad.append(f"установщик {exe.name} подозрительно мал: {exe.stat().st_size} байт")
    yml = dist / "latest.yml"
    if not yml.is_file():
        bad.append("нет latest.yml")
    else:
        t = yml.read_text(encoding="utf-8")
        if not re.search(rf"^version: {re.escape(version)}\s*$", t, re.M):
            bad.append("latest.yml не от этой сборки (другая версия)")
        if not re.search(rf"^path: {re.escape(exe.name)}\s*$", t, re.M):
            bad.append(f"в latest.yml path не {exe.name}")
        sha = re.search(r"^sha512: (\S{20,})\s*$", t, re.M)
        if not sha:
            bad.append("в latest.yml нет sha512")
        elif exe.is_file() and sha.group(1) != sha512_b64(exe):
            bad.append("sha512 в latest.yml не от этого установщика — electron-updater у людей откажет его ставить")
        m = re.search(r"^\s+size: (\d+)\s*$", t, re.M)
        if exe.is_file() and (not m or int(m.group(1)) != exe.stat().st_size):
            bad.append("размер установщика не совпадает с latest.yml")
    unpacked = dist / "win-unpacked"
    product = (pkg.get("build") or {}).get("productName") or pkg.get("productName") or pkg["name"]
    res = unpacked / "resources"
    if not (unpacked / f"{product}.exe").is_file():
        bad.append(f"нет win-unpacked/{product}.exe")
    elif fuses:
        bad += check_fuses(unpacked / f"{product}.exe", res / "app.asar")
    if not (res / "app-update.yml").is_file():
        bad.append("нет resources/app-update.yml — программа не сможет обновляться")
    asar = res / "app.asar"
    try:
        idx, base = asar_index(asar)
        inner = json.loads(asar_read(asar, base, "package.json", idx["package.json"]).decode("utf-8"))
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as e:
        return bad + [f"app.asar не читается: {e}"]
    if inner.get("version") != version:
        bad.append(f"в app.asar версия {inner.get('version')}, а не {version}")
    main = inner.get("main") or "index.js"
    if main not in idx:
        bad.append(f"в app.asar нет {main} (main)")
    for dep in pkg.get("dependencies") or {}:
        if f"node_modules/{dep}/package.json" not in idx:
            bad.append(f"в app.asar нет зависимости {dep}")
    for top in PACKED:
        for p in sorted((src / top).rglob("*")):
            rel = p.relative_to(src).as_posix()
            if p.is_file() and rel not in idx:
                bad.append(f"файла {rel} нет в сборке")
    js = sorted(n for n in idx if n.startswith(("src/", "renderer/")) and n.endswith((".js", ".cjs", ".mjs")))
    if not js:
        bad.append("в app.asar нет ни одного .js из src/ и renderer/")
    with tempfile.TemporaryDirectory(prefix="maid-release-") as d:
        for n in js:
            f = Path(d) / n
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(asar_read(asar, base, n, idx[n]))
        for n in js:
            r = sh(["node", "--check", str(Path(d) / n)], check=False, capture=True)
            if r.returncode != 0:
                why = next((x for x in (r.stderr or "").splitlines() if "Error" in x), (r.stderr or "").strip()[:200])
                bad.append(f"{n} не разбирается: {why}")
    return bad


# ——— 4. Выгрузка.

def keep_prev_script(folder: str = SERVED) -> str:
    """sh-скрипт для контейнера: в папке обновлений оставить latest.yml и установщик, на который он указывает (станет «прошлым»),
    остальное убрать. Без одинарных кавычек — идёт внутри sh -c '…'. Не вышло создать папку или войти в неё — выход с ошибкой ДО
    цикла удаления: иначе он прошёлся бы по текущей папке контейнера (/app — код сервера)."""
    return (f'mkdir -p {folder} || exit 1; cd {folder} || exit 1; keep=$(sed -n "s/^path: *//p" latest.yml 2>/dev/null | tr -d "\\r"); '
            'for f in *; do case "$f" in latest.yml|"$keep") ;; *) rm -rf -- "$f" ;; esac; done')


def read_server_local(path: Path) -> dict[str, str]:
    """Строки «ИМЯ=значение» из tools/server.local; # — пояснение. Нет файла — пусто."""
    out: dict[str, str] = {}
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return out
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out


SSH_HOST_RE = re.compile(r"[A-Za-z0-9.-]+")  # IPv4 или имя
SSH_USER_RE = re.compile(r"[a-z_][a-z0-9_-]*")


def server_target(env: dict[str, str] | None = None) -> tuple[list[str], str]:
    """(ssh-параметры с ключом, «пользователь@адрес»). Адреса нет — SystemExit с подсказкой, куда его вписать (до сборки)."""
    env = os.environ if env is None else env
    conf = read_server_local(ROOT / SERVER_LOCAL)
    get = lambda k: (env.get(k) or conf.get(k) or "").strip()  # noqa: E731
    host, user, key = (get(k) for k in SSH_KEYS)
    where = (f"Впишите адрес сервера в {SERVER_LOCAL} (строка MAID_SSH_HOST=…; образец — tools/server.local.example) "
             "или в переменную окружения MAID_SSH_HOST.")
    if not host:
        sys.exit("Не знаю, куда выкладывать: адрес сервера не задан. " + where)
    if "@" in host or not SSH_HOST_RE.fullmatch(host):
        sys.exit(f"Адрес сервера «{host}» не похож на IP или имя (пользователь — отдельно, MAID_SSH_USER). " + where)
    user = user or "root"
    if not SSH_USER_RE.fullmatch(user):
        sys.exit(f"Пользователь «{user}» для входа на сервер не похож на имя пользователя Linux — поправьте MAID_SSH_USER в {SERVER_LOCAL}.")
    key_path = Path(os.path.expanduser(key)) if key else Path.home() / ".ssh" / "maid_vps"
    return ["-i", str(key_path), *SSH_OPTS], f"{user}@{host}"


def upload(files: list[str], target: tuple[list[str], str]) -> None:
    opts, host = target
    # Папка выпуска — владельца /srv (после deploy/harden-ssh.sh prepare — пользователь выкладки): выпуск от root не оставит её
    # себе, и следующий выпуск пользователем выкладки её удалит. Не вышло (не root, /srv чужая) — не беда, дальше как было.
    sh(["ssh", *opts, host, f"rm -rf {REMOTE} && mkdir -p {REMOTE} && {{ chown --reference=/srv {REMOTE} 2>/dev/null || true; }}"])
    sh(["scp", *opts, *files, f"{host}:{REMOTE}/"])
    # На сервере — новый и прошлый установщик: прошлый можно поставить руками, если новый сломан (serveDesktop отдаёт любой *.exe).
    sh(["ssh", *opts, host, f"chmod 644 {REMOTE}/* && cd /srv && docker compose exec -T maid sh -c '{keep_prev_script()}' "
                            f"&& docker compose cp {REMOTE}/. maid:{SERVED}/"])


# ——— 5. git: коммит номера и метка.

def commit_and_tag(version: str, title: str, notes: list[str], cwd: Path) -> bool:
    """Коммит только desktop/package.json (остальное в индексе не трогается) и метка vX на него. False — не вышло (выпуск уже на сервере)."""
    msg = title + ("\n\n" + "\n".join(f"- {n}" for n in notes) if notes else "")
    if sh(["git", "commit", "--only", "-m", msg, "--", "desktop/package.json"], cwd=str(cwd), check=False).returncode != 0:
        return False
    return sh(["git", "tag", "-a", tag_name(version), "-m", title], cwd=str(cwd), check=False).returncode == 0


def git_hint(version: str, title: str) -> str:
    return (f'git commit --only -m "{title}" -- desktop/package.json && git tag -a {tag_name(version)} -m "{title}"')


# ——— Временная папка для --from-tag.

def junction(link: Path, target: Path) -> None:
    if target.is_dir() and not link.exists():
        sh(["cmd", "/c", "mklink", "/J", str(link), str(target)], capture=True)


def drop_tree(tree: Path) -> None:
    """Убрать временную папку: сначала ссылки на node_modules (os.rmdir снимает саму ссылку, а не то, на что она указывает), потом
    git worktree remove. Без этого порядка удаление папки могло бы пройтись по настоящим node_modules."""
    for link in (tree / "node_modules", tree / "desktop" / "node_modules"):
        try:
            os.rmdir(link)
        except OSError:
            pass
    if tree.exists():
        sh(["git", "worktree", "remove", "--force", str(tree)], cwd=str(ROOT), check=False, capture=True)
    sh(["git", "worktree", "prune"], cwd=str(ROOT), check=False, capture=True)
    if tree.exists() and not any((tree / x).exists() for x in ("node_modules", "desktop/node_modules")):
        shutil.rmtree(tree, ignore_errors=True)


def files_for(dist: Path, new: str, percent: int, notes: list[str]) -> list[str]:
    exe = dist / f"Gornichnaya-Setup-{new}.exe"
    yml = dist / "latest.yml"
    yml.write_bytes(with_staging(yml.read_text(encoding="utf-8"), percent).encode("utf-8"))
    files = [str(exe), str(yml)]
    if notes:
        nf = dist / f"notes-{new}.json"
        nf.write_bytes(notes_json(new, notes).encode("utf-8"))
        files.append(str(nf))
    return files


def say_done(new: str, percent: int, notes: list[str], exe: Path) -> None:
    if notes:
        print("Что нового:\n" + "\n".join(f"  — {x}" for x in notes))
    print(f"Выпуск: {'сразу всем' if percent >= 100 else f'поэтапно, начнём с {percent}% (дальше — админка «Выпуски»)'}")
    print(f"Собрано: {exe} ({exe.stat().st_size // 1_000_000} МБ)")


def build_checked(rel: str, new: str, pkg_path: Path, fuses: bool = True) -> Path:
    """Сборка и проверка собранного; беда — SystemExit (номер вернёт вызывающий). Возвращает папку dist."""
    build(rel)
    dist = ROOT / rel / "dist"
    bad = check_build(dist, new, json.loads(pkg_path.read_text(encoding="utf-8")), ROOT / rel, fuses)
    if bad:
        sys.exit("Сборка не прошла проверку — на сервер не выкладываю:\n  — " + "\n  — ".join(bad))
    print("Проверка сборки: файлы на месте, версия совпадает, app.asar читается, .js разбираются.")
    return dist


def release_from_tag(a: argparse.Namespace, old: str, new: str, target: tuple[list[str], str]) -> None:
    """Выпуск-откат: код метки a.from_tag под номером new (см. описание вверху)."""
    tree = ROOT / TREE
    drop_tree(tree)
    if sh(["git", "worktree", "add", "--detach", str(tree), a.from_tag], cwd=str(ROOT), check=False).returncode != 0:
        sys.exit(f"Не получилось достать код {a.from_tag} во временную папку {TREE}")
    try:
        drift = dep_drift(tree, ROOT)
        if drift and not a.current_deps:
            sys.exit(f"Зависимости кода {a.from_tag} не те, что установлены сейчас (откат взял бы нынешние — та же поломка могла бы "
                     "остаться):\n  " + "\n  ".join(drift[:20]) + ("\n  …" if len(drift) > 20 else "")
                     + "\nЕсли поломка не в них — запустите с --current-deps; иначе верните зависимости метки (npm ci на её коде) и снова.")
        if drift:
            print("ВНИМАНИЕ (--current-deps): собираю с нынешними зависимостями:\n  " + "\n  ".join(drift[:20]))
        junction(tree / "node_modules", ROOT / "node_modules")
        junction(tree / "desktop" / "node_modules", DESKTOP / "node_modules")
        tpkg = tree / "desktop" / "package.json"
        was = json.loads(tpkg.read_text(encoding="utf-8"))["version"]
        err = run_tests(tree)
        if err:
            sys.exit(f"Код {a.from_tag} не проходит тесты — выпуск остановлен:\n{err}")
        set_version(tpkg, was, new)
        print(f"Откат: код {a.from_tag} (версия {was}) → выпуск {new}")
        fuses = tag_has_fuses(tree / "desktop")
        if not fuses:
            print(f"ВНИМАНИЕ: код {a.from_tag} старше предохранителей Electron (в нём нет desktop/fuses.cjs) — собираю без них, как "
                  "тогда, и не сверяю их. Защита запуска (ревью Б-25) вернётся со следующим обычным выпуском; пропуск «Витрины» "
                  "в админке после отката, возможно, придётся ввести заново.")
        dist = build_checked(f"{TREE}/desktop", new, tpkg, fuses)
        files = files_for(dist, new, a.percent, a.notes_list)
        say_done(new, a.percent, a.notes_list, dist / f"Gornichnaya-Setup-{new}.exe")
        upload(files, target)
        print(f"Выложено: версия {new} (код {a.from_tag}).")
        title = f"Выпуск {new}: прежний код {a.from_tag}"
        if not commit_and_tag(new, title, a.notes_list, tree):
            print(f"ВНИМАНИЕ: метку {tag_name(new)} поставить не вышло — выпуск на сервере. Код — {a.from_tag}.")
    finally:
        drop_tree(tree)
    # main: только номер, чтобы следующий обычный выпуск был старше отката.
    set_version(PKG, old, new)
    title = f"Номер {new} занят выпуском-откатом (код {a.from_tag}, метка {tag_name(new)})"
    if sh(["git", "commit", "--only", "-m", title, "--", "desktop/package.json"], cwd=str(ROOT), check=False).returncode != 0:
        print(f"ВНИМАНИЕ: номер {new} в desktop/package.json не закоммичен — сделайте сами: "
              f'git commit --only -m "{title}" -- desktop/package.json')
    print(f"Готово. Метка {tag_name(new)} — локально; отправить: git push origin {tag_name(new)}")


def main(argv: list[str] | None = None) -> None:
    a = parse_args(sys.argv[1:] if argv is None else argv)
    percent, notes = a.percent, a.notes_list
    pkg = json.loads(PKG.read_text(encoding="utf-8"))
    old = pkg["version"]
    new = a.version or bump(old)
    if not re.fullmatch(r"\d+\.\d+\.\d+", new):
        sys.exit(f"Номер версии вида 1.2.3, а не «{new}»")
    if vkey(new) <= vkey(old):
        sys.exit(f"Номер {new} не новее нынешнего {old}: программа не обновится на такой же или старее")

    # 1. До сборки.
    dirty = dirty_desktop(ROOT)
    if a.from_tag:
        if not tag_exists(a.from_tag):
            sys.exit(no_tag_hint(a.from_tag, ROOT))
        # Код берётся из метки, а в main коммитится только номер — package.json должен быть чистым (или с одной правкой номера).
        dirty = [x for x in dirty if x[3:] == "desktop/package.json"]
    if dirty and not a.no_upload:
        sys.exit("В desktop/ есть незакоммиченные правки — выпуск только из коммита (иначе по метке его не восстановить):\n  "
                 + "\n  ".join(dirty) + "\nЗакоммитьте их (или уберите) и запустите снова.")
    if dirty:
        print("ВНИМАНИЕ: сборка у себя из незакоммиченного состояния:\n  " + "\n  ".join(dirty))
    if not a.no_upload and tag_exists(tag_name(new)):
        sys.exit(f"Метка {tag_name(new)} уже есть — номер {new} занят. Возьмите следующий.")
    # Куда выкладывать — до тестов и сборки: нет адреса — остановка сразу, а не после 5 минут сборки.
    target = None if a.no_upload else server_target()
    warn = notes_warning(notes) if not a.precheck else None
    if warn:
        print(warn)
    if a.from_tag:
        if a.precheck:
            print(f"Метка {a.from_tag} есть, номер {new} свободен; тесты кода метки идут при самом выпуске.")
            return
        return release_from_tag(a, old, new, target)
    if not a.skip_tests:
        err = run_tests(ROOT)
        if err:
            sys.exit(f"Выпуск остановлен — номер не тронут.\n{err}")
    if a.precheck:
        print(f"Проверки до сборки пройдены: можно выпускать {new}.")
        return

    # 2–3. Номер, сборка, проверка собранного. Не вышло — номер назад.
    before = set_version(PKG, old, new)
    print(f"Версия {old} → {new}")
    ok = False
    try:
        dist = build_checked("desktop", new, PKG)
        files = files_for(dist, new, percent, notes)
        say_done(new, percent, notes, dist / f"Gornichnaya-Setup-{new}.exe")
        if a.no_upload:
            ok = True
            print(f"Собрано только у себя (git не тронут). Номер {new} остаётся в desktop/package.json.")
            return
        # 4. Выгрузка.
        upload(files, target)
        ok = True
    finally:
        if not ok:
            PKG.write_text(before, encoding="utf-8")
            print(f"Номер в desktop/package.json возвращён: {old}.")
    print(f"Выложено: версия {new}. В программе — «Проверить» в разделе «Программа».")
    # 5. git.
    title = f"Выпуск {new}"
    if commit_and_tag(new, title, notes, ROOT):
        print(f"git: коммит «{title}» и метка {tag_name(new)} — локально; отправить: git push && git push origin {tag_name(new)}")
    else:
        print(f"ВНИМАНИЕ: коммит или метка не вышли — выпуск уже на сервере. Сделайте сами: {git_hint(new, title)}")
    if warn and not notes:
        print(warn)  # ещё раз в конце, чтобы не потерялось в выводе сборки


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # консоль Windows в cp1251 не печатает «→»
    sys.stderr.reconfigure(encoding="utf-8")  # и причины остановки (sys.exit) — по-русски
    os.chdir(ROOT)
    main()
