import { ArrowRight, ChevronUp, ChevronDown } from 'lucide-react';

interface NodeDatum {
  id: string;
  risk_score: number;
  label: 'MULE' | 'SUSPICIOUS' | 'NORMAL';
}

interface PathStep {
  id: string;
  label: 'MULE' | 'SUSPICIOUS' | 'NORMAL';
  risk_score: number;
  amount?: number;
  direction: 'upstream' | 'selected' | 'downstream';
}

interface PathPanelProps {
  selectedId: string | null;
  nodes: NodeDatum[];
  edges: Array<{ source: string; target: string; amount?: number }>;
  onNodeClick: (id: string) => void;
}

function labelColor(label: string) {
  if (label === 'MULE')       return '#FF3B3B';
  if (label === 'SUSPICIOUS') return '#FF8C00';
  return '#22C55E';
}

function labelBadge(label: string) {
  if (label === 'MULE')       return 'MULE';
  if (label === 'SUSPICIOUS') return 'SUSPICIOUS';
  return 'NORMAL';
}

function RiskBar({ score, color }: { score: number; color: string }) {
  return (
    <div style={{ width: '100%', height: 3, background: 'rgba(255,255,255,0.08)', borderRadius: 99, marginTop: 4 }}>
      <div style={{ width: `${Math.round(score * 100)}%`, height: '100%', background: color, borderRadius: 99, transition: 'width 0.4s ease' }} />
    </div>
  );
}

function NodeCard({
  step,
  isSelected,
  onClick,
}: {
  step: PathStep;
  isSelected: boolean;
  onClick: () => void;
}) {
  const color = labelColor(step.label);
  return (
    <button
      onClick={onClick}
      style={{
        width: '100%',
        background: isSelected
          ? `rgba(${step.label === 'MULE' ? '255,59,59' : step.label === 'SUSPICIOUS' ? '255,140,0' : '34,197,94'},0.12)`
          : 'rgba(255,255,255,0.04)',
        border: `1px solid ${isSelected ? color : 'rgba(255,255,255,0.07)'}`,
        borderRadius: 8,
        padding: '10px 12px',
        cursor: 'pointer',
        textAlign: 'left',
        transition: 'all 0.2s',
        boxShadow: isSelected ? `0 0 12px ${color}30` : 'none',
      }}
      onMouseEnter={e => {
        if (!isSelected) (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.07)';
      }}
      onMouseLeave={e => {
        if (!isSelected) (e.currentTarget as HTMLElement).style.background = 'rgba(255,255,255,0.04)';
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <span style={{ color: '#F1F5F9', fontFamily: 'monospace', fontSize: 12, fontWeight: 700 }}>{step.id}</span>
        <span style={{
          fontSize: 9, fontWeight: 800, letterSpacing: '0.06em',
          padding: '2px 6px', borderRadius: 4,
          color, background: `${color}20`, border: `1px solid ${color}33`,
        }}>{labelBadge(step.label)}</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ color, fontSize: 18, fontWeight: 900, lineHeight: 1 }}>
          {Math.round(step.risk_score * 100)}
        </span>
        <span style={{ color: '#475569', fontSize: 9, fontWeight: 700 }}>RISK SCORE</span>
      </div>
      <RiskBar score={step.risk_score} color={color} />
      {step.amount && (
        <div style={{ marginTop: 6, color: '#64748b', fontSize: 10, fontWeight: 600 }}>
          💸 ${step.amount.toLocaleString()}
        </div>
      )}
    </button>
  );
}

function Connector({ direction, amount }: { direction: 'up' | 'down'; amount?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, padding: '2px 0' }}>
      {direction === 'down'
        ? <ChevronDown size={14} color="#334155" />
        : <ChevronUp size={14} color="#334155" />}
      {amount && (
        <span style={{ fontSize: 9, color: '#334155', fontWeight: 700 }}>${(amount / 1000).toFixed(1)}k</span>
      )}
    </div>
  );
}

export default function PathPanel({ selectedId, nodes, edges, onNodeClick }: PathPanelProps) {
  if (!selectedId) {
    return (
      <div style={{
        height: '100%', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16,
      }}>
        <div style={{
          width: 32, height: 32, borderRadius: '50%',
          border: '2px dashed rgba(255,255,255,0.1)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <ArrowRight size={14} color="#334155" />
        </div>
        <p style={{ color: '#334155', fontSize: 11, fontWeight: 600, textAlign: 'center', lineHeight: 1.5 }}>
          Click any node to trace its transaction path
        </p>
      </div>
    );
  }

  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  const selected = nodeMap.get(selectedId);

  // Upstream: nodes that send TO selectedId
  const upstream: PathStep[] = edges
    .filter(e => e.target === selectedId)
    .map(e => {
      const n = nodeMap.get(e.source);
      return n ? { id: n.id, label: n.label, risk_score: n.risk_score, amount: e.amount, direction: 'upstream' as const } : null;
    })
    .filter(Boolean) as PathStep[];

  // Downstream: nodes selectedId sends TO
  const downstream: PathStep[] = edges
    .filter(e => e.source === selectedId)
    .map(e => {
      const n = nodeMap.get(e.target);
      return n ? { id: n.id, label: n.label, risk_score: n.risk_score, amount: e.amount, direction: 'downstream' as const } : null;
    })
    .filter(Boolean) as PathStep[];

  const selectedStep: PathStep = selected
    ? { id: selected.id, label: selected.label, risk_score: selected.risk_score, direction: 'selected' }
    : { id: selectedId, label: 'NORMAL', risk_score: 0.5, direction: 'selected' };

  const totalFlow = [...upstream.map(u => u.amount || 0), ...downstream.map(d => d.amount || 0)].reduce((a, b) => a + b, 0);

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Header */}
      <div style={{ padding: '12px 14px', borderBottom: '1px solid rgba(255,255,255,0.07)', flexShrink: 0 }}>
        <p style={{ color: '#334155', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.1em', fontWeight: 700, marginBottom: 4 }}>
          Transaction Path
        </p>
        <div style={{ display: 'flex', gap: 12 }}>
          <div>
            <span style={{ color: '#60a5fa', fontSize: 14, fontWeight: 800 }}>{upstream.length}</span>
            <span style={{ color: '#334155', fontSize: 9, fontWeight: 700, marginLeft: 4 }}>INBOUND</span>
          </div>
          <div>
            <span style={{ color: '#f97316', fontSize: 14, fontWeight: 800 }}>{downstream.length}</span>
            <span style={{ color: '#334155', fontSize: 9, fontWeight: 700, marginLeft: 4 }}>OUTBOUND</span>
          </div>
          {totalFlow > 0 && (
            <div style={{ marginLeft: 'auto' }}>
              <span style={{ color: '#22c55e', fontSize: 11, fontWeight: 800 }}>${(totalFlow / 1000).toFixed(0)}k</span>
              <span style={{ color: '#334155', fontSize: 9, fontWeight: 700, marginLeft: 4 }}>TOTAL</span>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable path */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 0 }}>

        {/* Upstream section */}
        {upstream.length > 0 && (
          <>
            <p style={{ color: '#60a5fa', fontSize: 9, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 6 }}>
              ↑ Inbound ({upstream.length})
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 4 }}>
              {upstream.map(step => (
                <NodeCard key={step.id} step={step} isSelected={false} onClick={() => onNodeClick(step.id)} />
              ))}
            </div>
            <Connector direction="down" amount={upstream.reduce((s, u) => s + (u.amount || 0), 0) || undefined} />
          </>
        )}

        {/* Selected node — always visible */}
        <div style={{
          margin: '4px 0',
          padding: 2,
          borderRadius: 10,
          background: `linear-gradient(135deg, ${labelColor(selectedStep.label)}33, transparent)`,
        }}>
          <NodeCard step={selectedStep} isSelected={true} onClick={() => onNodeClick(selectedStep.id)} />
        </div>

        {/* Downstream section */}
        {downstream.length > 0 && (
          <>
            <Connector direction="down" amount={downstream.reduce((s, d) => s + (d.amount || 0), 0) || undefined} />
            <p style={{ color: '#f97316', fontSize: 9, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 6, marginTop: 4 }}>
              ↓ Outbound ({downstream.length})
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {downstream.map(step => (
                <NodeCard key={step.id} step={step} isSelected={false} onClick={() => onNodeClick(step.id)} />
              ))}
            </div>
          </>
        )}

        {upstream.length === 0 && downstream.length === 0 && (
          <p style={{ color: '#334155', fontSize: 11, textAlign: 'center', marginTop: 24, fontWeight: 600 }}>
            No connections found for this node
          </p>
        )}
      </div>
    </div>
  );
}
