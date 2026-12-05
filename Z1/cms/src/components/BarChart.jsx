import { compactCurrency, shortDate } from '../utils.js';

// Lightweight dependency-free SVG bar chart for daily revenue.
export default function BarChart({ data }) {
  const max = Math.max(1, ...data.map((d) => d.revenue));
  const W = 640;
  const H = 200;
  const pad = 28;
  const barGap = 14;
  const barW = (W - pad * 2) / data.length - barGap;

  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="bar-chart" preserveAspectRatio="none">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line
            key={f}
            x1={pad}
            x2={W - pad}
            y1={H - pad - f * (H - pad * 2)}
            y2={H - pad - f * (H - pad * 2)}
            className="grid-line"
          />
        ))}
        {data.map((d, i) => {
          const h = (d.revenue / max) * (H - pad * 2);
          const x = pad + i * (barW + barGap) + barGap / 2;
          const y = H - pad - h;
          return (
            <g key={d.date}>
              <rect x={x} y={y} width={barW} height={Math.max(2, h)} rx="5" className="bar" />
              <text x={x + barW / 2} y={H - pad + 16} className="bar-label">{shortDate(d.date)}</text>
              {d.revenue > 0 && (
                <text x={x + barW / 2} y={y - 6} className="bar-value">{compactCurrency(d.revenue)}</text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
