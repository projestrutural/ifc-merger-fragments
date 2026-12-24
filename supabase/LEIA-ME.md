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
   Uma conta que não foi incluída aqui não cria links nem usa a IA.
4. **IA (opcional).** Em **Edge Functions → Secrets**, crie `IA_PROVEDOR` (`claude`, `openai`, `gemini` ou `compativel`), `IA_CHAVE` e `IA_MODELO` (dispensável com `claude`).

A chave em `nuvem.json` é pública por natureza. **Nunca** coloque ali a chave secreta (`sb_secret_…` ou `service_role`).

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
- Um modelo só é baixado por quem abriu um link válido ou entrou na apresentação com o código.
- Cada participante só fala no próprio canal, e os outros seguem apenas o canal de quem conduz.
- Cinco códigos errados bloqueiam aquele link por 1 minuto.

## Testes

`PGHOST=… PGPORT=… PGUSER=postgres npm run teste-supabase` aplica o banco em um Postgres descartável e confere as regras.
