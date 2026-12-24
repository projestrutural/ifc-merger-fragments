import { Component, lazy, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ServerProvider } from "./server/context";
import "./styles.css";
// ?ajuda opens the user manual (as /ajuda in IFC Merger Online).
const Manual = lazy(() => import("./ManualPage"));
const help = new URLSearchParams(location.search).has("ajuda");

/** Instead of a blank page, an unexpected error shows what happened and how to go on (the project is saved). */
class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div style={{ padding: 24, maxWidth: 640, margin: "10vh auto", fontFamily: "system-ui, sans-serif", lineHeight: 1.5 }}>
        <h2 style={{ marginTop: 0 }}>O aplicativo encontrou um erro</h2>
        <p>O projeto fica salvo neste navegador. Recarregue a página e use <b>Continuar</b>. Se o erro se repetir, mande esta mensagem para o suporte:</p>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, background: "#f3f4f6", color: "#111827", padding: 12, borderRadius: 8 }}>{`${e.message}\n${(e.stack ?? "").split("\n").slice(0, 6).join("\n")}`}</pre>
        <button style={{ padding: "8px 16px", borderRadius: 8, border: 0, background: "#2f6bff", color: "#fff" }} onClick={() => location.reload()}>Recarregar</button>
      </div>
    );
  }
}
createRoot(document.getElementById("root")!).render(<Guard>{help ? <Suspense fallback={null}><Manual /></Suspense> : <ServerProvider><App /></ServerProvider>}</Guard>);
