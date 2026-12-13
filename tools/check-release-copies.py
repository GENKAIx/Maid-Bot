"""Сравнение локальных веток двух копий с origin/main и проверенными версиями."""
import argparse
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def git(repo, *args):
    p = subprocess.run(["git", "-C", str(repo), "-c", "core.quotepath=false", *args],
                       capture_output=True, encoding="utf-8", errors="replace")
    if p.returncode:
        raise SystemExit(f"Не удалось проверить {repo.name}. {p.stderr.strip()}")
    return p.stdout.splitlines()


def history(repo, ref):
    return set(git(repo, "rev-list", "--end-of-options", ref, "--")) if ref else set()


def from_github(repo):
    remote = git(repo, "remote", "get-url", "origin")[0].lower().rstrip("/").removesuffix(".git")
    return remote.endswith(("/github.com/genkaix/maid-bot", "@github.com/genkaix/maid-bot",
                            "@github.com:genkaix/maid-bot"))


def report(args):
    config = ROOT / "tools/release-copies.local"
    if not config.is_file():
        raise SystemExit("Укажи путь ко второй рабочей копии в tools/release-copies.local.")
    dirs = [ROOT] + [Path(s.strip()).expanduser().resolve()
                     for s in config.read_text(encoding="utf-8-sig").splitlines() if s.strip()]
    if len(set(dirs)) < 2:
        raise SystemExit("Нужны две разные рабочие копии.")
    # У maid-review origin указывает на другую локальную папку. Её HEAD может опережать GitHub.
    for repo in dirs:
        if not (repo / ".git").exists():
            raise SystemExit(f"Рабочая копия недоступна: {repo}")
    sources = [repo for repo in dirs if from_github(repo)]
    if not sources:
        raise SystemExit("Ни одна копия не связана с GENKAIx/Maid-Bot на GitHub.")
    source = sources[0]
    main = history(source, "refs/remotes/origin/main")
    base = history(source, args.base)
    if not base <= main:
        raise SystemExit("Базовая версия отсутствует в origin/main.")
    server, pc = history(source, args.server), history(source, args.pc)
    lines = ["# Статус выпуска", "", datetime.now().astimezone().isoformat(timespec="minutes"), "",
             f"GitHub по снимку origin/main в «{source.name}» `" + git(source, "rev-parse", "--short", "origin/main")[0] + "`.",
             f"Сервер `{args.server or 'не проверен'}`. Обновление ПК `{args.pc or 'не проверено'}`.", ""]
    commits = {}
    for repo in dirs:
        local = git(repo, "log", "--format=%H%x09%ct%x09%s", "HEAD", "--branches", "--")
        pending = 0
        for line in local:
            sha, stamp, title = line.split("\t", 2)
            pending += sha not in main
            if sha not in base and (args.base or sha not in main):
                commits[sha] = (int(stamp), title)
        dirty = git(repo, "status", "--porcelain", "--untracked-files=normal")
        head = git(repo, "rev-parse", "--short", "HEAD")[0]
        lines.append(f"- **{repo.name}** · `{head}` · вне origin/main {pending} · "
                     f"строк в git status {len(dirty)}")
    lines.extend(["", "Отметка «да» означает, что исходный коммит входит в историю указанной версии. "
                  "Знак «?» означает, что версия не проверена. Перенос отдельных правок вручную требует сверки файлов.",
                  "", "| Коммит | GitHub main | Сервер | ПК | Изменение |", "|---|---|---|---|---|"])
    for sha, (_, title) in sorted(commits.items(), key=lambda item: item[1][0]):
        marks = ["да" if sha in refs else "нет" if refs else "?" for refs in (main, server, pc)]
        files = git(source, "diff-tree", "--no-commit-id", "-r", "--name-only", sha) if sha in main else []
        if files == ["desktop/package.json"]:
            marks[1] = "только номер ПК"
        if pc and sha not in pc and files and not any(p.startswith("desktop/") for p in files):
            marks[2] = "вне программы ПК"
        lines.append("| " + " | ".join([f"`{sha[:7]}`", *marks, title.replace("|", r"\|")]) + " |")
    if not commits:
        lines.append("\nЛокальных коммитов за пределами origin/main нет.")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="показать также опубликованные коммиты после этой метки")
    parser.add_argument("--server", help="MAID_VERSION работающего контейнера")
    parser.add_argument("--pc", help="метка версии из публичного latest.yml")
    parser.add_argument("--out", type=Path, help="обновляемый локальный отчёт Markdown")
    args = parser.parse_args()
    text = report(args)
    if args.out:
        args.out.write_text(text, encoding="utf-8")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        print(text, end="")
