import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { SessionDialog } from '../components/SessionDialog';
import { phaseClass, txt } from '../components/ui';
import { DAY_NAMES, addDays, fmt, fmtShort, isWorkday, today, weekStart } from '../lib/dates';
import { Row, inExperiment, uid } from '../lib/ops';
import { Pending, Preview, usePlanSave } from '../components/PlanPreview';
import { PlanItem, label, moveTo, setDateOnly } from '../lib/schedule';
import { DateInput } from '../components/DateInput';
import { loadExcel, saveWorkbook } from '../lib/download';
import { buildWeek } from '../lib/excel';
import { useStore } from '../store';

export default function Week() {
  const { db } = useStore();
  const [start, setStart] = useState(() => weekStart(today()));
  const [open, setOpen] = useState<Row | null>(null);
  const [pending, setPending] = useState<(Pending & { animalId: string }) | null>(null);
  const [drag, setDrag] = useState<Row | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const savePlan = usePlanSave();

  // Moving a session here is the same change as on the animal page: the rest of
  // that animal's plan follows, and nothing is saved before the preview is confirmed.
  const askMove = (s: Row, date: string) => {
    if (s.done || date === s.date) return;
    const plan = db.sessions.filter((x) => x.animal_id === s.animal_id).sort((a, b) => a.seq - b.seq) as PlanItem[];
    const idx = plan.findIndex((x) => x.id === s.id);
    if (idx < 0) return;
    setOpen(null);
    setPending({ animalId: s.animal_id, title: `Move ${name(s.animal_id)} ${label(s as any)} to ${fmt(date)}`, before: plan, after: moveTo(plan, idx, date), alone: setDateOnly(plan, idx, date) });
  };
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(start, i)), [start]);
  const now = today();

  const byAnimal = useMemo(() => {
    const m = new Map<string, Row[]>();
    const living = new Set(db.animals.filter(inExperiment).map((a) => a.id));
    for (const s of db.sessions) {
      if (s.date < days[0] || s.date > days[6] || !living.has(s.animal_id)) continue;
      if (!m.has(s.animal_id)) m.set(s.animal_id, []);
      m.get(s.animal_id)!.push(s);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  }, [db.sessions, db.animals, days]);
  const surgeries = db.surgeries.filter((s) => s.date >= days[0] && s.date <= days[6]);
  const name = (id: string) => db.animals.find((a) => a.id === id)?.name ?? id;

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Week of {fmt(start)}</h1>
        <span className="spacer" />
        <button onClick={() => setStart(addDays(start, -7))}>← Previous</button>
        <button onClick={() => setStart(weekStart(now))}>This week</button>
        <button onClick={() => setStart(addDays(start, 7))}>Next →</button>
        <button onClick={async () => saveWorkbook(buildWeek(await loadExcel(), db, start), `week_${start}.xlsx`)}>Export week</button>
      </div>
      <OpenAnalyses />
      <div className="scroll">
        <table className="board">
          <thead>
            <tr>
              <th style={{ width: 90 }}>Animal</th>
              {days.map((d, i) => (
                <th key={d} className={'day' + (d === now ? ' now' : '') + (isWorkday(d) ? '' : ' weekend')}>
                  {DAY_NAMES[i]} {fmtShort(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {byAnimal.map(([id, list]) => (
              <tr key={id}>
                <td className="animal"><Link to={`/animals/${id}`}>{name(id)}</Link></td>
                {days.map((d) => (
                  <td
                    key={d}
                    className={(isWorkday(d) ? '' : 'weekend') + (drag?.animal_id === id && over === `${id}|${d}` && drag.date !== d ? ' drop' : '')}
                    onDragOver={(e) => {
                      if (drag?.animal_id !== id) return;
                      e.preventDefault();
                      if (over !== `${id}|${d}`) setOver(`${id}|${d}`);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (drag?.animal_id === id) askMove(drag, d);
                      setDrag(null);
                      setOver(null);
                    }}
                  >
                    {list.filter((s) => s.date === d).sort((a, b) => a.seq - b.seq).map((s) => (
                      <button
                        key={s.id}
                        className={`cell ${phaseClass(s.phase)}${s.done ? ' done' : ''}${!isWorkday(d) && !s.done ? ' warn' : ''}`}
                        title={s.done ? 'Done. Open to edit' : !isWorkday(d) ? 'Falls on a weekend: drag it to another day, or open it' : 'Drag to another day to move it, or open to fill in'}
                        draggable={!s.done}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', s.id);
                          setDrag(s);
                        }}
                        onDragEnd={() => {
                          setDrag(null);
                          setOver(null);
                        }}
                        onClick={() => setOpen(s)}
                      >
                        {label(s as any)}
                        {s.who && <span className="who">{s.who}</span>}
                      </button>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
            {surgeries.length > 0 && (
              <tr>
                <td className="animal">Surgeries</td>
                {days.map((d) => (
                  <td key={d} className={isWorkday(d) ? '' : 'weekend'}>
                    {surgeries.filter((s) => s.date === d).map((s) => (
                      <span key={s.id} className="cell surgery">{name(s.animal_id)}{s.surgeon && <span className="who">{s.surgeon}</span>}</span>
                    ))}
                  </td>
                ))}
              </tr>
            )}
            {byAnimal.length === 0 && surgeries.length === 0 && (
              <tr><td colSpan={8} className="muted">Nothing planned this week.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Tasks />
      <p className="muted">Drag a planned session to another day in its row to move it; the rest of that animal's plan follows. You see the new dates before anything is saved. For a day outside this week, open the session and use "Move to another day".</p>
      {open && <SessionDialog session={open} onClose={() => setOpen(null)} onMove={(date) => askMove(open, date)} />}
      {pending && (
        <Preview
          pending={pending}
          onCancel={() => setPending(null)}
          onConfirm={async (final) => {
            await savePlan(pending.animalId, pending, final);
            setPending(null);
          }}
        />
      )}
    </div>
  );
}

/** Every analysis still to do, across all animals, folded away until opened. */
function OpenAnalyses() {
  const { db, apply, user } = useStore();
  const groups = useMemo(() => {
    const sessions = new Map(db.sessions.map((s) => [s.id, s]));
    const byAnimal = new Map<string, { session: Row; checks: Row[] }[]>();
    for (const c of db.checks) {
      if (c.done || c.removed) continue;
      const s = sessions.get(c.session_id);
      if (!s) continue;
      const list = byAnimal.get(s.animal_id) ?? [];
      let item = list.find((x) => x.session.id === s.id);
      if (!item) list.push((item = { session: s, checks: [] }));
      item.checks.push(c);
      byAnimal.set(s.animal_id, list);
    }
    const regions = (db.regions ?? []).filter((r) => r.sampling_done && !r.spinetrack_done);
    const ids = [...new Set([...byAnimal.keys(), ...regions.map((r) => r.animal_id as string)])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return ids.map((id) => ({
      id,
      name: db.animals.find((a) => a.id === id)?.name ?? id,
      items: (byAnimal.get(id) ?? []).sort((a, b) => a.session.date.localeCompare(b.session.date)),
      regions: regions.filter((r) => r.animal_id === id),
    }));
  }, [db.checks, db.sessions, db.regions, db.animals]);
  const total = groups.reduce((n, g) => n + g.items.reduce((m, i) => m + i.checks.length, 0) + g.regions.length, 0);
  const stamp = () => ({ by: user || 'unknown', at: new Date().toISOString() });
  const tick = (c: Row) => apply([{ op: 'update', table: 'checks', id: c.id, patch: { done: true, done_by: stamp().by, done_at: stamp().at } }]);
  const tickRegion = (r: Row) => apply([{ op: 'update', table: 'regions', id: r.id, patch: { spinetrack_done: true, spinetrack_by: stamp().by, spinetrack_at: stamp().at } }]);

  return (
    <details className="fold">
      <summary>Open analyses <span className="pill">{total}</span> <span className="muted">{groups.length} animals</span></summary>
      {total === 0 ? (
        <p className="muted">Nothing waiting.</p>
      ) : (
        groups.map((g) => (
          <details key={g.id} className="fold inner">
            <summary>
              <Link to={`/animals/${g.id}`}><b>{g.name}</b></Link>{' '}
              <span className="pill">{g.items.reduce((m, i) => m + i.checks.length, 0) + g.regions.length}</span>
            </summary>
            <table>
              <tbody>
                {g.items.map(({ session: s, checks }) => (
                  <tr key={s.id}>
                    <td style={{ whiteSpace: 'nowrap', width: 90 }}>{fmt(s.date)}</td>
                    <td style={{ width: 230 }}><span className={'pill ' + phaseClass(s.phase)}>{label(s as any)}</span></td>
                    <td className="checks">
                      {checks.map((c) => (
                        <label key={c.id}><input type="checkbox" checked={false} onChange={() => tick(c)} /> {c.name}</label>
                      ))}
                    </td>
                  </tr>
                ))}
                {g.regions.map((r) => (
                  <tr key={r.id}>
                    <td />
                    <td dir="auto">Region: {r.name}</td>
                    <td className="checks"><label><input type="checkbox" checked={false} onChange={() => tickRegion(r)} /> SpineTrack over time</label></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ))
      )}
    </details>
  );
}

function Tasks() {
  const { db, apply, user } = useStore();
  const now = today();
  const [t, setT] = useState({ task: '', owner: user, due: '' });
  const [all, setAll] = useState(false);
  const rows = db.tasks.filter((x) => all || !x.done);
  const add = async () => {
    if (!txt(t.task)) return;
    await apply([{ op: 'insert', table: 'tasks', row: { id: uid('T'), task: t.task.trim(), owner: txt(t.owner ?? ''), added: now, due: txt(t.due), done: false, notes: null } }]);
    setT({ task: '', owner: user, due: '' });
  };
  return (
    <>
      <div className="row">
        <h2>Shared tasks</h2>
        <span className="muted">{db.tasks.filter((x) => !x.done).length} open</span>
        <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> show done</label>
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Done</th><th>Task</th><th>Owner</th><th>Added</th><th>Due</th><th /></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.id} className={x.done ? 'planned' : ''}>
                <td><input type="checkbox" checked={!!x.done} onChange={(e) => apply([{ op: 'update', table: 'tasks', id: x.id, patch: { done: e.target.checked } }])} /></td>
                <td className="note" dir="auto">{x.task}</td>
                <td>{x.owner}</td>
                <td>{fmt(x.added)}</td>
                <td className={!x.done && x.due && x.due < now ? 'error' : ''}>{fmt(x.due)}</td>
                <td><button className="small danger" onClick={() => window.confirm('Delete this task?') && apply([{ op: 'delete', table: 'tasks', id: x.id }])}>Delete</button></td>
              </tr>
            ))}
            <tr>
              <td />
              <td><input dir="auto" style={{ width: '100%' }} placeholder="New task" value={t.task} onChange={(e) => setT({ ...t, task: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && add()} /></td>
              <td><input style={{ width: 100 }} placeholder="Owner" value={t.owner ?? ''} onChange={(e) => setT({ ...t, owner: e.target.value })} /></td>
              <td />
              <td><DateInput value={t.due} onChange={(e) => setT({ ...t, due: e.target.value })} /></td>
              <td><button className="small" onClick={add}>Add</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
