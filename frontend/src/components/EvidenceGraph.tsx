import { useMemo, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { GraphEdge, GraphNode, PathStep } from "../api";

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  pathSteps?: PathStep[];
  highlightedText?: string;
  highlightedLabel?: string;
}

interface RectBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function prettyFromId(id: string): string {
  const parts = id.split(":");
  const raw = parts.length > 1 ? parts.slice(1).join(":") : id;
  return raw.replace(/-/g, " ");
}

function boxesIntersect(a: RectBox, b: RectBox, pad = 0): boolean {
  return !(a.x2 + pad <= b.x1 || b.x2 + pad <= a.x1 || a.y2 + pad <= b.y1 || b.y2 + pad <= a.y1);
}

function quadPoint(p0: number, p1: number, p2: number, t: number): number {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
}

export function EvidenceGraph({
  nodes,
  edges,
  pathSteps = [],
  highlightedText,
  highlightedLabel,
}: Props) {
  const reduced = useReducedMotion();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEdgeIdx, setSelectedEdgeIdx] = useState<number | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const layout = useMemo(() => {
    const nodeById = new Map<string, GraphNode>();
    for (const n of nodes) nodeById.set(n.id, n);

    const effectiveEdges: GraphEdge[] =
      edges.length > 0
        ? edges.slice(0, 24)
        : pathSteps.slice(0, 12).map((s, idx) => ({
            id: `path-${idx}-${s.from_id}-${s.to_id}`,
            from: s.from_id,
            type: s.relation,
            to: s.to_id,
            properties: {},
            event_time: s.event_time,
            is_current: s.is_current,
            invalidated_at: null,
          }));

    const orderedIds: string[] = [];
    const pushId = (id: string) => {
      if (id && !orderedIds.includes(id) && orderedIds.length < 12) {
        orderedIds.push(id);
      }
    };
    for (const e of effectiveEdges) {
      pushId(e.from);
      pushId(e.to);
    }
    for (const n of nodes) {
      pushId(n.id);
    }

    const visibleNodes: GraphNode[] = orderedIds.map((id) => {
      const existing = nodeById.get(id);
      if (existing) return existing;
      const prefix = id.includes(":") ? id.split(":")[0].toUpperCase() : "ENTITY";
      return { id, name: prettyFromId(id), type: prefix, aliases: [] };
    });

    const idSet = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = effectiveEdges
      .filter((e) => idSet.has(e.from) && idSet.has(e.to) && e.from !== e.to)
      .slice(0, 14);

    const w = 980;
    const h = 470;
    const pos = new Map<string, { x: number; y: number }>();

    const colForType = (t: string): number => {
      if (t === "ORG" || t === "COMP" || t === "ORG_REG" || t === "PERSON") return 0;
      if (t === "SEGMENT" || t === "FIN_INST" || t === "PRODUCT") return 1;
      return 2;
    };

    const cols: GraphNode[][] = [[], [], []];
    for (const n of visibleNodes) {
      let c = colForType(n.type);
      if (cols[c].length >= 5) {
        c = cols.findIndex((bucket) => bucket.length < 4);
        if (c === -1) c = visibleNodes.indexOf(n) % 3;
      }
      cols[c].push(n);
    }

    const colXs = [245, 490, 735];
    cols.forEach((bucket, cIdx) => {
      const count = bucket.length;
      if (count === 0) return;
      const topPad = 92;
      const span = h - topPad * 2;
      bucket.forEach((n, rIdx) => {
        const y = count === 1 ? h / 2 : topPad + (rIdx / (count - 1)) * span;
        const xJitter = (rIdx % 2 === 0 ? -1 : 1) * (count > 2 ? 12 : 0);
        pos.set(n.id, { x: colXs[cIdx] + xJitter, y });
      });
    });

    const nodeRects: RectBox[] = [];
    for (const n of visibleNodes) {
      const p = pos.get(n.id);
      if (!p) continue;
      nodeRects.push({ x1: p.x - 82, y1: p.y - 22, x2: p.x + 82, y2: p.y + 22 });
    }

    // Build curved geometry + collision-free pill placement per edge
    const placedPills: RectBox[] = [];
    const routedEdges = visibleEdges
      .map((edge, idx) => {
        const p1 = pos.get(edge.from);
        const p2 = pos.get(edge.to);
        if (!p1 || !p2) return null;
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const sameCol = Math.abs(dx) < 35;
        const arcDir = p1.x > w * 0.5 ? 1 : -1;
        const startX = sameCol ? p1.x + arcDir * 82 : p1.x + Math.sign(dx) * 82;
        const endX = sameCol ? p2.x + arcDir * 82 : p2.x - Math.sign(dx) * 82;
        const startY = p1.y;
        const endY = sameCol ? p2.y : p2.y - Math.sign(dy) * 8;

        const cx = sameCol
          ? (p1.x + p2.x) / 2 + arcDir * 175
          : (startX + endX) / 2;
        const cy = sameCol
          ? (startY + endY) / 2
          : (startY + endY) / 2 +
            (Math.abs(dy) < 28
              ? Math.abs(dx) > 300
                ? startY < h / 2
                  ? -90
                  : 90
                : -44
              : idx % 2 === 0
                ? -24
                : 24);
        const pathD = `M ${startX} ${startY} Q ${cx} ${cy} ${endX} ${endY}`;

        const boxW = Math.min(104, edge.type.length * 6.0 + 16);
        const boxH = 15;
        let chosen: { lx: number; ly: number } | null = null;
        const tList = [0.5, 0.36, 0.64, 0.25, 0.75];
        const yShifts = [0, -18, 18, -34, 34, -52, 52];

        outer: for (const t of tList) {
          const bx = quadPoint(startX, cx, endX, t);
          const by = quadPoint(startY, cy, endY, t);
          for (const ys of yShifts) {
            const lx = Math.max(boxW / 2 + 8, Math.min(w - boxW / 2 - 8, bx));
            const ly = Math.max(boxH / 2 + 8, Math.min(h - boxH / 2 - 8, by + ys));
            const cand: RectBox = {
              x1: lx - boxW / 2,
              y1: ly - boxH / 2,
              x2: lx + boxW / 2,
              y2: ly + boxH / 2,
            };
            const hitsNode = nodeRects.some((nr) => boxesIntersect(cand, nr, 4));
            const hitsPill = placedPills.some((pr) => boxesIntersect(cand, pr, 4));
            if (!hitsNode && !hitsPill) {
              chosen = { lx, ly };
              placedPills.push(cand);
              break outer;
            }
          }
        }

        return { edge, idx, pathD, boxW, boxH, labelPos: chosen };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    return { visibleNodes, visibleEdges, routedEdges, pos, w, h };
  }, [nodes, edges, pathSteps]);

  const citationMatchedIds = useMemo(() => {
    const out = new Set<string>();
    if (!highlightedText) return out;
    const hay = highlightedText.toLowerCase();
    for (const n of layout.visibleNodes) {
      const terms = [n.name, ...(n.aliases || [])].filter((t) => t && t.trim().length >= 3);
      if (terms.some((t) => hay.includes(t.trim().toLowerCase()))) {
        out.add(n.id);
      }
    }
    return out;
  }, [highlightedText, layout.visibleNodes]);

  const activeNodeId = hoveredId ?? selectedId ?? layout.visibleNodes[0]?.id ?? null;
  const selectedNode = layout.visibleNodes.find((n) => n.id === (selectedId ?? layout.visibleNodes[0]?.id)) ?? null;

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return [];
    return layout.visibleEdges.filter((e) => e.from === selectedNode.id || e.to === selectedNode.id);
  }, [layout.visibleEdges, selectedNode]);

  if (nodes.length === 0 && pathSteps.length === 0) {
    return (
      <div className="v-well" style={{ textAlign: "center", paddingBlock: "var(--space-2xl)" }}>
        <p style={{ color: "var(--color-muted)" }}>
          Run a question in the workbench to render its traversed HydraDB subgraph.
        </p>
      </div>
    );
  }

  const activeEdge = selectedEdgeIdx != null ? layout.visibleEdges[selectedEdgeIdx] ?? null : null;

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-sm)", marginBottom: "var(--space-sm)", alignItems: "center" }}>
        <span className="tag tag--found">Current Disclosure</span>
        <span className="tag tag--retired">Superseded / Retired</span>
        <span className="tag">Click node or edge label to inspect</span>
        {highlightedLabel && citationMatchedIds.size > 0 && (
          <span className="tag tag--found mono">
            {highlightedLabel}: {citationMatchedIds.size} matched nodes
          </span>
        )}
        {edges.length > layout.visibleEdges.length && (
          <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
            Showing {layout.visibleEdges.length} of {edges.length} edges
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${layout.w} ${layout.h}`}
        className="graph-canvas"
        role="img"
        aria-label="HydraDB traversed entity and relation subgraph"
      >
        <defs>
          <marker id="arrow-active" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,1 L7,4 L0,7 Z" fill="var(--color-accent)" />
          </marker>
          <marker id="arrow-old" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,1 L7,4 L0,7 Z" fill="var(--color-error)" />
          </marker>
        </defs>

        {layout.routedEdges.map(({ edge, idx, pathD }) => {
          const hasCiteMatch = citationMatchedIds.size > 0;
          const isIncident = hasCiteMatch
            ? citationMatchedIds.has(edge.from) || citationMatchedIds.has(edge.to)
            : activeNodeId
              ? edge.from === activeNodeId || edge.to === activeNodeId
              : true;
          const stroke = edge.is_current ? "var(--color-accent)" : "var(--color-error)";
          return (
            <g key={edge.id || idx} opacity={isIncident ? 0.96 : 0.25}>
              <path
                d={pathD}
                fill="none"
                stroke={stroke}
                strokeWidth={isIncident ? 1.6 : 1}
                strokeOpacity={0.28}
              />
              <motion.path
                d={pathD}
                fill="none"
                stroke={stroke}
                strokeWidth={edge.is_current ? (isIncident ? 2.2 : 1.4) : 1.8}
                strokeDasharray={edge.is_current ? "8 10" : "5 5"}
                markerEnd={edge.is_current ? "url(#arrow-active)" : "url(#arrow-old)"}
                initial={reduced ? false : { strokeDashoffset: 36 }}
                animate={
                  reduced
                    ? { opacity: isIncident ? 0.92 : 0.25 }
                    : { strokeDashoffset: [36, 0], opacity: isIncident ? 0.92 : 0.25 }
                }
                transition={
                  reduced
                    ? { duration: 0.2 }
                    : {
                        strokeDashoffset: { duration: 1.8, repeat: Infinity, ease: "linear" },
                        opacity: { duration: 0.2 },
                      }
                }
              />
              {!reduced && isIncident && (
                <circle r={edge.is_current ? 3 : 2.2} fill={stroke}>
                  <animateMotion dur="2.6s" repeatCount="indefinite" path={pathD} />
                </circle>
              )}
            </g>
          );
        })}

        {layout.visibleNodes.map((node, idx) => {
          const p = layout.pos.get(node.id);
          if (!p) return null;
          const active = selectedNode?.id === node.id || citationMatchedIds.has(node.id);
          const hovered = hoveredId === node.id;
          const isCompany = node.type === "ORG" || node.type === "COMP";
          const fill = active
            ? "var(--color-accent)"
            : hovered
              ? "var(--color-paper-3)"
              : isCompany
                ? "var(--color-paper-3)"
                : "var(--color-paper-2)";
          const border = active
            ? "var(--color-accent)"
            : hovered
              ? "var(--color-accent)"
              : isCompany
                ? "var(--color-muted)"
                : "var(--color-rule-2)";
          const titleFill = active ? "var(--color-accent-ink)" : "var(--color-ink)";
          const subFill = active ? "var(--color-accent-ink)" : "var(--color-muted)";
          return (
            <motion.g
              key={node.id}
              style={{ cursor: "pointer" }}
              onClick={() => {
                setSelectedEdgeIdx(null);
                setSelectedId((prev) => (prev === node.id ? null : node.id));
              }}
              onMouseEnter={() => setHoveredId(node.id)}
              onMouseLeave={() => setHoveredId(null)}
              initial={reduced ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: Math.min(idx * 0.03, 0.35) }}
            >
              <rect
                x={p.x - 82}
                y={p.y - 22}
                width={164}
                height={44}
                rx={6}
                fill={fill}
                stroke={border}
                strokeWidth={active || hovered ? 2 : 1}
              />
              <text
                x={p.x}
                y={p.y - 3}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight="500"
                fill={titleFill}
              >
                {node.name.length > 21 ? `${node.name.slice(0, 20)}…` : node.name}
              </text>
              <text
                x={p.x}
                y={p.y + 12}
                textAnchor="middle"
                fontSize="9.5"
                fill={subFill}
                style={{ fontFamily: "var(--font-outlier)" }}
              >
                {node.type}
              </text>
            </motion.g>
          );
        })}

        {layout.routedEdges.map(({ edge, idx, boxW, boxH, labelPos }) => {
          if (!labelPos) return null;
          const isIncident = activeNodeId ? edge.from === activeNodeId || edge.to === activeNodeId : true;
          const isSelectedEdge = selectedEdgeIdx === idx;
          return (
            <g
              key={`lbl-${edge.id || idx}`}
              style={{ cursor: "pointer" }}
              opacity={isIncident || isSelectedEdge ? 1 : 0.35}
              onClick={() => {
                setSelectedId(null);
                setSelectedEdgeIdx((prev) => (prev === idx ? null : idx));
              }}
            >
              <rect
                x={labelPos.lx - boxW / 2}
                y={labelPos.ly - boxH / 2}
                width={boxW}
                height={boxH}
                rx={3}
                fill={isSelectedEdge ? "var(--color-accent)" : "var(--color-paper)"}
                fillOpacity={0.96}
                stroke={isSelectedEdge || (edge.is_current && isIncident) ? "var(--color-accent)" : "var(--color-rule)"}
                strokeWidth={isSelectedEdge ? 1.4 : 0.6}
              />
              <text
                x={labelPos.lx}
                y={labelPos.ly + 3}
                textAnchor="middle"
                fontSize="9"
                fill={isSelectedEdge ? "var(--color-accent-ink)" : "var(--color-ink-2)"}
                style={{ fontFamily: "var(--font-outlier)" }}
              >
                {edge.type}
              </text>
            </g>
          );
        })}
      </svg>

      {activeEdge && (
        <div className="v-well" style={{ marginTop: "var(--space-sm)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-sm)" }}>
            <span style={{ fontSize: "var(--text-sm)" }}>
              <strong>{prettyFromId(activeEdge.from)}</strong>{" "}
              <span className="mono" style={{ color: "var(--color-accent)" }}>--[{activeEdge.type}]--&gt;</span>{" "}
              <strong>{prettyFromId(activeEdge.to)}</strong>
            </span>
            <span className={`tag ${activeEdge.is_current ? "tag--found" : "tag--retired"}`}>
              {activeEdge.is_current ? "Current" : `Retired ${activeEdge.invalidated_at || ""}`}
            </span>
          </div>
          <div className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)", marginTop: "6px" }}>
            Filed: {activeEdge.event_time ? activeEdge.event_time.slice(0, 10) : "10-K disclosure"}
            {Object.keys(activeEdge.properties || {}).length > 0
              ? ` · ${Object.entries(activeEdge.properties)
                  .slice(0, 4)
                  .map(([k, v]) => `${k}: ${String(v)}`)
                  .join(" · ")}`
              : ""}
          </div>
        </div>
      )}

      {selectedNode && (
        <div className="v-well" style={{ marginTop: "var(--space-sm)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "var(--space-sm)" }}>
            <span style={{ fontSize: "var(--text-sm)" }}>
              <strong>{selectedNode.name}</strong> ({selectedNode.type})
              {selectedNode.aliases.length > 0 ? ` · aka ${selectedNode.aliases.slice(0, 3).join(", ")}` : ""}
            </span>
            <span className="mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
              {selectedNode.id}
            </span>
          </div>
          {connectedEdges.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-xs)", marginTop: "var(--space-xs)" }}>
              {connectedEdges.slice(0, 6).map((ce, i) => (
                <button
                  key={i}
                  type="button"
                  className={`tag mono ${ce.is_current ? "tag--found" : "tag--retired"}`}
                  style={{ cursor: "pointer", background: "transparent" }}
                  onClick={() => {
                    const idx = layout.visibleEdges.indexOf(ce);
                    if (idx >= 0) {
                      setSelectedId(null);
                      setSelectedEdgeIdx(idx);
                    }
                  }}
                >
                  {prettyFromId(ce.from)} --[{ce.type}]--&gt; {prettyFromId(ce.to)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
