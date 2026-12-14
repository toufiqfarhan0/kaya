import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { fetchHealth, HealthResponse } from "../api";
import { DotWordCanvas } from "./VantageScenes";

export function Layout() {
  const { pathname } = useLocation();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthFailed, setHealthFailed] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
    setScrolled(false);
  }, [pathname]);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;

    const load = () => {
      fetchHealth()
        .then((h) => {
          if (!active) return;
          setHealth(h);
          setHealthFailed(!h.hydradb_ready);
          if ((h.graph_counts?.entities == null || !h.hydradb_ready) && attempts < 10) {
            attempts += 1;
            timer = setTimeout(load, 3000);
          }
        })
        .catch(() => {
          if (!active) return;
          setHealth(null);
          setHealthFailed(true);
        });
    };

    load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const entities = health?.graph_counts?.entities != null ? Number(health.graph_counts.entities) : null;
  const relations = health?.graph_counts?.relations != null ? Number(health.graph_counts.relations) : null;
  const sources = health?.graph_counts?.sources != null ? Number(health.graph_counts.sources) : null;

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <header className={`nav${scrolled ? " is-scrolled" : ""}`}>
        <div className="wrap nav__grid">
          <Link to="/" className="wordmark">
            <span>Kaya</span>
          </Link>

          <nav className="nav__links" aria-label="Primary navigation">
            <NavLink
              to="/workbench"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Ask
            </NavLink>
            <NavLink
              to="/explorer"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Filings
            </NavLink>
            <NavLink
              to="/benchmarks"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Benchmarks
            </NavLink>
            <NavLink
              to="/pitch"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Pitch
            </NavLink>
            <NavLink
              to="/docs"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Docs
            </NavLink>
          </nav>

          <div className="nav__end">
            <span className="nav__status mono-num" title="Live SEC 10-K Graph Connection">
              <span
                className="live-dot"
                style={{
                  backgroundColor: health?.hydradb_ready
                    ? "var(--color-accent)"
                    : healthFailed
                      ? "var(--color-error)"
                      : "var(--color-muted)",
                }}
              />
              {health?.hydradb_ready
                ? entities != null
                  ? `${entities.toLocaleString()} entities live`
                  : "HydraDB connected…"
                : healthFailed
                  ? "Graph offline"
                  : "Connecting…"}
            </span>
            <Link to="/explorer?tab=ingest" className="btn btn--sm btn--line">
              Ingest filing
            </Link>
            <Link to="/workbench" className="btn btn--sm">
              Open Terminal
            </Link>
          </div>
        </div>
      </header>

      <main style={{ flex: 1 }}>
        <Outlet />
      </main>

      <footer className="foot">
        <div className="wrap">
          <div className="foot__word-wrap" aria-hidden="true">
            <DotWordCanvas word="Kaya" />
          </div>
          <div className="foot__row">
            <span>
              Kaya · SEC 10-K Temporal Graph Intelligence · Powered by HydraDB 0.5.0 &amp; SelfGraph ·{" "}
              {health?.hydradb_ready && entities != null && relations != null
                ? `${entities.toLocaleString()} entities, ${relations.toLocaleString()} relations, ${sources ?? health.corpus_chunks} / ${health.corpus_chunks} sections indexed`
                : health?.corpus_chunks != null
                  ? `${health.corpus_chunks.toLocaleString()} filing sections indexed`
                  : "Connecting to HydraDB store…"}
            </span>
            <div className="foot__links">
              <Link to="/workbench">Ask</Link>
              <Link to="/explorer">Filings</Link>
              <Link to="/benchmarks">Benchmarks</Link>
              <Link to="/pitch">Pitch</Link>
              <Link to="/docs">Docs</Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
