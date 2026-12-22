import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
// ?ajuda opens the user manual (as /ajuda in IFC Merger Online).
const Manual = lazy(() => import("./ManualPage"));
const help = new URLSearchParams(location.search).has("ajuda");
createRoot(document.getElementById("root")!).render(help ? <Suspense fallback={null}><Manual /></Suspense> : <App />);
