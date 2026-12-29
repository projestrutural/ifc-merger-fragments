# Publicação no Cloudflare

O site fica no Cloudflare Pages, projeto `projestrutural`, ramo `app` (https://app.projestrutural.pages.dev), com os dois aplicativos no mesmo endereço: `/ifc-merger-fragments/` e `/ifc-visita-3d/`. O fluxo `.github/workflows/cloudflare.yml` compila os dois e publica a cada envio para `main` deste repositório, ou em **Actions › Publicar no Cloudflare › Run workflow**.

O endereço `projestrutural.pages.dev` (pasta `raiz/`) só leva ao endereço base. Os dois aplicativos ficam no mesmo endereço porque, separados, o tour não receberia os modelos nem o login.

Domínio próprio com DNS fora do Cloudflare vale só para o ramo `main`: ao ligar `app.projestrutural.com.br`, publique o site também em `main`.

## Ligar a publicação (uma vez)

1. No Cloudflare, abra **Perfil › API Tokens › Create Token › Create Custom Token**. Permissão: **Account · Cloudflare Pages · Edit**. Em **Account Resources**, escolha só a sua conta.
2. No GitHub, neste repositório, abra **Settings › Secrets and variables › Actions › New repository secret**. Nome: `CLOUDFLARE_API_TOKEN`. Valor: o token.

Nunca coloque o token no código. Sem ele, o fluxo termina sem publicar.

- Limites do plano gratuito: 20.000 arquivos e 25 MB por arquivo. `montar.mjs` confere antes de enviar.
- Endereços que não existem respondem com `404.html`; sem ela, o Pages devolveria a página inicial, e o aplicativo acharia que o arquivo existe.
- `limites.mjs` grava `limites.json` a cada publicação, com os arquivos do site e os minutos do mês no GitHub. A Dashboard lê esse arquivo para avisar dos limites gratuitos.
- Mudança só no Tour virtual: rode o fluxo à mão, porque ele é deste repositório.
