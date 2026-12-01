import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";

function App() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-4 px-6 py-12">
      <section className="rounded-lg border border-border bg-surface p-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Lift Lab</p>
        <h1 className="mt-1 text-2xl font-bold text-text">Strength &amp; Performance Lab</h1>
        <p className="mt-2 text-sm text-text-muted">
          UI workspace scaffold initialized. Application routes and live training modules will be
          mounted in upcoming phases.
        </p>
      </section>
    </main>
  );
}

const rootElement = document.getElementById("root");
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
