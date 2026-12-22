import { useMemo, useState } from 'react';
import { Field, Modal, txt } from '../components/ui';
import { fmt } from '../lib/dates';
import { Row } from '../lib/ops';
import { useStore } from '../store';

const SLOT: Record<string, [string, string | null]> = {
  Cre: ['cre_lot', null], Calcium: ['calcium_lot', 'expr_calcium'], Structural: ['structural_lot', 'expr_structural'], Glu: ['glu_lot', 'expr_glu'],
};

export default function Viruses() {
  const { db, list } = useStore();
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const rows = useMemo(() => db.viruses.map((v) => {
    const [lotKey, exprKey] = SLOT[v.type] ?? ['', null];
    const used = db.surgeries.filter((s) => s[lotKey] && String(s[lotKey]).toUpperCase() === v.id);
    const dates = used.map((s) => s.date).filter(Boolean).sort();
    return {
      v, used: used.length,
      yes: exprKey ? used.filter((s) => s[exprKey] === true).length : null,
      no: exprKey ? used.filter((s) => s[exprKey] === false).length : null,
      unknown: exprKey ? used.filter((s) => s[exprKey] == null).length : null,
      first: dates[0], last: dates[dates.length - 1],
      dilutions: v.type === 'Cre' ? [...new Set(used.map((s) => s.cre_dilution).filter(Boolean))].join(', ') : '',
    };
  }), [db.viruses, db.surgeries]);

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 10 }}>
        <h1 style={{ margin: 0 }}>Viruses</h1>
        <span className="spacer" />
        <button className="primary" onClick={() => setEdit('new')}>New lot</button>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Lot</th><th>Type</th><th>Name</th><th>Box</th><th>Aliquot</th><th>Source</th><th>Status</th>
              <th>Animals</th><th>Expressed</th><th>Not expressed</th><th>Unknown</th><th>First used</th><th>Last used</th><th>Notes</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ v, used, yes, no, unknown, first, last, dilutions }) => (
              <tr key={v.id}>
                <td><b>{v.id}</b></td><td>{v.type}</td><td>{v.name}</td><td>{v.box}</td><td>{v.aliquot}</td><td>{v.source}</td><td>{v.status}</td>
                <td className="num">{used}</td>
                <td className="num">{yes ?? ''}</td>
                <td className={'num' + (no ? ' error' : '')}><b>{no ?? ''}</b></td>
                <td className="num muted">{unknown ?? ''}</td>
                <td>{fmt(first)}</td><td>{fmt(last)}</td>
                <td className="note" dir="auto">{v.notes}{dilutions && <div className="muted">Dilutions: {dilutions}</div>}</td>
                <td><button className="small" onClick={() => setEdit(v)}>Edit</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">Counts come from the surgery log. Cre lots are listed for stock only: missing expression is never counted against Cre.</p>
      {edit && <LotForm lot={edit === 'new' ? null : edit} types={list('VirusType')} statuses={list('VirusStatus')} onClose={() => setEdit(null)} />}
    </div>
  );
}

function LotForm({ lot, types, statuses, onClose }: { lot: Row | null; types: string[]; statuses: string[]; onClose: () => void }) {
  const { db, apply } = useStore();
  const [f, setF] = useState<Record<string, string>>({
    id: lot?.id ?? '', type: lot?.type ?? types[0] ?? '', name: lot?.name ?? '', box: lot?.box ?? '', aliquot: lot?.aliquot ?? '',
    source: lot?.source ?? '', status: lot?.status ?? 'in use', notes: lot?.notes ?? '',
  });
  const [err, setErr] = useState('');
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const id = f.id.trim().toUpperCase();
    if (!id) return setErr('Lot ID is needed.');
    if (!lot && db.viruses.some((v) => v.id === id)) return setErr(`Lot ${id} already exists.`);
    const row = { id, type: f.type, name: txt(f.name), box: txt(f.box), aliquot: txt(f.aliquot), source: txt(f.source), status: txt(f.status), notes: txt(f.notes) };
    await apply([lot ? { op: 'update', table: 'viruses', id: lot.id, patch: row } : { op: 'insert', table: 'viruses', row }]);
    onClose();
  };
  return (
    <Modal title={lot ? `Lot ${lot.id}` : 'New lot'} onClose={onClose}>
      <div className="form">
        <Field label="Lot ID"><input value={f.id} onChange={set('id')} disabled={!!lot} /></Field>
        <Field label="Type"><select value={f.type} onChange={set('type')}>{types.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Name"><input value={f.name} onChange={set('name')} /></Field>
        <Field label="Box"><input value={f.box} onChange={set('box')} /></Field>
        <Field label="Aliquot / date"><input value={f.aliquot} onChange={set('aliquot')} /></Field>
        <Field label="Source"><input value={f.source} onChange={set('source')} /></Field>
        <Field label="Status"><select value={f.status} onChange={set('status')}><option value="">—</option>{statuses.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Notes" wide><textarea dir="auto" value={f.notes} onChange={set('notes')} /></Field>
      </div>
      {err && <p className="error">{err}</p>}
      <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
    </Modal>
  );
}
