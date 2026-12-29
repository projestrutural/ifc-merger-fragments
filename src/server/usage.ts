// What each visit to a share link uses, for the statistics of the dashboard: the models downloaded, the time in the Tour virtual and the calls
// (time, MB, way), with the name given in the tour and the e-mail of the account, if signed in. Never what is said or shown.
// The totals so far go now and then; the server keeps the largest, so repeating or losing one does no harm.
import type { Call } from "../lib/tour-link";
import { randomId } from "./api";
type Send = (args: Record<string, unknown>, last: boolean) => Promise<void>;
const EVERY = 60_000;

export class Usage {
  private link = ""; private id = ""; private name = ""; private down = 0; private kept = 0; private tour = 0; private since = 0; private calls = new Map<number, { c: Call; at: number }>(); private dirty = false; private off = false; private soon = 0; private timer = 0; private sent = 0;
  constructor(private readonly send: Send) {}
  /** Another link in the same tab is another visit. */
  open(link: string) {
    if (!/^[0-9a-f]{32}$/.test(link) || link === this.link) return; if (this.link) { void this.flush(true); }
    this.link = link; this.id = randomId(); this.name = ""; this.down = this.kept = this.tour = 0; if (this.since) this.since = Date.now(); this.calls.clear(); this.dirty = true; this.later(5000);
    if (!this.timer) { this.timer = window.setInterval(() => { if (this.since && Date.now() - this.sent > 170_000) this.dirty = true; if (this.dirty) void this.flush(); }, EVERY); window.addEventListener("pagehide", () => void this.flush(true)); document.addEventListener("visibilitychange", () => { if (document.hidden) void this.flush(true); }); }
  }
  model(bytes: number, fromHere: boolean) { if (!this.link) return; if (fromHere) this.kept += bytes; else this.down += bytes; this.dirty = true; this.later(5000); }
  called(name: string) { if (name && name !== this.name) { this.name = name; this.dirty = true; this.later(3000); } }
  walking(on: boolean) { if (on === !!this.since) return; if (on) this.since = Date.now(); else { this.tour += Date.now() - this.since; this.since = 0; this.later(500); } this.dirty = true; }
  call(c: Call) { if (!this.link) return; this.calls.set(c.ini, { c, at: Date.now() }); this.dirty = true; }
  private later(ms: number) { clearTimeout(this.soon); this.soon = window.setTimeout(() => { if (this.dirty) void this.flush(); }, ms); }
  private async flush(last = false) {
    if (!this.link || this.off || !this.dirty) return; this.dirty = false; this.sent = Date.now(); const now = Date.now();
    const l = [...this.calls.values()].slice(-20), args = { p_link: this.link, p_sessao: this.id, p_nome: this.name || null, p_uso: { baixado: this.down, guardado: this.kept, tour: Math.round((this.tour + (this.since ? now - this.since : 0)) / 1000) },
      p_chamadas: l.map(({ c }) => ({ n: c.ini, ha: Math.max(0, Math.round((now - c.ini) / 1000)), s: Math.round(c.s), enviado: c.up, recebido: c.down, direta: Math.round(c.direct), central: Math.round(c.relay), servidor: Math.round(c.server), pessoas: c.people + 1, rtt: c.rtt, perda10: Math.round(c.loss * 10), camera: c.cam })) };
    for (const [k, v] of this.calls) if (now - v.at > 600_000) this.calls.delete(k); // over long ago, and already told
    try { await this.send(args, last); } catch (e) { if ((e as { gone?: boolean }).gone) this.off = true; else this.dirty = true; }
  }
}
