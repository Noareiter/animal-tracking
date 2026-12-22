"""One-time import of the legacy workbook (animals_tracking.xlsx) into data/db.json.

Reads cached values only (data_only=True), so the workbook must have been saved
by Excel. Never writes to the workbook. Anything ambiguous is listed in
data/import_report.md instead of being fixed silently.

Usage:  python -I importer/import_legacy.py data/animals_tracking.xlsx data
"""
import datetime as dt
import json
import re
import sys
import warnings
from collections import Counter, defaultdict
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore")

CORE_TABS = {
    "Dashboard", "Cages", "Lists", "Colony", "Animals", "Surgeries", "Viruses",
    "Schedule", "Protocol", "TEMPLATE", "GABA_AND_IGLU", "Sheet1",
}
SKIP_ANIMALS = {"T2I02", "T2I04"}
END_STATUSES = {"dead", "sacrificed", "ended", "completed", "transferred"}

CHECK_TEMPLATES = {
    "reconstruction": ["Stack registration", "Tracing (SNT)", "Dendrogram"],
    "baseline spines": ["Stack registration", "RESPAN", "Review RESPAN"],
    "mid-lever spines": ["Stack registration", "RESPAN", "Review RESPAN"],
    "end-lever spines": ["Stack registration", "RESPAN", "Review RESPAN"],
    "mid-droplet spines": ["Stack registration", "RESPAN", "Review RESPAN"],
    "end-droplet spines": ["Stack registration", "RESPAN", "Review RESPAN"],
    "return lever spines": ["Stack registration", "RESPAN", "Review RESPAN"],
    "recall spines (2 h after training)": ["Stack registration", "RESPAN", "Review RESPAN"],
    "lever session (imaged)": ["DF/F", "Behavior analysis"],
    "droplet session (imaged)": ["DF/F", "Behavior analysis"],
    "recall calcium imaging": ["DF/F", "Behavior analysis"],
    "baseline tuft": ["DF/F"],
    "baseline functional": ["DF/F"],
    "lever train": ["Behavior analysis"],
    "droplet train": ["Behavior analysis"],
    "recall droplet train": ["Behavior analysis"],
    "return droplet": ["Behavior analysis"],
}
REJECTION_REASONS = [
    "no expression", "weak expression", "bad window", "died in surgery",
    "died after surgery", "health problem", "other",
]

report = defaultdict(list)


def note(section, text):
    report[section].append(text)


def norm_id(v):
    return str(v).strip().upper()


def clean(v):
    if v is None:
        return None
    if isinstance(v, str):
        v = v.strip()
        if v == "" or v.startswith("#"):
            return None
    return v


def as_date(v, where=""):
    v = clean(v)
    if v is None:
        return None
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    note("Unparsed dates", f"{where}: `{v}`")
    return None


def as_num(v, where=""):
    v = clean(v)
    if v is None:
        return None
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return round(float(v), 4)
    try:
        return round(float(str(v).replace(",", ".")), 4)
    except ValueError:
        note("Non-numeric values in numeric columns", f"{where}: `{v}`")
        return None


def as_text(v):
    v = clean(v)
    if v is None:
        return None
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def yes_no(v):
    v = clean(v)
    if v is None:
        return None
    s = str(v).strip().lower()
    if s in ("yes", "y", "v", "true"):
        return True
    if s in ("no", "n", "false"):
        return False
    return None


def header_map(row):
    return {str(c).strip(): i for i, c in enumerate(row) if c not in (None, "")}


def rows_of(ws):
    return [list(r) for r in ws.iter_rows(values_only=True)]


def get(row, hm, name):
    i = hm.get(name)
    return row[i] if i is not None and i < len(row) else None


def is_workday(d):
    return d.weekday() not in (4, 5)  # Friday, Saturday


def workdays_between(a, b):
    """Work days (Sun-Thu) from a to b, 0 if b <= a."""
    n, d = 0, a
    while d < b:
        d += dt.timedelta(days=1)
        if is_workday(d):
            n += 1
    return n


def main(xlsx, outdir, force=False):
    out = Path(outdir)
    target = out / "db.json"
    if target.exists():
        edits = len(json.loads(target.read_text(encoding="utf-8")).get("changelog", []))
        if edits and not force:
            sys.exit(f"STOPPED: {target} holds {edits} changes made in the app. Importing would erase them.\n"
                     "Run again with --force only if you really want to start over from the workbook.")
        keep = out / f"db.before-import-{dt.datetime.now():%Y%m%d-%H%M%S}.json"
        if edits:
            keep.write_bytes(target.read_bytes())
            print(f"Previous data kept as {keep}")
    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    db = {}
    # Hand-approved fixes (day/month swaps and the like). Kept beside the data,
    # outside git, and applied only while the workbook still holds the old value.
    cfile = out / "import_corrections.json"
    corrections = json.loads(cfile.read_text(encoding="utf-8")) if cfile.exists() else []

    def corrected(animal, key, value, kind):
        for c in corrections:
            if c["animal"] == animal and c.get(kind) == key and c["from"] == value:
                note("Corrections applied (approved by hand, from data/import_corrections.json)",
                     f"{animal} {kind.replace('_', ' ')} {key}: {value} -> {c['to']}")
                return c["to"]
        return value


    # ---- Lists -----------------------------------------------------------
    lr = rows_of(wb["Lists"])
    lists = {}
    for j, name in enumerate(lr[0]):
        if name:
            lists[str(name)] = [as_text(r[j]) for r in lr[1:] if j < len(r) and clean(r[j]) is not None]
    step_lookup = {s.lower(): s for s in lists.get("Step", [])}
    for s in CHECK_TEMPLATES:
        step_lookup.setdefault(s.lower(), s)
    step_lookup["droplet"] = "droplet train"  # agreed merge
    lists["RejectionReason"] = REJECTION_REASONS
    db["lists"] = [{"id": k, "values": v} for k, v in lists.items()]
    db["check_templates"] = [{"id": k, "checks": v} for k, v in CHECK_TEMPLATES.items()]

    def norm_step(raw, where):
        s = as_text(raw)
        if s is None:
            return None
        key = re.sub(r"\s+", " ", s).strip().lower()
        if key in step_lookup:
            return step_lookup[key]
        note("Step names not in the Lists tab (kept as typed)", f"{where}: `{s}`")
        return s

    # ---- Surgeries -------------------------------------------------------
    sr = rows_of(wb["Surgeries"])
    hm = header_map(sr[0])
    surgeries, surg_by_animal = [], defaultdict(list)
    for i, r in enumerate(sr[1:], start=2):
        if clean(get(r, hm, "Animal")) is None:
            continue
        aid = norm_id(get(r, hm, "Animal"))
        if aid in SKIP_ANIMALS:
            continue
        expr = yes_no(get(r, hm, "Expression"))
        s = {
            "id": f"S{len(surgeries) + 1:03d}",
            "animal_id": aid,
            "date": as_date(get(r, hm, "Date"), f"Surgeries row {i}"),
            "procedure": as_text(get(r, hm, "Procedure")),
            "surgeon": as_text(get(r, hm, "Surgeon")),
            "cre_lot": as_text(get(r, hm, "Cre lot")),
            "calcium_lot": as_text(get(r, hm, "Calcium lot")),
            "structural_lot": as_text(get(r, hm, "Structural lot")),
            "glu_lot": as_text(get(r, hm, "Glu lot")),
            "cre_dilution": as_text(get(r, hm, "Cre dilution")),
            "dura_removed": yes_no(get(r, hm, "Dura removed")),
            "window_quality": as_text(get(r, hm, "Window quality")),
            "perfusion": yes_no(get(r, hm, "Perfusion")),
            "dead": yes_no(get(r, hm, "Dead")),
            "remark": as_text(get(r, hm, "Remark")),
            "legacy_dob": as_date(get(r, hm, "DOB"), f"Surgeries row {i} DOB"),
        }
        # one legacy Expression value -> every non-Cre virus of that surgery
        s["expr_calcium"] = expr if s["calcium_lot"] else None
        s["expr_structural"] = expr if s["structural_lot"] else None
        s["expr_glu"] = expr if s["glu_lot"] else None
        if expr is not None and sum(bool(s[k]) for k in ("calcium_lot", "structural_lot", "glu_lot")) > 1:
            note("Surgeries with one Expression value copied to several viruses (check by hand)",
                 f"{aid} {s['date']}: expression={'yes' if expr else 'no'} -> "
                 + ", ".join(s[k] for k in ("calcium_lot", "structural_lot", "glu_lot") if s[k]))
        surgeries.append(s)
        surg_by_animal[aid].append(s)
    raw_surgery_rows = sum(1 for r in sr[1:] if clean(get(r, hm, "Animal")) is not None and norm_id(get(r, hm, "Animal")) not in SKIP_ANIMALS)
    for aid, lst in surg_by_animal.items():
        if len(lst) > 1:
            note("Animals with more than one surgery", f"{aid}: " + ", ".join(f"{x['date']} ({x['procedure']})" for x in lst))
    db["surgeries"] = surgeries

    # ---- Viruses ---------------------------------------------------------
    vr = rows_of(wb["Viruses"])
    hm = header_map(vr[0])
    viruses = []
    raw_lot_rows = sum(1 for r in vr[1:] if clean(get(r, hm, "Lot ID")) is not None)
    for r in vr[1:]:
        lot = as_text(get(r, hm, "Lot ID"))
        if not lot or not re.fullmatch(r"[A-Za-z]\d+", lot):
            continue
        viruses.append({
            "id": lot.upper(), "type": as_text(get(r, hm, "Type")), "name": as_text(get(r, hm, "Name")),
            "box": as_text(get(r, hm, "Box")), "aliquot": as_text(get(r, hm, "Aliquot / date")),
            "source": as_text(get(r, hm, "Source")), "status": None, "notes": as_text(get(r, hm, "Notes")),
        })
    known_lots = {v["id"] for v in viruses}
    slot_type = {"cre_lot": "Cre", "calcium_lot": "Calcium", "structural_lot": "Structural", "glu_lot": "Glu"}
    for s in surgeries:
        for k, vtype in slot_type.items():
            lot = (s[k] or "").upper()
            if lot and lot not in known_lots:
                # agreed: lots that appear in surgeries but not in the Viruses tab are added
                known_lots.add(lot)
                viruses.append({"id": lot, "type": vtype, "name": None, "box": None, "aliquot": None, "source": None,
                                "status": None, "notes": "Added at import: used in surgeries but missing from the Viruses tab."})
                note("Lots added to the virus table (used in surgeries, missing from the Viruses tab)",
                     f"{lot} ({vtype}), first seen {s['animal_id']} {s['date']}. Name, box and aliquot are empty: fill them in on the Viruses page.")
    db["viruses"] = viruses

    # ---- Animals: Colony + Animals merged -------------------------------
    cr = rows_of(wb["Colony"])
    chi = next(i for i, r in enumerate(cr) if r and r[0] == "ID")
    chm = header_map(cr[chi])
    colony = {}
    for r in cr[chi + 1:]:
        if clean(r[0]) is not None:
            colony[norm_id(r[0])] = r
    ar = rows_of(wb["Animals"])
    ahm = header_map(ar[0])
    animals_tab = {}
    for r in ar[1:]:
        if clean(r[0]) is not None:
            animals_tab[norm_id(r[0])] = r

    all_ids = [k for k in dict.fromkeys(list(colony) + list(animals_tab) + list(surg_by_animal)) if k not in SKIP_ANIMALS]
    animals, weights = [], []
    for aid in all_ids:
        c, a = colony.get(aid), animals_tab.get(aid)
        surg = sorted(surg_by_animal.get(aid, []), key=lambda x: x["date"] or "")
        display = as_text((c or a or [aid])[0]) if (c or a) else aid

        def pick(field, cv, av, conv=as_text):
            x, y = conv(cv), conv(av)
            if x is not None and y is not None and str(x).lower() != str(y).lower():
                note("Colony and Animals disagree (Colony value kept)", f"{aid} {field}: Colony=`{x}` Animals=`{y}`")
            return x if x is not None else y

        cg = (lambda n: get(c, chm, n)) if c else (lambda n: None)
        ag = (lambda n: get(a, ahm, n)) if a else (lambda n: None)
        dob = pick("DOB", cg("DOB"), ag("DOB"), lambda v: as_date(v, f"{aid} DOB"))
        if dob is None and surg:
            dob = surg[0]["legacy_dob"]
        status = pick("Status", cg("Status"), ag("Status"))
        group = pick("Group", cg("Group"), ag("Group"))
        if group is None and surg:
            s0 = surg[0]
            group = "Glu+GcAMP" if s0["glu_lot"] and s0["calcium_lot"] else "Glu" if s0["glu_lot"] else "GcAMP" if s0["calcium_lot"] else None
        if status is None:
            status = "unknown"
        if not c:
            note("In Animals or Surgeries but not in Colony", aid)
        animals.append({
            "id": aid, "name": display,
            "project": pick("Project", cg("Project"), ag("Project")),
            "sex": pick("Sex", cg("Sex"), ag("Sex")),
            "dob": dob,
            "group": group,
            "task_group": as_text(ag("Task group")),
            "injection_site": as_text(ag("Injection site")),
            "status": status,
            "rejection_reason": None, "rejection_note": None,
            "cage_id": as_text(cg("Cage")),
            "start_weight": as_num(ag("Start weight (g)"), f"{aid} start weight") or as_num(cg("Start wt (g)")) or None,
            "food_per_day": as_num(ag("Food (g/day)"), f"{aid} food") or as_num(cg("Food (g/day)")),
            "restriction_start": as_date(ag("Restriction start"), f"{aid} restriction start"),
            "ready_days": int(as_num(ag("Ready days")) or 21),
            "day01_date": None, "continues_recall": False, "recall_start": None,
            "end_date": as_date(ag("End date"), f"{aid} end date"),
            "remark": as_text(ag("Remark")),
            "notes": as_text(cg("Notes")),
            "historical": not surg,
            "legacy_last_phase": as_text(ag("Last phase reached")),
            "legacy_last_session_date": as_date(ag("Last session date"), f"{aid} last session"),
        })
        if animals[-1]["start_weight"] == 0:
            animals[-1]["start_weight"] = None
        # weights typed straight into Colony
        for wcol, dcol, fcol, kind in (("Typed start wt (g)", "Typed start date", None, "start"),
                                       ("Typed wt (g)", "Typed date", "Typed food (g/day)", "log")):
            w, d = as_num(cg(wcol)), as_date(cg(dcol), f"{aid} {dcol}")
            if w and d:
                weights.append({"id": f"W{len(weights) + 1:04d}", "animal_id": aid, "date": d, "weight": w,
                                "food": as_num(cg(fcol)) if fcol else None, "note": f"Colony ({kind})"})
    for a in animals:
        for fld in ("restriction_start", "dob", "end_date"):
            a[fld] = corrected(a["id"], fld, a[fld], "field")
    by_id = {a["id"]: a for a in animals}

    # ---- Cages -----------------------------------------------------------
    cages = sorted({a["cage_id"] for a in animals if a["cage_id"]}, key=lambda x: (len(x), x))
    db["cages"] = [{"id": c} for c in cages]
    for a in animals:
        if a["cage_id"] and a["status"] in END_STATUSES:
            note("Ended animals that still have a cage number (kept for the record, hidden from the board)", f"{a['id']}: cage {a['cage_id']}, {a['status']}")

    # ---- Per-animal tabs -> sessions ------------------------------------
    sessions, checks, tab_summary = [], [], []
    for name in wb.sheetnames:
        if name in CORE_TABS or name.split()[-1].upper() in SKIP_ANIMALS:
            continue
        rows = rows_of(wb[name])
        hi = next((i for i, r in enumerate(rows) if r and r[0] == "DATE"), None)
        if hi is None:
            note("Tabs skipped (no session table found)", name)
            continue
        aid = norm_id(name)
        if aid not in by_id:
            note("Animal tabs with no matching animal", name)
            continue
        an = by_id[aid]
        hm = header_map(rows[hi][:13])
        top = {}
        for r in rows[:hi]:
            for j, cell in enumerate(r[:-1]):
                if isinstance(cell, str) and cell.strip():
                    top.setdefault(cell.strip(), r[j + 1])
        an["task_group"] = an["task_group"] or as_text(top.get("Task group"))
        an["day01_date"] = corrected(aid, "day01_date", as_date(top.get("Day 01 date"), f"{name} Day 01"), "field")
        an["continues_recall"] = yes_no(top.get("Continues to recall?")) is True
        an["recall_start"] = as_date(top.get("Recall start override"), f"{name} recall override")
        if an["start_weight"] is None:
            an["start_weight"] = as_num(top.get("Start weight (g)"))

        restart_at = next((i for i, r in enumerate(rows) if i > hi and clean(r[0]) is None and as_text(r[1]) == "RESTART"), None)
        if restart_at is not None:
            note("Paradigm restarts", f"{name}: RESTART marker at row {restart_at + 1}. Rows above it: filled ones imported as done, empty planned ones dropped.")
        body, dropped = [], 0
        for i, r in enumerate(rows[hi + 1:], start=hi + 1):
            date = as_date(r[0], f"{name} row {i + 1}")
            if date is None:
                continue
            date = corrected(aid, i + 1, date, "session_row")
            g = lambda n: get(r, hm, n)
            filled = any(clean(g(n)) is not None for n in ("WEIGHT (g)", "FOOD (g)", "RECORDED", "ANALYSIS", "PATH", "SUCCESS %", "WHO", "COMMENTS"))
            if restart_at is not None and i < restart_at and not filled:
                dropped += 1
                continue
            who = as_text(g("WHO"))
            success = as_num(g("SUCCESS %"), f"{name} row {i + 1} success")
            if who and re.fullmatch(r"[\d.]+", who):
                note("WHO column holds a number (moved to SUCCESS % when that was empty)", f"{name} row {i + 1}: `{who}`")
                if success is None:
                    success = float(who)
                who = None
            phase = (as_text(g("PHASE")) or "").lower() or None
            step = norm_step(g("STEP"), f"{name} row {i + 1}")
            if phase == "tuft" and step == "lever train":
                step = "lever session (imaged)"  # agreed fix (protocol step 17)
            body.append({
                "block": "main", "row": i + 1, "date": date,
                "phase": phase,
                "step": step,
                "session_no": int(as_num(g("SESSION #"))) if as_num(g("SESSION #")) is not None else None,
                "cycle": None,
                "weight": as_num(g("WEIGHT (g)"), f"{name} row {i + 1} weight"),
                "food": as_num(g("FOOD (g)"), f"{name} row {i + 1} food"),
                "recorded": yes_no(g("RECORDED")),
                "legacy_analysis": as_text(g("ANALYSIS")),
                "path": as_text(g("PATH")), "success": success, "who": who,
                "comments": as_text(g("COMMENTS")), "done": filled,
            })
        # recall block
        rj = next((j for j, c in enumerate(rows[hi]) if c == "RECALL DATE"), None)
        if rj is not None and an["continues_recall"]:
            for i, r in enumerate(rows[hi + 1:], start=hi + 1):
                date = as_date(r[rj], f"{name} recall row {i + 1}") if rj < len(r) else None
                if date is None:
                    continue
                rw, rdone, rcom = as_num(r[rj + 4]), yes_no(r[rj + 5]), as_text(r[rj + 6])
                body.append({
                    "block": "recall", "row": i + 1, "date": date, "phase": "recall",
                    "step": norm_step(r[rj + 2], f"{name} recall row {i + 1}"), "session_no": None,
                    "cycle": int(as_num(r[rj + 3])) if as_num(r[rj + 3]) is not None else None,
                    "weight": rw, "food": None, "recorded": None, "legacy_analysis": None, "path": None,
                    "success": None, "who": None, "comments": rcom,
                    "done": bool(rdone) or rw is not None or rcom is not None,
                })
        # sheet order is the chain order; flag date order problems, do not fix
        main = [b for b in body if b["block"] == "main"]
        for p, q in zip(main, main[1:]):
            if q["date"] < p["date"]:
                note("Dates out of order inside an animal tab (kept as typed, check for day/month swaps)",
                     f"{name} row {q['row']}: {q['date']} comes after {p['date']} (row {p['row']})")
        today = dt.date.today().isoformat()
        prev_date = None
        for seq, b in enumerate(body):
            d = dt.date.fromisoformat(b["date"])
            if prev_date is None:
                gap = 0
            elif b["block"] == "recall":
                gap = max((d - prev_date).days, 0)
            else:
                gap = workdays_between(prev_date, d)
            prev_date = d
            sid = f"{aid}-{seq + 1:03d}"
            sessions.append({
                "id": sid, "animal_id": aid, "seq": seq + 1, "block": b["block"], "date": b["date"],
                "gap": gap, "gap_unit": "calendar" if b["block"] == "recall" else "work",
                "phase": b["phase"], "step": b["step"], "session_no": b["session_no"], "cycle": b["cycle"],
                "done": b["done"], "weight": b["weight"], "food": b["food"], "recorded": b["recorded"],
                "path": b["path"], "success": b["success"], "who": b["who"], "comments": b["comments"],
                "legacy_analysis": b["legacy_analysis"],
            })
            if not b["done"] and b["date"] < today:
                note("Planned rows in the past with nothing filled in (imported as not done)", f"{name} row {b['row']}: {b['date']} {b['step']}")
            if b["done"]:
                la = (b["legacy_analysis"] or "").lower()
                for cname in CHECK_TEMPLATES.get(b["step"] or "", []):
                    checks.append({
                        "id": f"{sid}-{len(checks) + 1}", "session_id": sid, "animal_id": aid, "name": cname,
                        "done": la == "done", "done_by": "import" if la == "done" else None, "done_at": None,
                        "removed": la == "not needed", "removed_by": "import" if la == "not needed" else None,
                    })
        sdate = max((x["date"] for x in surg_by_animal.get(aid, []) if x["date"]), default=None)
        sus = "Dates that look wrong (possible day/month swap; kept as typed, please check)"
        if sdate:
            for fld, lab in (("restriction_start", "Restriction start"), ("day01_date", "Day 01")):
                if an[fld] and an[fld] < sdate:
                    note(sus, f"{name}: {lab} {an[fld]} is before the surgery ({sdate})")
            for b in main:
                if b["date"] < sdate:
                    note(sus, f"{name} row {b['row']}: {b['step']} dated {b['date']}, before the surgery ({sdate})")
        if main and an["day01_date"] and main[0]["date"] != an["day01_date"]:
            note(sus, f"{name}: first row is dated {main[0]['date']} but Day 01 says {an['day01_date']}")
        tab_summary.append((name, len(body), sum(b["done"] for b in body), dropped,
                            sum(1 for b in body if b["weight"] is not None)))

    db["animals"] = animals
    db["weights"] = weights
    db["sessions"] = sessions
    db["checks"] = checks
    db["regions"] = []

    # ---- Protocol templates ---------------------------------------------
    pr = rows_of(wb["Protocol"])
    protocols = []
    blocks = [("2-task", 1, "work"), ("1-task", 5, "work"), ("control", 9, "work")]
    for tg, c0, unit in blocks:
        n = 0
        for r in pr[5:]:
            step = as_text(r[c0 + 2]) if len(r) > c0 + 2 else None
            if step is None:
                continue
            n += 1
            phase = (as_text(r[c0 + 1]) or "").lower()
            st = norm_step(step, f"Protocol {tg} step {n}")
            if phase == "tuft" and st == "lever train":
                st = "lever session (imaged)"  # agreed fix (step 17)
            protocols.append({"id": f"{tg}-{n:02d}", "protocol": tg, "step_no": n, "gap": int(as_num(r[c0]) or 0),
                              "gap_unit": unit, "phase": phase, "step": st,
                              "session_no": int(as_num(r[c0 + 3])) if as_num(r[c0 + 3]) is not None else None, "cycle": None})
    n = 0
    for r in pr[5:]:
        if len(r) > 30 and as_text(r[29]):
            n += 1
            protocols.append({"id": f"recall-{n:02d}", "protocol": "recall", "step_no": n, "gap": int(as_num(r[27]) or 0),
                              "gap_unit": "calendar", "phase": "recall", "step": norm_step(r[29], f"Protocol recall step {n}"),
                              "session_no": None, "cycle": int(as_num(r[30])) if as_num(r[30]) is not None else None})
    db["protocols"] = protocols
    note("Not imported (by decision)", "Post-Expert Two Weeks protocol column: left out for now, Recall is the only continuation. Say if you want it as a template.")

    # ---- Shared tasks ----------------------------------------------------
    dr = rows_of(wb["Dashboard"])
    thi = next(i for i, r in enumerate(dr) if "Task" in r and "Owner" in r)
    tj = dr[thi].index("Task")
    tasks = []
    for r in dr[thi + 1:]:
        if len(r) > tj and clean(r[tj]) is not None:
            tasks.append({"id": f"T{len(tasks) + 1:03d}", "task": as_text(r[tj]), "owner": as_text(r[tj + 1]),
                          "added": as_date(r[tj + 2], "task added"), "due": as_date(r[tj + 3], "task due"),
                          "done": yes_no(r[tj + 4]) is True, "notes": as_text(r[tj + 5])})
    db["tasks"] = tasks
    db["changelog"] = []
    db["meta"] = [{"id": "import", "source": Path(xlsx).name, "imported_at": dt.datetime.now().isoformat(timespec="seconds")}]

    for s in surgeries:
        s.pop("legacy_dob")
    out.mkdir(exist_ok=True)
    (out / "db.json").write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")

    # ---- Reconciliation report ------------------------------------------
    L = ["# Import report", "", f"Source: `{Path(xlsx).name}`  ", f"Run: {db['meta'][0]['imported_at']}", "", "## Counts", "",
         "| What | Workbook | Imported |", "|---|---|---|"]
    n_col = len([k for k in colony if k not in SKIP_ANIMALS])
    L += [f"| Animals (Colony, without T2I02/T2I04) | {n_col} | {len(animals)} |",
          f"| Animals tab rows | {len(animals_tab)} | {sum(1 for a in animals if a['id'] in animals_tab)} matched |",
          f"| Animals with a surgery | {len(surg_by_animal)} | {sum(1 for a in animals if not a['historical'])} |",
          f"| Historical animals (no surgery record) | | {sum(1 for a in animals if a['historical'])} |",
          f"| Surgery rows (without T2I02/T2I04) | {raw_surgery_rows} | {len(surgeries)} |",
          f"| Virus lots | {raw_lot_rows} rows with text in Lot ID | {len(viruses)} (includes lots added from surgeries) |",
          f"| Cages in use | | {len(cages)} |",
          f"| Sessions (dated rows in animal tabs) | | {len(sessions)} (+{sum(t[3] for t in tab_summary)} dropped) |",
          f"| Analysis checks created | | {len(checks)} ({sum(1 for c in checks if not c['done'] and not c['removed'])} open) |",
          f"| Shared tasks | | {len(tasks)} |",
          f"| Protocol steps | | {len(protocols)} |", ""]
    L += ["## Animal tabs", "", "| Tab | Rows imported | Done | Planned | Dropped (before restart) | With weight |", "|---|---|---|---|---|---|"]
    L += [f"| {t[0]} | {t[1]} | {t[2]} | {t[1] - t[2]} | {t[3]} | {t[4]} |" for t in tab_summary]
    L += ["", "## Status", "", "| Status | Animals |", "|---|---|"]
    L += [f"| {k} | {v} |" for k, v in Counter(a["status"] for a in animals).most_common()]
    open_by = Counter(c["animal_id"] for c in checks if not c["done"] and not c["removed"])
    L += ["", "## Open analysis checks per animal", "",
          "Rule used: legacy ANALYSIS = done -> all checks done; not needed -> all removed; anything else (including empty) -> open.", "",
          "| Animal | Open checks |", "|---|---|"]
    L += [f"| {k} | {v} |" for k, v in open_by.most_common()]
    L += ["", "## Not imported", "", "- T2I02, T2I04 and their tabs (by decision).",
          "- Schedule tab, Sheet1, GABA_AND_IGLU, Cages board, Imaging coverage: derived or replaced.",
          "- Viruses tab counters (Animals used / Expression yes / no): recomputed from surgeries."]
    for sec, items in report.items():
        L += ["", f"## {sec} ({len(items)})", ""] + [f"- {x}" for x in items]
    (out / "import_report.md").write_text("\n".join(L) + "\n", encoding="utf-8")
    print(f"animals={len(animals)} surgeries={len(surgeries)} sessions={len(sessions)} checks={len(checks)} "
          f"weights={len(weights)} viruses={len(viruses)} cages={len(cages)} tasks={len(tasks)} protocols={len(protocols)}")
    print("report sections:", {k: len(v) for k, v in report.items()})


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    args = [x for x in sys.argv[1:] if x != "--force"]
    main(args[0], args[1] if len(args) > 1 else "data", force="--force" in sys.argv)
