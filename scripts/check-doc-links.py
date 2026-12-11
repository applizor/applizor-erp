#!/usr/bin/env python3
"""Docs link checker: har .md me relative markdown links exist karte hain ya nahi verify karo.

Usage: python3 scripts/check-doc-links.py [repo_root]
Exit 1 agar koi link missing ho; warna 0. Bahari URLs (http/https/mailto) aur #anchors skip hote hain.
"""
import re
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent

SKIP_DIRS = {"node_modules", ".git", "dist", "backups", ".superpowers", ".playwright-mcp"}


def iter_md_files() -> list[Path]:
    files: list[Path] = []
    for md in ROOT.rglob("*.md"):
        rel_parts = set(md.relative_to(ROOT).parts)
        if rel_parts & SKIP_DIRS:
            continue
        files.append(md)
    return sorted(files)


def main() -> int:
    link_re = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
    checked = 0
    missing: list[str] = []
    for md in iter_md_files():
        text = md.read_text(encoding="utf-8", errors="ignore")
        for raw in link_re.findall(text):
            target = raw.strip()
            if target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            target = target.split("#", 1)[0]
            if not target:
                continue
            checked += 1
            decoded = urllib.parse.unquote(target)
            resolved = (md.parent / decoded).resolve()
            if not resolved.exists():
                rel = md.relative_to(ROOT)
                missing.append(f"{rel} -> {target}")
    print(f"Docs link check: {checked} relative links checked across markdown files under {ROOT}")
    if missing:
        print(f"FAIL: {len(missing)} broken link(s):")
        for m in missing:
            print(f"  - {m}")
        return 1
    print("PASS: all relative markdown links resolve")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
