// What the account uses and may use, in the menu of the top bar. Fields that only a newer database sends are left out.
import type { ReactNode } from "react";
import type { ServerInfo } from "./api";
import { SEND } from "./about-photos";

const n = (v: number, d = 0) => v.toLocaleString("pt-BR", { maximumFractionDigits: d });
const mb = (v: number) => (v >= 1024 ? `${n(v / 1024, 1)} GB` : `${n(v, v < 10 ? 1 : 0)} MB`);
const s = (k: number, one: string, many: string) => `${n(k)} ${k === 1 ? one : many}`;

function Use({ name, text, used, limit, children }: { name: string; text: string; used?: number; /** null: no limit */ limit?: number | null; children?: ReactNode }) {
  const part = used !== undefined && limit ? Math.min(100, (used / limit) * 100) : limit === 0 ? 100 : null, full = part !== null && part >= 100;
  return <section className={`use ${full ? "full" : part !== null && part >= 80 ? "near" : ""}`}>
    <div><span>{name}</span><b>{text}</b></div>
    {part !== null && <i role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part)}><i style={{ width: `${part}%` }} /></i>}
    {children && <small>{children}</small>}
  </section>;
}

export default function AccountUse({ info, resolution }: { info: ServerInfo; resolution?: string }) {
  const links = info.linksCriados ?? 0, max = info.equipe && info.limiteLinks == null ? null : info.limiteLinks ?? 1, q = info.imagensEnvios, r = info.recursos, days = q?.dias ?? 30;
  const back = q?.volta ? new Date(q.volta * 1000).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", " às") : "";
  return <>
    <Use name="Links criados" text={max === null ? `${n(links)}, sem limite` : `${n(links)} de ${n(max)}`} used={links} limit={max}>
      {info.linksAtivos !== undefined && <>{s(info.linksAtivos, "link ativo", "links ativos")} agora. </>}Cada link vale {s(info.diasLink, "dia", "dias")}.
    </Use>
    {info.espacoMB !== undefined && <Use name="Espaço dos links" text={info.cotaMB == null ? `${mb(info.espacoMB)}, sem limite` : `${mb(info.espacoMB)} de ${mb(info.cotaMB)}`} used={info.espacoMB} limit={info.cotaMB}>Cada arquivo pode ter até {mb(info.limiteArquivoMB)}.</Use>}
    {q && r?.imagens && <Use name="Envios de imagens" text={q.limite === null ? `${n(q.usados)}, sem limite` : `${n(q.usados)} de ${n(q.limite)}`} used={q.usados} limit={q.limite}>
      {q.limite === null ? <>Contagem dos últimos {s(days, "dia", "dias")}. </> : back ? <>Renova em {back}. </> : <>Renova a cada {s(days, "dia", "dias")}, a partir do primeiro envio. </>}
      Até {SEND.auto + SEND.mine} imagens em cada envio.{q.andamento ? <> {s(q.andamento, "pedido", "pedidos")} em andamento.</> : null}
    </Use>}
    <dl>
      {resolution && r?.imagens && <><dt>Resolução máxima</dt><dd>{resolution}</dd></>}
      {info.semMarca !== undefined && r?.imagens && <><dt>Marca d'água</dt><dd>{info.semMarca ? "Não" : "Sim"}</dd></>}
      <dt>Imagens já recebidas</dt><dd>{n(info.imagensProntas ?? 0)}</dd>
      {info.espacoMB === undefined && <><dt>Tamanho de cada arquivo</dt><dd>até {mb(info.limiteArquivoMB)}</dd></>}
    </dl>
    {r && <ul className="use-extras" aria-label="Recursos Premium">{([["ifc", "IFC no link"], ["unreal", "Unreal no tour"], ["imagens", "Imagens por e-mail"]] as const).map(([k, t]) => <li key={k} className={r[k] ? "on" : ""}><span aria-hidden>{r[k] ? "✓" : "🔒"}</span> {t}<span className="sr">{r[k] ? " (liberado)" : " (não liberado)"}</span></li>)}</ul>}
  </>;
}
