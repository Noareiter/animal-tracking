import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { SessionDialog } from '../components/SessionDialog';
import { WeightChart, WeightPoint } from '../components/WeightChart';
import { Field, Modal, Status, num, pct, phaseClass, txt } from '../components/ui';
import { DAY_NAMES, addDays, addWorkDays, daysBetween, fmt, isWorkday, today, weekday } from '../lib/dates';
import { Op, Row, isAlive, planOps, uid } from '../lib/ops';
import { ManualEdit, PlanItem, appendPlan, generatePlan, insertAfter, label, manualEdit, moveTo, removeAt, setDateOnly } from '../lib/schedule';
import { DateInput } from '../components/DateInput';
import { Pending, Preview, usePlanSave } from '../components/PlanPreview';
import { chartPng, loadExcel, saveWorkbook } from '../lib/download';
import { buildAnimal } from '../lib/excel';
import { END_REASONS, TimePoint, isSpines, slotKeys } from '../lib/results';
import { useStore } from '../store';

export default function Animal() {
  const { id = '' } = useParams();
  const { db, apply, user, list } = useStore();
  const a = db.animals.find((x) => x.id === id);
  const now = today();
  const [fill, setFill] = useState<Row | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [dialog, setDialog] = useState<null | { kind: 'add' | 'move'; idx: number } | { kind: 'edit' | 'decide' | 'plan' | 'recall' | 'manual' }>(null);
  const [showAll, setShowAll] = useState(false);

  const plan = useMemo(
    () => (db.sessions.filter((s) => s.animal_id === id).sort((x, y) => x.seq - y.seq) as PlanItem[]),
    [db.sessions, id],
  );
  const checks = useMemo(() => db.checks.filter((c) => c.animal_id === id), [db.checks, id]);
  const weights = useMemo(() => db.weights.filter((w) => w.animal_id === id), [db.weights, id]);
  const regions = useMemo(() => (db.regions ?? []).filter((r) => r.animal_id === id), [db.regions, id]);
  const surgeries = useMemo(() => db.surgeries.filter((s) => s.animal_id === id).sort((x, y) => (x.date ?? '').localeCompare(y.date ?? '')), [db.surgeries, id]);
  const undo = (db.plan_undo ?? []).find((u) => u.id === id);

  const points = useMemo<WeightPoint[]>(() => {
    const m = new Map<string, WeightPoint>();
    for (const w of weights) m.set(w.date, { date: w.date, weight: w.weight, labels: [], phase: null });
    for (const s of plan) if (s.done && s.weight != null) m.set(s.date, { date: s.date, weight: s.weight as number, labels: [], phase: s.phase });
    for (const s of plan) {
      const p = s.done ? m.get(s.date) : undefined;
      if (p) {
        p.labels.push(label(s));
        p.phase = p.phase ?? s.phase;
      }
    }
    return [...m.values()].sort((x, y) => x.date.localeCompare(y.date));
  }, [plan, weights]);

  if (!a) return <div className="page"><p>No animal with ID {id}. <Link to="/animals">Back to the list</Link></p></div>;

  const surgery = surgeries[surgeries.length - 1];
  const lastW = points[points.length - 1];
  const ratio = a.start_weight && lastW ? lastW.weight / a.start_weight : null;
  // only sessions that really happened: marked done and not in the future
  const openSessions = plan.filter((s) => s.done && s.date <= now && checks.some((c) => c.session_id === s.id && !c.done && !c.removed));
  const firstFuture = plan.findIndex((s) => !s.done && s.date >= now);
  const visible = showAll ? plan : plan.filter((_, i) => firstFuture < 0 || i >= Math.max(firstFuture - 8, 0) || plan.length <= 25);
  const hidden = plan.length - visible.length;

  const stamp = () => ({ by: user || 'unknown', at: new Date().toISOString() });
  const setCheck = (c: Row, done: boolean) =>
    apply([{ op: 'update', table: 'checks', id: c.id, patch: { done, done_by: done ? stamp().by : null, done_at: done ? stamp().at : null } }]);
  const removeCheck = (c: Row) =>
    window.confirm(`Remove "${c.name}" from this session? Use this when the analysis is skipped on purpose.`) &&
    apply([{ op: 'update', table: 'checks', id: c.id, patch: { removed: true, removed_by: stamp().by, removed_at: stamp().at } }]);

  const savePlan = usePlanSave();
  const confirmPlan = async (final: PlanItem[]) => {
    if (!pending) return;
    await savePlan(id, pending, final);
    setPending(null);
  };
  const doUndo = async () => {
    if (!undo || !window.confirm(`Undo "${undo.title}"? Dates go back to what they were. Anything filled in since stays.`)) return;
    await apply([...planOps(plan, undo.sessions), { op: 'delete', table: 'plan_undo', id }]);
  };

  return (
    <div className="page">
      <div className="row">
        <h1 style={{ margin: 0 }}>{a.name}</h1>
        <Status value={a.status} />
        {a.historical && <span className="pill">historical record</span>}
        <span className="spacer" />
        {(a.status === 'post-surgery' || a.status === 'holding') && <button className={a.status === 'holding' ? '' : 'primary'} onClick={() => setDialog({ kind: 'decide' })}>{a.status === 'holding' ? 'Change status…' : 'Activate, hold or reject…'}</button>}
        <button onClick={async () => saveWorkbook(await buildAnimal(await loadExcel(), db, a, now, chartPng), `${a.name}_${now}.xlsx`)}>Export to Excel</button>
        <button onClick={() => setDialog({ kind: 'edit' })}>Edit details</button>
      </div>

      <div className="panel" style={{ marginTop: 12 }}>
        <div className="kv">
          <KV k="Project" v={a.project} /><KV k="Group" v={a.group} /><KV k="Task group" v={a.task_group} />
          <KV k="Sex" v={a.sex} /><KV k="DOB" v={fmt(a.dob)} />
          <KV k="Age (weeks)" v={a.dob ? (daysBetween(a.dob, a.end_date ?? now) / 7).toFixed(1) : ''} />
          <KV k="Cage" v={isAlive(a) ? a.cage_id : a.cage_id ? `${a.cage_id} (left)` : ''} />
          <KV k="Injection site" v={a.injection_site} />
          <KV k="Surgery" v={surgery ? `${fmt(surgery.date)} · ${surgery.procedure ?? ''}` : ''} />
          <KV k="Ready date" v={surgery?.date ? fmt(addDays(surgery.date, a.ready_days ?? 21)) : ''} />
          <KV k="Days since surgery" v={surgery?.date ? daysBetween(surgery.date, now) : ''} />
          <KV k="Start weight (g)" v={a.start_weight} />
          <KV k="Last weight (g)" v={lastW ? `${lastW.weight} (${fmt(lastW.date)})` : ''} />
          <KV k="% of start" v={ratio ? pct(ratio) : ''} warn={ratio != null && ratio < 0.9} />
          <KV k="10% / 20% loss limit" v={a.start_weight ? `${(a.start_weight * 0.9).toFixed(1)} / ${(a.start_weight * 0.8).toFixed(1)}` : ''} />
          <KV k="Food (g/day)" v={a.food_per_day} /><KV k="Restriction start" v={fmt(a.restriction_start)} />
          <KV k="Sessions done" v={plan.filter((s) => s.done).length || ''} />
          {a.rejection_reason && <KV k="Rejected" v={`${a.rejection_reason}${a.rejection_note ? ' · ' + a.rejection_note : ''}`} />}
          {a.historical && <KV k="Last phase (old record)" v={`${a.legacy_last_phase ?? ''} ${fmt(a.legacy_last_session_date)}`} />}
        </div>
        {(a.remark || a.notes) && <p dir="auto" style={{ marginBottom: 0 }}>{a.remark} {a.notes}</p>}
      </div>

      <div className="row">
        <h2>Open analyses</h2>
        <span className="muted">{openSessions.length} sessions</span>
      </div>
      {openSessions.length === 0 && regions.every((r) => !r.sampling_done || r.spinetrack_done) && <p className="muted">Nothing waiting.</p>}
      {openSessions.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr><th>Date</th><th>Session</th><th>Checks</th></tr></thead>
            <tbody>
              {openSessions.map((s) => (
                <tr key={s.id}>
                  <td>{fmt(s.date)}</td>
                  <td><span className={'pill ' + phaseClass(s.phase)}>{label(s)}</span></td>
                  <td className="checks">
                    {checks.filter((c) => c.session_id === s.id && !c.removed).map((c) => (
                      <label key={c.id} title={c.done ? `${c.done_by ?? ''} ${c.done_at?.slice(0, 10) ?? ''}` : ''}>
                        <input type="checkbox" checked={!!c.done} onChange={(e) => setCheck(c, e.target.checked)} />
                        {c.name}
                        {!c.done && <button className="rm" title="Remove this check from the session" onClick={() => removeCheck(c)}>✕</button>}
                      </label>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Regions animalId={id} regions={regions} plan={plan} />

      <div className="row">
        <h2>Weight</h2>
        <span className="spacer" />
        <AddWeight animalId={id} food={a.food_per_day} />
      </div>
      <WeightChart points={points} start={a.start_weight} restriction={a.restriction_start} />

      <div className="row">
        <h2>Timeline</h2>
        <span className="muted">{plan.filter((s) => s.done).length} done · {plan.filter((s) => !s.done).length} planned</span>
        <span className="spacer" />
        {undo && <button onClick={doUndo}>Undo: {undo.title}</button>}
        {plan.length > 0 && <button onClick={() => setDialog({ kind: 'manual' })} title="Type any date, step or number yourself. Nothing is calculated.">Edit by hand…</button>}
        {plan.length === 0 && isAlive(a) && <button className="primary" onClick={() => setDialog({ kind: 'plan' })}>Create plan from protocol…</button>}
        {plan.length > 0 && isAlive(a) && !plan.some((s) => s.block === 'recall') && <button onClick={() => setDialog({ kind: 'recall' })}>Add recall…</button>}
      </div>
      {plan.length === 0 ? (
        <p className="muted">No sessions.</p>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr><th>#</th><th>Date</th><th>Step</th><th>Weight</th><th>Food</th><th>Success</th><th>Rec.</th><th>Who</th><th>Comments</th><th /></tr>
            </thead>
            <tbody>
              {hidden > 0 && <tr><td colSpan={10}><button className="small" onClick={() => setShowAll(true)}>Show {hidden} earlier sessions</button></td></tr>}
              {visible.map((s) => {
                const i = plan.indexOf(s);
                const weekend = !isWorkday(s.date) && !s.done;
                return (
                  <tr key={s.id} className={(s.done ? '' : 'planned') + (s.date === now ? ' today' : '')}>
                    <td className="num">{s.seq}</td>
                    <td style={{ whiteSpace: 'nowrap' }} className={weekend ? 'error' : ''} title={weekend ? 'Weekend' : ''}>
                      {DAY_NAMES[weekday(s.date)].slice(0, 3)} {fmt(s.date)}
                    </td>
                    <td><span className={'pill ' + phaseClass(s.phase)}>{label(s)}</span>{s.done ? ' ✓' : ''}</td>
                    <td className="num">{s.weight as number}</td>
                    <td className="num">{s.food as number}</td>
                    <td className="num">{pct(s.success as number)}</td>
                    <td>{s.recorded == null ? '' : s.recorded ? 'yes' : 'no'}</td>
                    <td>{s.who as string}</td>
                    <td className="note" dir="auto">{s.comments as string}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="small" onClick={() => setFill(s)}>{s.done ? 'Edit' : 'Fill'}</button>{' '}
                      <button className="small" title="Add a session after this one" onClick={() => setDialog({ kind: 'add', idx: i })}>+ After</button>{' '}
                      {!s.done && (
                        <button className="small" title="Postpone to the next work day; the rest of the plan follows" onClick={() => {
                          const d = addWorkDays(s.date, 1);
                          setPending({ title: `Postpone ${label(s)} to ${fmt(d)}`, before: plan, after: moveTo(plan, i, d), alone: setDateOnly(plan, i, d) });
                        }}>+1 day</button>
                      )}{' '}
                      {!s.done && <button className="small" onClick={() => setDialog({ kind: 'move', idx: i })}>Move</button>}{' '}
                      {!s.done && (
                        <button className="small danger" onClick={() => setPending({ title: `Remove ${label(s)}`, before: plan, after: removeAt(plan, i) })}>Remove</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {fill && <SessionDialog session={fill} onClose={() => setFill(null)} />}
      {dialog?.kind === 'add' && (
        <AddSession
          after={plan[dialog.idx]}
          onClose={() => setDialog(null)}
          onPick={(step, phase) => {
            setPending({ title: `Add ${step} after ${label(plan[dialog.idx])}`, before: plan, after: insertAfter(plan, dialog.idx, { id: uid('S'), step, phase }) });
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'move' && (
        <MoveSession
          session={plan[dialog.idx]}
          onClose={() => setDialog(null)}
          onPick={(date) => {
            setPending({ title: `Move ${label(plan[dialog.idx])} to ${fmt(date)}`, before: plan, after: moveTo(plan, dialog.idx, date), alone: setDateOnly(plan, dialog.idx, date) });
            setDialog(null);
          }}
        />
      )}
      {(dialog?.kind === 'plan' || dialog?.kind === 'recall') && (
        <StartPlan
          kind={dialog.kind}
          animal={a}
          lastDate={plan[plan.length - 1]?.date}
          onClose={() => setDialog(null)}
          onPick={(protocol, start) => {
            const steps = db.protocols.filter((p) => p.protocol === protocol) as any[];
            const extra = generatePlan(steps, start, id, dialog.kind === 'recall' ? 'recall' : 'main', () => uid('S'));
            const patch: Row = dialog.kind === 'recall' ? { continues_recall: true, recall_start: start } : { task_group: protocol, day01_date: start };
            setPending({
              title: dialog.kind === 'recall' ? 'Add recall' : `Create ${protocol} plan`,
              before: plan, after: appendPlan(plan, extra), extra: [{ op: 'update', table: 'animals', id, patch }],
            });
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'manual' && (
        <ManualEditor
          plan={plan}
          onClose={() => setDialog(null)}
          onSave={async (final) => {
            await savePlan(id, { title: 'Edit by hand', before: plan, after: final }, final);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'edit' && <EditAnimal animal={a} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'decide' && <Decide animal={a} onClose={() => setDialog(null)} />}
      {pending && <Preview pending={pending} onCancel={() => setPending(null)} onConfirm={confirmPlan} />}
    </div>
  );

  function KV({ k, v, warn }: { k: string; v: unknown; warn?: boolean }) {
    return <div><span>{k}</span><b className={warn ? 'error' : ''}>{v == null || v === '' ? '—' : String(v)}</b></div>;
  }

  function AddSession({ after, onClose, onPick }: { after: PlanItem; onClose: () => void; onPick: (step: string, phase: string | null) => void }) {
    const steps = [...new Set([...list('Step'), ...db.protocols.map((p) => p.step as string)])].filter(Boolean);
    const [step, setStep] = useState(after.step && steps.includes(after.step) ? after.step : steps[0] ?? '');
    const phaseOf = (s: string) =>
      (db.protocols.find((p) => p.step === s)?.phase as string | undefined) ?? (plan.find((p) => p.step === s)?.phase ?? null);
    return (
      <Modal title={`Add a session after ${label(after)}`} onClose={onClose}>
        <Field label="Step">
          <select value={step} onChange={(e) => setStep(e.target.value)}>{steps.map((s) => <option key={s}>{s}</option>)}</select>
        </Field>
        <p className="muted">It goes one day after, and everything later moves. You see the new dates before anything is saved.</p>
        <div className="actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={() => onPick(step, phaseOf(step))}>Preview</button>
        </div>
      </Modal>
    );
  }
}

/** Hand correction of the whole plan: every value is saved exactly as typed, nothing is calculated. */
function ManualEditor({ plan, onClose, onSave }: { plan: PlanItem[]; onClose: () => void; onSave: (final: PlanItem[]) => void }) {
  const { db, list } = useStore();
  const [edits, setEdits] = useState<Record<string, ManualEdit>>({});
  const steps = [...new Set([...list('Step'), ...db.protocols.map((p) => p.step as string), ...plan.map((p) => p.step as string)])].filter(Boolean);
  const phaseOf = (s: string) => (db.protocols.find((p) => p.step === s)?.phase as string | undefined) ?? plan.find((p) => p.step === s)?.phase ?? null;
  const put = (id: string, e: ManualEdit) => setEdits({ ...edits, [id]: { ...edits[id], ...e } });
  const changed = plan.filter((p) => {
    const e = edits[p.id];
    return e && ((e.date && e.date !== p.date) || (e.step !== undefined && e.step !== p.step) || (e.session_no !== undefined && e.session_no !== p.session_no));
  }).length;
  return (
    <Modal title="Edit the plan by hand" onClose={onClose} wide>
      <p className="muted">Type any date, step or number. Each value is saved exactly as typed, also for done sessions and weekends. No other session moves. After saving, the list is shown in date order.</p>
      <div className="scroll" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
        <table>
          <thead><tr><th>#</th><th>Date</th><th>Step</th><th>Session #</th><th /></tr></thead>
          <tbody>
            {plan.map((p) => {
              const e = edits[p.id] ?? {};
              const date = e.date ?? p.date;
              return (
                <tr key={p.id} className={p.done ? '' : 'planned'}>
                  <td className="num">{p.seq}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <DateInput value={date} onChange={(ev) => ev.target.value && put(p.id, { date: ev.target.value })} />
                    <span className={isWorkday(date) ? 'muted' : 'error'}> {DAY_NAMES[weekday(date)].slice(0, 3)}</span>
                  </td>
                  <td>
                    <select value={e.step ?? p.step ?? ''} onChange={(ev) => put(p.id, { step: ev.target.value, phase: phaseOf(ev.target.value) })}>
                      {steps.map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td>
                    <input type="number" min="1" style={{ width: 70 }} value={(e.session_no !== undefined ? e.session_no : p.session_no) ?? ''}
                      onChange={(ev) => put(p.id, { session_no: ev.target.value === '' ? null : Number(ev.target.value) })} />
                  </td>
                  <td className="muted">{p.done ? 'done' : 'planned'}{edits[p.id] ? ' · edited' : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="actions">
        <span className="muted">{changed} rows changed</span>
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!changed} onClick={() => onSave(manualEdit(plan, edits))}>Save as typed</button>
      </div>
    </Modal>
  );
}

function MoveSession({ session, onClose, onPick }: { session: PlanItem; onClose: () => void; onPick: (date: string) => void }) {
  const [date, setDate] = useState(session.date);
  return (
    <Modal title={`Move ${label(session)}`} onClose={onClose}>
      <Field label="New date"><DateInput value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <p className="muted">On the next screen you choose: move the sessions after it too, or only this one.</p>
      <div className="actions">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!date || date === session.date} onClick={() => onPick(date)}>Preview</button>
      </div>
    </Modal>
  );
}

function StartPlan({ kind, animal, lastDate, onClose, onPick }: { kind: 'plan' | 'recall'; animal: Row; lastDate?: string; onClose: () => void; onPick: (protocol: string, start: string) => void }) {
  const { list } = useStore();
  const [protocol, setProtocol] = useState(kind === 'recall' ? 'recall' : animal.task_group ?? list('TaskGroup')[0] ?? '');
  const [start, setStart] = useState(kind === 'recall' && lastDate ? addDays(lastDate, 7) : today());
  return (
    <Modal title={kind === 'recall' ? 'Add recall' : 'Create plan from protocol'} onClose={onClose}>
      <div className="form">
        {kind === 'plan' && (
          <Field label="Task group">
            <select value={protocol} onChange={(e) => setProtocol(e.target.value)}>{list('TaskGroup').map((t) => <option key={t}>{t}</option>)}</select>
          </Field>
        )}
        <Field label={kind === 'recall' ? 'First recall training' : 'Day 01'}><DateInput value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      </div>
      <div className="actions">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!protocol || !start} onClick={() => onPick(protocol, start)}>Preview</button>
      </div>
    </Modal>
  );
}

function AddWeight({ animalId, food }: { animalId: string; food: number | null }) {
  const { apply } = useStore();
  const [f, setF] = useState({ date: today(), weight: '', food: food?.toString() ?? '' });
  const save = async () => {
    const w = num(f.weight);
    if (w == null || !f.date) return;
    await apply([{ op: 'insert', table: 'weights', row: { id: uid('W'), animal_id: animalId, date: f.date, weight: w, food: num(f.food), note: null } }]);
    setF({ ...f, weight: '' });
  };
  return (
    <span className="row">
      <DateInput value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
      <input type="number" step="0.01" placeholder="Weight g" value={f.weight} onChange={(e) => setF({ ...f, weight: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} />
      <input type="number" step="0.01" placeholder="Food g" value={f.food} onChange={(e) => setF({ ...f, food: e.target.value })} />
      <button onClick={save} disabled={num(f.weight) == null}>Add weighing</button>
    </span>
  );
}

/**
 * Regions of interest. A region is entered once its sampling is over: why it
 * ended, which of the animal's done spine sessions go into the comparison,
 * and which of those also have calcium. It then shows up on the Results page.
 */
function Regions({ animalId, regions, plan }: { animalId: string; regions: Row[]; plan: PlanItem[] }) {
  const { apply, user } = useStore();
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const stamp = () => ({ by: user || 'unknown', at: new Date().toISOString() });
  const slots = slotKeys(plan);
  const tick = (r: Row, v: boolean) =>
    apply([{ op: 'update', table: 'regions', id: r.id, patch: { spinetrack_done: v, spinetrack_by: v ? stamp().by : null, spinetrack_at: v ? stamp().at : null } }]);
  const describe = (r: Row) => {
    const tps = ((r.timepoints ?? []) as TimePoint[]).filter((t) => slots.has(t.session_id));
    if (!tps.length) return <span className="muted">no time points chosen</span>;
    return tps.map((t) => {
      const k = slots.get(t.session_id)!;
      return <span key={t.session_id} className={'pill' + (t.calcium ? ' calcium' : '')} style={{ marginRight: 4 }} title={t.calcium ? 'calcium too' : ''}>{k.step.replace(/ spines.*$/, '')}{k.n > 1 ? ` ${k.n}` : ''}</span>;
    });
  };
  return (
    <>
      <div className="row">
        <h2>Regions</h2>
        <span className="muted">added when sampling of a region is over</span>
        <span className="spacer" />
        <button onClick={() => setEdit('new')}>Add region…</button>
      </div>
      {regions.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr><th>Region</th><th>Ended</th><th>In the comparison <span className="pill calcium">calcium too</span></th><th>SpineTrack over time</th><th /></tr></thead>
            <tbody>
              {regions.map((r) => (
                <tr key={r.id}>
                  <td dir="auto"><b>{r.name}</b></td>
                  <td>{r.end_reason ?? <span className="muted">not set</span>}{r.end_note && <div className="muted" dir="auto">{r.end_note}</div>}</td>
                  <td>{describe(r)}</td>
                  <td>
                    <label><input type="checkbox" checked={!!r.spinetrack_done} onChange={(e) => tick(r, e.target.checked)} /> {r.spinetrack_done ? <span className="muted">done {r.spinetrack_by ?? ''} {fmt(r.spinetrack_at?.slice(0, 10))}</span> : <b>to do</b>}</label>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="small" onClick={() => setEdit(r)}>Edit</button>{' '}
                    <button className="small danger" onClick={() => window.confirm(`Delete region "${r.name}"?`) && apply([{ op: 'delete', table: 'regions', id: r.id }])}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {edit && <RegionDialog animalId={animalId} region={edit === 'new' ? null : edit} plan={plan} onClose={() => setEdit(null)} />}
    </>
  );
}

function RegionDialog({ animalId, region, plan, onClose }: { animalId: string; region: Row | null; plan: PlanItem[]; onClose: () => void }) {
  const { apply, user, list } = useStore();
  const reasons = list('RegionEndReason').length ? list('RegionEndReason') : END_REASONS;
  const spines = plan.filter((s) => s.done && isSpines(s));
  const slots = slotKeys(plan);
  const [name, setName] = useState<string>(region?.name ?? '');
  const [reason, setReason] = useState<string>(region?.end_reason ?? reasons[0]);
  const [noteText, setNote] = useState<string>(region?.end_note ?? '');
  const [chosen, setChosen] = useState<Record<string, boolean>>(() => Object.fromEntries(((region?.timepoints ?? []) as TimePoint[]).map((t) => [t.session_id, !!t.calcium])));
  const toggle = (sid: string) => {
    const c = { ...chosen };
    if (sid in c) delete c[sid];
    else c[sid] = false;
    setChosen(c);
  };
  const save = async () => {
    if (!txt(name)) return;
    const row = {
      name: name.trim(), end_reason: reason, end_note: txt(noteText),
      // only sessions that still exist and are done spine sessions are kept
      timepoints: spines.filter((s) => s.id in chosen).map((s) => ({ session_id: s.id, calcium: chosen[s.id] })),
      sampling_done: true,
    };
    await apply([region
      ? { op: 'update', table: 'regions', id: region.id, patch: row }
      : { op: 'insert', table: 'regions', row: { id: uid('R'), animal_id: animalId, ...row, sampling_by: user || 'unknown', sampling_at: new Date().toISOString(), spinetrack_done: false } }]);
    onClose();
  };
  return (
    <Modal title={region ? `Region: ${region.name}` : 'Add a region'} onClose={onClose} wide>
      <div className="form">
        <Field label="Region name"><input dir="auto" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!region} /></Field>
        <Field label="Why sampling ended"><select value={reason} onChange={(e) => setReason(e.target.value)}>{[...new Set([...reasons, reason])].map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Note" wide><input dir="auto" value={noteText} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
      <h2>Time points</h2>
      {spines.length === 0 ? (
        <p className="muted">This animal has no spine sessions marked done yet.</p>
      ) : (
        <div className="scroll" style={{ maxHeight: '40vh', overflowY: 'auto' }}>
          <table>
            <thead><tr><th>Spine session</th><th>Date</th><th>In the comparison</th><th>Calcium too</th></tr></thead>
            <tbody>
              {spines.map((s) => {
                const k = slots.get(s.id);
                const on = s.id in chosen;
                return (
                  <tr key={s.id} className={on ? '' : 'planned'}>
                    <td>{s.step}{k && k.n > 1 ? ` ${k.n}` : ''}</td>
                    <td>{fmt(s.date)}</td>
                    <td><input type="checkbox" checked={on} onChange={() => toggle(s.id)} aria-label={`${s.step} in the comparison`} /></td>
                    <td className={on && chosen[s.id] ? 'calcium' : ''}>
                      {on && <input type="checkbox" checked={chosen[s.id]} onChange={(e) => setChosen({ ...chosen, [s.id]: e.target.checked })} aria-label={`${s.step} has calcium too`} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted">Only spine sessions that were marked done are listed. You can come back and change this later.</p>
      <div className="actions">
        <span className="muted">{Object.keys(chosen).length} in the comparison · {Object.values(chosen).filter(Boolean).length} with calcium</span>
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!txt(name)} onClick={save}>Save</button>
      </div>
    </Modal>
  );
}

function EditAnimal({ animal, onClose }: { animal: Row; onClose: () => void }) {
  const { apply, list } = useStore();
  const [f, setF] = useState({
    status: animal.status ?? '', task_group: animal.task_group ?? '', project: animal.project ?? '', sex: animal.sex ?? '',
    dob: animal.dob ?? '', injection_site: animal.injection_site ?? '', start_weight: animal.start_weight?.toString() ?? '',
    food_per_day: animal.food_per_day?.toString() ?? '', restriction_start: animal.restriction_start ?? '', end_date: animal.end_date ?? '',
    remark: animal.remark ?? '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const statuses = [...new Set([...list('Status'), 'post-surgery', 'holding', 'rejected', animal.status])].filter(Boolean);
  const save = async () => {
    await apply([{ op: 'update', table: 'animals', id: animal.id, patch: {
      status: f.status, task_group: txt(f.task_group), project: txt(f.project), sex: txt(f.sex), dob: txt(f.dob),
      injection_site: txt(f.injection_site), start_weight: num(f.start_weight), food_per_day: num(f.food_per_day),
      restriction_start: txt(f.restriction_start), end_date: txt(f.end_date), remark: txt(f.remark),
    } }]);
    onClose();
  };
  return (
    <Modal title={`Edit ${animal.name}`} onClose={onClose}>
      <div className="form">
        <Field label="Status"><select value={f.status} onChange={set('status')}>{statuses.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Task group"><select value={f.task_group} onChange={set('task_group')}><option value="">—</option>{list('TaskGroup').map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Project"><input value={f.project} onChange={set('project')} /></Field>
        <Field label="Sex"><select value={f.sex} onChange={set('sex')}><option value="">—</option><option>M</option><option>F</option></select></Field>
        <Field label="DOB"><DateInput value={f.dob} onChange={set('dob')} /></Field>
        <Field label="Injection site"><input value={f.injection_site} onChange={set('injection_site')} /></Field>
        <Field label="Start weight (g)"><input type="number" step="0.01" value={f.start_weight} onChange={set('start_weight')} /></Field>
        <Field label="Food (g/day)"><input type="number" step="0.01" value={f.food_per_day} onChange={set('food_per_day')} /></Field>
        <Field label="Restriction start"><DateInput value={f.restriction_start} onChange={set('restriction_start')} /></Field>
        <Field label="End date"><DateInput value={f.end_date} onChange={set('end_date')} /></Field>
        <Field label="Remark" wide><textarea dir="auto" value={f.remark} onChange={set('remark')} /></Field>
      </div>
      <p className="muted">Group comes from the viruses in the surgery. The cage is set on the Cages page.</p>
      <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
    </Modal>
  );
}

/** After surgery: move the animal to active with a task group, or reject it with a reason. */
export function Decide({ animal, onClose }: { animal: Row; onClose: () => void }) {
  const { apply, list } = useStore();
  const [mode, setMode] = useState<'active' | 'holding' | 'rejected'>('active');
  const [tg, setTg] = useState(animal.task_group ?? list('TaskGroup')[0] ?? '');
  const [reason, setReason] = useState(list('RejectionReason')[0] ?? 'other');
  const [noteText, setNote] = useState('');
  const save = async () => {
    const patch: Row = mode === 'active'
      ? { status: 'active', task_group: tg, rejection_reason: null, rejection_note: null }
      : mode === 'holding'
      ? { status: 'holding' }
      : { status: 'rejected', rejection_reason: reason, rejection_note: txt(noteText), end_date: today() };
    await apply([{ op: 'update', table: 'animals', id: animal.id, patch }]);
    onClose();
  };
  return (
    <Modal title={`${animal.name}: activate, hold or reject`} onClose={onClose}>
      <div className="row" style={{ marginBottom: 12 }}>
        <label><input type="radio" checked={mode === 'active'} onChange={() => setMode('active')} /> Move to active</label>
        <label><input type="radio" checked={mode === 'holding'} onChange={() => setMode('holding')} /> Holding</label>
        <label><input type="radio" checked={mode === 'rejected'} onChange={() => setMode('rejected')} /> Reject</label>
      </div>
      {mode === 'active' ? (
        <div className="form">
          <Field label="Task group"><select value={tg} onChange={(e) => setTg(e.target.value)}>{list('TaskGroup').map((s) => <option key={s}>{s}</option>)}</select></Field>
          <p className="muted wide">Group stays {animal.group ?? 'unset'} (from the surgery). Create the plan on the animal page once Day 01 is known.</p>
        </div>
      ) : mode === 'holding' ? (
        <p className="muted">Not in an experiment, but kept alive as a cage mate. Stays on the Cages board and in Quick weigh; its sessions leave the weekly board.</p>
      ) : (
        <div className="form">
          <Field label="Reason"><select value={reason} onChange={(e) => setReason(e.target.value)}>{list('RejectionReason').map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Note" wide><textarea dir="auto" value={noteText} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      )}
      <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
    </Modal>
  );
}
