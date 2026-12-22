# Animal tracking

Web app that replaces `animals_tracking.xlsx`. The spec is in [docs/SPEC.md](docs/SPEC.md).

## Run it on this computer

```
npm install
npm run dev
```

Then open http://localhost:5173.

For now the data lives in `data/db.json` on this computer only. The hosted
database and login come later.

## Data and git

Everything under `data/` (the workbook copy, `db.json`, the import report) is
ignored by git. Animal data must never be committed: the repository may be public.

## Import from the workbook

```
npm run import
```

Reads `data/animals_tracking.xlsx` and rewrites `data/db.json` from scratch.
**This throws away anything entered in the app.** It also writes
`data/import_report.md`: counts to compare with the workbook, and every value
the import was not sure about.

## Tests

```
npm test
```

Covers the plan logic: work days, adding, moving and removing sessions.

## Layout

- `importer/` one-time import from the workbook (Python).
- `src/lib/` dates, plan logic, data operations. No screen code.
- `src/pages/` one file per screen.
- `vite.config.ts` includes the small local data server used by `npm run dev`.

## Backup

```
python -I backup/export_backup.py "<backup folder>"
```

Writes `animals_backup_latest.xlsx` (overwritten each run) and a dated copy
under `history/` (the newest 30 are kept). One sheet per table, values only.
Not scheduled yet: Windows Task Scheduler will run it daily once the backup
folder is chosen.

## Excel exports

The Export page builds five files in the browser: animal pages (with the
weight chart), summary table, surgeries and viruses, weekly schedule, full
backup. The builders are in `src/lib/excel.ts` and are covered by tests.

## Not built yet

Loading a backup back, settings screens (lists, check
templates, protocols), login and the hosted database.
