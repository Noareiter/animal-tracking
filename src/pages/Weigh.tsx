import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { num, pct } from '../components/ui';
import { fmt, today } from '../lib/dates';
import { Op, isAlive, uid } from '../lib/ops';
import { DateInput } from '../components/DateInput';
import { useStore } from '../store';

/** Weigh every living animal in one go: made for the phone in the animal room. */
export default function Weigh() {
  const { db, apply } = useStore();
  const [date, setDate] = useState(today());
  const [vals, setVals] = useState<Record<string, { w: string; f: string }>>({});
  const [saved, setSaved] = useState(0);

  const rows = useMemo(() => db.animals.filter((a) => isAlive(a) && !a.historical).map((a) => {
    const all = [
      ...db.weights.filter((w) => w.animal_id === a.id).map((w) => ({ date: w.date as string, weight: w.weight as number })),
      ...db.sessions.filter((s) => s.animal_id === a.id && s.weight != null).map((s) => ({ date: s.date as string, weight: s.weight as number })),
    ].sort((x, y) => x.date.localeCompare(y.date));
    return { a, last: all[all.length - 1] };
  }).sort((x, y) => (x.a.cage_id ?? 'zz').localeCompare(y.a.cage_id ?? 'zz', undefined, { numeric: true }) || x.a.id.localeCompare(y.a.id, undefined, { numeric: true })), [db]);

  const set = (id: string, k: 'w' | 'f', v: string) => setVals({ ...vals, [id]: { w: vals[id]?.w ?? '', f: vals[id]?.f ?? '', [k]: v } });
  const filled = rows.filter(({ a }) => num(vals[a.id]?.w ?? '') != null);
  const save = async () => {
    const ops: Op[] = filled.map(({ a }) => ({
      op: 'insert', table: 'weights',
      row: { id: uid('W'), animal_id: a.id, date, weight: num(vals[a.id].w), food: num(vals[a.id].f ?? '') ?? a.food_per_day ?? null, note: null },
    }));
    await apply(ops);
    setSaved(ops.length);
    setVals({});
  };

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Quick weigh</h1>
        <DateInput value={date} onChange={(e) => setDate(e.target.value)} />
        <span className="spacer" />
        {saved > 0 && filled.length === 0 && <span className="muted">{saved} weights saved.</span>}
        <button className="primary" disabled={!filled.length} onClick={save}>Save {filled.length || ''} weights</button>
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Cage</th><th>Animal</th><th>Last weight</th><th>Weight (g)</th><th>% of start</th><th>Food (g)</th></tr></thead>
          <tbody>
            {rows.map(({ a, last }) => {
              const w = num(vals[a.id]?.w ?? '');
              const ratio = w != null && a.start_weight ? w / a.start_weight : null;
              return (
                <tr key={a.id}>
                  <td>{a.cage_id}</td>
                  <td><Link to={`/animals/${a.id}`}><b>{a.name}</b></Link></td>
                  <td className="muted">{last ? `${last.weight} g · ${fmt(last.date)}` : ''}</td>
                  <td><input type="number" inputMode="decimal" step="0.01" value={vals[a.id]?.w ?? ''} onChange={(e) => set(a.id, 'w', e.target.value)} /></td>
                  <td className={ratio != null && ratio < 0.9 ? 'error' : ''}>{ratio != null ? pct(ratio) : ''}{ratio != null && ratio < 0.8 ? ' below 20% limit' : ratio != null && ratio < 0.9 ? ' below 10% limit' : ''}</td>
                  <td><input type="number" inputMode="decimal" step="0.01" placeholder={a.food_per_day ?? ''} value={vals[a.id]?.f ?? ''} onChange={(e) => set(a.id, 'f', e.target.value)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
