/** Manual screenshots of this version, stored as base64 WebP text in public/manual/<id>.txt (GitHub tooling here only
 *  pushes text), with fixed sizes so the page never jumps while they load. A caption here replaces the chapter's. */
export type ManualImage = { w: number; h: number; caption?: string };

export const MANUAL_IMAGES: Record<string, ManualImage> = {
  "aparencia": { w: 301, h: 503 },
  "barra-titulo": { w: 1100, h: 48, caption: "Barra de título." },
  "caixa-corte": { w: 1100, h: 688 },
  "cartao-modelo": { w: 300, h: 648, caption: "Guia Modelos com três modelos: cartões compactos e Ajustes do modelo selecionado." },
  "celular": { w: 420, h: 909, caption: "No celular: barra só com ícones, ferramentas no alto, Log com duas linhas e a gaveta de modelos aberta embaixo." },
  "elementos": { w: 300, h: 530 },
  "encaixe-mapa": { w: 288, h: 149, caption: "Janela Encaixar no mapa." },
  "localizacao": { w: 353, h: 705, caption: "Menu Localização da obra." },
  "materiais": { w: 300, h: 648 },
  "pacote": { w: 448, h: 222 },
  "projetos": { w: 576, h: 248 },
  "rascunhos": { w: 1100, h: 688, caption: "Desenhando uma linha: o editor do rascunho aparece no canto, com cor e comentário." },
  "resultado-merge": { w: 1100, h: 688, caption: "Depois do merge: a vista mostra o resultado, e a barra da vista ganha Resultado e Modelos." },
  "selecao": { w: 380, h: 386, caption: "Painel do elemento selecionado." },
  "tela-vazia": { w: 1100, h: 688 },
  "viewcube": { w: 178, h: 250 },
  "visao-geral": { w: 1100, h: 688, caption: "Tela principal com um modelo aberto: barra de título, painel lateral, vista 3D com a barra de ferramentas embaixo, ViewCube e Log." },
};
