import { daysBetween, fmt, fmtShort } from '../lib/dates';

export interface WeightPoint {
  date: string;
  weight: number;
  labels: string[];
  phase: string | null;
}

const COLORS: Record<string, string> = {
  spines: '#2456c8', lever: '#c98a00', droplet: '#1e8e5a', tuft: '#8e44ad', recall: '#c0392b', reconstruction: '#555e6b',
};

export const CHART_W = 980;
export const CHART_H = 440;

/** Weight over time. Each weighing is a point; the label says what was done that day. */
export function WeightChart({ points, start, restriction }: { points: WeightPoint[]; start: number | null; restriction: string | null }) {
  if (!points.length) return <p className="muted">No weights recorded yet.</p>;
  const W = CHART_W, H = CHART_H, L = 48, R = 110, T = 16, B = 200;
  const d0 = points[0].date;
  const span = Math.max(daysBetween(d0, points[points.length - 1].date), 1);
  const lim10 = start ? start * 0.9 : null;
  const lim20 = start ? start * 0.8 : null;
  const vals = points.map((p) => p.weight).concat(start ? [start, lim20!] : []);
  const lo = Math.floor(Math.min(...vals) - 1), hi = Math.ceil(Math.max(...vals) + 1);
  const x = (d: string) => L + (daysBetween(d0, d) / span) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).filter((v) => (hi - lo > 10 ? v % 2 === 0 : true));
  const hline = (v: number, color: string, text: string) => (
    <g>
      <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={color} strokeDasharray="5 4" />
      <text x={W - R} y={y(v) - 4} textAnchor="end" fontSize="11" fill={color}>{text} ({v.toFixed(1)} g)</text>
    </g>
  );
  return (
    <div className="scroll">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: 640, background: '#fff', border: '1px solid var(--line)', borderRadius: 8 }} role="img" aria-label="Weight over time">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#eef1f4" />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="#6b7684">{v}</text>
          </g>
        ))}
        <text x={12} y={T + 10} fontSize="11" fill="#6b7684">g</text>
        {start && hline(start, '#6b7684', 'start')}
        {lim10 && hline(lim10, '#c98a00', '10% loss')}
        {lim20 && hline(lim20, '#c0392b', '20% loss')}
        {restriction && restriction >= d0 && daysBetween(d0, restriction) <= span && (
          <g>
            <line x1={x(restriction)} x2={x(restriction)} y1={T} y2={H - B} stroke="#9aa3ae" strokeDasharray="2 3" />
            <text x={x(restriction) + 4} y={T + 10} fontSize="11" fill="#6b7684">restriction start</text>
          </g>
        )}
        <polyline fill="none" stroke="#9aa3ae" strokeWidth="1.5" points={points.map((p) => `${x(p.date)},${y(p.weight)}`).join(' ')} />
        {points.map((p, i) => {
          const c = COLORS[p.phase ?? ''] ?? '#1c2430';
          const below = lim10 != null && p.weight < lim10;
          return (
            <g key={i}>
              <circle cx={x(p.date)} cy={y(p.weight)} r={below ? 6 : 4.5} fill={c} stroke={below ? '#c0392b' : '#fff'} strokeWidth={below ? 2 : 1}>
                <title>{`${fmt(p.date)}: ${p.weight} g${p.labels.length ? ' · ' + p.labels.join(', ') : ''}`}</title>
              </circle>
              <text x={x(p.date)} y={y(p.weight) - 9} textAnchor="middle" fontSize="10" fill="#1c2430">{p.weight}</text>
              <text transform={`translate(${x(p.date) + 3},${H - B + 12}) rotate(55)`} fontSize="11" fill={c}>
                {fmtShort(p.date)}{p.labels.length ? ' · ' + p.labels.join(', ') : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
