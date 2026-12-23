"""Full backup of the app data as one Excel workbook, one sheet per table.

Writes two things into the backup folder:
  animals_backup_latest.xlsx              overwritten on every run
  history/animals_backup_YYYY-MM-DD.xlsx  one per day, the newest 30 are kept

Values only, no formulas. Column names are fixed so the file can be loaded
back. Reads data/db.json for now; when the hosted database exists only
load_db() changes.

Usage:  python -I backup/export_backup.py <backup folder> [path to db.json]
        python -I backup/export_backup.py      (folder from data/backup_config.json; appends to data/backup_log.txt)
"""
import datetime as dt
import json
import sys
import urllib.error
from pathlib import Path

import xlsxwriter

KEEP = 30

# sheet name, table, columns (None = every key found, in first-seen order)
SHEETS = [
    ("Animals", "animals", ["id", "name", "status", "project", "sex", "dob", "group", "task_group", "injection_site",
                            "cage_id", "start_weight", "food_per_day", "restriction_start", "ready_days", "day01_date",
                            "continues_recall", "recall_start", "end_date", "rejection_reason", "rejection_note",
                            "remark", "notes", "historical", "legacy_last_phase", "legacy_last_session_date"]),
    ("Sessions", "sessions", ["id", "animal_id", "seq", "block", "date", "gap", "gap_unit", "phase", "step", "session_no",
                              "cycle", "done", "weight", "food", "success", "recorded", "path", "who", "comments",
                              "legacy_analysis"]),
    ("Checks", "checks", ["id", "session_id", "animal_id", "name", "done", "done_by", "done_at", "removed", "removed_by",
                          "removed_at"]),
    ("Weights", "weights", ["id", "animal_id", "date", "weight", "food", "note"]),
    ("Regions", "regions", ["id", "animal_id", "name", "sampling_done", "sampling_by", "sampling_at", "spinetrack_done",
                            "spinetrack_by", "spinetrack_at"]),
    ("Surgeries", "surgeries", ["id", "animal_id", "date", "procedure", "surgeon", "cre_lot", "cre_dilution", "calcium_lot",
                                "expr_calcium", "structural_lot", "expr_structural", "glu_lot", "expr_glu", "dura_removed",
                                "window_quality", "perfusion", "dead", "remark"]),
    ("Viruses", "viruses", ["id", "type", "name", "box", "aliquot", "source", "status", "notes"]),
    ("Protocols", "protocols", ["id", "protocol", "step_no", "gap", "gap_unit", "phase", "step", "session_no", "cycle"]),
    ("Cages", "cages", ["id", "fresh"]),
    ("Tasks", "tasks", ["id", "task", "owner", "added", "due", "done", "notes"]),
    ("Lists", "lists", ["id", "values"]),
    ("CheckTemplates", "check_templates", ["id", "checks"]),
    ("ChangeLog", "changelog", ["id", "at", "user", "table", "row_id", "op", "changes"]),
]
DATE_COLS = {"dob", "date", "restriction_start", "day01_date", "recall_start", "end_date", "legacy_last_session_date",
             "added", "due"}
# read-only extras for people opening the file; ignored when loading back
COMPUTED = {"animals": ["age_weeks", "surgery_date", "last_weight", "last_weight_date", "pct_of_start", "sessions_done",
                        "open_checks"]}


def load_db(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def load_cloud(cfg):
    """Read everything from the shared database with the read-only backup token."""
    import urllib.request
    req = urllib.request.Request(
        cfg["url"].rstrip("/") + "/rest/v1/rpc/backup_dump",
        data=json.dumps({"p_token": cfg["token"]}).encode("utf-8"),
        headers={"apikey": cfg["key"], "Authorization": "Bearer " + cfg["key"], "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            dump = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"shared database answered {e.code}: {e.read().decode('utf-8', 'replace')[:200]}") from None
    db = {"changelog": dump["changelog"]}
    for rec in dump["records"]:
        db.setdefault(rec["tbl"], []).append(rec["data"])
    db.get("sessions", []).sort(key=lambda s: (str(s.get("animal_id")), s.get("seq") or 0))
    return db


def parse_date(v):
    try:
        return dt.date.fromisoformat(v)
    except (TypeError, ValueError):
        return None


def computed_animals(db, today):
    out = {}
    happened = {s["id"] for s in db.get("sessions", []) if s.get("done") and s["date"] <= today.isoformat()}
    for a in db.get("animals", []):
        aid = a["id"]
        ws = [(w["date"], w["weight"]) for w in db.get("weights", []) if w["animal_id"] == aid and w.get("weight") is not None]
        ws += [(s["date"], s["weight"]) for s in db.get("sessions", []) if s["animal_id"] == aid and s.get("weight") is not None]
        ws.sort()
        last = ws[-1] if ws else (None, None)
        surg = max((s["date"] for s in db.get("surgeries", []) if s["animal_id"] == aid and s.get("date")), default=None)
        dob, end = parse_date(a.get("dob")), parse_date(a.get("end_date")) or today
        out[aid] = {
            "age_weeks": round((end - dob).days / 7, 1) if dob else None,
            "surgery_date": surg,
            "last_weight": last[1],
            "last_weight_date": last[0],
            "pct_of_start": round(last[1] / a["start_weight"], 4) if last[1] and a.get("start_weight") else None,
            "sessions_done": sum(1 for s in db.get("sessions", []) if s["animal_id"] == aid and s.get("done")),
            # open = the session really happened (marked done, not in the future) and the check is untouched
            "open_checks": sum(1 for c in db.get("checks", []) if c["animal_id"] == aid and not c.get("done") and not c.get("removed")
                               and c["session_id"] in happened),
        }
    return out


def write_workbook(db, path):
    today = dt.date.today()
    wb = xlsxwriter.Workbook(str(path), {"strings_to_numbers": False, "strings_to_formulas": False, "strings_to_urls": False})
    head = wb.add_format({"bold": True, "bg_color": "#E9ECEF", "border": 1})
    calc = wb.add_format({"bold": True, "bg_color": "#FFF1D6", "border": 1})
    datef = wb.add_format({"num_format": "dd-mm-yy"})  # one fixed format for everyone
    extra = {"animals": computed_animals(db, today)}
    counts = {}
    for sheet, table, cols in SHEETS:
        rows = db.get(table, [])
        counts[sheet] = len(rows)
        ws = wb.add_worksheet(sheet)
        cols = list(cols)
        for r in rows:  # fields added to the app later still get backed up
            for k in r:
                if k not in cols:
                    cols.append(k)
        comp = COMPUTED.get(table, [])
        widths = [len(c) + 2 for c in cols + comp]
        for j, c in enumerate(cols):
            ws.write(0, j, c, head)
        for j, c in enumerate(comp):
            ws.write(0, len(cols) + j, c, calc)
        for i, r in enumerate(rows, start=1):
            vals = [r.get(c) for c in cols] + [extra.get(table, {}).get(r.get("id"), {}).get(c) for c in comp]
            for j, v in enumerate(vals):
                name = (cols + comp)[j]
                d = parse_date(v) if (name in DATE_COLS or name.endswith("_date")) and isinstance(v, str) else None
                if v is None:
                    continue
                if d:
                    ws.write_datetime(i, j, dt.datetime(d.year, d.month, d.day), datef)
                    widths[j] = max(widths[j], 11)
                elif isinstance(v, bool):
                    ws.write_boolean(i, j, v)
                elif isinstance(v, (int, float)):
                    ws.write_number(i, j, v)
                elif isinstance(v, (list, dict)):
                    s = json.dumps(v, ensure_ascii=False)
                    ws.write_string(i, j, s[:32000])
                    widths[j] = max(widths[j], min(len(s), 50))
                else:
                    ws.write_string(i, j, str(v)[:32000])
                    widths[j] = max(widths[j], min(len(str(v)), 50))
        for j, w in enumerate(widths):
            ws.set_column(j, j, w + 1)
        ws.freeze_panes(1, 1)
        if rows:
            ws.autofilter(0, 0, len(rows), len(cols) + len(comp) - 1)
    info = wb.add_worksheet("About")
    info.write(0, 0, "Backup written", head)
    info.write(0, 1, dt.datetime.now().isoformat(timespec="seconds"))
    info.write(1, 0, "Orange headers", head)
    info.write(1, 1, "Calculated for reading only. Ignored when the file is loaded back.")
    for i, (k, v) in enumerate(counts.items(), start=3):
        info.write(i, 0, k)
        info.write_number(i, 1, v)
    info.set_column(0, 0, 18)
    info.set_column(1, 1, 60)
    wb.close()
    return counts


def main(folder, db_path="data/db.json", db=None):
    folder = Path(folder)
    hist = folder / "history"
    hist.mkdir(parents=True, exist_ok=True)
    if db is None:
        db = load_db(db_path)
    if not db.get("animals"):
        sys.exit("STOPPED: no animals in the data. Nothing was written, older backups are untouched.")
    dated = hist / f"animals_backup_{dt.date.today():%Y-%m-%d}.xlsx"
    counts = write_workbook(db, dated)
    latest = folder / "animals_backup_latest.xlsx"
    tmp = folder / "animals_backup_latest.tmp"
    tmp.write_bytes(dated.read_bytes())
    tmp.replace(latest)
    old = sorted(hist.glob("animals_backup_????-??-??.xlsx"))[:-KEEP]
    for p in old:
        p.unlink()
    print(f"Wrote {latest} and {dated.name}; removed {len(old)} old; rows: {counts}")


def scheduled():
    """Run with no arguments (the daily task): folder comes from data/backup_config.json."""
    root = Path(__file__).resolve().parent.parent
    log = root / "data" / "backup_log.txt"
    stamp = dt.datetime.now().isoformat(timespec="seconds")
    try:
        cfg = json.loads((root / "data" / "backup_config.json").read_text(encoding="utf-8"))
        if cfg.get("token"):
            # Shared database is the source of truth. If it cannot be reached the run
            # fails loudly; it never falls back to the stale file on this computer.
            main(cfg["folder"], db=load_cloud(cfg))
            line = f"{stamp} ok (shared database)\n"
        else:
            main(cfg["folder"], root / "data" / "db.json")
            line = f"{stamp} ok (local file)\n"
    except BaseException as e:  # SystemExit included: the log must say why nothing was written
        line = f"{stamp} FAILED: {e}\n"
    with log.open("a", encoding="utf-8") as f:
        f.write(line)


if __name__ == "__main__":
    if sys.stdout:  # None under pythonw, which the daily task uses to stay invisible
        sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) < 2:
        scheduled()
    else:
        main(*sys.argv[1:3])
