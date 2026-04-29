import { useEffect, useRef, useCallback } from 'react';
import * as d3 from 'd3';

interface NodeDatum {
  id: string;
  risk_score: number;
  label: 'MULE' | 'SUSPICIOUS' | 'NORMAL';
  degree?: number;
  x?: number;
  y?: number;
  fx?: number | null;
  fy?: number | null;
  vx?: number;
  vy?: number;
}

interface EdgeDatum {
  source: string | NodeDatum;
  target: string | NodeDatum;
  amount?: number;
  index?: number;
}

interface GraphCanvasProps {
  nodes: NodeDatum[];
  edges: Array<{ source: string; target: string; amount?: number }>;
  onNodeClick: (nodeId: string) => void;
  selectedNodeId: string | null;
  newNodeIds?: Set<string>;
}

const NODE_LABEL_COLOR: Record<string, string> = {
  MULE:       '#FF3B3B',
  SUSPICIOUS: '#FF8C00',
  NORMAL:     '#22C55E',
};

function getColor(label: string) { return NODE_LABEL_COLOR[label] ?? '#22C55E'; }

function getRadius(label: string, degree: number): number {
  if (label === 'MULE')       return Math.min(18 + Math.sqrt(degree) * 1.4, 26);
  if (label === 'SUSPICIOUS') return Math.min(10 + Math.sqrt(degree) * 0.8, 15);
  return Math.min(7 + Math.sqrt(degree) * 0.5, 10);
}

/**
 * Build an SVG path "d" string for an edge from (sx,sy) to (tx,ty),
 * starting at the SOURCE node's boundary and ending at the TARGET node's boundary.
 */
function buildEdgePath(
  sx: number, sy: number, tx: number, ty: number,
  sr: number, tr: number,
): string {
  const dx = tx - sx;
  const dy = ty - sy;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  const x1 = sx + ux * (sr + 2);
  const y1 = sy + uy * (sr + 2);
  const x2 = tx - ux * (tr + 3); // +3 so arrowhead tip touches boundary
  const y2 = ty - uy * (tr + 3);

  return `M${x1},${y1} L${x2},${y2}`;
}

export default function GraphCanvas({
  nodes, edges, onNodeClick, selectedNodeId, newNodeIds,
}: GraphCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);

  const draw = useCallback(() => {
    if (!svgRef.current || nodes.length === 0) return;

    const svg    = d3.select(svgRef.current);
    const width  = svgRef.current.clientWidth  || 900;
    const height = svgRef.current.clientHeight || 600;

    svg.selectAll('*').remove();

    // ── Defs ─────────────────────────────────────────────────────────────────
    const defs = svg.append('defs');

    // Glow filters
    ['red-glow', 'orange-glow'].forEach((id, i) => {
      const f = defs.append('filter')
        .attr('id', id).attr('x', '-40%').attr('y', '-40%')
        .attr('width', '180%').attr('height', '180%');
      f.append('feGaussianBlur').attr('stdDeviation', i === 0 ? 4 : 2.5).attr('result', 'blur');
      const m = f.append('feMerge');
      m.append('feMergeNode').attr('in', 'blur');
      m.append('feMergeNode').attr('in', 'SourceGraphic');
    });

    // Arrowhead for normal edges — refX=0 → tip is at the path endpoint
    const mkArrow = (id: string, color: string) => {
      defs.append('marker')
        .attr('id', id)
        .attr('viewBox', '0 -4 8 8')
        .attr('refX', 0)
        .attr('refY', 0)
        .attr('markerWidth', 6)
        .attr('markerHeight', 6)
        .attr('orient', 'auto')
        .append('path')
        .attr('d', 'M0,-4L8,0L0,4Z')
        .attr('fill', color);
    };
    mkArrow('arr-default', '#475569');
    mkArrow('arr-mule',    '#ef4444');
    mkArrow('arr-hi',      '#FF8C00');
    mkArrow('arr-sel',     '#3b82f6');

    // ── Root (zoom/pan) ───────────────────────────────────────────────────────
    const root = svg.append('g');
    svg.call(
      d3.zoom<SVGSVGElement, unknown>()
        .scaleExtent([0.06, 6])
        .on('zoom', e => root.attr('transform', e.transform))
    );

    // ── Build degree map ──────────────────────────────────────────────────────
    const degMap = new Map<string, number>();
    nodes.forEach(n => degMap.set(n.id, 0));
    edges.forEach(e => {
      degMap.set(e.source, (degMap.get(e.source) || 0) + 1);
      degMap.set(e.target, (degMap.get(e.target) || 0) + 1);
    });

    // ── Sim nodes (clone to let D3 mutate x/y) ───────────────────────────────
    const simNodes: NodeDatum[] = nodes.map(n => ({
      ...n,
      degree: degMap.get(n.id) || 0,
    }));

    // ── Sim edges — pass as {source: string, target: string}
    //    After forceLink processes them, source/target become NodeDatum refs
    const simEdges: EdgeDatum[] = edges.map(e => ({
      source: e.source,
      target: e.target,
      amount: e.amount,
    }));

    // ── Force simulation (run fully before render) ────────────────────────────
    const sim = d3.forceSimulation<NodeDatum>(simNodes)
      .force('link',
        d3.forceLink<NodeDatum, EdgeDatum>(simEdges)
          .id(d => d.id)
          .distance(d => {
            const s = d.source as NodeDatum;
            const t = d.target as NodeDatum;
            if (s.label === 'MULE' && t.label === 'MULE') return 100;
            if (s.label === 'NORMAL' && t.label === 'NORMAL') return 100;
            return 80;
          })
          .strength(0.5)
      )
      .force('charge',
        d3.forceManyBody<NodeDatum>().strength(d =>
          d.label === 'MULE' ? -350 : d.label === 'SUSPICIOUS' ? -200 : -100
        )
      )
      .force('center', d3.forceCenter(width / 2, height / 2).strength(0.08))
      .force('collide',
        d3.forceCollide<NodeDatum>()
          .radius(d => getRadius(d.label, d.degree || 0) + 10)
          .strength(1)
      )
      .stop();

    // After tick, simNodes[i].x/y and simEdges[i].source/target are populated
    sim.tick(400);

    // Build a fast id → simNode lookup (D3 mutates in-place)
    const idToSim = new Map<string, NodeDatum>(simNodes.map(n => [n.id, n]));

    // Collect selected node's connected IDs for highlight
    const connectedIds = new Set<string>();
    if (selectedNodeId) {
      simEdges.forEach(e => {
        const s = (e.source as NodeDatum).id;
        const t = (e.target as NodeDatum).id;
        if (s === selectedNodeId) connectedIds.add(t);
        if (t === selectedNodeId) connectedIds.add(s);
      });
    }

    // ── Edge layer (drawn BELOW nodes) ────────────────────────────────────────
    const edgeG = root.append('g').attr('class', 'edges');

    simEdges.forEach((e, idx) => {
      // After sim.tick(), e.source and e.target are NodeDatum objects
      const sNode = e.source as NodeDatum;
      const tNode = e.target as NodeDatum;

      if (sNode.x == null || tNode.x == null) return;

      const sr = getRadius(sNode.label, sNode.degree || 0);
      const tr = getRadius(tNode.label, tNode.degree || 0);

      const isMule     = sNode.label === 'MULE';
      const isHighVal  = (e.amount || 0) > 4000;
      const isSelected = selectedNodeId
        ? sNode.id === selectedNodeId || tNode.id === selectedNodeId
        : false;

      let markerColor: string;
      let strokeColor: string;
      let strokeOpacity: number;
      let strokeWidth: number;

      if (isSelected) {
        markerColor  = 'arr-sel';
        strokeColor  = '#3b82f6';
        strokeOpacity = 0.9;
        strokeWidth  = 2.5;
      } else if (isMule) {
        markerColor  = 'arr-mule';
        strokeColor  = '#ef4444';
        strokeOpacity = selectedNodeId ? 0.12 : 0.50;
        strokeWidth  = isHighVal ? 2 : 1.5;
      } else {
        markerColor  = 'arr-default';
        strokeColor  = '#475569';
        strokeOpacity = selectedNodeId ? 0.08 : 0.30;
        strokeWidth  = 1.2;
      }

      const d = buildEdgePath(sNode.x, sNode.y!, tNode.x, tNode.y!, sr, tr);

      edgeG.append('path')
        .attr('d', d)
        .attr('stroke', strokeColor)
        .attr('stroke-opacity', strokeOpacity)
        .attr('stroke-width', strokeWidth)
        .attr('fill', 'none')
        .attr('marker-end', `url(#${markerColor})`);
    });

    // ── Node layer ────────────────────────────────────────────────────────────
    const nodeG = root.append('g').attr('class', 'nodes');

    const nodeEl = nodeG
      .selectAll<SVGCircleElement, NodeDatum>('circle')
      .data(simNodes)
      .join('circle')
      .attr('r',      d => getRadius(d.label, d.degree || 0))
      .attr('fill',   d => getColor(d.label))
      .attr('filter', d => d.label === 'MULE' ? 'url(#red-glow)' : d.label === 'SUSPICIOUS' ? 'url(#orange-glow)' : null)
      .attr('cx', d => d.x!)
      .attr('cy', d => d.y!)
      .attr('stroke', d => {
        if (d.id === selectedNodeId) return '#3b82f6';
        return d.label === 'MULE' ? '#ff7070' : d.label === 'SUSPICIOUS' ? '#ffaa50' : '#4ade80';
      })
      .attr('stroke-width', d => d.id === selectedNodeId ? 3 : (d.label === 'MULE' ? 2 : 1))
      .attr('opacity', d => {
        if (newNodeIds?.has(d.id)) return 0;
        if (selectedNodeId && d.id !== selectedNodeId && !connectedIds.has(d.id)) return 0.4;
        return 1;
      })
      .attr('cursor', 'pointer');

    // Animate new injected nodes
    if (newNodeIds && newNodeIds.size > 0) {
      nodeEl.filter(d => newNodeIds.has(d.id))
        .attr('r', 0).attr('opacity', 0)
        .transition().delay((_, i) => i * 200).duration(450).ease(d3.easeBounceOut)
        .attr('r',       d => getRadius(d.label, d.degree || 0))
        .attr('opacity', 1);
    }

    // ── Labels ────────────────────────────────────────────────────────────────
    const labelG = root.append('g').attr('class', 'labels');
    labelG.selectAll('text')
      .data(simNodes.filter(d => d.label === 'MULE' || d.id === selectedNodeId))
      .join('text')
      .attr('x', d => d.x!)
      .attr('y', d => d.y! + 4)
      .attr('text-anchor', 'middle')
      .attr('fill', '#fff')
      .attr('font-size', d => d.id === selectedNodeId ? '10px' : '9px')
      .attr('font-weight', 'bold')
      .attr('pointer-events', 'none')
      .text(d => d.id);

    // ── Interactions ──────────────────────────────────────────────────────────
    nodeEl
      .on('mouseenter', function(_, d) {
        d3.select(this).raise()
          .transition().duration(100)
          .attr('r', getRadius(d.label, d.degree || 0) * 1.3);
      })
      .on('mouseleave', function(_, d) {
        d3.select(this)
          .transition().duration(100)
          .attr('r', getRadius(d.label, d.degree || 0));
      })
      .on('click', (_, d) => onNodeClick(d.id));

    // Drag
    nodeEl.call(
      d3.drag<SVGCircleElement, NodeDatum>()
        .on('start', (_, d) => { d.fx = d.x; d.fy = d.y; })
        .on('drag',  (ev, d) => {
          d.fx = ev.x; d.fy = ev.y;
          d3.select(ev.sourceEvent.target as Element).attr('cx', ev.x).attr('cy', ev.y);
        })
        .on('end', (_, d) => { d.fx = null; d.fy = null; })
    );

  }, [nodes, edges, onNodeClick, selectedNodeId, newNodeIds]);

  useEffect(() => {
    draw();
    const onResize = () => draw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [draw]);

  return (
    <svg
      ref={svgRef}
      style={{ width: '100%', height: '100%', background: '#0F172A' }}
      className="rounded-xl"
    />
  );
}
