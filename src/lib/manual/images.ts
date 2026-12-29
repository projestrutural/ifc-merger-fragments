/** Manual screenshots of this version, files public/manual/<id>.webp, with fixed sizes so the page never jumps while they load. A caption here replaces the chapter's. */
export type ManualImage = { w: number; h: number; caption?: string };

// Made by scripts/manual-capturas.py, always with the fictional house of the tour: the site is public.
export const MANUAL_IMAGES: Record<string, ManualImage> = {
  "aparencia": { w: 384, h: 313 },
  "barra-ferramentas": { w: 620, h: 412 },
  "barra-titulo": { w: 1100, h: 48, caption: "Barra de título." },
  "caixa-corte": { w: 1100, h: 688 },
  "cartao-modelo": { w: 350, h: 570, caption: "Guia Modelos com três modelos: cartões compactos e Ajustes do modelo selecionado." },
  "celular": { w: 640, h: 676, caption: "No celular: à esquerda, os modelos recolhidos no botão ☰ e a barra de ferramentas embaixo; à direita, a janela dos modelos aberta." },
  "comparar": { w: 1100, h: 688 },
  "comparar-dialogo": { w: 448, h: 309 },
  "conta-uso": { w: 330, h: 417 },
  "diferenca": { w: 380, h: 346, caption: "Cartão de uma diferença: parecer, observação e antes e depois." },
  "elementos": { w: 350, h: 570, caption: "Guia Elementos em árvore: modelo, pavimento, categoria e família, com os perfis de filtro." },
  "encaixe-mapa": { w: 368, h: 533, caption: "Menu Mapa, aba Encaixe." },
  "localizacao": { w: 368, h: 552, caption: "Menu Mapa, aba Local." },
  "materiais": { w: 350, h: 570 },
  "nova-revisao": { w: 380, h: 148 },
  "pacote": { w: 448, h: 197 },
  "projetos": { w: 576, h: 274 },
  "rascunhos": { w: 1100, h: 688, caption: "Desenhando uma nuvem: os tipos de rascunho ficam na barra, e o editor abre no canto, com comentário, situação e responsável." },
  "resultado-merge": { w: 1100, h: 688, caption: "Depois do merge: a vista mostra o resultado, e a aba Visualização ganha o botão Resultado." },
  "sat-perspectiva": { w: 1100, h: 688, caption: "Modelo de exemplo sobre a imagem de satélite." },
  "selecao": { w: 380, h: 346, caption: "Painel do elemento selecionado." },
  "tela-vazia": { w: 1100, h: 688 },
  "tour-barra": { w: 1100, h: 688 },
  "tour-voo": { w: 1100, h: 688 },
  "viewcube": { w: 184, h: 258 },
  "visao-geral": { w: 1100, h: 688, caption: "Tela principal com três modelos abertos: barra de título, janela dos modelos, vista 3D com a barra de ferramentas embaixo, ViewCube e Log." },
};
