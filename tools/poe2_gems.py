"""King of Casuals: validate and merge reviewed numerical gem/item batches.

No scraping or guessing: source extraction and completeness require review.
Usage: python tools/poe2_gems.py --check
       python tools/poe2_gems.py --merge reviewed-batch.json
The batch is a schema_version=1 envelope with version and records. Revision
and history are maintained by this tool. Unknown values must be JSON null.
Only existing ledger IDs are accepted; unmatched catalogue entries must be
reconciled separately, never manufactured as balance changes.
"""
import argparse
import copy
import datetime as dt
import json
import math
import re
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1] / "docs/poe2"
INDEX = ROOT / "index.html"
CATEGORIES = {"Skills", "Support Gems", "Unique Items", "Weapons", "Uniques & Items"}
STATES = {"changed", "unchanged", "newly_disclosed", "removed", "reworked"}
COVERAGE = {"partial", "complete"}
VERSION = re.compile(r"^\d+\.\d+\.\d+(?:[a-z]+(?:\d+)?)?$", re.I)
LEDGER = re.compile(r"(?m)^const DATA = (\{.*\});$")
MANIFEST = re.compile(r"(?m)^const NUMERIC_DETAILS = (\{.*\});$")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_object(pairs):
    obj = {}
    for key, value in pairs:
        require(key not in obj, f"Duplicate JSON key: {key}")
        obj[key] = value
    return obj


def parse(text):
    return json.loads(text, object_pairs_hook=unique_object,
                      parse_constant=lambda s: (_ for _ in ()).throw(ValueError("Non-finite value: " + s)))


def text(value):
    return isinstance(value, str) and bool(value.strip())


def day(value, optional=False):
    if optional and value is None:
        return True
    try:
        return isinstance(value, str) and dt.date.fromisoformat(value).isoformat() == value
    except (ValueError, TypeError):
        return False


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def numeric(value):
    return value is None or number(value) or (
        isinstance(value, list) and len(value) == 2 and all(number(x) for x in value) and value[0] <= value[1])


def level(value):
    return value is None or (type(value) is int and value >= 0)


def safe_source(source, ver):
    require(isinstance(source, dict), "Source must be an object")
    for k in ("id", "section", "passage", "url"):
        require(text(source.get(k)), "Missing source " + k)
    require(source.get("kind") in {"official", "mirror"}, "Unverified sources cannot be published")
    require(source.get("scope") in {"patch-delta", "full-properties", "historical-profile"}, "Unknown source scope")
    url = urlsplit(source["url"])
    require(url.scheme == "https" and url.hostname and not url.username and not url.password, "Source must be HTTPS")
    if source["kind"] == "official":
        require(url.hostname in {"pathofexile2.com", "www.pathofexile2.com", "pathofexile.com", "www.pathofexile.com", "web.poecdn.com"}, "Official source host not recognized")
    require(day(source.get("observed")), "Missing observation date")
    require(day(source.get("publication_date"), True), "Invalid publication date")
    require(isinstance(source.get("version"), str) and VERSION.fullmatch(source["version"]), "Missing source version")
    if source["scope"] != "historical-profile":
        require(source["version"] == ver, "Do not import stale data as current patch")
    return source["id"]


def validate_snapshot(snapshot, ver):
    require(snapshot.get("coverage") in COVERAGE, "Invalid coverage")
    require(text(snapshot.get("coverage_note")), "Explain coverage scope")
    sources = snapshot.get("sources")
    require(isinstance(sources, list) and sources, "Missing sources")
    source_ids = [safe_source(s, ver) for s in sources]
    require(len(source_ids) == len(set(source_ids)), "Duplicate source ID")
    source_map = {s["id"]: s for s in sources}
    if snapshot["coverage"] == "complete":
        require(any(s["scope"] == "full-properties" and s["version"] == ver for s in sources),
                "Complete requires reviewed full-property source, not merely patch deltas")
    stats = snapshot.get("stats")
    props = snapshot.get("properties")
    require(isinstance(stats, list) and isinstance(props, list) and bool(stats or props), "No properties to publish")
    keys = set()
    for s in stats:
        require(isinstance(s, dict), "Stat must be an object")
        for k in ("key", "label", "unit", "modifier", "component", "source"):
            require(text(s.get(k)), "Missing stat " + k)
        require(isinstance(s.get("condition"), str), "Missing condition (use empty string if none)")
        require("level" in s and "quality" in s and level(s["level"]) and level(s["quality"]), "Invalid gem level / quality")
        require(s.get("state") in STATES, "Invalid stat state")
        require("previous" in s and "current" in s and numeric(s["previous"]) and numeric(s["current"]), "Use finite numbers, ordered ranges or null")
        require(s["source"] in source_map and source_map[s["source"]]["version"] == ver, "Missing or wrong-version current source")
        if "previous_source" in s:
            require(s["previous_source"] in source_map and s["previous"] is not None, "Invalid previous source")
        else:
            require(s["previous"] is None or source_map[s["source"]]["scope"] == "patch-delta",
                    "Prior values need explicit patch-delta evidence or a separately cited baseline")
        old, new, state = s["previous"], s["current"], s["state"]
        if state == "changed":
            require(old is not None and new is not None and old != new, "Changed requires distinct known values")
        elif state == "unchanged":
            require(old is not None and old == new, "Unchanged requires equal known values")
        elif state == "newly_disclosed":
            require(old is None and new is not None, "New disclosure is not a balance change")
        elif state == "removed":
            require(old is not None and new is None, "Removed requires prior value and explicit removal")
        else:
            require(old is not None or new is not None, "Empty rework")
        key = tuple(s[k] for k in ("key", "component", "level", "quality", "condition", "unit", "modifier"))
        require(key not in keys, "Duplicate stat identity: " + str(key))
        keys.add(key)
    for p in props:
        require(isinstance(p, dict) and text(p.get("text")) and p.get("source") in source_map
                and source_map[p["source"]]["version"] == ver, "Property missing current-version source")


def validate_bundle(bundle, ver, entries):
    require(bundle.get("schema_version") == 1 and bundle.get("version") == ver, "Invalid schema or patch version")
    require(type(bundle.get("revision")) is int and bundle["revision"] >= 1, "Invalid revision")
    records = bundle.get("records")
    require(isinstance(records, dict), "Records must be keyed by stable ledger ID")
    for entry_id, record in records.items():
        e = entries.get(entry_id)
        require(e is not None and e["ver"] == ver, "Unmatched ID (reconcile before import): " + entry_id)
        require(e["cat"] in CATEGORIES and record.get("category") == e["cat"] and record.get("entity") == e["entity"],
                "Entity/category mismatch: " + entry_id)
        validate_snapshot(record, ver)
        history = record.get("history", [])
        require(isinstance(history, list), "Invalid history")
        for snapshot in history:
            validate_snapshot(snapshot, ver)
            require(type(snapshot.get("superseded_in_revision")) is int and 1 < snapshot["superseded_in_revision"] <= bundle["revision"],
                    "Invalid history revision")


def ledger_and_manifest(html):
    dm, mm = LEDGER.search(html), MANIFEST.search(html)
    require(dm is not None and mm is not None, "Ledger or manifest missing")
    data, manifest = parse(dm[1]), parse(mm[1])
    entries = {e["id"]: e for e in data["entries"]}
    require(len(entries) == len(data["entries"]), "Duplicate ledger IDs")
    require(all(e["ver"] in {p["ver"] for p in data["patches"]} for e in entries.values()), "Orphan ledger patch")
    return data, entries, manifest, mm


def check_all(html, override=None):
    data, entries, manifest, _ = ledger_and_manifest(html)
    versions = {p["ver"] for p in data["patches"]}
    paths = set()
    total = 0
    for ver, spec in manifest.items():
        require(ver in versions and VERSION.fullmatch(ver), "Manifest version is not indexed")
        require(spec.get("file") == f"data/gem-details-{ver}.json", "Unexpected path in manifest")
        paths.add(spec["file"])
        bundle = override[ver] if override and ver in override else parse((ROOT / spec["file"]).read_text(encoding="utf-8"))
        validate_bundle(bundle, ver, entries)
        require(spec["revision"] == bundle["revision"], "Manifest/bundle revision mismatch")
        require(spec["records"] == {k: r["coverage"] for k, r in bundle["records"].items()}, "Manifest coverage mismatch")
        total += len(bundle["records"])
    on_disk = {p.relative_to(ROOT).as_posix() for p in (ROOT / "data").glob("gem-details-*.json")}
    require(on_disk <= paths, "Unindexed numerical data file")
    print(f"PASS: {len(entries)} stable ledger IDs; {total} linked numerical profiles; {len(manifest)} versioned bundles")
    return data, entries, manifest


def merge(path):
    html = INDEX.read_text(encoding="utf-8")
    _, entries, manifest = check_all(html)
    _, _, _, match = ledger_and_manifest(html)
    batch = parse(Path(path).read_text(encoding="utf-8"))
    ver = batch.get("version")
    require(batch.get("schema_version") == 1 and isinstance(ver, str) and VERSION.fullmatch(ver), "Invalid batch header")
    require(isinstance(batch.get("records"), dict) and batch["records"], "Empty batch")
    rel = f"data/gem-details-{ver}.json"
    prior = parse((ROOT / rel).read_text(encoding="utf-8")) if ver in manifest else {"schema_version": 1, "version": ver, "revision": 0, "records": {}}
    candidate = copy.deepcopy(prior)
    candidate["revision"] += 1
    changed = 0
    for key, value in batch["records"].items():
        require(isinstance(value, dict) and not value.get("history"), "Batch must not replace history")
        record = copy.deepcopy(value)
        record.pop("history", None)
        old = prior["records"].get(key)
        if old:
            old_current = {k: v for k, v in old.items() if k != "history"}
            if old_current == record:
                continue
            require(not (old["coverage"] == "complete" and record.get("coverage") == "partial"),
                    "Coverage downgrade requires separate reviewed correction")
            record["history"] = old.get("history", []) + [dict(old_current, superseded_in_revision=candidate["revision"])]
        else:
            record["history"] = []
        candidate["records"][key] = record
        changed += 1
    if not changed:
        print("No numerical changes; no files written")
        return
    validate_bundle(candidate, ver, entries)
    manifest[ver] = {"file": rel, "revision": candidate["revision"], "records": {k: v["coverage"] for k, v in candidate["records"].items()}}
    new_html = html[:match.start(1)] + json.dumps(manifest, ensure_ascii=False, separators=(",", ":")) + html[match.end(1):]
    check_all(new_html, {ver: candidate})
    target = ROOT / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(candidate, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    INDEX.write_text(new_html, encoding="utf-8")
    print(f"Staged {changed} reviewed profiles for {ver}; existing ledger rows and IDs unchanged. Run publication gates before committing.")


def self_test():
    html = INDEX.read_text(encoding="utf-8")
    _, entries, manifest, _ = ledger_and_manifest(html)
    for ver, spec in manifest.items():
        bundle = parse((ROOT / spec["file"]).read_text(encoding="utf-8"))
        if not bundle["records"]:
            continue
        key = next(iter(bundle["records"]))
        def reject(change):
            test = copy.deepcopy(bundle)
            change(test)
            try:
                validate_bundle(test, ver, entries)
            except ValueError:
                return
            raise AssertionError("Invalid batch passed validation")
        reject(lambda b: b["records"].update({"nonexistent-id": b["records"][key]}))
        reject(lambda b: b["records"][key].update(entity="Wrong entity"))
        if bundle["records"][key]["coverage"] == "partial" and not any(s["scope"] == "full-properties" for s in bundle["records"][key]["sources"]):
            reject(lambda b: b["records"][key].update(coverage="complete"))
        if bundle["records"][key]["stats"]:
            reject(lambda b: b["records"][key]["stats"].append(copy.deepcopy(b["records"][key]["stats"][0])))
            reject(lambda b: b["records"][key]["stats"][0].update(current="invented"))
        break
    print("PASS: reject unmatched IDs, wrong entity, unsupported completeness, duplicate and invalid stats")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--check", action="store_true")
    action.add_argument("--merge", type=Path)
    args = parser.parse_args()
    if args.check:
        check_all(INDEX.read_text(encoding="utf-8"))
        self_test()
    else:
        merge(args.merge)
