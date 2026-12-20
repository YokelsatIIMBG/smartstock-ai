// Shared chart pieces (Recharts). Colours follow the diagram palette; forecast band = P10–P90.
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { num, shortDate } from './format.ts';

export const C = { actual: '#1f3a5f', forecast: '#0f766e', band: '#99f6e4', naive: '#94a3b8', leftover: '#f59e0b', plate: '#6d28d9', spoilage: '#dc2626', prep: '#64748b', other: '#cbd5e1' };

export interface CoverPoint { date: string; actual: number | null; forecast: number | null; p10: number | null; p90: number | null; naive?: number | null }

export function CoversChart({ data, height = 280, today, showNaive }: { data: CoverPoint[]; height?: number; today: string; showNaive?: boolean }) {
  const rows = data.map((d) => ({ ...d, band: d.p10 !== null && d.p90 !== null ? [d.p10, d.p90] : null }));
  return (
    <div style={{ width: '100%', height }} role="img" aria-label="Covers: actual history and forecast with P10 to P90 range">
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 4 }}>
          <CartesianGrid stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={24} tick={{ fontSize: 11 }} />
          <YAxis tickFormatter={(v) => num(v)} tick={{ fontSize: 11 }} width={56} />
          <Tooltip
            labelFormatter={(l) => `${shortDate(String(l))}${String(l) >= today ? ' (forecast)' : ''}`}
            formatter={(v, name) => [Array.isArray(v) ? `${num(v[0] as number)} – ${num(v[1] as number)}` : num(v as number), String(name)]}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area dataKey="band" name="Forecast range (P10–P90)" fill={C.band} stroke="none" fillOpacity={0.6} isAnimationActive={false} connectNulls={false} />
          <Line dataKey="actual" name="Actual covers" stroke={C.actual} strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
          <Line dataKey="forecast" name="Forecast (P50)" stroke={C.forecast} strokeWidth={2} strokeDasharray="5 3" dot={false} isAnimationActive={false} connectNulls={false} />
          {showNaive && <Line dataKey="naive" name="Same day last week" stroke={C.naive} strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
