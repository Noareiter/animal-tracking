"""Bring the animal tabs of an updated workbook into the shared database.

Compares the sessions in the workbook's per-animal tabs with what the site
holds and writes the difference as a list of operations to
data/pending_ops.json. Nothing is changed here: the operations are applied
from the site (page #/apply on this computer) by a signed-in member, so they
go through the normal change log.

Rules
  - Only sessions are touched. Animal details, surgeries, cages and the rest stay as they are.
  - A workbook session is paired with the site session of the same step and
    number (first with first, second with second), so ids, analysis checks
    and anything typed on the site are kept.
  - A planned workbook row is never paired with a done site session.
  - Where both hold a value, the workbook wins. Where the workbook cell is
    empty, the site value stays.
  - A session dated in the future is never "done".

Usage:  python -I importer/sync_tabs.py <workbook.xlsx> [animal ...]
"""
import datetime as dt
import json
import secrets
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLAN = ["seq", "block", "date", "gap", "gap_unit", "phase", "step", "session_no", "cycle"]
DATA = ["weight", "food", "success", "recorded", "path", "who", "comments", "legacy_analysis"]


def load_cloud():
    sys.path.insert(0, str(ROOT / "backup"))
    import export_backup
    return export_backup.load_cloud(json.loads((ROOT / "data" / "backup_config.json").read_text(encoding="utf-8")))


def import_workbook(xlsx):
    """Run the normal importer into a scratch folder (with the approved corrections) and return its result."""
    with tempfile.TemporaryDirectory() as tmp:
        corr = ROOT / "data" / "import_corrections.json"
        if corr.exists():
            (Path(tmp) / "import_corrections.json").write_bytes(corr.read_bytes())
        subprocess.run([sys.executable, "-I", str(ROOT / "importer" / "import_legacy.py"), str(xlsx), tmp],
                       check=True, capture_output=True)
        return json.loads((Path(tmp) / "db.json").read_text(encoding="utf-8"))


def key(s):
    return (s.get("block"), s.get("step"), s.get("session_no"), s.get("cycle"))


def label(s):
    n = s.get("session_no")
    return f"{s.get('step')}{'' if n is None else ' ' + str(n)}"


def fix_year_slips(rows, notes, animal):
    """A January date typed with last year's number (after a December row) is moved to the right year."""
    prev = None
    for s in rows:
        d = dt.date.fromisoformat(s["date"])
        if prev and s["block"] == "main" and d < prev and (prev - d).days > 300:
            fixed = d.replace(year=d.year + 1)
            if fixed >= prev:
                notes.append(f"{animal}: {label(s)} was typed {d:%d-%m-%Y}, read as {fixed:%d-%m-%Y} (year slip after {prev:%d-%m-%Y})")
                s["date"] = fixed.isoformat()
                d = fixed
        if s["block"] == "main":
            prev = d
    return rows


def workdays(a, b):
    n, d = 0, a
    while d < b:
        d += dt.timedelta(days=1)
        if d.weekday() not in (4, 5):
            n += 1
    return n


def regap(rows):
    prev = None
    for i, s in enumerate(rows, start=1):
        d = dt.date.fromisoformat(s["date"])
        s["seq"] = i
        s["gap"] = 0 if prev is None else max((d - prev).days, 0) if s["gap_unit"] == "calendar" else workdays(prev, d)
        prev = d


def main(xlsx, only):
    today = dt.date.today().isoformat()
    new, cloud = import_workbook(xlsx), load_cloud()
    templates = {t["id"]: t["checks"] for t in cloud.get("check_templates", [])}
    site, book = defaultdict(list), defaultdict(list)
    for s in cloud["sessions"]:
        site[s["animal_id"]].append(s)
    for s in new["sessions"]:
        book[s["animal_id"]].append(s)
    has_checks = {c["session_id"] for c in cloud.get("checks", [])}
    ops, summary, notes = [], [], []

    for animal in sorted(book):
        if only and animal not in only:
            continue
        old = sorted(site.get(animal, []), key=lambda s: s["seq"])
        rows = fix_year_slips(sorted(book[animal], key=lambda s: s["seq"]), notes, animal)
        regap(rows)
        pool = defaultdict(list)
        for s in old:
            pool[key(s)].append(s)
        used, n_new, n_changed, moved = set(), 0, 0, 0
        for w in rows:
            future = w["date"] > today
            if future and w["done"]:
                filled = {k: w[k] for k in DATA if w.get(k) is not None}
                notes.append(f"{animal}: {label(w)} on {w['date']} is in the future but has values {filled}; kept as planned, values not copied")
                for k in DATA:
                    w[k] = None
                w["done"] = False
            # A planned row is never paired with a session that was already done: that is a
            # new occurrence of the step, and pairing them would hang the old session's
            # values and analysis checks on the future one.
            cands = pool[key(w)]
            pick = next((i for i, c in enumerate(cands) if bool(c.get("done")) == bool(w["done"])), None)
            if pick is None and w["done"] and cands:
                pick = 0  # planned on the site, done in the workbook: the same session, now done
            match = cands.pop(pick) if pick is not None else None
            if match is None:
                sid = f"{animal}-{secrets.token_hex(4)}"
                row = {"id": sid, "animal_id": animal, **{k: w.get(k) for k in PLAN + DATA}, "done": bool(w["done"])}
                ops.append({"op": "insert", "table": "sessions", "row": row})
                n_new += 1
                target, was_done = row, False
            else:
                used.add(match["id"])
                patch = {k: w.get(k) for k in PLAN if match.get(k) != w.get(k)}
                for k in DATA:
                    if w.get(k) is not None and match.get(k) != w.get(k):
                        patch[k] = w[k]
                done = (bool(w["done"]) or bool(match.get("done"))) and not future
                if done != bool(match.get("done")):
                    patch["done"] = done
                if patch:
                    ops.append({"op": "update", "table": "sessions", "id": match["id"], "patch": patch})
                    n_changed += 1
                    moved += "date" in patch
                target, was_done = {**match, **patch}, match["id"] in has_checks
            if target.get("done") and not was_done and target["id"] not in has_checks:
                la = (target.get("legacy_analysis") or "").lower()
                for name in templates.get(target.get("step") or "", []):
                    ops.append({"op": "insert", "table": "checks", "row": {
                        "id": f"C-{secrets.token_hex(5)}", "session_id": target["id"], "animal_id": animal, "name": name,
                        "done": la == "done", "done_by": "import" if la == "done" else None, "done_at": None,
                        "removed": la == "not needed", "removed_by": "import" if la == "not needed" else None}})
        gone = [s for s in old if s["id"] not in used]
        for s in gone:
            ops.append({"op": "delete", "table": "sessions", "id": s["id"]})
            for c in cloud.get("checks", []):
                if c["session_id"] == s["id"]:
                    ops.append({"op": "delete", "table": "checks", "id": c["id"]})
            if s.get("done"):
                kept = {k: s[k] for k in DATA if s.get(k) is not None}
                notes.append(f"{animal}: REMOVES a done session, {label(s)} on {s['date']} {kept if kept else ''} (it is no longer in the workbook)")
        if n_new or n_changed or gone:
            summary.append(f"{animal}: {moved} dates moved, {n_changed - moved} other edits, {n_new} sessions added, {len(gone)} removed"
                           f" (workbook {len(rows)} rows, site {len(old)})")

    out = {
        "title": f"Animal tabs from {Path(xlsx).name}",
        "made_at": dt.datetime.now().isoformat(timespec="seconds"),
        "summary": summary, "notes": notes, "ops": ops,
    }
    (ROOT / "data" / "pending_ops.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("\n".join(summary) or "No differences.")
    print("\nNOTES")
    print("\n".join(notes) or "(none)")
    print(f"\n{len(ops)} operations written to data/pending_ops.json")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1], set(a.upper() for a in sys.argv[2:]))
