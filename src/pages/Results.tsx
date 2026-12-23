import { Link } from 'react-router-dom';
import { loadExcel, saveWorkbook } from '../lib/download';
import { today } from '../lib/dates';
import { buildSpineResults } from '../lib/excel';
import { spineResults } from '../lib/results';
import { useStore } from '../store';

/** Spine tracking: every region that was entered, against the time points of its task group. */
export default function Results() {
  const { db } = useStore();
  const tables = spineResults(db);
  const regions = tables.reduce((n, t) => n + t.rows.length, 0);
  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 6 }}>
        <h1 style={{ margin: 0 }}>Results · spine tracking</h1>
        <span className="muted">{regions} regions</span>
        <span className="spacer" />
        <button disabled={!regions} onClick={async () => saveWorkbook(buildSpineResults(await loadExcel(), db), `spine_tracking_${today()}.xlsx`)}>Export to Excel</button>
      </div>
      <p className="muted">● = in the comparison. <span className="pill calcium">yellow</span> = calcium too. Regions are added on each animal's page, once sampling of the region is over.</p>
      {tables.length === 0 && <p>No regions entered yet.</p>}
      {tables.map((t) => (
        <div key={t.group}>
          <h2>{t.group} <span className="muted" style={{ fontWeight: 400 }}>{t.rows.length} regions</span></h2>
          <div className="scroll">
            <table className="results">
              <thead>
                <tr>
                  <th>Animal</th><th>Region</th><th>Ended</th>
                  {t.columns.map((c) => <th key={c.key}>{c.label}</th>)}
                  <th>SpineTrack</th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map((row) => (
                  <tr key={row.region.id}>
                    <td><Link to={`/animals/${row.animal.id}`}><b>{row.animal.name}</b></Link></td>
                    <td dir="auto">{row.region.name}</td>
                    <td title={row.region.end_note ?? ''}>{row.region.end_reason ?? ''}{row.missing > 0 && <span className="error" title="A chosen time point's session no longer exists. Open the region to fix it."> ⚠ {row.missing}</span>}</td>
                    {t.columns.map((c) => {
                      const v = row.cells[c.key];
                      return <td key={c.key} className={v ? `in${v === 'calcium' ? ' calcium' : ''}` : ''} title={v === 'calcium' ? 'in the comparison, calcium too' : v ? 'in the comparison' : ''}>{v ? '●' : ''}</td>;
                    })}
                    <td className={row.region.spinetrack_done ? 'muted' : ''}>{row.region.spinetrack_done ? 'done' : 'to do'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
