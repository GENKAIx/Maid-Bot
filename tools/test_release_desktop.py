"""Проверка tools/release-desktop.py без сборки и без сервера: разбор --notes / --notes-file / --percent, по умолчанию — сразу всем (100);
проверки до сборки (правки в desktop/, метка, тесты), проверка собранного (app.asar, node --check), «прошлый установщик остаётся»,
весь выпуск по шагам с подменённым запуском команд (electron-builder, ssh, scp, git commit/tag/worktree — подделки; node --check — настоящий).

    python tools/test_release_desktop.py
"""
import base64
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("release_desktop", HERE / "release-desktop.py")
rd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rd)  # main() не запускается: он только под __main__
REAL_SH = rd.sh


class ReleaseArgs(unittest.TestCase):
    def test_default_is_everyone(self):
        a = rd.parse_args([])
        self.assertEqual(a.percent, 100)
        self.assertEqual(rd.START_PERCENT, 100)
        self.assertIsNone(a.version)
        self.assertFalse(a.no_upload)
        self.assertEqual(a.notes_list, [])
        self.assertEqual(rd.with_staging("version: 0.1.95\nstagingPercentage: 20\n", a.percent), "version: 0.1.95\nstagingPercentage: 100\n")

    def test_percent_only_explicit(self):
        self.assertEqual(rd.parse_args(["--percent=20"]).percent, 20)
        self.assertEqual(rd.parse_args(["--percent", "50", "0.2.0"]).percent, 50)
        for bad in ["0", "101", "abc", "2.5"]:
            with self.assertRaises(SystemExit, msg=bad), contextlib.redirect_stderr(io.StringIO()):
                rd.parse_args([f"--percent={bad}"])

    def test_notes_inline(self):
        a = rd.parse_args(["0.1.95", "--notes", " Первое | - Второе ||  Третье "])
        self.assertEqual(a.version, "0.1.95")
        self.assertEqual(a.notes_list, ["Первое", "Второе", "Третье"])
        self.assertEqual(rd.parse_args(["--notes=раз | два"]).notes_list, ["раз", "два"])

    def test_notes_file(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "notes.txt"
            f.write_bytes("﻿- Плашки не шире сообщения\r\n\r\n• Стрелка «↗» к задаче\n* «Сегодня» не прыгает\nпросто строка\n".encode("utf-8"))
            self.assertEqual(rd.parse_args(["--notes-file", str(f)]).notes_list,
                             ["Плашки не шире сообщения", "Стрелка «↗» к задаче", "«Сегодня» не прыгает", "просто строка"])
            with self.assertRaises(SystemExit):
                rd.parse_args(["--notes-file", str(Path(d) / "нет.txt")])
            with self.assertRaises(SystemExit):
                rd.parse_args(["--notes", "а", "--notes-file", str(f)])

    def test_notes_limits(self):
        self.assertEqual(len(rd.clean_notes([f"п{i}" for i in range(12)])), 12)
        self.assertEqual(rd.clean_notes(["я" * 200]), ["я" * 200])
        self.assertEqual(rd.clean_notes(["2 < 3 -> да"]), ["2 < 3 -> да"])
        for bad in [[f"п{i}" for i in range(13)], ["я" * 201], ["<b>жирно</b>"], ["<script>x</script>"]]:
            with self.assertRaises(SystemExit, msg=str(bad)[:40]):
                rd.clean_notes(bad)

    def test_notes_json_and_warning(self):
        j = json.loads(rd.notes_json("0.1.95", ["а", "б"]))
        self.assertEqual(j, {"version": "0.1.95", "notes": ["а", "б"]})
        self.assertIn("«", rd.notes_json("0.1.95", ["«в»"]), "по-русски, без \\u-экранов")
        self.assertIn("без «что нового»", rd.notes_warning([]))
        self.assertIn("3–7", rd.notes_warning(["а"]))
        self.assertIsNone(rd.notes_warning(["а", "б", "в"]))

    def test_new_flags(self):
        a = rd.parse_args(["--from-tag", "v0.1.120", "--notes", "откат"])
        self.assertEqual(a.from_tag, "v0.1.120")
        self.assertTrue(rd.parse_args(["--precheck"]).precheck)
        self.assertTrue(rd.parse_args(["--no-upload", "--skip-tests"]).skip_tests)
        for bad in [["--skip-tests"], ["--from-tag", "0.1.120"], ["--from-tag", "v0.1.120", "--no-upload"]]:
            with self.assertRaises(SystemExit, msg=str(bad)), contextlib.redirect_stderr(io.StringIO()):
                rd.parse_args(bad)

    def test_versions(self):
        self.assertEqual(rd.bump("0.1.133"), "0.1.134")
        self.assertEqual(rd.tag_name("0.1.134"), "v0.1.134")
        self.assertLess(rd.vkey("0.1.99"), rd.vkey("0.1.100"), "номера сравниваются числами")
        head = '{\n  "name": "maid-desktop",\n  "version": "0.1.133",\n  "private": true\n}\n'
        self.assertTrue(rd.only_version_changed(head, head.replace("0.1.133", "0.1.134").replace("\n", "\r\n")))
        self.assertFalse(rd.only_version_changed(head, head.replace("0.1.133", "0.1.134").replace("true", "false")))


# ——— Поддельная сборка: app.asar того же устройства, что у electron-builder (@electron/asar).

def make_asar(files: dict[str, bytes]) -> bytes:
    tree: dict = {"files": {}}
    data = b""
    for name, body in files.items():
        node = tree
        *dirs, leaf = name.split("/")
        for x in dirs:
            node = node["files"].setdefault(x, {"files": {}})
        node["files"][leaf] = {"size": len(body), "offset": str(len(data))}
        data += body
    js = json.dumps(tree).encode("utf-8")
    pad = (-len(js)) % 4
    payload = 4 + len(js) + pad
    return struct.pack("<4I", 4, payload + 4, payload, len(js)) + js + b"\0" * pad + data


def fake_build(desktop: Path, version: str, broken_js: str | None = None, fuses: dict | None = None, integrity: str | None = None) -> None:
    """Что кладёт electron-builder: установщик, latest.yml, win-unpacked с app.asar из src/ renderer/ assets/ и package.json."""
    pkg = json.loads((desktop / "package.json").read_text(encoding="utf-8"))
    dist = desktop / "dist"
    dist.mkdir(exist_ok=True)
    exe = dist / f"Gornichnaya-Setup-{version}.exe"
    exe.write_bytes(b"MZ" + b"\0" * 98)
    sha = base64.b64encode(hashlib.sha512(exe.read_bytes()).digest()).decode()  # как у electron-builder
    (dist / "latest.yml").write_text(f"version: {version}\nfiles:\n  - url: {exe.name}\n    sha512: {sha}\n    size: 100\n"
                                     f"path: {exe.name}\nsha512: {sha}\nreleaseDate: '2026-12-04T10:00:00.000Z'\n", encoding="utf-8")
    res = dist / "win-unpacked" / "resources"
    res.mkdir(parents=True, exist_ok=True)
    (res / "app-update.yml").write_text("provider: generic\n", encoding="utf-8")
    files = {"package.json": (desktop / "package.json").read_bytes()}
    for top in rd.PACKED:
        for p in sorted((desktop / top).rglob("*")):
            if p.is_file():
                files[p.relative_to(desktop).as_posix()] = p.read_bytes()
    for dep in pkg.get("dependencies") or {}:
        files[f"node_modules/{dep}/package.json"] = b'{"name":"%s"}' % dep.encode()
    if broken_js:
        files[broken_js] = b"function (\n"
    (res / "app.asar").write_bytes(make_asar(files))
    # exe программы: предохранители (как ставит desktop/fuses.cjs) и отпечаток app.asar (как пишет electron-builder).
    (dist / "win-unpacked" / f"{pkg['build']['productName']}.exe").write_bytes(
        fake_exe(fuses, rd.asar_header_hash(res / "app.asar") if integrity is None else integrity))


def fake_exe(fuses: dict | None = None, asar_hash: str | None = None) -> bytes:
    """Похожее на Горничная.exe: метка предохранителей с 9 байтами (по умолчанию — как FUSES_WANT, остальные — как у Electron)
    и ресурс INTEGRITY — JSON с отпечатком app.asar."""
    want = dict(rd.FUSES_WANT if fuses is None else fuses)
    on_by_default = ("RunAsNode", "EnableNodeOptionsEnvironmentVariable", "EnableNodeCliInspectArguments", "GrantFileProtocolExtraPrivileges", "WasmTrapHandlers")
    wire = bytes([1, len(rd.FUSE_ORDER)]) + "".join("1" if want.get(n, n in on_by_default) else "0" for n in rd.FUSE_ORDER).encode()
    out = b"MZ" + b"\0" * 64 + rd.FUSE_SENTINEL + wire + b"\0" * 64
    if asar_hash:
        out += json.dumps([{"file": "resources\\app.asar", "alg": "SHA256", "value": asar_hash}], separators=(",", ":")).encode() + b"PADDING"
    return out


PKG_TEXT = """{
  "name": "maid-desktop",
  "version": "%s",
  "main": "src/main.js",
  "build": { "productName": "Горничная" },
  "dependencies": { "electron-updater": "^6.8.11" }
}
"""


def make_desktop(root: Path, version: str) -> Path:
    d = root / "desktop"
    (d / "src").mkdir(parents=True, exist_ok=True)
    (d / "renderer").mkdir(exist_ok=True)
    (d / "assets").mkdir(exist_ok=True)
    (d / "package.json").write_text(PKG_TEXT % version, encoding="utf-8")
    (d / "src" / "main.js").write_text("const x = require('node:path');\nmodule.exports = x;\n", encoding="utf-8")
    (d / "renderer" / "widget.js").write_text("window.addEventListener('load', () => {});\n", encoding="utf-8")
    (d / "assets" / "icon.png").write_bytes(b"\x89PNG")
    return d


class CheckBuild(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.desk = make_desktop(self.root, "0.1.6")
        self.pkg = json.loads((self.desk / "package.json").read_text(encoding="utf-8"))
        self.min = rd.MIN_EXE_BYTES
        rd.MIN_EXE_BYTES = 10

    def tearDown(self):
        rd.MIN_EXE_BYTES = self.min
        self.tmp.cleanup()

    def test_good_build(self):
        fake_build(self.desk, "0.1.6")
        self.assertEqual(rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk), [])
        idx, base = rd.asar_index(self.desk / "dist" / "win-unpacked" / "resources" / "app.asar")
        self.assertIn("src/main.js", idx)
        self.assertIn(b"require", rd.asar_read(self.desk / "dist/win-unpacked/resources/app.asar", base, "src/main.js", idx["src/main.js"]))

    def test_bad_builds(self):
        fake_build(self.desk, "0.1.6", broken_js="renderer/bad.js")
        bad = rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk)
        self.assertTrue(any("renderer/bad.js не разбирается" in x for x in bad), bad)
        # Старая сборка в dist (другая версия), файла нет в сборке, зависимости нет.
        fake_build(self.desk, "0.1.6")
        (self.desk / "renderer" / "wait.html").write_text("<p>", encoding="utf-8")
        bad = rd.check_build(self.desk / "dist", "0.1.7", dict(self.pkg, dependencies={"koffi": "1"}), self.desk)
        joined = "\n".join(bad)
        for want in ["нет установщика Gornichnaya-Setup-0.1.7.exe", "latest.yml не от этой сборки", "в app.asar версия 0.1.6, а не 0.1.7",
                     "нет зависимости koffi", "файла renderer/wait.html нет в сборке"]:
            self.assertIn(want, joined)
        # Установщик подменили после записи latest.yml (тот же размер) — sha512 не тот.
        fake_build(self.desk, "0.1.6")
        (self.desk / "dist" / "Gornichnaya-Setup-0.1.6.exe").write_bytes(b"MZ" + b"\1" * 98)
        bad = rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk)
        self.assertTrue(any("sha512 в latest.yml не от этого установщика" in x for x in bad), bad)
        # Предохранители (Б-25): exe без них (electron-builder без afterPack), один не встал, отпечаток app.asar не от этого архива.
        fake_build(self.desk, "0.1.6", fuses={})
        bad = rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk)
        self.assertTrue(any("предохранитель RunAsNode" in x and "нужен False" in x for x in bad), bad)
        self.assertTrue(any("предохранитель OnlyLoadAppFromAsar" in x for x in bad), bad)
        fake_build(self.desk, "0.1.6", fuses=dict(rd.FUSES_WANT, EnableCookieEncryption=False))
        self.assertEqual([x for x in rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk) if "предохранител" in x],
                         ["предохранитель EnableCookieEncryption в Горничная.exe: False, а нужен True (desktop/fuses.cjs не сработал?)"])
        fake_build(self.desk, "0.1.6", integrity="0" * 64)
        bad = rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk)
        self.assertTrue(any("отпечаток app.asar в Горничная.exe не от этого app.asar" in x for x in bad), bad)
        fake_build(self.desk, "0.1.6", integrity="")
        bad = rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk)
        self.assertTrue(any("нет отпечатка app.asar" in x for x in bad), bad)
        (self.desk / "dist" / "win-unpacked" / "Горничная.exe").write_bytes(b"MZ")
        self.assertTrue(any("не найдены предохранители" in x for x in rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk)))
        # Выпуск-откат на код без desktop/fuses.cjs (старше Б-25): такой exe без предохранителей — не беда, остальное сверяется.
        fake_build(self.desk, "0.1.6", fuses={})
        self.assertFalse(rd.tag_has_fuses(self.desk))
        self.assertEqual(rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk, fuses=False), [])
        self.assertTrue(any("нет установщика" in x for x in rd.check_build(self.desk / "dist", "0.1.7", self.pkg, self.desk, fuses=False)))
        (self.desk / "fuses.cjs").write_text("module.exports = async () => {};", encoding="utf-8")
        self.assertTrue(rd.tag_has_fuses(self.desk))
        (self.desk / "fuses.cjs").unlink()
        fake_build(self.desk, "0.1.6")
        (self.desk / "dist" / "win-unpacked" / "resources" / "app.asar").write_bytes(b"garbage")
        self.assertTrue(any("app.asar не читается" in x for x in rd.check_build(self.desk / "dist", "0.1.6", self.pkg, self.desk)))


class KeepPrevious(unittest.TestCase):
    def test_script_has_no_single_quotes(self):
        s = rd.keep_prev_script()
        self.assertNotIn("'", s, "идёт внутри sh -c '…'")
        self.assertIn(rd.SERVED, s)

    @unittest.skipUnless(shutil.which("sh"), "нет sh")
    def test_keeps_latest_and_previous_installer(self):
        with tempfile.TemporaryDirectory() as d:
            box = Path(d) / "desktop"
            box.mkdir()
            (box / "latest.yml").write_bytes(b"version: 0.1.5\r\npath: Gornichnaya-Setup-0.1.5.exe\r\n")
            for f in ["Gornichnaya-Setup-0.1.5.exe", "Gornichnaya-Setup-0.1.4.exe", "notes-0.1.5.json"]:
                (box / f).write_bytes(b"x")
            folder = box.as_posix()
            if len(folder) > 2 and folder[1] == ":":  # C:/… → /c/… для sh из Git для Windows
                folder = "/" + folder[0].lower() + folder[2:]
            subprocess.run(["sh", "-c", rd.keep_prev_script(folder)], check=True)
            self.assertEqual(sorted(x.name for x in box.iterdir()), ["Gornichnaya-Setup-0.1.5.exe", "latest.yml"])

    @unittest.skipUnless(shutil.which("sh"), "нет sh")
    def test_no_folder_no_delete(self):
        # Ревью пачки 3: папку не создать (на её месте файл, диск полон, том только для чтения) — скрипт выходит с ошибкой и НЕ чистит
        # текущую папку (в контейнере это /app — код сервера).
        with tempfile.TemporaryDirectory() as d:
            app = Path(d) / "app"
            app.mkdir()
            for f in ["server.ts", "package.json", "latest.yml"]:
                (app / f).write_bytes(b"x")
            (Path(d) / "blocker").write_bytes(b"file")
            folder = (Path(d) / "blocker" / "desktop").as_posix()
            if len(folder) > 2 and folder[1] == ":":
                folder = "/" + folder[0].lower() + folder[2:]
            r = subprocess.run(["sh", "-c", rd.keep_prev_script(folder)], cwd=app, capture_output=True)
            self.assertNotEqual(r.returncode, 0, "ошибка видна upload() — дальше docker compose cp не идёт")
            self.assertEqual(sorted(x.name for x in app.iterdir()), ["latest.yml", "package.json", "server.ts"], "текущая папка цела")

    def test_upload_commands(self):
        calls = []
        rd.sh = lambda cmd, **kw: calls.append(cmd) or subprocess.CompletedProcess(cmd, 0, "", "")
        try:
            rd.upload(["a.exe", "latest.yml"], (["-i", "k", "-o", "BatchMode=yes"], "maid@example.test"))
        finally:
            rd.sh = REAL_SH
        self.assertEqual([c[0] for c in calls], ["ssh", "scp", "ssh"])
        self.assertTrue(all("maid@example.test" in " ".join(c) for c in calls), calls)
        self.assertIn("maid@example.test:/srv/desktop-release/", calls[1])
        self.assertRegex(calls[0][-1], r"^rm -rf /srv/desktop-release && mkdir -p /srv/desktop-release && "
                                       r"\{ chown --reference=/srv /srv/desktop-release 2>/dev/null \|\| true; \}$")
        last = calls[-1][-1]
        self.assertNotIn("rm -rf /data/desktop ", last, "прошлый установщик больше не стирается целиком")
        self.assertIn(f"docker compose cp {rd.REMOTE}/. maid:{rd.SERVED}/", last)
        self.assertIn(rd.keep_prev_script(), last)


class ServerTarget(unittest.TestCase):
    """Б-14, Б-15: адрес, пользователь и ключ — из tools/server.local или переменных окружения, не из git."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.saved = rd.ROOT
        rd.ROOT = Path(self.tmp.name)
        (rd.ROOT / "tools").mkdir()

    def tearDown(self):
        rd.ROOT = self.saved
        self.tmp.cleanup()

    def conf(self, text: str) -> None:
        (rd.ROOT / "tools" / "server.local").write_text(text, encoding="utf-8")

    def test_file_defaults_and_env_wins(self):
        self.conf("# пояснение\nMAID_SSH_HOST=example.test\n")
        opts, host = rd.server_target({})
        self.assertEqual(host, "root@example.test", "пользователь по умолчанию — root, как было")
        self.assertEqual(opts[:2], ["-i", str(Path.home() / ".ssh" / "maid_vps")])
        self.assertIn("BatchMode=yes", opts)
        self.conf('\ufeffMAID_SSH_HOST="example.test"\nMAID_SSH_USER=maid\nMAID_SSH_KEY=~/keys/deploy\n')
        opts, host = rd.server_target({})
        self.assertEqual(host, "maid@example.test")
        self.assertEqual(opts[1], str(Path.home() / "keys" / "deploy"))
        _, host = rd.server_target({"MAID_SSH_HOST": "10.0.0.5", "MAID_SSH_USER": "deploy"})
        self.assertEqual(host, "deploy@10.0.0.5", "переменные окружения важнее файла")

    def test_no_address_clear_error(self):
        for text in [None, "MAID_SSH_HOST=\nMAID_SSH_USER=root\n"]:
            if text is not None:
                self.conf(text)
            with self.assertRaises(SystemExit) as e:
                rd.server_target({})
            self.assertIn("Впишите адрес сервера в tools/server.local", str(e.exception.code))

    def test_bad_values(self):
        for env, word in [({"MAID_SSH_HOST": "root@example.test"}, "не похож на IP"),
                          ({"MAID_SSH_HOST": "example.test; rm -rf /"}, "не похож на IP"),
                          ({"MAID_SSH_HOST": "example.test", "MAID_SSH_USER": "Root Admin"}, "не похож на имя")]:
            with self.assertRaises(SystemExit) as e:
                rd.server_target(env)
            self.assertIn(word, str(e.exception.code))

    def test_no_address_in_git_files(self):
        """Сам скрипт адреса и root@ больше не содержит (Б-15)."""
        src = (HERE / "release-desktop.py").read_text(encoding="utf-8")
        self.assertNotRegex(src, r"root@\d")
        self.assertNotRegex(src, r"\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b")


class FakeShell:
    """Подмена rd.sh: git, тесты, сборка, ssh/scp. node --check — настоящий."""

    def __init__(self, root: Path, head_pkg: str, dirty: str = "", tags=(), tests_ok=True, broken_js=None, fail_upload=False,
                 tag_versions=None, tag_lock=None, log=""):
        self.root, self.head_pkg, self.dirty, self.tags = root, head_pkg, dirty, set(tags)
        self.tests_ok, self.broken_js, self.fail_upload = tests_ok, broken_js, fail_upload
        self.tag_versions = tag_versions or {}
        self.tag_lock = tag_lock if tag_lock is not None else {"electron-updater": "6.8.11"}  # что в package-lock.json метки
        self.log = log  # ответ git log (поиск коммита «Выпуск X»)
        self.calls: list[tuple[str, str]] = []

    def __call__(self, cmd, cwd=None, shell=False, check=True, capture=False, timeout=None):
        words = cmd.split() if isinstance(cmd, str) else list(cmd)
        if words[:2] == ["node", "--check"]:
            return REAL_SH(cmd, cwd=cwd, check=check, capture=capture)
        line = " ".join(words)
        self.calls.append((line, str(cwd or "")))
        rc, out = 0, ""
        if words[0] == "git":
            args = [w for w in words[1:] if w not in ("-c", "core.quotepath=off")]
            if args[0] == "status":
                out = self.dirty
            elif args[0] == "show":
                out = self.head_pkg
            elif args[0] == "rev-parse":
                rc = 0 if args[-1].removeprefix("refs/tags/") in self.tags else 1
            elif args[0] == "log":
                out = self.log
            elif args[:2] == ["worktree", "add"]:
                tree = Path(args[-2])
                make_desktop(tree, self.tag_versions[args[-1]])
                lock = {"packages": {"desktop": {"version": "x"}, **{f"node_modules/{n}": {"version": v} for n, v in self.tag_lock.items()}}}
                (tree / "package-lock.json").write_text(json.dumps(lock), encoding="utf-8")
            elif args[:2] == ["worktree", "remove"]:
                shutil.rmtree(args[-1], ignore_errors=True)
        elif words[0] == "node" and "--test" in words:
            rc, out = (0, "# pass 7\n") if self.tests_ok else (1, "not ok 3 - виджет падает\n# fail 1\n")
        elif words[:2] == ["npx", "electron-builder"]:
            rel = str(cwd)[3:].replace("\\", "/")
            desk = self.root / rel
            fake_build(desk, json.loads((desk / "package.json").read_text(encoding="utf-8"))["version"], self.broken_js)
        elif words[0] == "scp" and self.fail_upload:
            rc = 1
        if check and rc:
            raise subprocess.CalledProcessError(rc, cmd)
        return subprocess.CompletedProcess(cmd, rc, out, "")

    def find(self, part: str) -> list[int]:
        return [i for i, (c, _) in enumerate(self.calls) if part in c]

    def has(self, part: str) -> bool:
        return bool(self.find(part))


class ReleaseFlow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        make_desktop(self.root, "0.1.5")
        self.saved = {k: getattr(rd, k) for k in ("ROOT", "DESKTOP", "PKG", "MIN_EXE_BYTES", "sh")}
        rd.ROOT, rd.DESKTOP, rd.PKG, rd.MIN_EXE_BYTES = self.root, self.root / "desktop", self.root / "desktop" / "package.json", 10
        (self.root / "tools").mkdir()
        (self.root / "tools" / "server.local").write_text("MAID_SSH_HOST=example.test\nMAID_SSH_USER=maid\n", encoding="utf-8")
        self.env = {k: os.environ.pop(k) for k in rd.SSH_KEYS if k in os.environ}  # настройка этого ПК не мешает тесту
        dep = self.root / "node_modules" / "electron-updater"  # установлено сейчас
        dep.mkdir(parents=True)
        (dep / "package.json").write_text('{"name": "electron-updater", "version": "6.8.11"}', encoding="utf-8")

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(rd, k, v)
        os.environ.update(self.env)
        self.tmp.cleanup()

    def run_main(self, argv, **kw) -> FakeShell:
        fake = FakeShell(self.root, PKG_TEXT % "0.1.5", **kw)
        rd.sh = fake
        self.out = io.StringIO()
        with contextlib.redirect_stdout(self.out):
            rd.main(argv)
        return fake

    def version(self) -> str:
        return json.loads(rd.PKG.read_text(encoding="utf-8"))["version"]

    def test_release_steps_in_order(self):
        f = self.run_main(["--notes", "раз | два | три"])
        order = [f.find(x)[0] for x in ["status --porcelain", "rev-parse", "desktop/test/*.test.cjs", "desktop/test/stress/*.test.cjs",
                                         "npx electron-builder", "ssh", "scp", "docker compose", "git commit", "git tag"]]
        self.assertEqual(order, sorted(order), f.calls)
        self.assertTrue(all("maid@example.test" in f.calls[i][0] for i in f.find("ssh") + f.find("scp")), "адрес — из tools/server.local")
        # До сборки — и тесты сайта и сервера, что читают файлы desktop/renderer (ревью пачки 3), у каждого теста предел.
        web, server = f.calls[f.find("test/*.test.ts")[0]], f.calls[f.find("test/look.test.ts")[0]]
        self.assertEqual((web[1], server[1]), (str(self.root / "web"), str(self.root / "server")))
        self.assertIn("test/rina.test.ts", server[0])
        self.assertLess(f.find("test/look.test.ts")[0], f.find("electron-builder")[0])
        self.assertTrue(all("--test-timeout=120000" in f.calls[i][0] for i in f.find("--test")), "зависший тест не вешает выпуск")
        self.assertEqual(self.version(), "0.1.6")
        commit = f.calls[f.find("git commit")[0]][0]
        self.assertIn("--only", commit)
        self.assertTrue(commit.endswith("-- desktop/package.json"), "в коммит — только номер")
        self.assertIn("Выпуск 0.1.6", commit)
        self.assertIn("git tag -a v0.1.6", f.calls[f.find("git tag")[0]][0])
        self.assertIn("stagingPercentage: 100", (rd.DESKTOP / "dist" / "latest.yml").read_text(encoding="utf-8"))
        self.assertTrue((rd.DESKTOP / "dist" / "notes-0.1.6.json").is_file())

    def test_dirty_desktop_stops_before_tests(self):
        with self.assertRaises(SystemExit) as e:
            self.run_main([], dirty=" M desktop/src/main.js\n?? desktop/renderer/wait.html\n")
        self.assertIn("desktop/renderer/wait.html", str(e.exception.code))
        self.assertFalse(rd.sh.has("node --test"))
        self.assertEqual(self.version(), "0.1.5")

    def test_version_only_leftover_is_clean(self):
        # Остаток сборки --no-upload: в package.json другая только строка "version" — выпуск идёт.
        rd.PKG.write_text(PKG_TEXT % "0.1.6", encoding="utf-8")
        f = self.run_main([], dirty=" M desktop/package.json\n")
        self.assertTrue(f.has("git tag -a v0.1.7"))

    def test_failed_tests_stop_release(self):
        with self.assertRaises(SystemExit) as e:
            self.run_main([], tests_ok=False)
        self.assertIn("not ok 3 - виджет падает", str(e.exception.code))
        self.assertFalse(rd.sh.has("electron-builder"))
        self.assertEqual(self.version(), "0.1.5")

    def test_bad_build_restores_version(self):
        with self.assertRaises(SystemExit) as e:
            self.run_main([], broken_js="src/broken.js")
        self.assertIn("src/broken.js не разбирается", str(e.exception.code))
        self.assertFalse(rd.sh.has("scp"))
        self.assertFalse(rd.sh.has("git commit"))
        self.assertEqual(self.version(), "0.1.5", "номер возвращён")

    def test_failed_upload_restores_version_without_git(self):
        with self.assertRaises(subprocess.CalledProcessError):
            self.run_main([], fail_upload=True)
        self.assertFalse(rd.sh.has("git commit"))
        self.assertFalse(rd.sh.has("git tag"))
        self.assertEqual(self.version(), "0.1.5")

    def test_taken_or_old_number(self):
        with self.assertRaises(SystemExit) as e:
            self.run_main([], tags={"v0.1.6"})
        self.assertIn("уже есть", str(e.exception.code))
        self.assertFalse(rd.sh.has("node --test"))
        with self.assertRaises(SystemExit) as e:
            self.run_main(["0.1.5"])
        self.assertIn("не новее", str(e.exception.code))

    def test_no_upload_builds_dirty_without_git(self):
        f = self.run_main(["--no-upload", "--skip-tests"], dirty=" M desktop/src/main.js\n")
        self.assertTrue(f.has("electron-builder"))
        for x in ["node --test", "ssh", "scp", "git commit", "git tag"]:
            self.assertFalse(f.has(x), x)
        self.assertEqual(self.version(), "0.1.6", "номер сборки у себя остаётся")
        self.assertIn("незакоммиченного", self.out.getvalue())

    def test_no_server_address_stops_before_tests(self):
        (self.root / "tools" / "server.local").unlink()
        with self.assertRaises(SystemExit) as e:
            self.run_main(["--notes", "раз"])
        self.assertIn("Впишите адрес сервера в tools/server.local", str(e.exception.code))
        self.assertFalse(rd.sh.has("node --test"), "до тестов и сборки")
        self.assertEqual(self.version(), "0.1.5")
        f = self.run_main(["--no-upload", "--skip-tests"])  # сборка у себя адреса не требует
        self.assertTrue(f.has("electron-builder"))

    def test_precheck_changes_nothing(self):
        f = self.run_main(["--precheck"])
        self.assertTrue(f.has("node --test"))
        self.assertFalse(f.has("electron-builder"))
        self.assertEqual(self.version(), "0.1.5")

    def test_from_tag_rebuilds_old_code_under_new_number(self):
        tree = self.root / rd.TREE
        f = self.run_main(["--from-tag", "v0.1.3", "--notes", "вернули 0.1.3"], tags={"v0.1.3"}, tag_versions={"v0.1.3": "0.1.3"},
                          dirty=" M desktop/src/main.js\n")  # правки в main не мешают: код берётся из метки
        self.assertTrue(f.has(f"git worktree add --detach {tree} v0.1.3"))
        tests = f.find("node --test")
        self.assertTrue(tests and all(f.calls[i][1].startswith(str(tree)) for i in tests), "тесты — кода метки")
        build = f.calls[f.find("electron-builder")[0]]
        self.assertEqual(build[1], "M:\\.release-tree\\desktop")
        tag_commit = f.calls[f.find("Выпуск 0.1.6: прежний код v0.1.3")[0]]
        self.assertEqual(tag_commit[1], str(tree), "коммит с номером и метка — на коде метки, вне main")
        self.assertEqual(f.calls[f.find("git tag -a v0.1.6")[0]][1], str(tree))
        main_commit = f.find("Номер 0.1.6 занят выпуском-откатом")
        self.assertTrue(main_commit and f.calls[main_commit[0]][1] == str(self.root))
        self.assertLess(f.find("git worktree remove")[0], main_commit[0])
        self.assertEqual(self.version(), "0.1.6", "в main — новый номер, следующий выпуск старше отката")
        self.assertFalse(tree.exists(), "временная папка убрана")
        self.assertLess(f.find("scp")[0], f.find("git tag")[0])

    def test_from_tag_needs_tag(self):
        with self.assertRaises(SystemExit) as e:
            self.run_main(["--from-tag", "v0.1.3"])
        self.assertIn("Метки v0.1.3 нет", str(e.exception.code))
        # Выпуски до 04.12.2026 меток не ставили — скрипт находит коммит «Выпуск X» и подсказывает git tag (сам не ставит).
        with self.assertRaises(SystemExit) as e:
            f = self.run_main(["--from-tag", "v0.1.3"], log="cf2484a Выпуск 0.1.3: правки\n")
        self.assertIn('git tag -a v0.1.3 cf2484a -m "Выпуск 0.1.3"', str(e.exception.code))
        self.assertFalse(rd.sh.has("git tag"), "метку ставит владелец")

    def test_from_tag_other_deps_stop(self):
        # Ревью пачки 3: у метки в package-lock.json другая версия зависимости, а node_modules — нынешние: выпуск стоит до тестов и сборки.
        tree = self.root / rd.TREE
        kw = dict(tags={"v0.1.3"}, tag_versions={"v0.1.3": "0.1.3"}, tag_lock={"electron-updater": "6.3.0"})
        with self.assertRaises(SystemExit) as e:
            self.run_main(["--from-tag", "v0.1.3"], **kw)
        self.assertIn("electron-updater: у метки 6.3.0, установлено 6.8.11", str(e.exception.code))
        self.assertIn("--current-deps", str(e.exception.code))
        for x in ["--test", "electron-builder", "scp"]:
            self.assertFalse(rd.sh.has(x), x)
        self.assertFalse(tree.exists(), "временная папка убрана")
        self.assertEqual(self.version(), "0.1.5")
        # Сознательно с нынешними — идёт, с предупреждением.
        f = self.run_main(["--from-tag", "v0.1.3", "--current-deps"], **kw)
        self.assertTrue(f.has("scp"))
        self.assertIn("ВНИМАНИЕ (--current-deps)", self.out.getvalue())
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            rd.parse_args(["--current-deps"])

    def test_dep_drift_walks_runtime_deps(self):
        tree = self.root / "t"
        make_desktop(tree, "0.1.3")
        lock = {"packages": {
            "desktop": {}, "node_modules/electron-updater": {"version": "6.8.11", "dependencies": {"semver": "^7"}},
            "node_modules/semver": {"version": "7.6.0"}, "node_modules/koffi-linux": {"version": "1", "optional": True},
        }}
        lock["packages"]["node_modules/electron-updater"]["optionalDependencies"] = {"koffi-linux": "1"}
        (tree / "package-lock.json").write_text(json.dumps(lock), encoding="utf-8")
        self.assertEqual(rd.dep_drift(tree, self.root), ["semver: у метки 7.6.0, установлено нет"], "вложенная зависимость тоже сверяется")
        sv = self.root / "node_modules" / "semver"
        sv.mkdir()
        (sv / "package.json").write_text('{"version": "7.6.0"}', encoding="utf-8")
        self.assertEqual(rd.dep_drift(tree, self.root), [], "необязательная под другую систему не в счёт")
        (tree / "package-lock.json").unlink()
        self.assertIn("нет package-lock.json", rd.dep_drift(tree, self.root)[0])


class Timeouts(unittest.TestCase):
    def test_every_test_command_has_limit(self):
        for sub, cmd in rd.TESTS:
            self.assertIn(f"--test-timeout={rd.TEST_TIMEOUT_MS}", cmd, cmd)
        self.assertEqual(rd.TEST_TIMEOUT_MS, 120_000, "как npm run stress в desktop/package.json")

    def test_sh_timeout_kills_and_reports(self):
        r = rd.sh([sys.executable, "-c", "import time; print('начал', flush=True); time.sleep(30)"], check=False, capture=True, timeout=1)
        self.assertEqual(r.returncode, 124)
        self.assertIn("не закончилось за 1 с", r.stderr)


class RealGitDirty(unittest.TestCase):
    """dirty_desktop на настоящем git во временной папке (без сети)."""

    @unittest.skipUnless(shutil.which("git"), "нет git")
    def test_dirty_desktop(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            make_desktop(root, "0.1.5")
            g = lambda *a: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=root, check=True, capture_output=True)
            g("init", "-q")
            g("add", ".")
            g("commit", "-q", "-m", "init")
            self.assertEqual(rd.dirty_desktop(root), [])
            (root / "desktop" / "package.json").write_text(PKG_TEXT % "0.1.6", encoding="utf-8")
            self.assertEqual(rd.dirty_desktop(root), [], "правка одного номера — не в счёт")
            (root / "desktop" / "renderer" / "wait.html").write_text("<p>", encoding="utf-8")
            (root / "desktop" / "src" / "main.js").write_text("// правка\n", encoding="utf-8")
            (root / "notes.txt").write_text("вне desktop/ — не мешает", encoding="utf-8")
            self.assertEqual(sorted(x[3:] for x in rd.dirty_desktop(root)), ["desktop/renderer/wait.html", "desktop/src/main.js"])
            self.assertFalse(rd.tag_exists("v0.1.5", root))
            g("tag", "v0.1.5")
            self.assertTrue(rd.tag_exists("v0.1.5", root))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    unittest.main(verbosity=1)
