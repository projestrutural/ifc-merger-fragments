# IFC Merger · Fragments (versão mínima)

Primeira versão utilizável do novo IFC Merger, feita sobre o formato aberto [Fragments](https://github.com/ThatOpen/engine_fragment) (That Open Company). Entrada e saída são sempre IFC; o `.frag` é usado só por dentro, para exibir modelos grandes com fluidez e reabrir projetos sem reconverter.

## O que faz
- Abre vários IFC pelo botão ou arrastando os arquivos para qualquer ponto da tela (aparece o aviso "Solte os arquivos IFC para adicionar"); o primeiro é a base.
- Navegação igual à do IFC Merger Online: botão esquerdo gira; roda pressionada ou botão direito arrastam (pan); a roda aproxima em direção ao cursor e, perto do centro, continua avançando para entrar nos ambientes; duplo clique leva o centro de giro ao ponto clicado com um voo curto; Esc limpa a seleção. No celular: um dedo gira, dois dedos arrastam e aproximam centrando no que está entre eles, toque duplo voa até o ponto.
- Converte cada IFC para Fragments no próprio navegador, em segundo plano. Os arquivos não saem do computador.
- Mostra os modelos juntos, com cor por modelo, ocultar, remover, enquadrar e vistas Topo, Frente e Iso.
- ViewCube igual ao do IFC Merger Online: faces, bordas e cantos escolhem a vista; arrastar o cubo gira; o anel N, L, S, O gira em planta (clique numa direção para trazê-la à frente); casa volta à isométrica; setas giram 90°. Abaixo do cubo, botões direcionais movem a vista (clique: um passo de 2,5% da tela; segurar: movimento contínuo), úteis em notebooks só com trackpad. As setas do teclado fazem o mesmo (fora dos campos de texto). Os botões de seta em perspectiva (vista do alto), separados à direita, avançam e recuam como a roda do mouse, também com Ctrl + seta ↑ e Ctrl + seta ↓ (Cmd no Mac). Shift + setas giram a vista: a câmera anda no sentido da seta (1° por toque, 20°/s ao segurar).
- Cartão de cada modelo com resumo DX, DY, DZ, ângulo e centro; olho; "Ver só este" (deixa só ele visível e enquadra); transparência de 0% a 90% só na vista (duplo clique volta a 0%). Botão Modelos na barra da vista abre a lista.
- Elemento selecionado igual ao do IFC Merger Online: tipo, nome, ID e modelo; coordenadas em metros no sistema original do arquivo e na cena (ponto clicado, inserção lida do ObjectPlacement, caixa centro/mín./máx.); Usar como centro de rotação; Usar inserção como centro; Copiar coordenadas; Ocultar e Transparente (só este elemento ou todos do mesmo tipo), com as listas Ocultados e Transparentes na guia Elementos; conjuntos de propriedades.
- Caixa de corte igual à do IFC Merger Online (só na visualização): botão na barra da vista, limites mín./máx. de X, Y e Z, bolinhas laranja arrastáveis, Preencher cortes e Hachura, Ajustar aos modelos, Cortar no pavimento selecionado, Ocultar/Mostrar caixa; o clique só seleciona dentro da caixa; a caixa fica salva no projeto.
- Rascunhos iguais aos do IFC Merger Online (só na visualização): botão Desenhar; linha, seta, retângulo, círculo, nuvem, texto e imagem (Ctrl+V ou arquivo); cinco cores; editar comentário, texto e cor, Ir até, Ampliar, Apagar; Lista, Desfazer e Apagar todos; fora do modo desenho, clicar num rascunho com comentário abre o comentário e numa imagem amplia; rascunho desenhado sobre um modelo acompanha o modelo; Nuvem neste elemento; rascunhos salvos no projeto.
- Ajustes do modelo: DX, DY, DZ, ângulo, centro de rotação e "Copiar encaixe de…".
- Guia Elementos igual à do IFC Merger Online: escolha do modelo; organizar por Pavimento (com as categorias de cada pavimento e a marca "parcial"), Categoria ou Família/tipo; Buscar; Ligar tudo e Desligar tudo; contagem do que está fora (também no cartão do modelo); lista Ocultados com Mostrar e Mostrar todos; aviso ao desligar aberturas; perfis de filtro (Só estrutura, Sem mobiliário e os seus, salvos no navegador). O que fica desligado sai da vista e do IFC final; espaços saem só da vista. Espaços, mobiliário, louças e genéricos começam desligados (genéricos ficam ligados quando o modelo só tem genéricos).
- Seleção de elemento com atributos e conjuntos de propriedades.
- Merge com a mesma lógica do IFC Merger Online (unidades, GUIDs duplicados, posições e filtros) e download do IFC final.
- Projeto salvo automaticamente no navegador, com os `.frag`: "Continuar" reabre sem reconverter.
- Chão como no IFC Merger Online (menu Aparência, só na visualização): cinza liso, concreto, grama, xadrez ou imagem própria (arquivo ou Ctrl+V) com largura, rotação e centro em coordenadas do projeto; Mostrar chão; fica guardado neste navegador. O chão e o grid ficam no ponto mais baixo dos modelos de arquitetura ("ARQ"/"ARC" no nome, ou com portas e janelas), para estrutura e fundações enterradas ficarem abaixo; só com estrutura, no topo das fundações (blocos e sapatas, ou estacas); transparência do chão ajustável (os elementos enterrados aparecem esmaecidos por baixo); o nível pode ser ajustado à mão e fica salvo no projeto.
- Arquivo repetido é pulado comparando o conteúdo (SHA-256), mesmo com outro nome; o terreno (IfcSite) não é desenhado mas fica no arquivo final; aberturas também não são desenhadas e ficam no arquivo.
- Carregamento leve acima de 80 MB, como no IFC Merger Online: primeiro a lista de tipos e pavimentos (web-ifc, sem geometria), depois Gerar 3D só do que ficou ligado; religar uma categoria mostra Recarregar 3D.
- Estimar encaixe (pilares; vigas e paredes; DZ por pavimentos de mesmo nome e elementos coincidentes; hipóteses no Log), calculado fora da página; encaixe automático ao adicionar um modelo (posição original ou encaixes já usados, a partir de 30%); Marcar como referência de encaixe e Encaixar por elementos; Subir e Descer 1 pavimento; linha tracejada do centro de rotação.
- Guia Materiais como no IFC Merger Online: estrutura de concreto (volume, fôrma e aço estimado por taxa), alvenaria estrutural (blocos por dimensão, argamassa e graute) e estrutura metálica por perfil (comprimento, kg/m e peso), total ou por pavimento; classificação por regras, ajuste por item e classificações salvas; Excel (com aba de critérios) e CSV. Volumes e áreas medidos na geometria do .frag; perfis metálicos lidos do IFC.
- Comparação de revisões como no IFC Merger Online: pergunta "Nova revisão?" ao adicionar um arquivo cujo nome só muda nos dois últimos números, ou botão Comparar revisões com Inverter; pareamento por GUID (e por tipo/nome/posição), origem deslocada compensada; painel com contadores, Antiga/Nova/Ambas, Ocultar iguais, propriedades com diferenças (ignorar), por categoria e por pavimento; cartão antes × depois com Sobrepor, piscar (barra de espaço) e propriedades; pareceres Aprovada/Revisar/Reprovada (A, R, X), avançar, filtros, cores do 3D pelo parecer e aprovar restantes; Excel das diferenças e BCF dos pareceres; Substituir pela nova, Manter as duas ou Descartar; pareceres guardados no projeto.
- Mover modelo (novo, não existe no IFC Merger Online): com o botão ligado, o modelo escolhido na lista acompanha o arraste em qualquer ponto do 3D (DX/DY); segurando Shift ao começar, muda DZ; o modelo acompanha o cursor com suavidade e gruda quando pilares e pontas de vigas/paredes coincidem com os de outro modelo (ou quando pavimentos se alinham, no movimento vertical); Ctrl+Z (Cmd+Z no Mac) desfaz os últimos movimentos; Esc sai.
- Janela Projetos igual à do IFC Merger Online: lista os projetos deste navegador (criado, editado, modelos, tamanho), Abrir, Renomear, Duplicar, Apagar, Novo projeto e espaço usado; o trabalho atual é salvo antes de trocar.
- Tema claro e escuro, fundo do 3D e grid. Layout de computador e celular.

## Desenvolvimento
```
npm install
npm run dev      # http://localhost:5173
npm run build    # gera dist/
```
O build copia para `public/` o WebAssembly da web-ifc e o worker do Fragments.

## Publicação
O workflow `.github/workflows/pages.yml` publica `dist/` no GitHub Pages a cada push na `main`. Em Settings → Pages, a origem deve ser "GitHub Actions".

## Próximos passos
Ver o plano "Plano – novo aplicativo IFC com Fragments (That Open)": materiais, caixa de corte, rascunhos/BCF, comparação de revisões, mapa, compartilhamento e apresentação ao vivo, leitura com n−1 núcleos.
