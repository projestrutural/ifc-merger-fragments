// What the free plans refused for being over one of their limits, counted for the Dashboard (base_36). No names: only where, why and how
// many times. When the whole project is blocked the notice cannot leave either, so it waits in this browser and goes at a later visit.
export type Where = "envio" | "download" | "conta" | "dados" | "ia" | "ao_vivo";
type Why = "cota" | "taxa" | "tamanho";
type Item = { onde: Where; motivo: Why; n: number; t: number };
const KEY = "ifm-recusas";

/** Why it was refused, or null when it has nothing to do with the limits of the plan. The app's own rules answer with codes PTnnn. */
export function limitOf(status: number, text: string): Why | null {
  if (/"code"\s*:\s*"PT\d{3}"/.test(text)) return null;
  if (status === 413 || /maximum allowed size|payload too large/i.test(text)) return "tamanho";
  if (status === 402 || /exceed\w*_quota|quota|read-only transaction|project (is )?(paused|restricted)/i.test(text)) return "cota";
  return status === 429 || /too_many|too many|rate.?limit/i.test(text) ? "taxa" : null;
}
const read = (): Item[] => { try { const l = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
const write = (l: Item[]) => { try { if (l.length) localStorage.setItem(KEY, JSON.stringify(l)); else localStorage.removeItem(KEY); } catch { /* private window: the count is lost */ } };
const whereOf = (url: string, method: string): Where => /\/storage\/v1\//.test(url) ? (method === "GET" ? "download" : "envio") : /\/auth\/v1\//.test(url) ? "conta" : /\/functions\/v1\//.test(url) ? "ia" : "dados";

export class Refused {
  private timer = 0;
  constructor(private send: (items: object[]) => Promise<boolean>) { if (read().length) this.later(8000); }
  private later(ms: number) { clearTimeout(this.timer); this.timer = window.setTimeout(() => void this.flush(), ms); }
  note(onde: Where, status: number, text: string) {
    const motivo = limitOf(status, text); if (!motivo) return;
    const l = read(), same = l.find((x) => x.onde === onde && x.motivo === motivo && Date.now() - x.t < 3_600_000);
    if (same) { same.n++; same.t = Date.now(); } else l.push({ onde, motivo, n: 1, t: Date.now() });
    write(l.slice(-20)); this.later(3000);
  }
  private async flush() {
    const l = read(); if (!l.length) return;
    const ok = await this.send(l.map((x) => ({ onde: x.onde, motivo: x.motivo, n: Math.min(100, x.n), ha: Math.max(0, Math.round((Date.now() - x.t) / 1000)) }))).catch(() => false);
    if (!ok) return; // stays for the next visit
    write(read().flatMap((x) => { const s = l.find((y) => y.onde === x.onde && y.motivo === x.motivo && y.t <= x.t && x.t - y.t < 3_600_000); return !s ? [x] : x.n > s.n ? [{ ...x, n: x.n - s.n }] : []; }));
  }
  /** `fetch` that looks at the refusals; the answer goes on untouched. */
  readonly fetch: typeof fetch = async (input, init) => {
    const r = await fetch(input, init);
    if (!r.ok && r.status !== 401 && r.status !== 404) { const url = input instanceof Request ? input.url : String(input); void r.clone().text().then((t) => this.note(whereOf(url, (init?.method ?? "GET").toUpperCase()), r.status, t)).catch(() => undefined); }
    return r;
  };
}
