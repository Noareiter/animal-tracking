import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Field, Modal, Status, txt } from '../components/ui';
import { fmt, today } from '../lib/dates';
import { Op, Row, groupFromLots, isAlive, uid } from '../lib/ops';
import { DateInput } from '../components/DateInput';
import { useStore } from '../store';
import { Decide } from './Animal';

const EXPR: [string, string, string][] = [['calcium_lot', 'expr_calcium', 'Calcium'], ['structural_lot', 'expr_structural', 'Structural'], ['glu_lot', 'expr_glu', 'Glu']];
const yn = (v: boolean | null | undefined) => (v == null ? '' : v ? 'yes' : 'no');
const toBool = (v: string) => (v === '' ? null : v === 'yes');

export default function Surgeries() {
  const { db } = useStore();
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [decide, setDecide] = useState<Row | null>(null);
  const animal = (id: string) => db.animals.find((a) => a.id === id);
  const [tab, setTab] = useState<'current' | 'past'>('current');
  // current = the animal is still alive (waiting, active or holding); past = it has ended
  const all = useMemo(() => [...db.surgeries].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')), [db.surgeries]);
  const isCurrent = (s: Row) => {
    const a = db.animals.find((x) => x.id === s.animal_id);
    return !a || isAlive(a);
  };
  const nCurrent = all.filter(isCurrent).length;
  const rows = all.filter((s) => isCurrent(s) === (tab === 'current'));
  const waiting = db.animals.filter((a) => a.status === 'post-surgery');

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Surgery log</h1>
        <span className="muted">{waiting.length} animals waiting for a decision</span>
        <span className="spacer" />
        <button className="primary" onClick={() => setEdit('new')}>New surgery</button>
      </div>
      <div className="tabs">
        <button className={tab === 'current' ? 'on' : ''} onClick={() => setTab('current')}>Current animals <span className="muted">{nCurrent}</span></button>
        <button className={tab === 'past' ? 'on' : ''} onClick={() => setTab('past')}>Past animals <span className="muted">{all.length - nCurrent}</span></button>
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        {tab === 'current'
          ? 'Surgeries of animals that are alive: waiting for a decision, active, or holding.'
          : 'Surgeries of animals that have ended: dead, sacrificed, ended, completed, transferred or rejected.'}
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Date</th><th>Animal</th><th>Outcome</th><th>Procedure</th><th>Surgeon</th><th>Cre</th><th>Dilution</th>
              <th>Calcium</th><th>Structural</th><th>Glu</th><th>Window</th><th>Remark</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const a = animal(s.animal_id);
              const lot = (k: string, e: string) => (s[k] ? <>{s[k]}{s[e] != null && <span className={s[e] ? 'muted' : 'error'}> {s[e] ? '✓' : '✗'}</span>}</> : '');
              return (
                <tr key={s.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmt(s.date)}</td>
                  <td><Link to={`/animals/${s.animal_id}`}><b>{a?.name ?? s.animal_id}</b></Link></td>
                  <td>
                    <Status value={a?.status ?? null} />
                    {a && (a.status === 'post-surgery' || a.status === 'holding') && <> <button className="small" onClick={() => setDecide(a)}>Decide</button></>}
                    {a?.rejection_reason && <div className="muted">{a.rejection_reason}</div>}
                  </td>
                  <td>{s.procedure}</td><td>{s.surgeon}</td><td>{s.cre_lot}</td><td>{s.cre_dilution}</td>
                  <td>{lot('calcium_lot', 'expr_calcium')}</td><td>{lot('structural_lot', 'expr_structural')}</td><td>{lot('glu_lot', 'expr_glu')}</td>
                  <td>{s.window_quality}</td>
                  <td className="note" dir="auto"><div className="clamp" title={s.remark ?? ''}>{s.remark}</div></td>
                  <td><button className="small" onClick={() => setEdit(s)}>Edit</button></td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={13} className="muted">No surgeries here.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted">✓ / ✗ next to a lot: that virus expressed or did not. Cre has no expression field.</p>
      {edit && <SurgeryForm surgery={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {decide && <Decide animal={decide} onClose={() => setDecide(null)} />}
    </div>
  );
}

function SurgeryForm({ surgery, onClose }: { surgery: Row | null; onClose: () => void }) {
  const { db, apply, user, list } = useStore();
  const existing = surgery ? db.animals.find((a) => a.id === surgery.animal_id) : null;
  const [f, setF] = useState<Record<string, string>>({
    animal: existing?.name ?? '', dob: existing?.dob ?? '', sex: existing?.sex ?? '', project: existing?.project ?? '',
    injection_site: existing?.injection_site ?? '',
    date: surgery?.date ?? today(), procedure: surgery?.procedure ?? list('Procedure')[0] ?? '', surgeon: surgery?.surgeon ?? user ?? '',
    cre_lot: surgery?.cre_lot ?? '', cre_dilution: surgery?.cre_dilution ?? '', calcium_lot: surgery?.calcium_lot ?? '',
    structural_lot: surgery?.structural_lot ?? '', glu_lot: surgery?.glu_lot ?? '',
    expr_calcium: yn(surgery?.expr_calcium), expr_structural: yn(surgery?.expr_structural), expr_glu: yn(surgery?.expr_glu),
    dura_removed: yn(surgery?.dura_removed), window_quality: surgery?.window_quality ?? '', perfusion: yn(surgery?.perfusion),
    dead: yn(surgery?.dead), remark: surgery?.remark ?? '',
  });
  const [err, setErr] = useState('');
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const lots = (type: string) => db.viruses.filter((v) => v.type === type && v.status !== 'finished' && v.status !== 'discard').map((v) => v.id);
  const LotSelect = (k: string, type: string) => (
    <select value={f[k]} onChange={set(k)}>
      <option value="">—</option>
      {[...new Set([...lots(type), f[k]].filter(Boolean))].map((l) => <option key={l}>{l}</option>)}
    </select>
  );
  const YesNo = (k: string) => (
    <select value={f[k]} onChange={set(k)}><option value="">—</option><option>yes</option><option>no</option></select>
  );

  const save = async () => {
    const name = f.animal.trim();
    if (!name || !f.date) return setErr('Animal ID and date are needed.');
    const id = surgery?.animal_id ?? name.toUpperCase();
    const row: Row = {
      id: surgery?.id ?? uid('SG'), animal_id: id, date: f.date, procedure: txt(f.procedure), surgeon: txt(f.surgeon),
      cre_lot: txt(f.cre_lot), calcium_lot: txt(f.calcium_lot), structural_lot: txt(f.structural_lot), glu_lot: txt(f.glu_lot),
      cre_dilution: txt(f.cre_dilution), dura_removed: toBool(f.dura_removed), window_quality: txt(f.window_quality),
      perfusion: toBool(f.perfusion), dead: toBool(f.dead), remark: txt(f.remark),
      expr_calcium: f.calcium_lot ? toBool(f.expr_calcium) : null,
      expr_structural: f.structural_lot ? toBool(f.expr_structural) : null,
      expr_glu: f.glu_lot ? toBool(f.expr_glu) : null,
    };
    const ops: Op[] = [];
    const a = db.animals.find((x) => x.id === id);
    if (surgery) {
      ops.push({ op: 'update', table: 'surgeries', id: surgery.id, patch: row });
    } else {
      ops.push({ op: 'insert', table: 'surgeries', row });
      if (!a) {
        ops.push({ op: 'insert', table: 'animals', row: {
          id, name, project: txt(f.project), sex: txt(f.sex), dob: txt(f.dob), group: groupFromLots(row), task_group: null,
          injection_site: txt(f.injection_site), status: 'post-surgery', rejection_reason: null, rejection_note: null, cage_id: null,
          start_weight: null, food_per_day: null, restriction_start: null, ready_days: 21, day01_date: null, continues_recall: false,
          recall_start: null, end_date: null, remark: null, notes: null, historical: false,
        } });
      }
    }
    if (a) {
      const patch: Row = { group: groupFromLots(row) ?? a.group, historical: false };
      if (!surgery && txt(f.dob) && !a.dob) patch.dob = f.dob;
      ops.push({ op: 'update', table: 'animals', id, patch });
    }
    await apply(ops);
    onClose();
  };

  return (
    <Modal title={surgery ? `Surgery · ${existing?.name ?? surgery.animal_id}` : 'New surgery'} onClose={onClose} wide>
      <div className="form">
        <Field label="Animal ID"><input value={f.animal} onChange={set('animal')} disabled={!!surgery} autoFocus={!surgery} /></Field>
        <Field label="Date"><DateInput value={f.date} onChange={set('date')} /></Field>
        <Field label="Procedure"><select value={f.procedure} onChange={set('procedure')}>{[...new Set([...list('Procedure'), f.procedure])].filter(Boolean).map((p) => <option key={p}>{p}</option>)}</select></Field>
        <Field label="Surgeon"><input value={f.surgeon} onChange={set('surgeon')} /></Field>
        {!surgery && (
          <>
            <Field label="DOB"><DateInput value={f.dob} onChange={set('dob')} /></Field>
            <Field label="Sex"><select value={f.sex} onChange={set('sex')}><option value="">—</option><option>M</option><option>F</option></select></Field>
            <Field label="Project"><input value={f.project} onChange={set('project')} /></Field>
            <Field label="Injection site"><select value={f.injection_site} onChange={set('injection_site')}><option value="">—</option>{list('Site').map((s) => <option key={s}>{s}</option>)}</select></Field>
          </>
        )}
        <Field label="Cre lot">{LotSelect('cre_lot', 'Cre')}</Field>
        <Field label="Cre dilution"><input value={f.cre_dilution} onChange={set('cre_dilution')} placeholder="1:800" /></Field>
        <Field label="Calcium lot">{LotSelect('calcium_lot', 'Calcium')}</Field>
        <Field label="Structural lot">{LotSelect('structural_lot', 'Structural')}</Field>
        <Field label="Glu lot">{LotSelect('glu_lot', 'Glu')}</Field>
        {EXPR.filter(([lot]) => f[lot]).map(([lot, e, name]) => <Field key={e} label={`${name} expression (${f[lot]})`}>{YesNo(e)}</Field>)}
        <Field label="Dura removed">{YesNo('dura_removed')}</Field>
        <Field label="Window quality"><input value={f.window_quality} onChange={set('window_quality')} /></Field>
        <Field label="Perfusion">{YesNo('perfusion')}</Field>
        <Field label="Dead">{YesNo('dead')}</Field>
        <Field label="Remark" wide><textarea dir="auto" value={f.remark} onChange={set('remark')} /></Field>
      </div>
      {!surgery && <p className="muted">A new ID creates the animal with status post-surgery. Group is set from the lots.</p>}
      {err && <p className="error">{err}</p>}
      <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
    </Modal>
  );
}
