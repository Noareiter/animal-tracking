import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Status } from '../components/ui';
import { Row, isAlive } from '../lib/ops';
import { useStore } from '../store';

export default function Cages() {
  const { db, apply } = useStore();
  const [num, setNum] = useState('');
  const [err, setErr] = useState('');
  const alive = db.animals.filter(isAlive);
  // only animals that came in through the surgery log can be housed
  const homeless = alive.filter((a) => !a.cage_id && !a.historical);
  const inCage = (id: string) => alive.filter((a) => a.cage_id === id);
  const used = db.cages.filter((c) => inCage(c.id).length > 0 || c.fresh);
  const byNumber = (a: Row, b: Row) => a.id.localeCompare(b.id, undefined, { numeric: true });

  const add = async () => {
    const id = num.trim();
    if (!id) return;
    if (db.cages.some((c) => c.id === id)) return setErr(`Cage ${id} already exists. Numbers are never reused.`);
    await apply([{ op: 'insert', table: 'cages', row: { id, fresh: true } }]);
    setNum('');
    setErr('');
  };
  const assign = (animalId: string, cageId: string | null) =>
    apply([
      { op: 'update', table: 'animals', id: animalId, patch: { cage_id: cageId } },
      ...(cageId ? [{ op: 'update' as const, table: 'cages', id: cageId, patch: { fresh: false } }] : []),
    ]);

  return (
    <div className="page">
      <h1>Cages</h1>
      <div className="panel">
        <span className="stat"><b>{alive.filter((a) => a.cage_id).length}</b>mice housed</span>
        <span className="stat"><b>{used.filter((c) => inCage(c.id).length).length}</b>cages in use</span>
        <span className="stat"><b className={homeless.length ? 'error' : ''}>{homeless.length}</b>alive, no cage</span>
      </div>
      <div className="row" style={{ marginBottom: 14 }}>
        <input placeholder="New cage (SAP number)" value={num} onChange={(e) => setNum(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button onClick={add}>Add cage</button>
        {err && <span className="error">{err}</span>}
      </div>
      <div className="cards">
        {[...used].sort(byNumber).map((c) => (
          <div key={c.id} className="card">
            <h3>Cage {c.id}</h3>
            {inCage(c.id).sort(byNumber).map((a) => (
              <div key={a.id} className="row" style={{ marginBottom: 4 }}>
                <Link to={`/animals/${a.id}`}><b>{a.name}</b></Link>
                <Status value={a.status} />
                <span className="spacer" />
                <button className="small" title="Only to fix a typing mistake" onClick={() => window.confirm(`Take ${a.name} out of cage ${c.id}? Use this only to fix a mistake.`) && assign(a.id, null)}>✕</button>
              </div>
            ))}
            {inCage(c.id).length === 0 && <p className="muted">Empty</p>}
            {homeless.length > 0 && (
              <select value="" onChange={(e) => e.target.value && assign(e.target.value, c.id)} style={{ marginTop: 6, width: '100%' }}>
                <option value="">+ add animal…</option>
                {[...homeless].sort(byNumber).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.status})</option>)}
              </select>
            )}
          </div>
        ))}
      </div>
      {homeless.length > 0 && (
        <>
          <h2>Alive, no cage</h2>
          <p>{[...homeless].sort(byNumber).map((a) => <span key={a.id} style={{ marginRight: 12 }}><Link to={`/animals/${a.id}`}>{a.name}</Link> <Status value={a.status} /></span>)}</p>
        </>
      )}
      <p className="muted">Animals that ended (dead, sacrificed, ended, completed, transferred, rejected) leave the board on their own. Empty cages disappear but stay in the record.</p>
    </div>
  );
}
