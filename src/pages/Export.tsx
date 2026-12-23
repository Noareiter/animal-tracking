import { useMemo, useState } from 'react';
import { DateInput } from '../components/DateInput';
import { Field } from '../components/ui';
import { fmt, today, weekStart } from '../lib/dates';
import { chartPng, loadExcel, saveWorkbook, saveZip } from '../lib/download';
import { Filters, buildAnimal, buildAnimalsOneFile, buildBackup, buildSummary, buildSurgeriesViruses, buildWeek, filterAnimals } from '../lib/excel';
import { Row, isAlive } from '../lib/ops';
import { useStore } from '../store';

export default function Export() {
  const { db, fullDb } = useStore();
  const now = today();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const run = (what: string, fn: () => Promise<string>) => async () => {
    setBusy(what);
    setMsg('');
    try {
      setMsg(`Download started: ${await fn()}. Your browser saves it where downloads go.`);
    } catch (e) {
      setMsg('Export failed: ' + String(e));
    }
    setBusy('');
  };

  // animal pages
  const candidates = useMemo(() => [...db.animals].sort((a, b) => Number(isAlive(b)) - Number(isAlive(a)) || a.id.localeCompare(b.id, undefined, { numeric: true })), [db.animals]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(db.animals.filter((a) => a.status === 'active').map((a) => a.id)));
  const [mode, setMode] = useState<'each' | 'one'>('each');
  const toggle = (id: string) => {
    const s = new Set(picked);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setPicked(s);
  };
  const exportAnimals = async () => {
    const X = await loadExcel();
    const list = candidates.filter((a) => picked.has(a.id));
    if (mode === 'one') {
      const name = `animals_${now}.xlsx`;
      await saveWorkbook(await buildAnimalsOneFile(X, db, list, now, chartPng), name);
      return name;
    }
    if (list.length === 1) {
      const name = `${list[0].name}_${now}.xlsx`;
      await saveWorkbook(await buildAnimal(X, db, list[0], now, chartPng), name);
      return name;
    }
    const files = [];
    for (const a of list) files.push({ name: `${a.name}_${now}.xlsx`, wb: await buildAnimal(X, db, a, now, chartPng) });
    const name = `animals_${now}.zip`;
    await saveZip(files, name);
    return `${name} (${files.length} files)`;
  };

  // summary
  const [f, setF] = useState<Filters>({});
  const options = (k: string) => [...new Set(db.animals.map((a) => a[k]).filter(Boolean))].sort() as string[];
  const matching = filterAnimals(db, f);
  const Select = ({ k, label }: { k: 'project' | 'group' | 'task_group' | 'status'; label: string }) => (
    <Field label={label}>
      <select value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value || undefined })}>
        <option value="">All</option>
        {options(k).map((o) => <option key={o}>{o}</option>)}
      </select>
    </Field>
  );

  const [week, setWeek] = useState(() => weekStart(now));

  return (
    <div className="page">
      <h1>Export to Excel</h1>
      <p className="muted">Files hold values only and are correct as of the moment you export. Dates are dd-mm-yy.</p>
      {msg && <p className={msg.startsWith('Export failed') ? 'error' : ''}><b>{msg}</b></p>}

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Animal pages</h2>
        <p className="muted">Per animal: Summary, Timeline (planned and done), Open analyses, Weight with the chart.</p>
        <div className="row" style={{ marginBottom: 8 }}>
          <button className="small" onClick={() => setPicked(new Set(db.animals.filter((a) => a.status === 'active').map((a) => a.id)))}>Active</button>
          <button className="small" onClick={() => setPicked(new Set(db.animals.filter(isAlive).map((a) => a.id)))}>All living</button>
          <button className="small" onClick={() => setPicked(new Set(db.animals.map((a) => a.id)))}>Everyone</button>
          <button className="small" onClick={() => setPicked(new Set())}>None</button>
          <span className="muted">{picked.size} chosen</span>
        </div>
        <div className="picklist">
          {candidates.map((a: Row) => (
            <label key={a.id} className={isAlive(a) ? '' : 'muted'}>
              <input type="checkbox" checked={picked.has(a.id)} onChange={() => toggle(a.id)} /> {a.name}
            </label>
          ))}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <label><input type="radio" checked={mode === 'each'} onChange={() => setMode('each')} /> A file per animal{picked.size > 1 ? ' (in one zip)' : ''}</label>
          <label><input type="radio" checked={mode === 'one'} onChange={() => setMode('one')} /> One file, a sheet per animal</label>
          <span className="spacer" />
          <button className="primary" disabled={!picked.size || !!busy} onClick={run('animals', exportAnimals)}>{busy === 'animals' ? 'Working…' : 'Export animal pages'}</button>
        </div>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Summary table</h2>
        <p className="muted">One row per animal, plus a count of status by group.</p>
        <div className="form">
          <Select k="project" label="Project" /><Select k="group" label="Group" /><Select k="task_group" label="Task group" /><Select k="status" label="Status" />
          <label style={{ alignSelf: 'end' }}><input type="checkbox" checked={!!f.alive} onChange={(e) => setF({ ...f, alive: e.target.checked || undefined })} /> living animals only</label>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <span className="muted">{matching.length} of {db.animals.length} animals</span>
          <span className="spacer" />
          <button className="primary" disabled={!matching.length || !!busy} onClick={run('summary', async () => {
            const name = `animals_summary_${now}.xlsx`;
            await saveWorkbook(buildSummary(await loadExcel(), db, matching, now), name);
            return name;
          })}>{busy === 'summary' ? 'Working…' : 'Export summary'}</button>
        </div>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Surgeries and viruses</h2>
        <p className="muted">Sheets: Viruses (stock and expression counts, Cre left out of the counts), Surgeries (full log), Dilutions (which animal got which Cre dilution), Rejections.</p>
        <div className="row">
          <span className="spacer" />
          <button className="primary" disabled={!!busy} onClick={run('surg', async () => {
            const name = `surgeries_viruses_${now}.xlsx`;
            await saveWorkbook(buildSurgeriesViruses(await loadExcel(), db), name);
            return name;
          })}>{busy === 'surg' ? 'Working…' : 'Export surgeries and viruses'}</button>
        </div>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Weekly schedule</h2>
        <p className="muted">The home board for one week, Sunday to Saturday, with open shared tasks underneath.</p>
        <div className="row">
          <Field label="Any day in the week"><DateInput value={week} onChange={(e) => e.target.value && setWeek(weekStart(e.target.value))} /></Field>
          <span className="muted">Week of {fmt(week)}</span>
          <span className="spacer" />
          <button className="primary" disabled={!!busy} onClick={run('week', async () => {
            const name = `week_${week}.xlsx`;
            await saveWorkbook(buildWeek(await loadExcel(), db, week), name);
            return name;
          })}>{busy === 'week' ? 'Working…' : 'Export week'}</button>
        </div>
      </div>

      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Full backup</h2>
        <p className="muted">Everything as it is right now, one sheet per table. The daily OneDrive backup holds the same tables, plus a few calculated columns for reading.</p>
        <div className="row">
          <span className="spacer" />
          <button className="primary" disabled={!!busy} onClick={run('backup', async () => {
            const name = `animals_backup_${now}.xlsx`;
            await saveWorkbook(buildBackup(await loadExcel(), await fullDb()), name);
            return name;
          })}>{busy === 'backup' ? 'Working…' : 'Export full backup'}</button>
        </div>
      </div>
    </div>
  );
}
