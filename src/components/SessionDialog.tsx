import { useState } from 'react';
import { DAY_NAMES, addWorkDays, fmt, weekday } from '../lib/dates';
import { Op, Row, checkOps, uncheckOps } from '../lib/ops';
import { label } from '../lib/schedule';
import { useStore } from '../store';
import { DateInput } from './DateInput';
import { Field, Modal, num, txt } from './ui';

/** Fill in what happened in one session. Dates are changed in the plan editor, not here. */
export function SessionDialog({ session, onClose, onMove }: { session: Row; onClose: () => void; onMove?: (date: string) => void }) {
  const { db, apply, user, list } = useStore();
  const [f, setF] = useState({
    weight: session.weight?.toString() ?? '',
    food: session.food?.toString() ?? '',
    success: session.success != null ? String(Math.round(session.success * 100)) : '',
    recorded: session.recorded == null ? '' : session.recorded ? 'yes' : 'no',
    who: session.who ?? user ?? '',
    path: session.path ?? '',
    comments: session.comments ?? '',
  });
  const [moveDate, setMoveDate] = useState<string>(session.date);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  // A session is "done" only when someone says so here. Typing a weight or a
  // comment and pressing Save leaves it as it was; its analysis checks appear
  // only when it is marked done, and the untouched ones go away if it is unmarked.
  const save = async (done: boolean) => {
    const s = num(f.success);
    const patch: Row = {
      weight: num(f.weight), food: num(f.food), success: s == null ? null : s / 100,
      recorded: f.recorded === '' ? null : f.recorded === 'yes',
      who: txt(f.who), path: txt(f.path), comments: txt(f.comments), done,
    };
    const ops: Op[] = [{ op: 'update', table: 'sessions', id: session.id, patch }];
    if (done) ops.push(...checkOps(db, session));
    else ops.push(...uncheckOps(db, session));
    await apply(ops);
    onClose();
  };

  return (
    <Modal title={`${session.animal_id} · ${label(session as any)}`} onClose={onClose}>
      <p className="muted">
        {DAY_NAMES[weekday(session.date)]} {fmt(session.date)} · {session.phase}
        {' · '}<b className={session.done ? '' : 'error'}>{session.done ? 'marked done' : 'not marked done'}</b>
      </p>
      <div className="form">
        <Field label="Weight (g)"><input type="number" step="0.01" value={f.weight} onChange={set('weight')} autoFocus /></Field>
        <Field label="Food (g)"><input type="number" step="0.01" value={f.food} onChange={set('food')} /></Field>
        <Field label="Success %"><input type="number" min="0" max="100" value={f.success} onChange={set('success')} /></Field>
        <Field label="Recorded">
          <select value={f.recorded} onChange={set('recorded')}>
            <option value="">—</option><option>yes</option><option>no</option>
          </select>
        </Field>
        <Field label="Who">
          <input value={f.who} onChange={set('who')} list="users" />
          <datalist id="users">{list('Users').map((u) => <option key={u} value={u} />)}</datalist>
        </Field>
        <Field label="Path" wide><input value={f.path} onChange={set('path')} /></Field>
        <Field label="Comments" wide><textarea dir="auto" value={f.comments} onChange={set('comments')} /></Field>
      </div>
      {onMove && !session.done && (
        <div className="row" style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
          <button onClick={() => onMove(addWorkDays(session.date, 1))} title="Next work day; the rest of the plan follows">Postpone 1 day…</button>
          <span className="muted">or move to:</span>
          <DateInput value={moveDate} onChange={(e) => e.target.value && setMoveDate(e.target.value)} />
          <button disabled={moveDate === session.date} onClick={() => onMove(moveDate)}>Preview move…</button>
        </div>
      )}
      <div className="actions">
        <button onClick={onClose}>Cancel</button>
        {session.done ? (
          <>
            <button onClick={() => save(false)} title="Back to planned; analysis checks nobody touched are removed">Mark as not done</button>
            <button className="primary" onClick={() => save(true)}>Save</button>
          </>
        ) : (
          <>
            <button onClick={() => save(false)} title="Keep what was typed; the session stays not done">Save, not done yet</button>
            <button className="primary" onClick={() => save(true)} title="Marks the session done and adds its analysis checks">Save and mark done</button>
          </>
        )}
      </div>
    </Modal>
  );
}
