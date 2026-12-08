#!/usr/bin/env python3
"""Create a local, opt-in split-script prototype, not a publication build."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import tempfile

SCRIPT = re.compile(rb"<script>([\s\S]*?)</script>")
DATA = re.compile(rb"(?m)^const DATA = (\{[^\n]*\});\r?\n")


def metric(payload):
    return {"raw_bytes": len(payload), "gzip_bytes": len(gzip.compress(payload, mtime=0))}


def split(html):
    scripts = list(SCRIPT.finditer(html))
    if len(scripts) != 1:
        raise ValueError("Expected one bare inline app script; verify the guide template")
    app_tag = scripts[0]
    app = app_tag[1]
    matches = list(DATA.finditer(app))
    if len(matches) != 1 or app[:matches[0].start()].strip():
        raise ValueError("Expected the only ledger declaration before all executable code")
    declaration = matches[0]
    parsed = json.loads(declaration[1])
    entries = parsed.get("entries")
    if not isinstance(entries, list) or not entries:
        raise ValueError("Ledger is empty")
    ids = [entry["id"] for entry in entries]
    if len(ids) != len(set(ids)):
        raise ValueError("Ledger IDs must be unique")
    ledger = declaration[0]
    runtime = app[:declaration.start()] + app[declaration.end():]
    bundle = {
        f"ledger.{hashlib.sha256(ledger).hexdigest()[:20]}.js": ledger,
        f"guide.{hashlib.sha256(runtime).hexdigest()[:20]}.js": runtime,
    }
    tags = b"\n".join(f'<script src="./static-preview/{name}"></script>'.encode() for name in bundle)
    shell = html[:app_tag.start()] + tags + html[app_tag.end():]
    return shell, bundle, len(ids)


def build(source, output):
    source, output = source.resolve(), output.resolve()
    if not (source / "index.html").is_file():
        raise ValueError("Source must be the guide directory containing index.html")
    if output.exists() or source == output or source in output.parents or output in source.parents:
        raise ValueError("Use a new output directory outside the source tree")
    if (source / "static-preview").exists():
        raise ValueError("Start from an unsplit guide")
    if any(p.is_symlink() for p in source.rglob("*")):
        raise ValueError("Do not copy links from the guide source")
    original = (source / "index.html").read_bytes()
    shell, assets, count = split(original)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="poe2-split-", dir=output.parent) as tmp:
        staging = Path(tmp) / "guide"
        shutil.copytree(source, staging)
        (staging / "index.html").write_bytes(shell)
        dest = staging / "static-preview"
        dest.mkdir()
        for name, payload in assets.items():
            (dest / name).write_bytes(payload)
        staging.rename(output)
    pieces = {"index.html": metric(shell), **{name: metric(data) for name, data in assets.items()}}
    return {"indexed_records": count, "baseline": metric(original), "split_files": pieces,
            "split_cold_estimate": {key: sum(v[key] for v in pieces.values())
                                    for key in ("raw_bytes", "gzip_bytes")}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(build(args.source, args.output), indent=2))
