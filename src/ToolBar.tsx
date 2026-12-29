// Tool bar of the view, by task (option B of the study "Barras de ferramentas" in Subframe): tabs on top, the tools of
// the chosen tab below. Entering a tool keeps the tabs and changes only the row below, which then shows that tool's options.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import ToolIcon, { type ToolIconName } from "./ToolIcon";

export type TabId = "ver" | "montar" | "conferir" | "apresentar";
export interface ToolTab { id: TabId; name: string; icon: ToolIconName; node: ReactNode; /** a tool of this tab is on */ live?: boolean }
export interface ToolInUse { tab: TabId; name: string; icon: ToolIconName; node?: ReactNode; stop: () => void; stopName?: string }

const phone = () => typeof matchMedia === "function" && matchMedia("(max-width: 767px)").matches;

export function ToolBar({ tabs, use, leave, onTool, slot }: {
  tabs: ToolTab[]; /** tool whose options are in the row */ use: ToolInUse | null; /** another tab, or back to the tools: puts the open tool away */ leave: () => void;
  /** a tool was picked: the models panel makes room */ onTool: () => void; /** where an open tool puts its own controls */ slot: (el: HTMLElement | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<TabId>("ver");
  // Phone: only the tabs show until one is touched, so the model keeps the screen.
  const [fold, setFold] = useState(phone);
  // What floats over the view (panels, camera, Log) stands on top of the bar, whatever its height.
  useLayoutEffect(() => {
    const el = ref.current, stage = el?.closest<HTMLElement>(".stage"); if (!el || !stage) return;
    const put = () => stage.style.setProperty("--dock-h", `${el.offsetParent ? Math.max(0, Math.round(stage.getBoundingClientRect().bottom - el.getBoundingClientRect().top)) : 60}px`);
    put(); const o = new ResizeObserver(put); o.observe(el); o.observe(stage); return () => o.disconnect();
  });
  const inUse = use && use.tab === tab ? use : null;
  const last = useRef(use); if (use && use !== last.current && use.name !== last.current?.name && use.tab !== tab) setTab(use.tab); last.current = use;
  const pick = (id: TabId) => { const same = id === tab; setTab(id); if (!same || use) leave(); if (use) setFold(false); else setFold(phone() && same ? !fold : false); };
  const arrows = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return; e.preventDefault();
    const n = tabs[(tabs.findIndex((t) => t.id === tab) + d + tabs.length) % tabs.length]!; leave(); setTab(n.id); setFold(false);
    ref.current?.querySelector<HTMLElement>(`[data-tab="${n.id}"]`)?.focus();
  };
  const bare = fold && !inUse;
  return (
    <div ref={ref} className={`card toolbar${inUse ? " using" : ""}${bare ? " fold" : ""}`} onClick={(e) => {
      e.stopPropagation(); const b = (e.target as HTMLElement).closest<HTMLElement>(".tb-tools button"); if (b && !("keep" in b.dataset)) onTool();
    }}>
      <div className="tb-tabs" role="tablist" aria-label="Tarefas" onKeyDown={arrows}>
        {tabs.map((t) => <button key={t.id} role="tab" data-tab={t.id} aria-selected={t.id === tab} tabIndex={t.id === tab ? 0 : -1} aria-expanded={t.id === tab ? !bare : undefined} onClick={() => pick(t.id)}>
          <ToolIcon name={t.icon} /><span>{t.name}</span>{t.live && t.id !== tab && <i title="Há uma ferramenta ligada aqui" />}</button>)}
      </div>
      {tabs.map((t) => <div key={t.id} className="tb-tools" role="tabpanel" aria-label={t.name} hidden={bare || !!inUse || t.id !== tab}>{t.node}</div>)}
      {inUse && <div className="tb-use" role="group" aria-label={inUse.name}>
        <button className="tb-back" aria-label="Voltar às ferramentas" title="Voltar às ferramentas" onClick={leave}><svg className="ti" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M19 12H5M11 6l-6 6 6 6" /></svg></button>
        <strong><ToolIcon name={inUse.icon} />{inUse.name}</strong>
        <span className="tb-slot" ref={slot} />{inUse.node}
        <button className="tb-stop" onClick={inUse.stop}>{inUse.stopName ?? "Terminar"}</button>
      </div>}
    </div>
  );
}
