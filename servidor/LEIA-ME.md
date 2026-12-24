# IFC Merger Servidor (Raspberry Pi 4)

Serve o IFC Merger Fragments na rede do escritório e na internet e acrescenta o que depende de servidor:

- **Ajuda da IA** nos filtros, com Aplicar sugestão e Descartar
- **Classificar com IA** e classificações salvas para toda a equipe
- **Link de vista por 30 dias**: criar, copiar e apagar
- **Salvar cópia nos meus projetos** a partir de um link recebido
- **Apresentação ao vivo**: código de acesso, participantes, seguir o condutor e pedir para conduzir
- **Tour virtual** servido pelo próprio Raspberry Pi, com transmissão ao vivo e link que abre no ponto do tour
- **Texturas** em todos os links e apresentações

A conversão dos IFC continua no navegador de cada pessoa; o Raspberry Pi só guarda e entrega os modelos.

## O que é preciso

- Raspberry Pi 4 (2 GB ou mais) com **Raspberry Pi OS 64 bits, Bookworm ou mais novo**
- Um SSD por USB é recomendado (veja [Onde ficam os modelos](#onde-ficam-os-modelos)): cartões SD gastam com gravações, e cada link guarda os modelos por 30 dias
- Um domínio ou subdomínio, como `ifc.suaempresa.com.br`, e acesso ao roteador do escritório

## Instalar

Copie `ifc-merger-servidor.zip` para o Raspberry Pi e, no terminal dele:

```
unzip ifc-merger-servidor.zip
cd ifc-merger-servidor
sudo bash instalar.sh
```

O instalador mostra o endereço da rede e a **senha da equipe** e, em seguida, configura o acesso de fora.

## Acesso de fora com seu domínio

```
sudo ifc-merger internet
```

**Opção 1 — nginx com HTTPS (recomendada).** Antes, deixe prontos:

1. No painel do domínio, um registro **A** de `ifc.suaempresa.com.br` para o IP público do escritório (o comando mostra qual é). Se esse IP muda, ligue o DDNS do roteador e use um **CNAME** para o nome dele.
2. No roteador, IP fixo para o Raspberry Pi e as portas **80 e 443 (TCP)** encaminhadas para ele. Não encaminhe a 8080.

O comando instala o nginx, obtém o certificado gratuito da Let's Encrypt, liga o HTTPS e a renovação automática e confere tudo.

**Opção 2 — Cloudflare Tunnel.** Use se o provedor não entrega IP público (CGNAT) ou bloqueia as portas 80 e 443, o que é comum em planos residenciais. Usa o mesmo domínio, que precisa estar na Cloudflare, e não abre portas. Uma parte de 32 MB por vez cabe no limite do plano gratuito.

O sinal de CGNAT: o IP de WAN mostrado pelo roteador é diferente do IP público que o comando mostra.

O **rclone** não aparece aqui porque copia e sincroniza arquivos; ele não publica um site. Serve bem para a cópia de segurança.

## Onde ficam os modelos

```
sudo ifc-merger armazenamento                  mostra a pasta atual e os discos
sudo ifc-merger armazenamento /dev/sda1        passa para um SSD ou HD
sudo ifc-merger armazenamento /srv/ifc-merger  passa para uma pasta
```

O comando para o servidor, copia tudo, compara a cópia com o original e só então troca. Se algo falhar, volta à pasta anterior. A pasta antiga não é apagada; o comando mostra como fazer isso depois.

- O disco precisa estar em **ext4**, btrfs ou xfs. Discos de Windows (NTFS, exFAT, FAT32) são recusados com a explicação.
- Informando o disco (`/dev/sda1`), ele passa a ser montado em `/srv/ifc-merger-disco` toda vez que o Raspberry Pi liga.
- Se o disco for desconectado, o servidor espera por ele em vez de gravar no cartão por engano.

## IA

Depois, ligue a IA (precisa de uma chave de API do provedor escolhido):

```
sudo ifc-merger ia
```

O comando lista os modelos disponíveis na sua conta e testa antes de gravar. A chave fica só no Raspberry Pi.

## Quem pode o quê

| | Na rede do escritório | De fora |
|---|---|---|
| Abrir um link recebido | sim | sim, sem senha |
| Entrar numa apresentação | com o código | com o código |
| Criar link, apresentar, usar a IA | sim | com a senha da equipe |

Se visitantes usam o mesmo Wi-Fi, mude `EXIGIR_SENHA_NA_REDE=1` em `/etc/ifc-merger/servidor.env` e rode `sudo systemctl restart ifc-merger`.

Pelo domínio, a senha é pedida uma vez a cada 30 dias em cada aparelho, mesmo dentro do escritório.

Use sempre o **mesmo endereço** (de preferência o https) no dia a dia: os projetos salvos ficam no navegador e são separados por endereço. Os que estão na página do GitHub não aparecem no endereço do servidor.

## Comandos

```
sudo ifc-merger estado                   mostra se está tudo funcionando
sudo ifc-merger internet                 domínio próprio com HTTPS
sudo ifc-merger armazenamento [CAMINHO]  mostra ou muda onde ficam os modelos
sudo ifc-merger atualizar                instala a versão mais nova do GitHub
sudo ifc-merger texturas                 copia as texturas do Tour virtual
sudo ifc-merger ia                       escolhe e testa a IA
sudo ifc-merger senha                    troca a senha da equipe
sudo ifc-merger log                      últimas mensagens
sudo ifc-merger remover                  desinstala (mantém links e modelos)
```

## Atualizar

As atualizações do IFC Merger Fragments e do Tour virtual continuam no GitHub. A cada mudança, o GitHub monta o pacote do servidor, e no Raspberry Pi basta:

```
sudo ifc-merger atualizar
```

Links, senha, domínio e configuração são mantidos. Se a versão nova não iniciar, a anterior é recolocada. Também dá para extrair um zip novo e rodar `sudo bash instalar.sh`.

**Cópia de segurança:** a pasta mostrada em `sudo ifc-merger armazenamento` e `/etc/ifc-merger` (configuração, com a senha e a chave da IA).

## Texturas

O link leva a receita de cada textura: código e página no Poly Haven ou AmbientCG, medida real, escala, rotação, elementos e cor média. Cada tela baixa a imagem direto do site. Se ele não responder, o aplicativo desenha uma versão simplificada, com padrão parecido e a mesma cor. Só imagens enviadas por você viajam no link, reduzidas a 512 px.

As texturas do Tour virtual são copiadas uma vez para o Raspberry Pi, na instalação.

## Limites

- Até 20 modelos por link, 600 MB por arquivo (`LIMITE_ARQUIVO_MB`) e 60 pessoas por apresentação.
- De fora, a velocidade para abrir um link é a de **envio** da internet do escritório.
- Tema e fundo do 3D não vão no link.
- Ollama no próprio Raspberry Pi 4 leva minutos por pedido; prefira um computador da rede.

## Para desenvolver

```
# com o repositório ifc-visita-3d na pasta ao lado, já compilado (npm run build)
npm run build && npm run pacote-servidor     # na raiz: gera pacote/ifc-merger-servidor.zip
cd servidor && npm test
```
