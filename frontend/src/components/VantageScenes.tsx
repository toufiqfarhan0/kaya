import { PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";

interface Point3D {
  x: number;
  y: number;
  z: number;
  cls: number; // 0: issuer, 1: segment, 2: debt/risk, 3: found chain
  shade: number;
  ep: number; // -1: vector-only noise, 0: shared, 1: kaya bridge
}

function buildFilingCloud(count = 2100): Point3D[] {
  const pts: Point3D[] = [];
  // Deterministic LCG so static and live views match reproducibly
  let seed = 490319;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const v = rand() * 2 - 1;
    const x = u * 96;
    const z = v * 72;
    const ridge =
      22 * Math.exp(-((x - 16) * (x - 16) + (z - 8) * (z - 8)) / 1450) +
      16 * Math.exp(-((x + 28) * (x + 28) + (z + 18) * (z + 18)) / 1100) +
      9 * Math.sin(x * 0.045) * Math.cos(z * 0.055);
    const r = rand();
    let cls = 0;
    let y = 36 + ridge + (rand() - 0.5) * 2.2;
    let ep = 0;

    // Anchor 3-hop bridge cluster around (x ~ 18, z ~ 6)
    const dBridge = Math.hypot(x - 18, z - 6);
    if (dBridge < 21 && r > 0.35) {
      cls = 3;
      y += 10 + rand() * 7;
      ep = 1;
    } else if (r > 0.72) {
      cls = 2;
      y += 4 + rand() * 6;
      ep = rand() > 0.5 ? 1 : -1;
    } else if (r > 0.42) {
      cls = 1;
      y += 2 + rand() * 4;
    }

    pts.push({
      x,
      y,
      z,
      cls,
      shade: 0.55 + 0.45 * ((y - 34) / 34),
      ep,
    });
  }
  return pts;
}

function sweepWave(nowSec: number, period: number, travel: number, minX: number, maxX: number): number {
  const phase = (nowSec % period) / travel;
  if (phase > 1) return maxX + 40;
  // Cubic ease-in-out
  const eased = phase < 0.5 ? 4 * phase * phase * phase : 1 - Math.pow(-2 * phase + 2, 3) / 2;
  return minX + (maxX - minX) * eased;
}

function projectPoint(
  p: { x: number; y: number; z: number },
  yaw: number,
  pitch: number,
  w: number,
  h: number,
  scale: number,
  cxOffset = 0
) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const rx = p.x * cy - p.z * sy;
  const rz = p.x * sy + p.z * cy;
  const ry = (p.y - 46) * cp - rz * sp;
  const tz = (p.y - 46) * sp + rz * cp;

  const persp = 260 / Math.max(120, 260 + tz);
  return {
    sx: w * 0.5 + cxOffset + rx * scale * persp,
    sy: h * 0.54 - ry * scale * persp,
    depth: tz,
    persp,
  };
}

export function HeroPointCloud({
  crossYearKaya = "—",
  chainTitle = "Multi-hop 10-K chain",
  chainDetail = "Loading graph hops…",
}: {
  crossYearKaya?: string;
  chainTitle?: string;
  chainDetail?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const foundCalloutRef = useRef<HTMLDivElement | null>(null);
  const temporalCalloutRef = useRef<HTMLDivElement | null>(null);
  const cloud = useMemo(() => buildFilingCloud(2100), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let pointerX = 0;
    let pointerY = 0;
    let inView = true;
    const start = performance.now();

    const onMove = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      pointerX = ((e.clientX - r.left) / r.width - 0.5) * 2;
      pointerY = ((e.clientY - r.top) / r.height - 0.5) * 2;
    };
    window.addEventListener("mousemove", onMove, { passive: true });

    const obs = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    obs.observe(canvas);

    const draw = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(320, rect.width);
      const h = Math.max(320, rect.height);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      if (inView) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const tSec = reduced ? 3.2 : (now - start) / 1000;
        const yaw = 0.42 + tSec * ((Math.PI * 2) / 120) + pointerX * 0.07;
        const pitch = 0.52 + pointerY * 0.04;
        const sweepX = sweepWave(tSec, 8.0, 6.4, -120, 120);
        const scale = Math.min(w, h) * 0.0058;
        const cxOffset = w > 960 ? w * 0.16 : 0;

        for (let i = 0; i < cloud.length; i++) {
          const p = cloud[i];
          const pr = projectPoint(p, yaw, pitch, w, h, scale, cxOffset);
          const dSweep = sweepX - p.x;
          const wave = dSweep >= 0 ? 0.6 * Math.exp(-dSweep / 3.5) + 0.4 * Math.exp(-dSweep / 22) : Math.exp(dSweep / 1.4);
          const lit = Math.min(1, Math.max(0, wave));

          let r = 59;
          let g = 80;
          let b = 98;
          let alpha = 0.42 + p.shade * 0.28;
          let size = (1.35 + p.shade * 0.85) * pr.persp;

          if (p.cls === 3) {
            // Lime multi-hop entity cluster
            r = 188;
            g = 240;
            b = 83;
            alpha = 0.72 + 0.28 * lit;
            size *= 1.15 + 0.3 * lit;
          } else if (lit > 0.06) {
            r = Math.round(92 + (228 - 92) * lit);
            g = Math.round(126 + (246 - 126) * lit);
            b = Math.round(145 + (250 - 145) * lit);
            alpha = Math.min(0.95, alpha + 0.35 * lit);
            size *= 1 + 0.25 * lit;
          } else if (p.cls === 1) {
            r = 134;
            g = 163;
            b = 179;
          }

          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(pr.sx, pr.sy, Math.max(0.9, size), 0, Math.PI * 2);
          ctx.fill();
        }

        // Update 2 projected callouts
        const foundAnchor = projectPoint({ x: 18, y: 61, z: 6 }, yaw, pitch, w, h, scale, cxOffset);
        if (foundCalloutRef.current) {
          foundCalloutRef.current.style.transform = `translate3d(${Math.round(foundAnchor.sx)}px, ${Math.round(foundAnchor.sy)}px, 0)`;
        }
        const tempAnchor = projectPoint({ x: -28, y: 51, z: -18 }, yaw, pitch, w, h, scale, cxOffset);
        if (temporalCalloutRef.current) {
          temporalCalloutRef.current.style.transform = `translate3d(${Math.round(tempAnchor.sx)}px, ${Math.round(tempAnchor.sy)}px, 0)`;
        }
      }

      if (!reduced) rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMove);
      obs.disconnect();
    };
  }, [cloud]);

  return (
    <>
      <div className="hero__still" aria-hidden="true" />
      <canvas ref={canvasRef} className="hero__cloud" aria-hidden="true" />
      <div className="hero__callouts" aria-hidden="true">
        <div ref={foundCalloutRef} className="callout callout--found">
          <span className="callout__dot" />
          <span className="callout__stem" />
          <div className="callout__note">
            <span>{chainTitle}</span>
            <span className="callout__val">{chainDetail}</span>
          </div>
        </div>
        <div ref={temporalCalloutRef} className="callout">
          <span className="callout__dot" />
          <span className="callout__stem" />
          <div className="callout__note">
            <span>Temporal as_of state</span>
            <span className="callout__val">{crossYearKaya} cross-year recall</span>
          </div>
        </div>
      </div>
    </>
  );
}

interface LayerState {
  issuers: boolean;
  segments: boolean;
  risks: boolean;
  found: boolean;
}

export function LayersPointCloud({ layers }: { layers: LayerState }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const cloud = useMemo(() => buildFilingCloud(1550), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const weights = { c0: 1, c1: 1, c2: 1, c3: 1 };
    let rafId = 0;
    let inView = true;
    const start = performance.now();

    const obs = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    obs.observe(canvas);

    const draw = (now: number) => {
      const cur = layersRef.current;
      weights.c0 += ((cur.issuers ? 1 : 0) - weights.c0) * 0.14;
      weights.c1 += ((cur.segments ? 1 : 0) - weights.c1) * 0.14;
      weights.c2 += ((cur.risks ? 1 : 0) - weights.c2) * 0.14;
      weights.c3 += ((cur.found ? 1 : 0) - weights.c3) * 0.14;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(280, rect.width);
      const h = Math.max(240, rect.height);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      if (inView) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const tSec = reduced ? 3.5 : (now - start) / 1000;
        const yaw = 0.6 + tSec * ((Math.PI * 2) / 110);
        const sweepX = sweepWave(tSec, 10.0, 7.2, -110, 110);
        const scale = Math.min(w, h) * 0.0068;

        for (let i = 0; i < cloud.length; i++) {
          const p = cloud[i];
          const vis = p.cls === 0 ? weights.c0 : p.cls === 1 ? weights.c1 : p.cls === 2 ? weights.c2 : weights.c3;
          if (vis < 0.03) continue;

          const pr = projectPoint(p, yaw, 0.56, w, h, scale, 0);
          const dSweep = sweepX - p.x;
          const lit = Math.min(1, Math.max(0, dSweep >= 0 ? Math.exp(-dSweep / 14) : Math.exp(dSweep / 2)));

          ctx.fillStyle =
            p.cls === 3
              ? `rgba(188, 240, 83, ${(0.85 * vis).toFixed(2)})`
              : `rgba(${Math.round(92 + 125 * lit)}, ${Math.round(130 + 110 * lit)}, ${Math.round(156 + 90 * lit)}, ${(0.62 * vis).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(pr.sx, pr.sy, Math.max(1.0, (1.45 + 0.4 * lit) * pr.persp), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reduced) rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      obs.disconnect();
    };
  }, [cloud]);

  return <canvas ref={canvasRef} className="layers__canvas" aria-label="Interactive 10-K graph layer point cloud" />;
}

export function TemporalCutStage({
  archivedLabel = "Retired FY2022 disclosure",
  bridgeLabel = "Cross-year entity bridge",
  activeLabel = "FY2024 active filing",
}: {
  archivedLabel?: string;
  bridgeLabel?: string;
  activeLabel?: string;
} = {}) {
  const [sliceVal, setSliceVal] = useState(2023.5);
  const sectionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const planCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cloud = useMemo(() => buildFilingCloud(1900), []);
  const draggingRef = useRef(false);

  // Map FY 2022.0..2024.0 to z coordinate -60..+60
  const targetZ = ((sliceVal - 2023.0) / 1.0) * 52;

  useEffect(() => {
    const draw = () => {
      const secCanvas = sectionCanvasRef.current;
      const planCanvas = planCanvasRef.current;
      if (!secCanvas || !planCanvas) return;
      const sCtx = secCanvas.getContext("2d");
      const pCtx = planCanvas.getContext("2d");
      if (!sCtx || !pCtx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const sr = secCanvas.getBoundingClientRect();
      const sw = Math.max(300, sr.width);
      const sh = Math.max(280, sr.height);
      secCanvas.width = Math.round(sw * dpr);
      secCanvas.height = Math.round(sh * dpr);
      sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sCtx.clearRect(0, 0, sw, sh);

      const hopLabels: Record<number, number> = { 40: 0, 50: 1, 60: 2, 70: 3 };
      sCtx.font = "300 12px Geologica, sans-serif";
      for (let elev = 35; elev <= 70; elev += 5) {
        const py = sh - ((elev - 32) / 42) * (sh - 36) - 18;
        sCtx.strokeStyle = elev % 10 === 0 ? "rgba(48, 57, 63, 0.75)" : "rgba(48, 57, 63, 0.35)";
        sCtx.lineWidth = 1;
        sCtx.beginPath();
        sCtx.moveTo(48, py);
        sCtx.lineTo(sw - 16, py);
        sCtx.stroke();
        if (elev in hopLabels) {
          sCtx.fillStyle = "#89949a";
          sCtx.fillText(`${hopLabels[elev]}-Hop`, 10, py + 4);
        }
      }

      for (let i = 0; i < cloud.length; i++) {
        const p = cloud[i];
        if (Math.abs(p.z - targetZ) > 9.5) continue;
        const px = 56 + ((p.x + 96) / 192) * (sw - 80);
        const py = sh - ((p.y - 32) / 42) * (sh - 36) - 18;
        sCtx.fillStyle = p.cls === 3 ? "#bcf053" : "#86a3b3";
        sCtx.fillRect(px, py, p.cls === 3 ? 2.5 : 1.8, p.cls === 3 ? 2.5 : 1.8);
      }

      const pr = planCanvas.getBoundingClientRect();
      const pw = Math.max(220, pr.width);
      const ph = Math.max(165, pr.height);
      planCanvas.width = Math.round(pw * dpr);
      planCanvas.height = Math.round(ph * dpr);
      pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pCtx.clearRect(0, 0, pw, ph);

      for (let i = 0; i < cloud.length; i += 2) {
        const p = cloud[i];
        const px = ((p.x + 96) / 192) * pw;
        const py = ((p.z + 72) / 144) * ph;
        pCtx.fillStyle = p.cls === 3 ? "rgba(188, 240, 83, 0.45)" : "rgba(134, 163, 179, 0.38)";
        pCtx.fillRect(px, py, 1.5, 1.5);
      }

      const lineY = ((targetZ + 72) / 144) * ph;
      pCtx.fillStyle = "rgba(188, 240, 83, 0.14)";
      pCtx.fillRect(0, lineY - 5, pw, 10);
      pCtx.strokeStyle = "#bcf053";
      pCtx.lineWidth = 1.5;
      pCtx.beginPath();
      pCtx.moveTo(0, lineY);
      pCtx.lineTo(pw, lineY);
      pCtx.stroke();
    };
    draw();
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, [cloud, targetZ]);

  function updateFromPlan(clientY: number) {
    const rect = planCanvasRef.current?.getBoundingClientRect();
    if (!rect || !rect.height) return;
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    const yr = 2022 + ratio * 2;
    setSliceVal(Math.round(yr * 10) / 10);
  }

  const displayYear = Math.min(2024, Math.floor(sliceVal + 0.05));
  const quarter = Math.min(4, Math.max(1, Math.floor((sliceVal - Math.floor(sliceVal)) * 4) + 1));
  const fiscalStr = sliceVal >= 2023.95 ? "FY2024 Q4" : `FY${displayYear} Q${quarter}`;
  const labelStr = displayYear <= 2022 ? "baseline filings" : displayYear === 2023 ? "amendments" : "current state";
  const showBridgePin = Math.abs(targetZ - 6) < 28;
  const showOldLoanPin = sliceVal < 2023.4;

  return (
    <div className="cut__body">
      <div className="cut__stage">
        <canvas ref={sectionCanvasRef} className="cut__points" />
        <div className="cut__marks">
          {showOldLoanPin && (
            <div className="cut-mark" style={{ left: "18%", top: "48%" }}>
              <span className="num">{archivedLabel}</span>
            </div>
          )}
          {showBridgePin && (
            <div className="cut-mark cut-mark--found" style={{ left: "54%", top: "28%" }}>
              <span className="num">{bridgeLabel}</span>
            </div>
          )}
          <div className="cut-mark" style={{ left: "66%", top: "66%" }}>
            <span className="num">{activeLabel}</span>
          </div>
        </div>
      </div>

      <div>
        <canvas
          ref={planCanvasRef}
          className="cut__plan"
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromPlan(e.clientY);
          }}
          onPointerMove={(e) => {
            if (draggingRef.current) updateFromPlan(e.clientY);
          }}
          onPointerUp={() => {
            draggingRef.current = false;
          }}
          aria-label="Drag vertically to slice 10-K filings by fiscal date"
        />
        <div className="cut__range-head">
          <label htmlFor="vantage-cut-range">as_of timeline</label>
          <output className="num" htmlFor="vantage-cut-range">
            {fiscalStr} · {labelStr}
          </output>
        </div>
        <input
          id="vantage-cut-range"
          type="range"
          min={2022}
          max={2024}
          step={0.1}
          value={sliceVal}
          onChange={(e) => setSliceVal(Number(e.target.value))}
          className="cut__slider"
        />
        <p style={{ marginTop: "var(--space-xs)", fontSize: "var(--text-xs)", color: "var(--color-muted)" }}>
          Drag on the top-down key or slide the date to inspect superseded 2022 disclosures vs active 2024 filings.
        </p>
      </div>
    </div>
  );
}

export function CompareSplitStage() {
  const [split, setSplit] = useState(40);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cloud = useMemo(() => buildFilingCloud(1900), []);
  const draggingRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let inView = true;
    const start = performance.now();

    const obs = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    obs.observe(canvas);

    const draw = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(300, rect.width);
      const h = Math.max(240, rect.height);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      if (inView) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const tSec = reduced ? 0 : (now - start) / 1000;
        const yaw = 0.22 + Math.sin(tSec * 0.14) * 0.22;
        const scale = Math.min(w, h) * 0.0085;
        const splitX = (split / 100) * w;

        // Left side (Vector RAG): flat muted baseline points
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, h);
        ctx.clip();
        for (let i = 0; i < cloud.length; i++) {
          const p = cloud[i];
          if (p.ep === 1) continue; // Missed cross-filing bridges in vector search
          const pr = projectPoint(p, yaw, 0.52, w, h, scale, 0);
          ctx.fillStyle = "rgba(134, 163, 179, 0.45)";
          ctx.fillRect(pr.sx, pr.sy, 2, 2);
        }
        ctx.restore();

        // Right side (Kaya Graph): recovers bridges & highlights multi-hop entities in lime
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, 0, w - splitX, h);
        ctx.clip();
        for (let i = 0; i < cloud.length; i++) {
          const p = cloud[i];
          const pr = projectPoint(p, yaw, 0.52, w, h, scale, 0);
          ctx.fillStyle = p.cls === 3 || p.ep === 1 ? "#bcf053" : "rgba(228, 246, 250, 0.62)";
          ctx.beginPath();
          ctx.arc(pr.sx, pr.sy, p.cls === 3 || p.ep === 1 ? 2.1 : 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (!reduced) rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      obs.disconnect();
    };
  }, [cloud, split]);

  function moveSplit(clientX: number) {
    const r = stageRef.current?.getBoundingClientRect();
    if (!r || !r.width) return;
    const pct = Math.min(92, Math.max(8, ((clientX - r.left) / r.width) * 100));
    setSplit(Math.round(pct));
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    moveSplit(e.clientX);
  }

  return (
    <div
      ref={stageRef}
      className="compare__stage ticks"
      onPointerDown={handlePointerDown}
      onPointerMove={(e) => {
        if (draggingRef.current) moveSplit(e.clientX);
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
    >
      <canvas ref={canvasRef} className="compare__canvas" />
      <span className="compare__tag compare__tag--a">Vector RAG (top-6 cosine)</span>
      <span className="compare__tag compare__tag--b">
        <span className="live-dot" /> Kaya (SelfGraph + HydraDB)
      </span>
      <div className="compare__handle" style={{ left: `${split}%` }}>
        <button
          type="button"
          className="compare__knob"
          role="slider"
          aria-label="Compare Vector RAG vs Kaya graph coverage"
          aria-valuemin={8}
          aria-valuemax={92}
          aria-valuenow={split}
          aria-valuetext={`${split}% Vector RAG, ${100 - split}% Kaya Graph`}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setSplit((s) => Math.max(8, s - 4));
            if (e.key === "ArrowRight") setSplit((s) => Math.min(92, s + 4));
            if (e.key === "Home") setSplit(8);
            if (e.key === "End") setSplit(92);
          }}
        >
          {/* Exact Vantage dual-chevron slider icon */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m9 18-6-6 6-6" />
            <path d="m15 6 6 6-6 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}

export function DotWordCanvas({ word = "Kaya" }: { word?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let rafId = 0;
    let inView = true;
    const start = performance.now();

    const obs = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    obs.observe(canvas);

    let cachedW = 0;
    let cachedH = 0;
    let dots: Array<{ x: number; y: number; s: number }> = [];

    const sampleDots = (w: number, h: number) => {
      const off = document.createElement("canvas");
      off.width = w;
      off.height = h;
      const octx = off.getContext("2d");
      if (!octx) return;
      const fontSize = Math.round(Math.min(h * 0.92, w * 0.28));
      octx.font = `200 ${fontSize}px Geologica, sans-serif`;
      octx.textAlign = "center";
      octx.textBaseline = "middle";
      octx.fillStyle = "#fff";
      octx.fillText(word, w * 0.5, h * 0.54);

      const data = octx.getImageData(0, 0, w, h).data;
      const step = w < 640 ? 3 : 4;
      const out: Array<{ x: number; y: number; s: number }> = [];
      for (let y = 0; y < h; y += step) {
        for (let x = 0; x < w; x += step) {
          if (data[(y * w + x) * 4 + 3] > 90) {
            out.push({ x, y, s: step <= 3 ? 1.4 : 1.7 });
          }
        }
      }
      dots = out;
      cachedW = w;
      cachedH = h;
    };

    const draw = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(280, Math.round(rect.width));
      const h = Math.max(100, Math.round(rect.height));

      if (w !== cachedW || h !== cachedH) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        sampleDots(w, h);
      }

      if (inView) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const tSec = reduced ? 3.5 : (now - start) / 1000;
        const sweepX = sweepWave(tSec, 9.0, 7.0, -40, w + 40);

        for (let i = 0; i < dots.length; i++) {
          const pt = dots[i];
          const d = sweepX - pt.x;
          const lit = Math.min(1, Math.max(0, d >= 0 ? 0.6 * Math.exp(-d / 28) + 0.4 * Math.exp(-d / 120) : Math.exp(d / 10)));
          const r = Math.round(134 + (228 - 134) * lit);
          const g = Math.round(163 + (246 - 163) * lit);
          const b = Math.round(179 + (250 - 179) * lit);
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(0.45 + 0.5 * lit).toFixed(2)})`;
          ctx.fillRect(pt.x, pt.y, pt.s, pt.s);
        }
      }

      if (!reduced) rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      obs.disconnect();
    };
  }, [word]);

  return <canvas ref={canvasRef} className="foot__word-canvas" aria-hidden="true" />;
}
