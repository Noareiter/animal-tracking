import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Status } from '../components/ui';
import { DAY_NAMES, today, weekday } from '../lib/dates';
import { saveFeedingForm } from '../lib/download';
import { FORM_DETAILS_ID, FormDetails, Weekend, feedingPlan, formDate, formDetails, formTemplate, weekendDates } from '../lib/feeding';
import { foodSummary, piecesText } from '../lib/food';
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

  const housed = alive.filter((a) => a.cage_id);
  const day = foodSummary(housed);
  const setFood = (a: Row, text: string) => {
    const v = text.trim() === '' ? null : Number(text);
    if (v !== null && (isNaN(v) || v < 0)) return;
    if ((a.food_per_day ?? null) !== v) apply([{ op: 'update', table: 'animals', id: a.id, patch: { food_per_day: v } }]);
  };

  const plan = feedingPlan(housed);
  const details = formDetails(db.meta);
  const [formErr, setFormErr] = useState('');
  const makeForm = async (which: Weekend) => {
    setFormErr('');
    const template = formTemplate(db.meta);
    if (!template) return;
    try {
      await saveFeedingForm(template, plan.rows, details, weekendDates(today(), which));
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : String(e));
    }
  };
  // Two fields can be left one right after the other, before the first save
  // comes back, so what was typed is remembered here and never sent stale.
  const typed = useRef<Partial<FormDetails>>({});
  const made = useRef(false);
  const setDetail = (key: keyof FormDetails, value: string) => {
    if ((typed.current[key] ?? details[key]) === value) return;
    typed.current[key] = value;
    const exists = made.current || (db.meta ?? []).some((r) => r.id === FORM_DETAILS_ID);
    made.current = true;
    apply([exists
      ? { op: 'update', table: 'meta', id: FORM_DETAILS_ID, patch: { [key]: value } }
      : { op: 'insert', table: 'meta', row: { id: FORM_DETAILS_ID, ...details, ...typed.current } }]);
  };
  const hasTemplate = formTemplate(db.meta) !== null;
  const missing = !details.lab || !details.location || !details.room || !details.contacts;
  const dayLabel = (which: Weekend) => weekendDates(today(), which).map((d) => `${DAY_NAMES[weekday(d)]} ${formDate(d)}`).join(' + ');

  return (
    <div className="page">
      <h1>Cages</h1>
      <div className="panel">
        <span className="stat"><b>{alive.filter((a) => a.cage_id).length}</b>mice housed</span>
        <span className="stat"><b>{used.filter((c) => inCage(c.id).length).length}</b>cages in use</span>
        <span className="stat"><b className={homeless.length ? 'error' : ''}>{homeless.length}</b>alive, no cage</span>
      </div>
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Food for one day</h2>
        {day.pieces.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>No housed animal has a daily amount set.</p>
        ) : (
          <>
            {day.pieces.map((p) => <span key={p.grams} className="stat"><b>{p.count}</b>pieces of {p.grams} g</span>)}
            <span className="stat"><b>{day.totalGrams} g</b>in all</span>
          </>
        )}
        <p className="muted" style={{ marginBottom: 0 }}>One piece a day for each animal with an amount. {day.unset} housed {day.unset === 1 ? 'animal has' : 'animals have'} no amount set (free food).</p>
      </div>
      <div className="panel">
        <h2 style={{ marginTop: 0 }}>Weekend feeding form</h2>
        {plan.problems.length > 0 ? (
          <p className="error" style={{ marginTop: 0 }}>
            No box colour for {plan.problems.map((p) => `${p.name} (${p.grams} g)`).join(', ')}. Red is 2.5 or 2.65 g, green 2.8 g, blue 3 g. Fix the amount in the cage below, then make the form.
          </p>
        ) : plan.mixed.length > 0 ? (
          <p className="error" style={{ marginTop: 0 }}>
            {plan.mixed.map((c) => `Cage ${c}`).join(', ')}: the animals have amounts from two different boxes. A cage gets one colour. Fix the amounts in the cage below, then make the form.
          </p>
        ) : plan.rows.length === 0 ? (
          <p className="muted" style={{ marginTop: 0 }}>No housed animal has a daily amount, so there is nothing to put in the form.</p>
        ) : !hasTemplate ? (
          <p className="error" style={{ marginTop: 0 }}>The blank form has not been loaded into the site yet, so the file cannot be made.</p>
        ) : (
          <>
            <div className="row">
              {(['fri', 'sat', 'both'] as Weekend[]).map((w) => <button key={w} disabled={missing} onClick={() => makeForm(w)}>{dayLabel(w)}</button>)}
            </div>
            {missing && <p className="error" style={{ marginBottom: 0 }}>Fill in the lab details below first: the form goes to the facility staff.</p>}
          </>
        )}
        {formErr && <p className="error">{formErr}</p>}
        <p className="muted">A Word file like the one sent to the facility: one line for each cage, {plan.rows.length} {plan.rows.length === 1 ? 'line' : 'lines'} now. Animals on free food are not listed.</p>
        <details className="fold inner" open={missing}>
          <summary>Lab details on the form{missing && <span className="error"> · some are empty</span>}</summary>
          <div className="formdetails">
            {([['lab', 'Lab', 1], ['location', 'Wing and location, one line each', 2], ['room', 'Room number', 1], ['contacts', 'Who to call, one line each (bottom of the page)', 2]] as [keyof FormDetails, string, number][]).map(([key, label, rows]) => (
              <label key={key}>
                {label}
                <textarea key={details[key]} rows={rows} dir="auto" defaultValue={details[key]} onBlur={(e) => setDetail(key, e.target.value.trim())} />
              </label>
            ))}
          </div>
        </details>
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
                <input
                  key={`${a.id}:${a.food_per_day ?? ''}`}
                  type="number" step="0.05" min="0" inputMode="decimal" className="food" placeholder="free"
                  defaultValue={a.food_per_day ?? ''} title="Food, grams a day. Empty = free food"
                  aria-label={`${a.name} food, grams a day`}
                  onBlur={(e) => setFood(a, e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
                <span className="muted">g</span>
                <button className="small" title="Only to fix a typing mistake" onClick={() => window.confirm(`Take ${a.name} out of cage ${c.id}? Use this only to fix a mistake.`) && assign(a.id, null)}>✕</button>
              </div>
            ))}
            {inCage(c.id).length === 0 && <p className="muted">Empty</p>}
            {inCage(c.id).length > 0 && (() => {
              const f = foodSummary(inCage(c.id));
              return (
                <p className="cagefood">
                  {f.pieces.length ? <><b>{f.totalGrams} g a day</b> · {piecesText(f)}</> : <span className="muted">free food</span>}
                  {f.pieces.length > 0 && f.unset > 0 && <span className="muted"> · {f.unset} free</span>}
                </p>
              );
            })()}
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
