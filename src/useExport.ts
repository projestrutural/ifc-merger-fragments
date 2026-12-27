// Merge, download, send and the merged result in the 3D view, translated from IFC Merger Online's MergerApp
// (runMerge, download/send with the package of sketches, "Resultado" view).
import { texturesForIfc } from "./Textures";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { strToU8, zipSync } from "fflate";
import type { Viewer } from "./viewer";
import type { MergeJob, MergeReply } from "./workers/merge.worker";
import type { ConvertJob, ConvertReply } from "./workers/convert.worker";
import { buildBcf, dataUrlBytes, guidOf, sketchCamera, type BcfTopic } from "./lib/bcf";
import { buildAnnotationIfc } from "./lib/sketch-ifc";
import type { Sketch } from "./lib/sketch";
import type { ReviewEntry } from "./lib/review";
import { downloadBlob, shareFileDirect } from "./lib/download";
import type { BuiltPackage } from "./Package";
import type { Model } from "./model";

interface Args {
  viewer: MutableRefObject<Viewer | null>; models: Model[]; modelsRef: MutableRefObject<Model[]>; say: (t: string, k?: "ok" | "warn" | "err") => void;
  title: string; getSketches: () => Sketch[]; reviews: ReviewEntry[]; reviewTopics: (l: ReviewEntry[], step?: (m: string) => void) => Promise<BcfTopic[]>; wasm: string;
  /** Offers a download link through the server when this device cannot share the file; false when there is no server. */
  offerLink?: (bytes: Uint8Array, name: string) => boolean;
  mergeGeo: (ids: string[]) => Promise<{ geo?: import("./lib/ifc-merge").GeoRef; pts: Record<string, [number, number, number, number][]> }>;
}
const s = (ms: number) => `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
const mb = (n: number) => `${(n / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
export const RESULT_ID = "result";

export function useExport(a: Args) {
  const { viewer, models, modelsRef, say } = a;
  const [merged, setMergedState] = useState<{ bytes: Uint8Array; name: string; entities: number } | null>(null);
  const [merging, setMerging] = useState(false);
  const [view, setView] = useState<"models" | "result">("models");
  const [resultReady, setResultReady] = useState(false);
  const [pkgOpen, setPkgOpen] = useState(false);
  const token = useRef(0);
  /** Any change to positions or filters discards the merge (and its 3D). */
  const setMerged = (m: typeof merged) => {
    setMergedState(m);
    if (!m) { token.current++; setResultReady(false); setView("models"); void viewer.current?.remove(RESULT_ID); }
  };
  // "Resultado" shows only the merged model; "Modelos" brings the separate models back.
  useEffect(() => {
    const v = viewer.current; if (!v) return;
    for (const m of modelsRef.current) v.setVisible(m.id, view === "models" && m.visible);
    if (resultReady) v.setVisible(RESULT_ID, view === "result");
  }, [view, resultReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const outName = () => {
    const safe = (t: string) => t.replace(/[\\/:*?"<>|]+/g, "_").trim();
    const all = modelsRef.current;
    return all.length === 1 ? `${safe(all[0]!.name.replace(/\.ifc$/i, ""))}_editado.ifc` : a.title ? `${safe(a.title)}_merged_output.ifc` : "merged_output.ifc";
  };
  /** The merged IFC converted to .frag, as one model in the view. */
  const showResult = (bytes: Uint8Array) => {
    const my = ++token.current;
    const w = new Worker(new URL("./workers/convert.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = async (e: MessageEvent<ConvertReply>) => {
      const r = e.data;
      if (r.kind === "progress") return;
      w.terminate();
      if (my !== token.current) return;
      if (r.kind === "error") { say(`A vista do resultado não abriu: ${r.message}. O arquivo continua pronto para baixar.`, "warn"); return; }
      await viewer.current?.remove(RESULT_ID);
      await viewer.current?.load(RESULT_ID, r.frag, { dx: 0, dy: 0, dz: 0, angle: 0, cx: 0, cy: 0 });
      if (my !== token.current) { void viewer.current?.remove(RESULT_ID); return; }
      setResultReady(true); setView("result");
      say("A vista mostra o resultado do merge; Modelos volta aos modelos separados.");
    };
    const copy = bytes.slice();
    w.postMessage({ id: RESULT_ID, bytes: copy, wasmPath: a.wasm } satisfies ConvertJob, [copy.buffer]);
  };
  const merge = async () => {
    const ready = models.filter((m) => m.status !== "Falhou");
    if (!ready.length || merging) return;
    setMerging(true);
    const t0 = performance.now();
    say(`Gerando o IFC final de ${ready.length} modelo(s)…`);
    try {
      const g = await a.mergeGeo(ready.map((m) => m.id));
      const files = await Promise.all(ready.map(async (m) => ({ name: m.name, bytes: new Uint8Array(await m.ifc.arrayBuffer()), placement: m.placement, excludedIds: m.excluded, ...(await texturesForIfc(m)), ...(g.pts[m.id]?.length ? { geoPts: g.pts[m.id] } : {}) })));
      const w = new Worker(new URL("./workers/merge.worker.ts", import.meta.url), { type: "module" });
      const r = await new Promise<MergeReply>((ok) => { w.onmessage = (e) => ok(e.data); w.onerror = (e) => ok({ ok: false, message: e.message || "o processo de merge parou (memória insuficiente?)" }); w.postMessage({ files, ...(g.geo ? { geo: g.geo } : {}) } satisfies MergeJob, files.map((f) => f.bytes.buffer)); });
      w.terminate();
      if (!r.ok) throw new Error(r.message);
      r.log.forEach((l) => say(l));
      setMergedState({ bytes: r.bytes, name: outName(), entities: r.entityCount });
      say(`IFC final pronto em ${s(performance.now() - t0)} · ${r.entityCount.toLocaleString("pt-BR")} entidades · ${mb(r.bytes.length)}. Clique em Baixar IFC para salvar.`, "ok");
      showResult(r.bytes);
    } catch (e) { say(`O merge falhou: ${e instanceof Error ? e.message : e}`, "err"); }
    setMerging(false);
  };

  /** Zip with the IFC, the sketches and verdicts as BCF and an IFC of the sketch drawings. */
  const buildPackage = async (step: (m: string) => void): Promise<BuiltPackage | null> => {
    if (!merged) return null;
    const name = merged.name, base = name.replace(/\.ifc$/i, "");
    const topics: BcfTopic[] = [];
    const sketches = a.getSketches();
    for (const [k, sk] of sketches.entries()) {
      step(`Rascunho ${k + 1}/${sketches.length}…`);
      const cam = sketchCamera(sk), png = sk.view?.mini ? await asPng(sk.view.mini) : await viewer.current?.snapshot({ position: cam.position, target: cam.target }); // a saved view may have had other things in sight
      const owner = sk.model ? modelsRef.current.find((m) => m.id === sk.model) : undefined;
      const guid = sk.ref !== undefined && owner ? guidOf(new Uint8Array(await owner.ifc.arrayBuffer()), sk.ref) : undefined;
      const img = sk.kind === "image" && sk.image ? { name: `imagem.${sk.image.startsWith("data:image/png") ? "png" : "jpg"}`, bytes: dataUrlBytes(sk.image) } : undefined;
      topics.push({ sketch: sk, ...(png ? { snapshot: dataUrlBytes(png) } : {}), ...(guid ? { guid } : {}), ...(img ? { image: img } : {}) });
      await new Promise((res) => setTimeout(res, 0));
    }
    topics.push(...await a.reviewTopics(a.reviews, step));
    step("Compactando…");
    const bytes = zipSync({ [name]: merged.bytes, [`${base}.bcf`]: buildBcf(topics, name, a.title || base), [`${base}_anotacoes.ifc`]: strToU8(buildAnnotationIfc(sketches, `${base}_anotacoes.ifc`)) }, { level: 6 });
    say(`🗂️ BCF com ${topics.length} tópico(s) incluído.`);
    return { name: `${base}.zip`, bytes, topics: topics.length };
  };
  const downloadPlain = () => {
    if (!merged) return;
    downloadBlob(new Blob([merged.bytes as BlobPart], { type: "application/octet-stream" }), merged.name);
    say(`💾 ${merged.name} baixado.`);
  };
  const sendBytes = (bytes: Uint8Array, name: string) => {
    void shareFileDirect(bytes, name).then((r) => {
      if (r === "shared") say(`📤 ${name} enviado pelo compartilhamento do aparelho.`);
      else if (r === "unsupported" && !a.offerLink?.(bytes, name)) say(`Este navegador não permite enviar o arquivo direto para outro aplicativo. Use Baixar e envie o arquivo salvo.`, "warn");
    });
  };
  const extras = a.getSketches().length + a.reviews.length;
  const download = () => { if (extras) setPkgOpen(true); else downloadPlain(); };
  const send = () => { if (extras) setPkgOpen(true); else if (merged) sendBytes(merged.bytes, merged.name); };
  const onPkgDownload = (p: BuiltPackage | null) => { if (!p) { downloadPlain(); return; } downloadBlob(new Blob([p.bytes as BlobPart], { type: "application/zip" }), p.name); say(`💾 ${p.name} baixado.`); };
  const onPkgSend = (p: BuiltPackage | null) => { setPkgOpen(false); if (p) sendBytes(p.bytes, p.name); else if (merged) sendBytes(merged.bytes, merged.name); };
  return { merged, setMerged, merging, merge, view, setView, resultReady, download, send, pkgOpen, setPkgOpen, buildPackage, onPkgDownload, onPkgSend, extras };
}
/** BCF asks for PNG. */
async function asPng(url: string): Promise<string> { const i = new Image(); i.src = url; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; c.getContext("2d")!.drawImage(i, 0, 0); return c.toDataURL("image/png"); }
