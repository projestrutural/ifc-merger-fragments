# IFC Merger na nuvem (Supabase)

O aplicativo continua publicado no GitHub Pages. O Supabase guarda os links e os modelos, faz a apresentação ao vivo e chama a IA.

## Projeto em uso

`ifc-merger`, em São Paulo: https://supabase.com/dashboard/project/dbvkchwrdqetlsbvtfuv

O banco, o espaço dos arquivos e a função `ia` já estão criados, e `public/nuvem.json` já tem o endereço e a chave publicável. Falta o que só o painel permite:

1. **Visitantes.** Em **Authentication → Sign In / Providers**, ligue **Anonymous sign-ins**. É o que permite abrir um link sem conta.
2. **Canais privados.** Em **Realtime → Settings**, desligue **Allow public access**.
3. **Equipe.** Em **Authentication → Users → Add user**, crie uma conta para cada pessoa (com **Auto Confirm User** marcado). Depois, no **SQL Editor**, inclua cada uma:
   ```sql
   select merger.incluir_na_equipe('pessoa@empresa.com.br', 'Nome');
   ```
   A equipe cria links sem limite, usa a IA e salva classificações.
4. **IA (opcional).** Em **Edge Functions → Secrets**, crie `IA_PROVEDOR` (`claude`, `openai`, `gemini` ou `compativel`), `IA_CHAVE` e `IA_MODELO` (dispensável com `claude`). Para a pintura do micro-ônibus do Tour virtual, publique a função `onibus` e crie `IA_IMAGEM_PROVEDOR` (`gemini`, `openai` ou `cloudflare`) e `IA_IMAGEM_CHAVE`; `IA_IMAGEM_MODELO` é opcional. Com `cloudflare` (Workers AI, FLUX.2), crie também `IA_IMAGEM_CONTA` com o número da conta (Account ID). Cada desenho é cobrado pelo provedor; os limites estão em `merger.config` (`onibus_por_mes`, por conta, e `onibus_por_dia_total`).
5. **Endereço do aplicativo.** Em **Authentication → URL Configuration**, ponha `https://projestrutural.github.io/ifc-merger-fragments/` em **Site URL** e também em **Redirect URLs**. É para onde levam os links dos e-mails.
6. **Envio de e-mails.** Em **Authentication → Emails → SMTP Settings**, ligue **Enable Custom SMTP** e preencha servidor, porta, usuário, senha e remetente de um e-mail da empresa. Sem isso, o Supabase só envia para quem faz parte da organização no painel, e outras pessoas não conseguem confirmar a conta. Mantenha **Confirm email** ligado.

## Contas de fora da equipe

Qualquer pessoa cria uma conta com o próprio e-mail e pode criar **1 link**. Para liberar mais, há dois caminhos:

- **Table Editor**: escolha o esquema `merger`, abra a tabela `contas` e mude `limite_links` na linha da pessoa. `0` bloqueia.
- **SQL Editor**: `select merger.liberar_links('pessoa@exemplo.com', 10);`

`limite_links` é o total que a conta pode criar. `links_criados` mostra quantos ela já criou; apagar um link não devolve a vez.

Cada conta tem 100 MB por link liberado (mude em `limite_mb`), e todas juntas ocupam até 500 MB, para sobrar espaço à equipe. Os padrões ficam em `merger.config`: `links_por_conta`, `mb_por_link` e `limite_contas_mb`.

### Recursos Premium

Cada conta começa sem eles, e a equipe tem todos. Para liberar, marque a coluna na tabela `contas` ou use o SQL Editor:

| Recurso | Coluna | O que libera |
|---|---|---|
| IFC no link | `incluir_ifc` | A opção **Incluir os arquivos IFC** ao criar um link. O banco recusa o envio de quem não tem. |
| Unreal Engine | `unreal` | O botão **Unreal** do Tour virtual. |
| Imagens por e-mail | `imagens` | Os botões **Imagens** e **Fotografar** do Tour virtual e do IFC Merger. Precisa de um computador ligado: veja [`imagens/LEIA-ME.md`](../imagens/LEIA-ME.md). |

```sql
select merger.liberar_premium('pessoa@exemplo.com');               -- todos
select merger.liberar_premium('pessoa@exemplo.com', true, false, false);  -- só o IFC no link
select merger.liberar_premium('pessoa@exemplo.com', false, false, true, 3840);  -- só as imagens, em 3840 × 2160
```

A chave em `nuvem.json` é pública por natureza. **Nunca** coloque ali a chave secreta (`sb_secret_…` ou `service_role`).

## Loja (Mercado Pago)

A página `public/loja` vende envios de imagens, links, 4K sem marca d'água e Unreal, em pacotes e planos mensais. Preços, itens, vendas e **Quem vê a loja** ficam na dashboard, aba **Loja**. Até abrir para todos, só as contas da lista veem a loja; o banco recusa as outras.

1. Em [Suas integrações](https://www.mercadopago.com.br/developers/panel/app) do Mercado Pago, crie um aplicativo.
2. Em **Webhooks**, no modo produtivo, cadastre `https://dbvkchwrdqetlsbvtfuv.supabase.co/functions/v1/loja/aviso` e marque **Pagamentos** e **Planos e assinaturas**. Copie a **assinatura secreta**.
3. No Supabase, em **Edge Functions → Secrets**, guarde `MP_ACCESS_TOKEN` (Access Token de produção) e `MP_WEBHOOK_SECRET` (a assinatura secreta). Nunca coloque essas chaves no código.

- O banco guarda o preço de cada compra. A liberação só acontece depois que a função pergunta o pagamento ao Mercado Pago, e cada pagamento conta uma vez.
- Envios e links comprados não vencem. Recursos com prazo saem sozinhos. O plano vale 1 mês e 3 dias a cada mensalidade paga.
- Devolução ou contestação tira o que a compra deu. Para devolver, use o painel do Mercado Pago.
- Mudar o preço de um plano não muda a mensalidade de quem já assinou.
- Os links vendidos ocupam o espaço de `limite_contas_mb`. No plano gratuito do Supabase são 500 MB para todas as contas.

Testes: `node --test supabase/testes/loja.test.mjs`.

## Criar em outro projeto

Execute os arquivos de `migrations/` em ordem no SQL Editor, publique a função (`npx supabase functions deploy ia --project-ref SEU-PROJETO`), siga os passos acima e troque o endereço e a chave em `public/nuvem.json`.

## Limites

| | Gratuito | Pro |
|---|---|---|
| Arquivos guardados | 1 GB | 100 GB |
| Tráfego de saída por mês | 5 GB | 250 GB |
| Pausa | após 1 semana sem uso | não há |

- Os modelos sobem comprimidos e em partes de 32 MB, porque o plano gratuito recusa arquivos acima de 50 MB. O mesmo modelo em vários links ocupa espaço uma vez.
- O banco recusa novos envios perto de 1 GB. No Pro, aumente: `update merger.config set valor = '90000' where chave = 'limite_total_mb';`
- O que venceu deixa de abrir na hora. O espaço é liberado quando alguém da equipe cria ou apaga um link.
- Com muita gente na apresentação, a câmera é enviada menos vezes por segundo, para caber nas 100 mensagens por segundo do plano gratuito.
- O Supabase aceita 30 visitantes novos por hora na mesma rede; aumente em **Authentication → Rate Limits** se precisar.

## Quem pode o quê

- As tabelas ficam fora da API. O aplicativo só chama funções do banco, e cada uma confere quem está pedindo.
- Os recursos Premium mudam na Central de imagens e na dashboard, aba **Premium**. A equipe toda vê. Quem é da equipe tem tudo liberado e sem limites, a não ser o que for ajustado na conta da pessoa (base_31; campo vazio = sem limite). Pela dashboard, só muda quem tem `premium` na tabela `merger.equipe`. Quem entra na equipe pelo domínio do e-mail começa sem: alguém já autorizado libera na dashboard, em **Premium → Quem pode editar** (base_31), ou no SQL Editor: `update merger.equipe set premium = true where uid = (select id from auth.users where email = 'pessoa@projestrutural.com.br');`
- As estatísticas dos links (base_33 e base_35, aba **Uso** da dashboard) guardam data e hora, tempo, MB e chamadas de cada abertura, sem nome, e-mail nem identificador de quem participa. Só o apresentador (quem criou o link) aparece. O código que evita contar duas vezes some 24 h depois do último aviso, e cada registro sai depois de `dias_estatisticas` (180) em `merger.config`. O texto para o público fica em `public/privacidade`; mude-o junto com o que for coletado.
- Uma conta só apaga e apresenta os links que criou, e não muda o próprio limite.
- Um modelo só é baixado por quem abriu um link válido ou entrou na apresentação com o código.
- Cada participante só fala no próprio canal, e os outros seguem apenas o canal de quem conduz.
- No Tour virtual, quem abriu o mesmo link se vê e conversa no canal `tour:<link>`. Posições e mensagens só passam pelo Realtime; nada é gravado.
- Cinco códigos errados bloqueiam aquele link por 1 minuto.

## Testes

`PGHOST=… PGPORT=… PGUSER=postgres npm run teste-supabase` aplica o banco em um Postgres descartável e confere as regras.
