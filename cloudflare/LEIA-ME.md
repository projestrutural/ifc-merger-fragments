# Publicação no Cloudflare

O site fica no Cloudflare Pages, projeto `ifc-merger-view` (https://ifc-merger-view.pages.dev), com os dois aplicativos no mesmo endereço: `/ifc-merger-fragments/` e `/ifc-visita-3d/`. O fluxo `.github/workflows/cloudflare.yml` compila os dois e publica a cada envio para `main` deste repositório, ou em **Actions › Publicar no Cloudflare › Run workflow**.

O projeto `ifc-online-tour` (https://ifc-online-tour.pages.dev, pasta `tour/`) só leva ao Tour virtual no outro endereço: em endereços diferentes, o tour não receberia os modelos nem o login.

## Ligar a publicação (uma vez)

1. No Cloudflare, abra **Perfil › API Tokens › Create Token › Create Custom Token**. Permissão: **Account · Cloudflare Pages · Edit**. Em **Account Resources**, escolha só a sua conta.
2. No GitHub, neste repositório, abra **Settings › Secrets and variables › Actions › New repository secret**. Nome: `CLOUDFLARE_API_TOKEN`. Valor: o token.

Nunca coloque o token no código. Sem ele, o fluxo termina sem publicar.

- Limites do plano gratuito: 20.000 arquivos e 25 MB por arquivo. `montar.mjs` confere antes de enviar.
- Endereços que não existem respondem com `404.html`; sem ela, o Pages devolveria a página inicial, e o aplicativo acharia que o arquivo existe.
- Mudança só no Tour virtual: rode o fluxo à mão, porque ele é deste repositório.
