import { useEffect, useState } from 'react';
import { Op } from '../lib/ops';
import { useStore } from '../store';

interface Prepared { title: string; made_at: string; summary: string[]; notes: string[]; ops: Op[] }

/**
 * Review and apply a batch of changes that was prepared on this computer
 * (for example from an updated workbook). Only reachable where the local dev
 * server runs. The whole batch is saved in one step, or not at all, under the
 * signed-in member's name.
 */
export default function ApplyPending() {
  const { apply, user, cloud } = useStore();
  const [p, setP] = useState<Prepared | null | undefined>(undefined);
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');

  useEffect(() => {
    fetch('/api/pending').then(async (r) => setP(r.ok ? await r.json() : null)).catch(() => setP(null));
  }, []);

  if (p === undefined) return <div className="page"><p>Loading…</p></div>;
  if (p === null) return <div className="page"><h1>Prepared changes</h1><p className="muted">Nothing is waiting to be applied.</p></div>;

  const count = (op: string, table: string) => p.ops.filter((o) => o.op === op && o.table === table).length;
  const go = async () => {
    setState('working');
    const ok = await apply(p.ops);
    if (ok) await fetch('/api/pending', { method: 'POST' }).catch(() => undefined);
    setState(ok ? 'done' : 'failed');
  };

  return (
    <div className="page">
      <h1>Prepared changes</h1>
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>{p.title}</h2>
        <p className="muted">Prepared {p.made_at.replace('T', ' ')} · will be saved to {cloud ? 'the shared database' : 'the file on this computer'} as <b>{user}</b></p>
        <ul>{p.summary.map((s) => <li key={s}>{s}</li>)}</ul>
        <p>
          Sessions: {count('update', 'sessions')} changed, {count('insert', 'sessions')} added, {count('delete', 'sessions')} removed.
          {' '}Analysis checks: {count('insert', 'checks')} added, {count('delete', 'checks')} removed.
        </p>
        {p.notes.length > 0 && (
          <>
            <h2>Read before applying</h2>
            <ul>{p.notes.map((s) => <li key={s} dir="auto" className={s.includes('REMOVES') ? 'error' : ''}>{s}</li>)}</ul>
          </>
        )}
        {state === 'done' ? (
          <p><b>Applied. {p.ops.length} changes saved.</b></p>
        ) : (
          <div className="row">
            <span className="spacer" />
            {state === 'failed' && <span className="error">Nothing was saved. See the message at the top.</span>}
            <button className="primary" disabled={state === 'working'} onClick={go}>{state === 'working' ? 'Applying…' : `Apply ${p.ops.length} changes`}</button>
          </div>
        )}
      </div>
    </div>
  );
}
