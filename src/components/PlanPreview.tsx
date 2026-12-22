import { useMemo, useState } from 'react';
import { fmt, isWorkday } from '../lib/dates';
import { Op, planOps } from '../lib/ops';
import { PlanItem, applyOverrides, diff } from '../lib/schedule';
import { useStore } from '../store';
import { DateInput } from './DateInput';
import { Modal } from './ui';

/** A plan change waiting for the user to confirm it. */
export interface Pending {
  title: string;
  before: PlanItem[];
  after: PlanItem[];
  extra?: Op[];
}

/** Saves a confirmed plan change: the new dates, checks of removed sessions, and an undo snapshot. */
export function usePlanSave() {
  const { db, apply, user } = useStore();
  return async (animalId: string, pending: Pending, final: PlanItem[]) => {
    const gone = new Set(pending.before.filter((b) => !final.some((f) => f.id === b.id)).map((b) => b.id));
    await apply([
      ...planOps(pending.before, final),
      ...db.checks.filter((c) => gone.has(c.session_id)).map((c) => ({ op: 'delete' as const, table: 'checks', id: c.id })),
      { op: 'insert', table: 'plan_undo', row: { id: animalId, sessions: pending.before, title: pending.title, by: user || 'unknown', at: new Date().toISOString() } },
      ...(pending.extra ?? []),
    ]);
  };
}

/** Shows what a plan change does before it is saved; dates can be edited by hand here. */
export function Preview({ pending, onCancel, onConfirm }: { pending: Pending; onCancel: () => void; onConfirm: (final: PlanItem[]) => void }) {
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const final = useMemo(() => applyOverrides(pending.after, overrides), [pending.after, overrides]);
  const changes = diff(pending.before, final);
  const moved = changes.filter((c) => c.kind === 'moved').length;
  const end = (p: PlanItem[]) => p[p.length - 1]?.date;
  return (
    <Modal title={pending.title} onClose={onCancel} wide>
      <p>
        {changes.filter((c) => c.kind === 'added').length} added · {changes.filter((c) => c.kind === 'removed').length} removed · {moved} moved.
        {' '}Plan ends {fmt(end(final))}{end(pending.before) && end(pending.before) !== end(final) ? ` (was ${fmt(end(pending.before))})` : ''}.
      </p>
      <div className="scroll" style={{ maxHeight: '50vh', overflowY: 'auto' }}>
        <table>
          <thead><tr><th>Session</th><th>Was</th><th>New date</th><th /></tr></thead>
          <tbody>
            {changes.map((c) => {
              const item = final.find((f) => f.id === c.id);
              return (
                <tr key={c.id}>
                  <td>{c.step}</td>
                  <td>{fmt(c.from)}</td>
                  <td>
                    {c.to && item && !item.done ? (
                      <DateInput value={item.date} onChange={(e) => e.target.value && setOverrides({ ...overrides, [c.id]: e.target.value })} />
                    ) : fmt(c.to)}
                    {c.to && item && !isWorkday(item.date) && <span className="error"> weekend</span>}
                  </td>
                  <td className="muted">{c.kind}</td>
                </tr>
              );
            })}
            {changes.length === 0 && <tr><td colSpan={4} className="muted">Nothing changes.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted">Change a date here to set it by hand; later sessions follow it.</p>
      <div className="actions">
        <button onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={changes.length === 0} onClick={() => onConfirm(final)}>Confirm</button>
      </div>
    </Modal>
  );
}
