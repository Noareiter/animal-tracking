# Animal tracking

Web app that replaces `animals_tracking.xlsx`. The spec is in [docs/SPEC.md](docs/SPEC.md).

## Where it runs

The site is published at https://noareiter.github.io/animal-tracking/ and is
rebuilt automatically on every push to `main`. The data lives in a Supabase
project; sign-in is by e-mail link, and only addresses on the `members` table
can see or change anything (see `supabase/schema.sql`).

## Run it on this computer

```
npm install
npm run dev          # this computer's copy of the site, shared database
npm run dev:local    # works on data/db.json instead (no sign-in, nothing shared)
```

Then open http://localhost:5173.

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
With no arguments it reads `data/backup_config.json` (folder, and a read-only
backup token for the shared database) and appends to `data/backup_log.txt`;
that is what the daily Windows scheduled task runs.

## Excel exports

The Export page builds five files in the browser: animal pages (with the
weight chart), summary table, surgeries and viruses, weekly schedule, full
backup. The builders are in `src/lib/excel.ts` and are covered by tests.

## Not built yet

Loading a backup back, settings screens (lists, check templates, protocols),
a change-history screen.
