import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Status } from '../components/ui';
import { fmt, today } from '../lib/dates';
import { isAlive, openChecks } from '../lib/ops';
import { useStore } from '../store';

export default function Animals() {
  const { db } = useStore();
  const [show, setShow] = useState<'current' | 'all' | 'historical'>('current');
  const [q, setQ] = useState('');

  const rows = useMemo(() => {
    const open = new Map<string, number>();
    for (const c of openChecks(db, today())) open.set(c.animal_id, (open.get(c.animal_id) ?? 0) + 1);
    const last = new Map<string, string>();
    for (const s of db.sessions) if (s.done && (last.get(s.animal_id) ?? '') < s.date) last.set(s.animal_id, s.date);
    const surg = new Map<string, string>();
    for (const s of db.surgeries) if ((surg.get(s.animal_id) ?? '') < (s.date ?? '')) surg.set(s.animal_id, s.date);
    return db.animals
      .filter((a) => (show === 'all' ? true : show === 'current' ? isAlive(a) : a.historical))
      .filter((a) => !q || `${a.name} ${a.project} ${a.group} ${a.task_group} ${a.status}`.toLowerCase().includes(q.toLowerCase()))
      .map((a) => ({ a, open: open.get(a.id) ?? 0, last: last.get(a.id) ?? a.legacy_last_session_date, surgery: surg.get(a.id) }))
      .sort((x, y) => (y.surgery ?? '').localeCompare(x.surgery ?? '') || x.a.id.localeCompare(y.a.id, undefined, { numeric: true }));
  }, [db, show, q]);

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Animals</h1>
        <span className="muted">{rows.length} shown of {db.animals.length}</span>
        <span className="spacer" />
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
          <option value="current">Current (alive)</option>
          <option value="all">All</option>
          <option value="historical">Historical (no surgery record)</option>
        </select>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>ID</th><th>Status</th><th>Project</th><th>Group</th><th>Task group</th><th>Cage</th>
              <th>Surgery</th><th>Last session</th><th>Open analyses</th><th>Remark</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ a, open, last, surgery }) => (
              <tr key={a.id}>
                <td><Link to={`/animals/${a.id}`}><b>{a.name}</b></Link></td>
                <td><Status value={a.status} /></td>
                <td>{a.project}</td>
                <td>{a.group}</td>
                <td>{a.task_group}</td>
                <td>{isAlive(a) ? a.cage_id : ''}</td>
                <td>{fmt(surgery)}</td>
                <td>{fmt(last)}</td>
                <td className="num">{open || ''}</td>
                <td className="note" dir="auto">{a.rejection_reason ? `${a.rejection_reason}. ` : ''}{a.remark ?? a.notes ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
