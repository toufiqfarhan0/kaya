import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { LandingPage } from "./pages/LandingPage";
import { WorkbenchPage } from "./pages/WorkbenchPage";
import { BenchmarksPage } from "./pages/BenchmarksPage";
import { DocsPage } from "./pages/DocsPage";
import { ExplorerPage } from "./pages/ExplorerPage";
import { PitchPage } from "./pages/PitchPage";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/workbench" element={<WorkbenchPage />} />
          <Route path="/benchmarks" element={<BenchmarksPage />} />
          <Route path="/explorer" element={<ExplorerPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/pitch" element={<PitchPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
