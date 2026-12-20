import type { Insight } from '../../engine/insights.ts';
import { Loading, PageHead, useApi } from '../ui.tsx';

const KIND: Record<Insight['kind'], [string, string]> = {
  waste: ['b-medium', 'Waste'], shortage: ['b-high', 'Shortage'], accuracy: ['b-teal', 'Forecast accuracy'], calendar: ['b-info', 'Calendar'], stock: ['b-purple', 'Stock'], plan: ['b-grey', 'Plan'],
};

export function InsightsPage() {
  const { data, error, reload } = useApi<{ provider: string; insights: Insight[] }>('/api/insights');
  const head = <PageHead title="Insights" sub="Plain-language findings, each with the numbers it is based on." />;
  if (!data) return <>{head}<Loading error={error} onRetry={reload} /></>;
  return (
    <>
      {head}
      <div className="notice blue" style={{ marginBottom: 16 }}>
        <strong>How these are made:</strong> {data.provider}. Each sentence is filled in from the numbers shown in its basis line; nothing is invented. In a production rollout this adapter could be replaced by a conversational data agent over the same governed data (see Settings → About), and its answers would need the same traceability.
      </div>
      <div className="grid g2">
        {data.insights.map((i) => (
          <div key={i.id} className="card insight">
            <div className="row"><span className={`badge ${KIND[i.kind][0]}`}>{KIND[i.kind][1]}</span><div className="spacer" /><a className="small" href={i.link}>Go to data →</a></div>
            <h2 style={{ marginTop: 8 }}>{i.title}</h2>
            <p style={{ margin: 0 }}>{i.text}</p>
            <div className="basis">Basis: {i.basis}</div>
          </div>
        ))}
      </div>
    </>
  );
}
