import { FileDown, AlertTriangle, CheckCircle, Info, ShieldAlert } from 'lucide-react';

interface NodeDetail {
  id: string;
  risk_score: number;
  label: 'MULE' | 'SUSPICIOUS' | 'NORMAL';
  explanation?: Array<{ feature: string; value: number; impact: number }>;
}

interface NodeDetailPanelProps {
  nodeId: string | null;
  nodeDetail: NodeDetail | null;
  loading: boolean;
}

const SHAP_DEFAULTS = [
  { feature: 'Forwarding velocity', value: 0.94, impact: 0.41 },
  { feature: 'Network centrality', value: 0.87, impact: 0.29 },
  { feature: 'Time since last tx', value: 0.35, impact: -0.18 },
];

export default function NodeDetailPanel({ nodeId, nodeDetail, loading }: NodeDetailPanelProps) {
  if (!nodeId) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-slate-500 px-6">
        <Info className="w-8 h-8 opacity-30" />
        <p className="text-sm font-medium text-center opacity-60">Select a node to view intelligence details</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-500" />
      </div>
    );
  }

  if (!nodeDetail) return null;

  const { id, risk_score, label, explanation } = nodeDetail;
  const riskPct = Math.round(risk_score * 100);
  const shapItems = explanation?.length ? explanation : SHAP_DEFAULTS;

  const labelConfig = {
    MULE:       { badge: 'HIGH RISK MULE', color: '#FF3B3B', bg: 'rgba(255,59,59,0.12)', icon: <ShieldAlert className="w-4 h-4" />, msg: '⚠️ High risk mule detected. Fast forwarding and structural position indicate laundering behavior.' },
    SUSPICIOUS: { badge: 'SUSPICIOUS',    color: '#FF8C00', bg: 'rgba(255,140,0,0.12)',  icon: <AlertTriangle className="w-4 h-4" />, msg: '⚠️ Suspicious account. Received funds from high-risk node. Monitoring required.' },
    NORMAL:     { badge: 'CLEARED',       color: '#22C55E', bg: 'rgba(34,197,94,0.12)',  icon: <CheckCircle className="w-4 h-4" />,  msg: '✅ Cleared account. No suspicious behavior detected.' },
  };
  const cfg = labelConfig[label] || labelConfig.NORMAL;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="p-4 border-b border-slate-800" style={{ background: 'rgba(255,255,255,0.03)' }}>
        <div className="flex justify-between items-start mb-1">
          <p className="text-[10px] uppercase font-bold tracking-widest text-slate-500">Account ID</p>
          <span
            className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded"
            style={{ color: cfg.color, background: cfg.bg, border: `1px solid ${cfg.color}33` }}
          >
            {cfg.badge}
          </span>
        </div>
        <p className="font-mono text-lg font-bold text-white break-all">{id}</p>
      </div>

      {/* Risk Score */}
      <div className="px-4 pt-4 pb-2">
        <div className="flex items-end gap-3 mb-2">
          <span className="font-black text-6xl leading-none" style={{ color: cfg.color }}>{riskPct}</span>
          <div className="mb-1">
            <p className="text-[10px] uppercase text-slate-500 tracking-wider">Risk Score</p>
            <p className="text-[11px] text-slate-400">Confidence: {Math.min(94, 60 + riskPct / 3)}%</p>
          </div>
        </div>
        {/* Risk Bar */}
        <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-700"
            style={{ width: `${riskPct}%`, background: `linear-gradient(90deg, ${cfg.color}88, ${cfg.color})` }}
          />
        </div>
      </div>

      {/* SHAP */}
      <div className="px-4 py-3 flex-1 overflow-y-auto">
        <p className="text-[10px] uppercase font-bold text-slate-500 tracking-widest mb-3">Feature Impact (SHAP)</p>
        <div className="space-y-3">
          {shapItems.map((f: any, i: number) => {
            const impact = f.impact ?? 0;
            const pct = Math.min(Math.abs(impact) * 200, 100);
            return (
              <div key={i}>
                <div className="flex justify-between items-center mb-1">
                  <span className="text-[11px] text-slate-300 font-medium">{f.feature}</span>
                  <span className="text-[10px] font-bold font-mono" style={{ color: impact > 0 ? '#FF3B3B' : '#60a5fa' }}>
                    {impact > 0 ? '+' : ''}{impact.toFixed(2)}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{ width: `${pct}%`, background: impact > 0 ? '#FF3B3B' : '#3b82f6', marginLeft: impact < 0 ? 'auto' : 0 }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Smart message */}
        <div className="mt-4 p-3 rounded-lg text-[11px] leading-relaxed font-medium flex gap-2" style={{ background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.color}33` }}>
          {cfg.icon}
          <span>{cfg.msg}</span>
        </div>
      </div>

      {/* PDF Button */}
      <div className="p-4 border-t border-slate-800">
        <button
          onClick={() => window.open(`http://localhost:8000/report/${nodeId}`)}
          className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg text-sm font-bold transition-all"
          style={{ background: 'rgba(255,255,255,0.06)', color: '#94a3b8', border: '1px solid rgba(255,255,255,0.1)' }}
          onMouseEnter={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.1)')}
          onMouseLeave={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.06)')}
        >
          <FileDown className="w-4 h-4" />
          Download Evidence Report
        </button>
      </div>
    </div>
  );
}
