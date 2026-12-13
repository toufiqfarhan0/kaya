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
    fetchHealth()
      .then((h) => {
        if (active) {
          setHealth(h);
          setHealthFailed(!h.hydradb_ready);
        }
      })
      .catch(() => {
        if (active) {
          setHealth(null);
          setHealthFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const entities = health?.graph_counts ? Number(health.graph_counts.entities || 4368) : 4368;
  const relations = health?.graph_counts ? Number(health.graph_counts.relations || 3422) : 3422;
  const sources = health?.graph_counts ? Number(health.graph_counts.sources || 351) : 351;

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
              Workbench
            </NavLink>
            <NavLink
              to="/benchmarks"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Prove It
            </NavLink>
            <NavLink
              to="/explorer"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Explorer
            </NavLink>
            <NavLink
              to="/docs"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Docs
            </NavLink>
            <NavLink
              to="/pitch"
              className={({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`}
            >
              Pitch
            </NavLink>
          </nav>

          <div className="nav__end">
            <span className="nav__status mono-num" title="HydraDB 0.5.0 live connection">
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
                ? `${health.namespace} · ${entities} nodes`
                : healthFailed
                  ? "HydraDB offline"
                  : "Connecting HydraDB…"}
            </span>
            <Link to="/workbench" className="btn btn--sm">
              Run 10-K query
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
              Kaya · HydraDB 0.5.0 + SelfGraph · FinReflectKG-MultiHopQA ·{" "}
              {health?.hydradb_ready
                ? `${entities.toLocaleString()} entities, ${relations.toLocaleString()} relations, ${sources} / ${health.corpus_chunks} chunks indexed`
                : "Temporal SEC 10-K Graph"}
            </span>
            <div className="foot__links">
              <Link to="/workbench">Workbench</Link>
              <Link to="/benchmarks">Prove It</Link>
              <Link to="/explorer">Explorer</Link>
              <Link to="/docs">Docs</Link>
              <Link to="/pitch">Pitch</Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
