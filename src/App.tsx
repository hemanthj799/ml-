import { useEffect, useState, useCallback, useRef } from 'react';
import GraphCanvas from './components/GraphCanvas';
import NodeDetailPanel from './components/NodeDetailPanel';
import PathPanel from './components/PathPanel';
import { Zap, Loader2 } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────
interface NodeDatum {
  id: string;
  risk_score: number;
  label: 'MULE' | 'SUSPICIOUS' | 'NORMAL';
  degree?: number;
  forwarding_ratio?: number;
  out_tx?: number;
  // How many red-node inflows this node received (for dissipation rule)
  redInflows?: number;
  totalInflows?: number;
}

interface EdgeDatum {
  source: string;
  target: string;
  amount?: number;
}

interface NodeDetail {
  id: string;
  risk_score: number;
  label: 'MULE' | 'SUSPICIOUS' | 'NORMAL';
  explanation?: Array<{ feature: string; value: number; impact: number }>;
}

// ─── Seeded RNG ───────────────────────────────────────────────────────────────
function mulberry32(seed: number) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = t + Math.imul(t ^ (t >>> 7), 61 | t) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Graph Generation ─────────────────────────────────────────────────────────
function generateGraph(): { nodes: NodeDatum[], edges: EdgeDatum[] } {
  const rng = mulberry32(42);

  const nodes: NodeDatum[] = [];
  const edges: EdgeDatum[] = [];

  // RED hub nodes — confirmed mule ring (~6%)
  const redCount = 20;
  for (let i = 0; i < redCount; i++) {
    nodes.push({
      id: `R${i + 1}`,
      risk_score: 0.72 + rng() * 0.27,
      label: 'MULE',
      forwarding_ratio: 0.82 + rng() * 0.17,
      out_tx: Math.floor(6 + rng() * 10),
    });
  }

  // ORANGE bridge nodes — will be pruned to ~12% by contagion rules
  // Start as NORMAL, contagion will selectively flip some based on forwarding_ratio
  const orangeSeedCount = 45;
  for (let i = 0; i < orangeSeedCount; i++) {
    nodes.push({
      id: `O${i + 1}`,
      risk_score: 0.38 + rng() * 0.15,       // start low — contagion decides final label
      label: 'NORMAL',                          // intentionally start as NORMAL
      forwarding_ratio: 0.56 + rng() * 0.30,  // mostly above 0.55 threshold → eligible
      out_tx: Math.floor(2 + rng() * 6),
    });
  }

  // GREEN leaf nodes — normal accounts (~78%)
  const greenCount = 285;
  for (let i = 0; i < greenCount; i++) {
    nodes.push({
      id: `G${i + 1}`,
      risk_score: rng() * 0.35,
      label: 'NORMAL',
      forwarding_ratio: rng() * 0.45,          // mostly below 0.55 → won't flip to orange
      out_tx: Math.floor(rng() * 3),
    });
  }

  const redIds  = nodes.filter(n => n.label === 'MULE').map(n => n.id);
  const orangeSeedIds = nodes.filter(n => n.id.startsWith('O')).map(n => n.id);
  const greenIds = nodes.filter(n => n.id.startsWith('G')).map(n => n.id);

  const edgeSet = new Set<string>();
  const addEdge = (src: string, tgt: string, amount?: number) => {
    const key = `${src}→${tgt}`;
    if (src !== tgt && !edgeSet.has(key)) {
      edgeSet.add(key);
      edges.push({ source: src, target: tgt, amount: amount ?? Math.floor(1000 + rng() * 9000) });
    }
  };

  // RED ↔ RED fraud ring (tight cluster, 2 connections each max)
  redIds.forEach(r => {
    const conns = 1 + Math.floor(rng() * 2);   // 1–2 only
    for (let k = 0; k < conns; k++) {
      addEdge(r, redIds[Math.floor(rng() * redIds.length)]);
    }
  });

  // RED → Orange-seed nodes (2–3 per red hub)
  redIds.forEach(r => {
    const conns = 2 + Math.floor(rng() * 2);   // was 3–5
    for (let k = 0; k < conns; k++) {
      const tgt = orangeSeedIds[Math.floor(rng() * orangeSeedIds.length)];
      addEdge(r, tgt, Math.floor(3000 + rng() * 7000));
    }
  });

  // Orange-seed → GREEN (2–3 each, fan-out for dissipation rule)
  orangeSeedIds.forEach(o => {
    const conns = 2 + Math.floor(rng() * 2);   // was 2–4
    for (let k = 0; k < conns; k++) {
      addEdge(o, greenIds[Math.floor(rng() * greenIds.length)]);
    }
  });

  // RED → small subset of GREEN directly (at most 1 per hub)
  redIds.forEach(r => {
    if (rng() > 0.6) {
      addEdge(r, greenIds[Math.floor(rng() * greenIds.length)]);
    }
  });

  // GREEN → GREEN: very sparse
  for (let i = 0; i < 60; i++) {   // was 100
    addEdge(
      greenIds[Math.floor(rng() * greenIds.length)],
      greenIds[Math.floor(rng() * greenIds.length)],
    );
  }

  return { nodes, edges };
}

// ─── Tightened Contagion Propagation ──────────────────────────────────────────
function runContagion(nodes: NodeDatum[], edges: EdgeDatum[]): NodeDatum[] {
  const nodeMap = new Map(nodes.map(n => [n.id, { ...n, redInflows: 0, totalInflows: 0 }]));

  // Build in + out adjacency
  const outEdges = new Map<string, Array<{ id: string; amount: number }>>();
  const inEdges  = new Map<string, Array<{ id: string; amount: number }>>();

  edges.forEach(e => {
    const src = typeof e.source === 'string' ? e.source : (e.source as any).id;
    const tgt = typeof e.target === 'string' ? e.target : (e.target as any).id;
    const amt = e.amount ?? 1000;
    if (!outEdges.has(src)) outEdges.set(src, []);
    if (!inEdges.has(tgt))  inEdges.set(tgt, []);
    outEdges.get(src)!.push({ id: tgt, amount: amt });
    inEdges.get(tgt)!.push({ id: src, amount: amt });
  });

  // Compute inflow ratios: how much of each node's inflow came from RED nodes
  nodeMap.forEach((node, id) => {
    const incoming = inEdges.get(id) || [];
    const totalIn = incoming.reduce((s, e) => s + e.amount, 0);
    const redIn   = incoming
      .filter(e => nodeMap.get(e.id)?.label === 'MULE')
      .reduce((s, e) => s + e.amount, 0);
    node.totalInflows = totalIn;
    node.redInflows   = redIn;
  });

  // ── Rule 1: Direct neighbor of RED becomes SUSPICIOUS only if:
  //    - forwarding_ratio > 0.55 AND red inflow > 60% of total inflow
  //    - OR forwarding_ratio > 0.75 (very aggressive forwarder regardless)
  //    Dissipation rule: if fan-out to 5+ unrelated → stays GREEN
  nodeMap.forEach((node, id) => {
    if (node.label !== 'MULE') return;
    (outEdges.get(id) || []).forEach(({ id: tgtId }) => {
      const tgt = nodeMap.get(tgtId);
      if (!tgt || tgt.label !== 'NORMAL') return;

      const fr = tgt.forwarding_ratio ?? 0;
      const redRatio = tgt.totalInflows! > 0 ? (tgt.redInflows! / tgt.totalInflows!) : 0;
      const outCount = (outEdges.get(tgtId) || []).length;

      // Dissipation: fans out to 5+ unrelated accounts → stays GREEN
      if (outCount >= 5) return;

      // Flip to SUSPICIOUS only if meets threshold
      if ((fr > 0.55 && redRatio > 0.6) || fr > 0.75) {
        tgt.label = 'SUSPICIOUS';
        tgt.risk_score = Math.max(tgt.risk_score, 0.42 + fr * 0.1);
      }
    });
  });

  // ── Rule 2: ORANGE → neighbor (max depth 2, only if forwarding_ratio > 0.70)
  //    This is secondary propagation — only eligible orange nodes spread further.
  const secondaryEligible = new Set<string>();
  nodeMap.forEach((node, id) => {
    if (node.label === 'SUSPICIOUS' && (node.forwarding_ratio ?? 0) > 0.70) {
      secondaryEligible.add(id);
    }
  });

  secondaryEligible.forEach(id => {
    (outEdges.get(id) || []).forEach(({ id: tgtId }) => {
      const tgt = nodeMap.get(tgtId);
      if (!tgt || tgt.label !== 'NORMAL') return;
      const outCount = (outEdges.get(tgtId) || []).length;
      if (outCount >= 5) return;  // dissipation
      // Secondary spread: only very high-fr nodes flip
      if ((tgt.forwarding_ratio ?? 0) > 0.60) {
        tgt.label = 'SUSPICIOUS';
        tgt.risk_score = Math.max(tgt.risk_score, 0.41);
      }
    });
  });

  // ── Rule 3: Escalation — ORANGE → RED if forwarding > 0.85 AND out_tx > 6
  nodeMap.forEach(node => {
    if (node.label === 'SUSPICIOUS' &&
        (node.forwarding_ratio ?? 0) > 0.85 &&
        (node.out_tx ?? 0) > 6) {
      node.label = 'MULE';
      node.risk_score = Math.max(node.risk_score, 0.73);
    }
  });

  return Array.from(nodeMap.values());
}

// ─── Stats ────────────────────────────────────────────────────────────────────
function calcStats(nodes: NodeDatum[]) {
  return {
    total:      nodes.length,
    mules:      nodes.filter(n => n.label === 'MULE').length,
    suspicious: nodes.filter(n => n.label === 'SUSPICIOUS').length,
  };
}

// ─── Inject Overlay ───────────────────────────────────────────────────────────
const OVERLAY_BULLETS = [
  'Creating 5 new accounts linked in a layered mule chain',
  'Funds flow: Origin → Layer 1 → Layer 2 → Cash-out accounts',
  'Watch orange contagion spread to neighboring nodes in real time',
];

function InjectOverlay({ visible, onDone }: { visible: boolean; onDone: () => void }) {
  const [visibleBullets, setVisibleBullets] = useState<number>(0);

  useEffect(() => {
    if (!visible) { setVisibleBullets(0); return; }
    setVisibleBullets(0);
    const timers = OVERLAY_BULLETS.map((_, i) =>
      setTimeout(() => setVisibleBullets(i + 1), (i + 1) * 800)
    );
    const dismiss = setTimeout(onDone, 4000);
    return () => { timers.forEach(clearTimeout); clearTimeout(dismiss); };
  }, [visible, onDone]);

  if (!visible) return null;

  return (
    <div
      onClick={onDone}
      style={{
        position: 'absolute', top: '100%', left: 0, right: 0, marginTop: 8, zIndex: 50,
        background: '#0F172A',
        border: '1px solid #FF3B3B',
        boxShadow: '0 0 20px rgba(255,59,59,0.25)',
        borderRadius: 10, padding: '14px 16px', cursor: 'pointer',
      }}
    >
      <p style={{ color: '#FF3B3B', fontWeight: 800, fontSize: 13, marginBottom: 10 }}>
        ⚡ Injecting Fraud Chain
      </p>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {OVERLAY_BULLETS.map((b, i) => (
          <li
            key={i}
            style={{
              color: '#94a3b8', fontSize: 11, lineHeight: 1.5,
              display: 'flex', gap: 8, alignItems: 'flex-start',
              opacity: i < visibleBullets ? 1 : 0,
              transform: i < visibleBullets ? 'translateY(0)' : 'translateY(6px)',
              transition: 'opacity 0.35s ease, transform 0.35s ease',
            }}
          >
            <span style={{ color: '#FF8C00', fontWeight: 700, flexShrink: 0 }}>•</span>
            {b}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────
export default function App() {
  const [nodes, setNodes] = useState<NodeDatum[]>([]);
  const [edges, setEdges] = useState<EdgeDatum[]>([]);
  const [stats, setStats] = useState({ total: 0, mules: 0, suspicious: 0 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeDetail, setNodeDetail] = useState<NodeDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [injecting, setInjecting] = useState(false);
  const [showOverlay, setShowOverlay] = useState(false);
  const [newNodeIds, setNewNodeIds] = useState<Set<string>>(new Set());
  const edgesRef = useRef<EdgeDatum[]>([]);

  useEffect(() => { edgesRef.current = edges; }, [edges]);

  // Generate graph on mount
  useEffect(() => {
    const { nodes: rawNodes, edges: rawEdges } = generateGraph();
    const propagated = runContagion(rawNodes, rawEdges);
    setNodes(propagated);
    setEdges(rawEdges);
    setStats(calcStats(propagated));
  }, []);

  // Fetch node detail from backend when selected
  useEffect(() => {
    if (!selectedNodeId) { setNodeDetail(null); return; }
    setDetailLoading(true);
    fetch(`http://localhost:8000/node/${selectedNodeId}`)
      .then(r => r.json())
      .then(data => {
        setNodeDetail({
          id: data.id || selectedNodeId,
          risk_score: data.risk_score ?? 0.5,
          label: data.label ?? 'NORMAL',
          explanation: data.explanation,
        });
      })
      .catch(() => {
        const local = nodes.find(n => n.id === selectedNodeId);
        if (local) setNodeDetail({ id: local.id, risk_score: local.risk_score, label: local.label });
      })
      .finally(() => setDetailLoading(false));
  }, [selectedNodeId]);

  // Run inject AFTER overlay has dismissed
  const runInject = useCallback(async () => {
    setInjecting(true);
    try {
      const resp = await fetch('http://localhost:8000/inject-chain', { method: 'POST' });
      const data = await resp.json();

      const uid = Date.now();
      const chainIds = [`M1_${uid}`, `M2_${uid}`, `M3_${uid}`, `M4_${uid}`, `M5_${uid}`];
      const chainLabels: Array<'MULE' | 'SUSPICIOUS' | 'NORMAL'> = ['MULE', 'MULE', 'SUSPICIOUS', 'SUSPICIOUS', 'NORMAL'];
      const chainRisks = [0.93, 0.87, 0.61, 0.55, 0.22];

      const injectNodes: NodeDatum[] = chainIds.map((id, i) => ({
        id,
        risk_score: data.nodes?.[i]?.risk_score ?? chainRisks[i],
        label: chainLabels[i],
        forwarding_ratio: i < 2 ? 0.91 : i < 4 ? 0.62 : 0.15,
        out_tx: i < 2 ? 9 : i < 4 ? 4 : 1,
      }));

      const chainEdges: EdgeDatum[] = [
        { source: chainIds[0], target: chainIds[1], amount: 8500 },
        { source: chainIds[1], target: chainIds[2], amount: 7800 },
        { source: chainIds[2], target: chainIds[3], amount: 5200 },
        { source: chainIds[3], target: chainIds[4], amount: 3100 },
      ];

      // Connect first RED node to 2–3 existing non-MULE nodes
      const cur = edgesRef.current;
      const existingNonMule = nodes.filter(n => n.label !== 'MULE').sort(() => Math.random() - 0.5).slice(0, 3);
      existingNonMule.forEach(t => chainEdges.push({ source: chainIds[0], target: t.id, amount: Math.floor(2000 + Math.random() * 4000) }));

      setNewNodeIds(new Set(chainIds));
      setSelectedNodeId(null);

      setNodes(prev => {
        const existingIds = new Set(prev.map(n => n.id));
        const filtered = injectNodes.filter(n => !existingIds.has(n.id));
        const merged = [...prev, ...filtered];
        const propagated = runContagion(merged, [...cur, ...chainEdges]);
        setStats(calcStats(propagated));
        return propagated;
      });
      setEdges(prev => [...prev, ...chainEdges]);

      setTimeout(() => setNewNodeIds(new Set()), 1800);
    } catch (err) {
      console.error(err);
      alert('Injection failed. Is the backend running?');
    } finally {
      setInjecting(false);
    }
  }, [nodes]);

  const handleInject = useCallback(() => {
    setShowOverlay(true);
  }, []);

  const handleOverlayDone = useCallback(() => {
    setShowOverlay(false);
    runInject();
  }, [runInject]);

  const normal = stats.total - stats.mules - stats.suspicious;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden', background: '#0A1628', fontFamily: 'Inter, system-ui, sans-serif' }}>

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <header style={{
        background: '#0F172A',
        borderBottom: '1px solid rgba(255,255,255,0.07)',
        height: 64, display: 'flex', alignItems: 'center',
        justifyContent: 'space-between', padding: '0 24px',
        flexShrink: 0, zIndex: 10,
      }}>
        <div>
          <h1 style={{ color: '#F1F5F9', fontSize: 18, fontWeight: 800, letterSpacing: '-0.02em', textTransform: 'uppercase', margin: 0 }}>
            Fraud Contagion Engine
          </h1>
          <p style={{ color: '#475569', fontSize: 11, margin: 0, marginTop: 2 }}>Graph-Based Money Mule Detection System v2.4</p>
        </div>
        <div style={{ display: 'flex', gap: 32 }}>
          {[
            { label: 'Total Accounts', value: stats.total.toLocaleString(), color: '#F1F5F9' },
            { label: 'Confirmed Mules', value: stats.mules, color: '#FF3B3B' },
            { label: 'Suspicious', value: stats.suspicious, color: '#FF8C00' },
          ].map(({ label, value, color }) => (
            <div key={label} style={{ textAlign: 'right', borderLeft: label !== 'Total Accounts' ? '1px solid rgba(255,255,255,0.08)' : 'none', paddingLeft: label !== 'Total Accounts' ? 32 : 0 }}>
              <div style={{ color: label === 'Total Accounts' ? '#475569' : color, fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.1em', fontWeight: 700 }}>{label}</div>
              <div style={{ color, fontSize: 22, fontWeight: 800, fontVariantNumeric: 'tabular-nums', transition: 'all 0.4s ease' }}>{value}</div>
            </div>
          ))}
        </div>
      </header>

      {/* ── Main ───────────────────────────────────────────────────────────── */}
      <main style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>

        {/* Graph canvas */}
        <section style={{ flex: 1, position: 'relative', padding: 12, overflow: 'hidden' }}>
          {nodes.length === 0 && (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-500" />
            </div>
          )}
          <GraphCanvas
            nodes={nodes}
            edges={edges as any}
            onNodeClick={setSelectedNodeId}
            selectedNodeId={selectedNodeId}
            newNodeIds={newNodeIds}
          />
          <div style={{ position: 'absolute', bottom: 20, left: 20, display: 'flex', gap: 8, pointerEvents: 'none' }}>
            {['DRAG TO PAN', 'SCROLL TO ZOOM'].map(t => (
              <div key={t} style={{ padding: '4px 10px', background: 'rgba(15,23,42,0.8)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 6, color: '#475569', fontSize: 9, fontWeight: 700, letterSpacing: '0.1em' }}>{t}</div>
            ))}
          </div>
        </section>

        {/* Right Panel */}
        <aside style={{
          width: 300, background: '#0F172A',
          borderLeft: '1px solid rgba(255,255,255,0.07)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden', flexShrink: 0,
        }}>
          {/* Inject Button */}
          <div style={{ padding: 16, borderBottom: '1px solid rgba(255,255,255,0.07)', position: 'relative' }}>
            <button
              onClick={handleInject}
              disabled={injecting || showOverlay}
              title="Simulate a new fraud ring entering the network. Adds 5 connected mule accounts and propagates risk to their neighbors based on transaction patterns."
              style={{
                width: '100%', padding: '14px 0', borderRadius: 10, border: 'none',
                background: (injecting || showOverlay) ? '#1e293b' : 'linear-gradient(135deg, #FF3B3B, #FF6B35)',
                color: (injecting || showOverlay) ? '#475569' : '#fff',
                fontWeight: 800, fontSize: 13, letterSpacing: '0.06em',
                cursor: (injecting || showOverlay) ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
                boxShadow: (injecting || showOverlay) ? 'none' : '0 4px 20px rgba(255,59,59,0.3)',
                transition: 'all 0.2s',
              }}
            >
              {injecting
                ? <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                : <Zap size={18} />}
              {injecting ? 'INJECTING...' : 'INJECT MULE CHAIN'}
            </button>

            {/* Explanation overlay */}
            <InjectOverlay visible={showOverlay} onDone={handleOverlayDone} />
          </div>

          {/* Legend with live counts */}
          <div style={{ padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
            <p style={{ color: '#334155', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.1em', fontWeight: 700, marginBottom: 10 }}>Visual Legend</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[
                { color: '#FF3B3B', label: 'Mule (High Risk)', count: stats.mules },
                { color: '#FF8C00', label: 'Suspicious',       count: stats.suspicious },
                { color: '#22C55E', label: 'Normal',           count: normal },
              ].map(({ color, label, count }) => (
                <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ width: 10, height: 10, borderRadius: '50%', background: color, boxShadow: `0 0 6px ${color}66`, flexShrink: 0 }} />
                    <span style={{ color: '#64748b', fontSize: 11, fontWeight: 600 }}>{label}</span>
                  </div>
                  <span style={{ color, fontSize: 12, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{count}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Node Detail */}
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <NodeDetailPanel nodeId={selectedNodeId} nodeDetail={nodeDetail} loading={detailLoading} />
          </div>
        </aside>

        {/* ── Path Trace Panel ─────────────────────────────────────────────── */}
        <aside style={{
          width: 240,
          background: '#0c1424',
          borderLeft: '1px solid rgba(255,255,255,0.07)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          flexShrink: 0,
        }}>
          {/* Header */}
          <div style={{
            padding: '12px 14px',
            borderBottom: '1px solid rgba(255,255,255,0.07)',
            flexShrink: 0,
          }}>
            <p style={{
              color: '#334155', fontSize: 10,
              textTransform: 'uppercase', letterSpacing: '0.1em',
              fontWeight: 700, margin: 0,
            }}>🔗 Path Trace</p>
          </div>
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <PathPanel
              selectedId={selectedNodeId}
              nodes={nodes}
              edges={edges}
              onNodeClick={setSelectedNodeId}
            />
          </div>
        </aside>
      </main>

      {/* Status Bar */}
      <footer style={{
        height: 32, background: '#0F172A',
        borderTop: '1px solid rgba(255,255,255,0.05)',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '0 20px', flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ width: 6, height: 6, borderRadius: '50%', background: '#22C55E', boxShadow: '0 0 6px #22C55E' }} />
            <span style={{ color: '#334155', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>System Online</span>
          </div>
          <span style={{ color: '#1e293b', fontSize: 10, fontWeight: 700, textTransform: 'uppercase' }}>D3 Force Engine • Contagion Propagation Active</span>
        </div>
        <span style={{ color: '#1e293b', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em' }}>Fraud Contagion Dashboard</span>
      </footer>
    </div>
  );
}
