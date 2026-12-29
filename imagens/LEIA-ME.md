# Imagens fotorrealistas por e-mail

Recurso Premium. Enquanto a pessoa anda ou faz o passeio guiado, o tour guarda sozinho até 12 momentos. Com a câmera (tecla F), ela tira mais 12 fotos. Ela confere, tira os que não quiser e pede as imagens. Um computador com o Blender calcula e envia o e-mail.

No IFC Merger, o botão **Imagens** guarda cada vista em que a pessoa para, com a caixa de corte, e o botão **Fotografar** guarda a vista escolhida. A página do tour, fora da tela, monta a cena com os acabamentos e o pedido segue o mesmo caminho.

```
Tour virtual ──cena + momentos──▶ Supabase (fila) ──▶ este programa ──▶ Blender (Cycles) ──▶ e-mail
```

A cena sai do servidor assim que as imagens são enviadas. O endereço é sempre o da conta de quem pediu.

## O computador

Qualquer Windows, Linux ou Mac com o [Blender](https://www.blender.org/download/) 5.2 ou mais novo. Uma placa NVIDIA, AMD ou Intel é usada sozinha; sem placa, funciona no processador, bem mais devagar. O programa busca os pedidos: não é preciso abrir portas nem ter endereço fixo.

### Dois ou mais computadores

Todos atendem a mesma fila: quem fica livre pega o próximo pedido, e um pedido nunca vai para dois computadores.

**Ajuda entre computadores (base_16).** Um computador sem pedido na fila ajuda no pedido de outro: calcula as últimas imagens dele, uma por vez, enquanto o dono calcula as primeiras. O dono reserva cada imagem antes de começá-la; quem ajuda só pega uma quando restam pelo menos duas sem dono, e calcula com a mesma qualidade (amostras) do dono. As imagens de quem ajuda chegam ao dono pela **pasta das imagens compartilhada** (Google Drive ou rede), e o dono continua responsável pelo pedido: espera todas e envia um só e-mail. Se quem ajuda falhar, a imagem volta na hora para o dono; se desligar, o dono a assume depois de 3 minutos sem sinal; se a imagem ficar pronta e não chegar pela pasta em 20 minutos, o dono a calcula. Um pedido novo na fila vem antes: quem ajuda termina a imagem atual e vai atendê-lo. Funciona só com a pasta compartilhada e a mesma versão da Central em todos; `"ajudar": false` no config.json desliga a ajuda daquele computador.

**Pasta no Google Drive.** Escolha nas Configurações a mesma pasta do Google Drive para computador (por exemplo `G:\Drives compartilhados\Imagens` ou `G:\Meu Drive\Imagens`, compartilhada com as contas dos outros computadores). Para não haver conflito de sincronização, **cada computador grava só na sua subpasta**, com o nome do computador e um código (por exemplo `Imagens\BEELINK-4c65\`): lá ficam os pedidos que ele atendeu, as imagens que calculou para ajudar outro e o histórico dele. Para ler, cada Central olha as subpastas de todos: a Galeria mostra tudo, e o dono de um pedido acha as imagens de quem ajudou, copia para a sua subpasta e envia; depois disso, quem ajudou apaga as suas cópias. O cálculo do Blender e as prévias da fila ficam fora da pasta, e da cena vai só uma cópia enquanto o pedido não termina: o trabalho fica em `%LOCALAPPDATA%\CentralDeImagens\trabalho` (ou em `"pasta_local"` no config.json). Pedidos de versões antigas, direto na pasta, continuam sendo lidos; ao trocar de pasta, cada computador leva só os que ele atendeu. Cópias de conflito do Drive, como `imagem-3 (1).jpg`, são ignoradas. `"nome_pasta"` no config.json troca o nome da subpasta.

**Realismo.** O céu é uma foto de céu de verdade (HDRI "pure sky" da Poly Haven, CC0), copiada para o site do aplicativo na publicação (`central/ceus/`) e baixada uma vez por computador; o sol da foto é tirado e quem faz o sol e as sombras continua sendo a luz do sol da vista. Sem internet, fica o céu calculado. `"ceu": false` no config.json volta ao céu calculado; `"ceu": "<id>"` escolhe outro dos céus publicados. Em volta do prédio, no terreno, entram até 24 árvores (feitas na hora, com troncos, galhos e folhas), longe das câmeras e fora da frente do que cada vista mostra; `"arvores": false` tira. Paredes e tetos pintados sem acabamento escolhido ganham reboco por baixo da tinta, com manchas leves. As árvores do próprio modelo também são reconhecidas: uma copa verde, de pé, do tamanho de uma árvore e com a planta mais ou menos redonda, com ou sem tronco marrom embaixo. Se não há laje ou telhado em cima dela, ela é trocada por uma árvore de verdade do mesmo tamanho e no mesmo lugar; dentro do prédio só é trocado o elemento que tem "árvore" (ou "tree", "palmeira") no nome (`"arvores_do_modelo": false` desliga). O gramado usa a foto da grama em duas escalas, com trechos mais secos, e perto das câmeras de fora (até 25 m) ganha folhas de grama de verdade (`"capim": false` tira).

**Móveis.** A cena do Tour traz o nome e o tipo de cada móvel. Sofá, poltrona, cadeira, banqueta, mesa, mesa de centro, cama e criado-mudo reconhecidos pelo nome (em português ou inglês) saem e dão lugar a um móvel 3D realista (modelos da Poly Haven, CC0, copiados para o site do aplicativo na publicação, em `central/moveis/`, e baixados uma vez por computador), girado para o mesmo lado (o encosto ou a cabeceira fica onde estava a parte mais alta do original) e esticado para a mesma caixa. Só troca quando a forma é parecida (diferença média de até 3,5 cm entre as superfícies, `PARECIDO`); se for outro desenho, ou se tiver de ser deformado demais, o móvel do modelo fica, para a imagem ser fiel ao que se viu na captura. Os demais móveis ganham quinas arredondadas e, nas cores de estofado, textura de tecido. `"moveis": false` no config.json desliga a troca. Cenas geradas por versões antigas do Tour não trazem os nomes, e nada é trocado.

**Vizinhança e fundo.** Os prédios vizinhos que vêm do OpenStreetMap (brancos no Tour) ganham fachadas de verdade: tijolo e escritório nos baixos, concreto e comercial nos médios, vidro e comercial nos altos, escolhidas pela altura de cada prédio, com os andares começando no chão; as coberturas ficam de concreto. Em volta do terreno do modelo entra um bairro inteiro até o horizonte (`bairro()` em render.py): quadras de 84 × 48 m com ruas e calçadas, casas de telhado de cerâmica, comércio, prédios de até 80 m em grupos, praças e árvores, com os modelos da biblioteca `cenario/predios` (seis pacotes CC BY 4.0 do Sketchfab). Até 330 m do modelo cada peça é escolhida uma a uma; depois, quadras prontas se repetem. No terreno do modelo há árvores também à frente do prédio, do lado de quem olha, sem tapar o meio dele. Nada fica em cima de um vizinho de verdade nem entre a câmera e o prédio. As fachadas vêm de "Super Low-poly Background Buildings", de Jungle Jim (Sketchfab), licença CC BY 4.0, publicadas com o aplicativo em `cenario/fachadas` (créditos em `cenario/CREDITOS.txt`). `"cenario": false` no config.json deixa os vizinhos brancos e sem fundo; `"predios_de_fundo": false` mantém as fachadas e tira o bairro. `"predios_modelos": false` usa só as caixas com fachada no fundo.

**Pausar outro computador (base_17).** No quadro **Computadores**, cada computador ligado tem um botão **Pausar** / **Continuar**, que vale para ele mesmo e para os outros. O outro recebe o pedido em até 20 segundos, termina o pedido em andamento e para de pegar novos e de ajudar.

- Crie **uma conta para cada computador** e autorize cada uma com `merger.autorizar_computador`. Com a mesma conta nos dois, um não sabe que a imagem a reaproveitar está no outro, e o pedido pode falhar.
- Use o mesmo e-mail de envio e a mesma resolução nas Configurações: o aplicativo mostra ao cliente os dados do computador que respondeu por último.
- Se um computador desligar no meio, o pedido volta para a fila quando a Central dele abrir de novo ou, sem isso, depois de 6 horas. Com a Central aberta, um pedido que ficou parado volta sozinho em cerca de um minuto.
- A **pasta das imagens** pode ser a mesma em todos (rede ou Google Drive): cada Galeria mostra então as imagens de todos, e cada computador guarda o próprio histórico. Com pastas separadas, a Galeria mostra só o que aquele computador calculou e um não ajuda o outro.
- O quadro **Computadores** mostra quem está ligado, o pedido e a imagem em que cada um está, quanto falta, as imagens de hoje e dos últimos 30 dias e a parte de cada um no total. Precisa da base_14 no Supabase e da mesma versão da Central em todos.

## Preparar (uma vez)

1. No Supabase, em **Authentication → Users → Add user**, crie uma conta só para o computador, com **Auto Confirm User**.
2. No **SQL Editor**:
   ```sql
   select merger.autorizar_computador('imagens@suaempresa.com.br', 'PC do escritório');
   ```
   Essa conta vê a fila de imagens, calcula, cancela e repete pedidos. Não vê modelos nem links. A chave secreta do Supabase não é usada.
3. Copie a pasta `imagens` para o computador e abra **`iniciar.bat`**. A **Central de imagens** abre em uma janela. O `iniciar.bat` procura o Blender sozinho (Arquivos de Programas, Microsoft Store, Steam, pastas do usuário e outros discos). Se não achar, abre uma janela para você escolher o `blender.exe` e guarda a escolha em `blender.txt`; apague esse arquivo para procurar de novo.
4. Em **Configurações**, preencha a conta e o e-mail de envio e clique em **Salvar e testar**. Marque **Abrir junto com o Windows** se quiser. As senhas ficam só no `config.json` deste computador; **não envie esse arquivo ao GitHub** (já está no `.gitignore`).
5. `"imagens": true` em `public/nuvem.json` mostra os botões a todos. Sem ele, só a equipe vê.

Fechar a janela da Central não desliga o programa; fechar a janela preta desliga. O pedido que ficou pela metade volta para a fila quando ele abrir de novo.

No Linux ou no Mac: `blender --background --factory-startup --python trabalhador.py -- config.json --painel`.

## A Central de imagens

- **Painel**: o que está sendo calculado, com avanço e tempo que falta; a fila, os concluídos e as falhas, com o e-mail de quem pediu; tempo médio, menor e maior; imagens por dia.
- **Ver** abre cada imagem antes e depois do cálculo, lado a lado ou em tamanho real. O "antes" é a tela de quem pediu.
- **Pausar** termina o pedido atual e segura os outros. **Cancelar**, **Tentar de novo** e **Reenviar e-mail** ficam em cada pedido.
- **Atividades** guarda tudo o que aconteceu e baixa em planilha.
- **Primeiras imagens antes**: em Configurações → "Mandar logo as primeiras imagens" (padrão 3; 0 desliga). Quando esse número de imagens fica pronto, quem pediu já recebe um e-mail com elas, avisando quantas faltam; as outras vão num segundo e-mail, que diz que as primeiras foram antes. Vale também com outro computador ajudando: as imagens dele contam quando chegam pela pasta. Pedido com essa quantidade de imagens ou menos vai num e-mail só.
- **Galeria**: filtros por situação (concluídas ou em andamento), resolução e qualidade do cálculo (Alta: 150 amostras ou mais, com placa de vídeo; Média: 80 a 149; Básica: abaixo de 80, com o processador). A qualidade é anotada nos pedidos calculados a partir desta versão; os anteriores aparecem como "Sem registro".
- **Versão nova**: a Central consulta o site (em **Procurar versão nova a cada**, nas Configurações; no automático, a cada 10 minutos até 05/01/2027 e depois a cada hora) e avisa quando há uma versão mais nova. O botão **Atualizar agora** baixa o zip do site (`central/central-de-imagens.zip`), confere que é a versão anunciada, troca os arquivos do programa (o `config.json` e o `iniciar.bat` ficam como estão) e fecha a Central; o `iniciar.bat` a abre de novo em cerca de 30 segundos e a janela volta sozinha. Com um pedido em andamento, o botão para a imagem em cálculo na hora (ela recomeça depois), devolve o pedido à fila sem gastar tentativa e se atualiza; a atualização automática espera a imagem em cálculo terminar; **Pausar** com uma versão nova disponível também atualiza: a Central termina a imagem em cálculo, se atualiza e abre de novo ainda pausada (até clicar em Continuar); as imagens que já ficaram prontas são aproveitadas por quem pegar o pedido, ela mesma ou outro computador. Quem está ajudando outro computador também para depois da imagem atual. Sem o `iniciar.bat` (Linux, Mac), abra o programa de novo à mão. Com **Atualizar a Central sozinha** ligada nas Configurações (`"atualizar_sozinho": true` no config.json), a atualização acontece sem perguntar, sempre entre um pedido e outro; se uma versão falhar ao atualizar, ela não é tentada de novo sozinha. O quadro **Computadores** também mostra qual computador está com a Central desatualizada. `"atualizacoes": ""` no config.json desliga a consulta.

A Central só responde neste computador (`127.0.0.1`). As imagens ficam em `trabalhos/` por 30 dias; mude em Configurações.

## Consumo de dados do Supabase (base_30)

A Central conversa com o servidor a cada 20 segundos. Essa conversa curta diz se a fila ou as imagens guardadas mudaram; só então as listas são baixadas, comprimidas. Por segurança, ela confere tudo de novo a cada 5 minutos. Um pedido novo começa em até 20 segundos. Um computador pausado não baixa cenas. Sem a base_30 no banco, a Central pergunta como antes.

**A cena passa pela pasta compartilhada.** Só a primeira Central baixa a cena do Supabase (20 a 30 MB); ela deixa uma cópia (`cena.gz`) na sua subpasta, e as outras a pegam dali, depois de conferir que está inteira. Quem ajuda espera a cópia por até 5 minutos; se ela não chegar (pasta fora do ar ou sincronização lenta), baixa do Supabase e avisa em **Atividades**. A cópia sai da pasta quando o pedido termina. **Com o Google Drive ou a pasta fora do ar**, tudo passa pelo Supabase até voltar: a cena e também as imagens de quem ajudou. Se a pasta responde mas o Drive não sincroniza, o dono do pedido pede as imagens que não chegaram em 2 minutos. Cada uma sai do Supabase assim que é recebida. O que seria gravado na pasta fica guardado neste computador e vai para ela quando volta. Vale quando os computadores usam a mesma pasta de imagens e estão nesta versão.

## Voz do Tour virtual

Quem abre o mesmo link conversa por voz no Tour virtual, direto de um navegador ao outro. Quando a rede de alguém não permite, a Central encaminha a voz, a câmera e a tela compartilhada entre os dois.

- A Central só liga para fora: não abre portas no roteador. Os pacotes passam cifrados de um navegador ao outro; daqui não dá para ouvir, e nada é gravado.
- Em **Configurações → Voz do Tour virtual**, o botão **Testar retransmissão de voz** diz se a internet deste computador serve. A Central repete o teste ao abrir e a cada meia hora.
- Se o roteador ou o provedor não permitir, a voz continua funcionando pelo servidor, com cerca de meio segundo de atraso.
- Usa cerca de 50 MB de internet por hora de conversa. Desmarque **Retransmitir a voz por este computador** para desligar.
- Precisa da base_26 no banco. Funciona com a Central pausada e durante o cálculo das imagens.

## Na nuvem

O `Dockerfile` leva o mesmo programa para um serviço com placa NVIDIA (RunPod, Vast.ai, Google Cloud). Vários computadores podem atender a mesma fila. O Dockerfile ainda não foi testado.

## Liberar para uma conta

```sql
select merger.liberar_premium('pessoa@exemplo.com', false, false, true);        -- só as imagens, em 1920 × 1080
select merger.liberar_premium('pessoa@exemplo.com', false, false, true, 3840);  -- em 3840 × 2160
```

**Por enquanto o recurso é gratuito** para toda conta com e-mail confirmado. Para voltar a liberar pessoa por pessoa, com o comando acima: `update merger.config set valor = '0' where chave = 'imagens_gratis';`

A aba **Galeria** mostra as imagens originais e as renderizadas, separadas por usuário e por envio. Só aparece o que ainda está guardado neste computador: para nunca apagar, ponha 0 em "Guardar as imagens aqui por (dias)".

Os arquivos são numerados por conta: `imagem-0001.jpg`, `imagem-0002.jpg`… O número segue de um pedido para o outro e diz quantas imagens a pessoa já recebeu (`merger.contas.imagens_prontas`).

Se a pessoa pediu, a imagem sai com o nome do projeto, o pavimento e o minimapa (vêm prontos no pedido e são colocados por cima no fim). Quando o projeto tem lugar no mapa, os prédios vizinhos do OpenStreetMap entram como volumes, com o crédito obrigatório no canto; não apague esse crédito.

Cada arquivo leva metadados (Exif): nome do projeto, pavimento nas vistas internas, os dois aplicativos com seus endereços e www.projestrutural.com.br. Quando o modelo está posicionado no mapa e a pessoa não desligou essa opção no envio, também a latitude, a longitude e a direção da vista, como em uma foto de celular.

A resolução é de cada conta: de 1280 a 3840 pixels de largura. Sem dizer, vale `imagens_largura` de `merger.config` (1920); a equipe usa 3840. Em 3840, cada imagem leva cerca de quatro vezes o tempo de 1920. Muitas imagens grandes seguem em mais de um e-mail.

Cada conta pode fazer 10 pedidos a cada 30 dias (o período começa no primeiro pedido e, no fim, o limite volta inteiro), sem precisar esperar o anterior ficar pronto; a equipe não tem limite por mês. Mude em `merger.config`: `imagens_por_mes`, `imagens_mb` (tamanho da cena) e `imagens_fila_mb` (fila inteira).

## Ajustes do config.json

| Campo | Para quê |
|---|---|
| `amostras` | Qualidade. `0` escolhe sozinho: 160 com placa de vídeo, 48 sem. |
| `largura_maxima` | Largura das imagens de quem não contratou uma resolução. |
| `garantir_contratada` | `true`: quem contratou uma resolução maior recebe a contratada. `false`: ninguém passa de `largura_maxima`. |
| `clarear` | Clareia (positivo) ou escurece (negativo) todas as imagens. `0.5` já se nota. |
| `placa` | `auto` ou `cpu`. |
| `pasta` | Pasta onde as imagens ficam guardadas; vazia, é a `trabalhos`, ao lado do programa. Mude pelo painel, que leva junto o que já existe; com um pedido em andamento, a mudança fica guardada e acontece quando ele termina. |
| `guardar_dias` | Por quantos dias as imagens ficam nessa pasta; `0` é para sempre. |
| `porta_painel` | Porta da Central neste computador: 8765. |
| `avisar` | E-mail que recebe um aviso quando um pedido falha 3 vezes. |

## Se algo der errado

- **O mesmo pedido enviado mais de uma vez** (mesma conta, mesma cena, mesmas resoluções), com o primeiro ainda na fila ou em cálculo, vira um só (base_24). Um pedido cancelado, no painel ou no banco, para o cálculo no computador que o fazia em alguns segundos.

Um pedido que falha volta para a fila e é tentado até 3 vezes. Se falhar as 3 vezes e houver outro computador ligado que ainda não tentou, ele passa para esse computador, com as tentativas zeradas (base_15); só falha de vez quando todos os computadores ligados já desistiram. **Tentar de novo** no painel libera o pedido para todos os computadores de novo. O registro do Blender fica em `trabalhos/<pedido>/registro.txt`. Para ver a fila: `select id, email, estado, tentativas, erro from merger.pedidos order by criado desc;`

`painel.html` segue o desenho "Central de imagens · Painel", no Subframe.

Em uma visita guiada, as imagens que o apresentador pede vão também para cada participante que entrou com a conta, em mensagens separadas. Cada participante conta como um e-mail (ou mais, quando as imagens passam de 17 MB) no limite diário do seu provedor.

Várias pessoas de um mesmo link pedem as mesmas vistas. Cada uma é calculada uma vez só: `montar.py` põe a legenda e os dados de cada pessoa sobre a cópia limpa (`limpa-N.jpg`), que fica guardada por pelo menos 8 dias. Pedidos com todas as imagens prontas passam na frente da fila.

`render.py` lê o formato de `src/lib/visit/fotos.ts`, do repositório `ifc-visita-3d`. Mude os dois juntos.

**Marca d'água.** Toda imagem entregue leva, no canto de baixo à direita (embaixo do minimapa), o cubo da J B Dorr e "projestrutural.com.br", pequenos, em branco quase transparente. A cópia "limpa" de cada vista, guardada para outros pedidos da mesma vista, fica sem marca e sem legenda, e a marca é posta na hora de entregar. Um pedido com `sem_marca` verdadeiro sai sem ela (reservado para quando tirar a marca for um recurso pago).

**Recursos Premium.** A aba "Recursos Premium" lista as contas (as 300 mais novas, ou as achadas pela busca por e-mail) e muda, conta a conta, o que cada uma pode: links (total, não renovam), espaço em MB (ocupado ao mesmo tempo, com o quanto a conta usa agora), envios de imagens por período e de quantos em quantos dias eles renovam ("Renovar limites", 30 dias por padrão; o período começa no primeiro envio, e "Renovar agora" zera os envios na hora), validade do link (quantos dias cada link novo de compartilhamento fica no ar; os links que já existem não mudam), IFC no link, Unreal Engine, imagens por e-mail, resolução de cada imagem (Muito baixa 1138 × 640, Baixa 1422 × 800, HD 1707 × 960, FULL HD 1920 × 1080, FULL HD+ 2276 × 1280, QHD 2K 2560 × 1440 e 4K 3840 × 2160; o número menor é o lado menor da imagem e o outro lado acompanha a proporção da foto, deitada ou em pé: 4K em pé sai 2160 × 3840; e SUPERWIDE, 5120 × 1440 (32:9), sempre deitada, mesmo de uma captura em pé: a câmera mantém a altura do que foi visto e abre para os lados, até 120°) e marca d'água (ligada, aparece nas imagens; desligada, as imagens saem sem ela; no banco, `sem_marca` guarda o contrário). Cada chave, número ou escolha vale na hora; "Liberar tudo" e "Tirar tudo" mudam os recursos de uma vez (links e espaço ficam como estão). A primeira linha, "Padrão", mostra e muda os valores de merger.config: espaço por link, envios, dias para renovar, validade do link (dias_link, 30 de início) e resolução valem para toda conta com o campo vazio; links, IFC, Unreal e sem marca, para as contas que se cadastrarem depois; a chave Imagens libera as imagens por e-mail para toda conta confirmada (imagens_gratis). Toda mudança fica no histórico, com o computador que a fez. Só as contas autorizadas a calcular imagens (merger.autorizar_computador) usam a aba. Embaixo, "Links de compartilhamento" lista os links no ar, de quem são, o tipo, quando foram criados, até quando valem (em vermelho os que vencem em até 3 dias), o tamanho e se há Tour ao vivo, com Estender prazo (soma dias à validade daquele link e fica no histórico da conta), Copiar e Abrir; a busca por e-mail filtra também essa lista. A dashboard mostra a mesma lista, também com "estender prazo". Precisa da atualização base_18 no Supabase (a validade e a lista dos links, da base_21; estender, da base_22).

**Resolução de cada imagem.** No envio, o Tour mostra a resolução de cada imagem, todas de início na da conta; a pessoa pode escolher outra menor para cada uma (ou SUPERWIDE, se a conta tem SUPERWIDE). O banco confere e guarda em pedidos.larguras (base_19); a Central lê com recursos_do_pedido e calcula cada imagem na sua (IMAGENS_LARGURAS para o render.py). Uma imagem pronta só serve a outro pedido se tiver pelo menos a resolução pedida e o mesmo formato (SUPERWIDE só com SUPERWIDE).

**Unidade de rede fora do ar.** Se a pasta das imagens (por exemplo a J:) parar de responder, a Central continua trabalhando e grava tudo em `pasta_local/espera`, no disco do computador (por padrão `%LOCALAPPDATA%\CentralDeImagens\trabalho\espera`). A cada 10 segundos ela confere se a pasta voltou; quando volta, leva os arquivos para lá, confere cada um e só então apaga a cópia da reserva. Vale também se a Central for aberta com a unidade fora do ar. Enquanto isso, a limpeza não apaga nada e as imagens guardadas esperam.

**Um pedido que recomeça.** As imagens já prontas, de qualquer computador, são aproveitadas quando estão inteiras e na resolução do pedido, mesmo que a ficha (`pedido-….json`) tenha se perdido na pasta compartilhada; cada Central guarda também uma cópia da sua ficha em `pasta_local/fichas`. Se só o e-mail falhar, ele é tentado de novo, em mensagens menores, sem novo cálculo. O `limite_minutos` vale para cada imagem.

**Imagens guardadas (base_28).** Para uma imagem não ser apagada com o prazo (`guardar_dias`), marque-a com a fita na Galeria da Central ou, na dashboard, em Galeria › Selecionar › Guardar. Em até 1 minuto uma Central ligada copia a imagem e a foto de antes para `imagens-guardadas/<projeto> (<pedido>)/`, dentro da pasta das imagens. A limpeza não mexe nessa pasta e não apaga o original antes da cópia; sem resposta do Supabase, não apaga nada. "Deixar de guardar" apaga a cópia. A seção Guardadas mostra todas. Trocar a pasta das imagens leva as guardadas junto. Na nuvem fica só a miniatura delas, depois do prazo da dashboard.

**Imagens que somem da pasta compartilhada.** As imagens vão direto para o arquivo final (sem provisório, que numa unidade do Google Drive montada pelo rclone deixou imagens com 0 bytes) e o tamanho é conferido. O computador que calculou guarda a cena e as imagens do pedido por 7 dias no trabalho local: uma imagem vazia ou cortada na pasta compartilhada volta dessa cópia ("Recarregar tudo" e a limpeza automática); se não houver cópia, a imagem volta para a fila desse computador e é calculada de novo quando ele não tem pedido (de 10 em 10 minutos ele confere; "Recarregar tudo" confere na hora). Sem novo e-mail: "Reenviar" manda as imagens de novo, se for preciso.


## Dashboard

A dashboard, em https://projestrutural.github.io/ifc-merger-fragments/dashboard/ (o endereço antigo, /celular/, leva para ela), mostra, só para a conta da equipe, os computadores da Central (ligado, o que estão calculando, quanto falta), a fila, os números dos últimos dias e a galeria das imagens de todos os computadores, com "Antes" e "Depois".

- Entre com o e-mail e a senha da equipe (no mesmo aparelho em que já entrou no IFC Merger, já entra direto).
- No iPhone: Safari › Compartilhar › "Adicionar à Tela de Início". No Android: Chrome › menu ⋮ › "Adicionar à tela inicial". Abre como um aplicativo.
- Cada Central envia para o Supabase (bucket "galeria") as imagens que calculou, a cada minuto. Ficam lá pelo prazo de Configurações › "Guardar na dashboard por (dias)" (padrão 30, de 1 a 365), contado de quando entraram, à parte do prazo da pasta neste computador.
- Configurações › "Mostrar as imagens na dashboard": desligada, aquele computador não envia e apaga da nuvem as que já enviou.
- As miniaturas ficam guardadas no próprio aparelho, mesmo depois de saírem da nuvem; na Galeria, "Miniaturas neste aparelho" define em quantos dias são apagadas (padrão 90) e tem "Apagar todas agora". As imagens grandes só abrem enquanto estão na nuvem.
- Precisa da base_20 aplicada no Supabase.
