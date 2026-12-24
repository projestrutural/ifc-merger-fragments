#!/usr/bin/env bash
# Instala ou atualiza o IFC Merger Servidor no Raspberry Pi 4 (Raspberry Pi OS / Debian).
# Uso: sudo bash instalar.sh
set -euo pipefail
DEST=/opt/ifc-merger; ETC=/etc/ifc-merger; ENV=$ETC/servidor.env
AQUI=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
le() { [ ! -f "$ENV" ] || sed -n "s/^$1=//p" "$ENV" | head -1; }
DADOS=$(le DADOS); DADOS=${DADOS:-/var/lib/ifc-merger}
erro() { echo "❌ $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || erro "Rode com sudo: sudo bash instalar.sh"
command -v systemctl >/dev/null || erro "Este instalador precisa de um Linux com systemd (Raspberry Pi OS)."
[ -f "$AQUI/app/index.html" ] || erro "A pasta app/ não está ao lado do instalador. Extraia o .zip inteiro."

[ "$(le EXIGIR_MARCA)" != 1 ] || [ -f "$DADOS/armazenamento-ifc-merger" ] || erro "O armazenamento $DADOS não está disponível. Conecte o disco e repita."

echo "1/4  Conferindo o Node.js…"
bom() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>18||(a===18&&b>=15)?0:1)'; }
if ! bom; then apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q nodejs || true; fi
bom || erro "É preciso Node.js 18.15 ou mais novo. Use o Raspberry Pi OS Bookworm (12) ou mais novo, de 64 bits."
command -v curl >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -q curl

echo "2/4  Copiando os arquivos…"
id ifcmerger >/dev/null 2>&1 || useradd --system --home-dir "$DADOS" --shell /usr/sbin/nologin ifcmerger
install -d -m 755 "$DEST"; install -d -m 750 -o ifcmerger -g ifcmerger "$DADOS"; install -d -m 755 "$ETC"
rm -rf "$DEST/novo" "$DEST/anterior"; mkdir "$DEST/novo" "$DEST/anterior"
PARTES="src app tour node_modules package.json versao.txt"
for p in $PARTES; do [ ! -e "$AQUI/$p" ] || cp -r "$AQUI/$p" "$DEST/novo/"; done
chown -R root:root "$DEST/novo"; chmod -R u=rwX,go=rX "$DEST/novo"
for p in $PARTES; do [ ! -e "$DEST/$p" ] || mv "$DEST/$p" "$DEST/anterior/"; [ ! -e "$DEST/novo/$p" ] || mv "$DEST/novo/$p" "$DEST/$p"; done; rmdir "$DEST/novo"
install -m 755 "$AQUI/ifc-merger" /usr/local/bin/ifc-merger

echo "3/4  Configurando o serviço…"
NOVA=""
if [ ! -f "$ENV" ]; then
  NOVA=$(node -e 'const c=require("crypto"),a="abcdefghjkmnpqrstuvwxyz23456789";console.log([0,0,0,0].map(()=>Array.from({length:4},()=>a[c.randomInt(a.length)]).join("")).join("-"))')
  sed "s|^SENHA_EQUIPE=.*|SENHA_EQUIPE=$NOVA|" "$AQUI/servidor.env.exemplo" > "$ENV"
fi
grep -q "^TOUR=" "$ENV" || echo "TOUR=$DEST/tour" >> "$ENV"
chown root:ifcmerger "$ENV"; chmod 640 "$ENV"
install -m 644 "$AQUI/ifc-merger.service" /etc/systemd/system/ifc-merger.service
systemctl daemon-reload; systemctl enable -q ifc-merger; systemctl restart ifc-merger
PORTA=$(sed -n 's/^PORTA=//p' "$ENV"); PORTA=${PORTA:-8080}; ok=""
espera() { ok=""; for _ in $(seq 30); do curl -fs --max-time 2 "http://127.0.0.1:$PORTA/api/estado" >/dev/null && { ok=1; break; }; sleep 1; done; }
espera
if [ -z "$ok" ] && [ -d "$DEST/anterior/src" ]; then
  journalctl -u ifc-merger -n 15 --no-pager || true
  for p in $PARTES; do rm -rf "${DEST:?}/$p"; [ ! -e "$DEST/anterior/$p" ] || mv "$DEST/anterior/$p" "$DEST/$p"; done; systemctl restart ifc-merger; espera
  erro "A versão nova não iniciou (mensagem acima); a anterior foi recolocada$([ -n "$ok" ] && echo " e está funcionando")."
fi
rm -rf "$DEST/anterior"
[ -n "$ok" ] || { journalctl -u ifc-merger -n 15 --no-pager || true; erro "O servidor não iniciou. A mensagem acima diz o motivo (se a porta $PORTA estiver em uso, mude PORTA em $ENV)."; }
echo "     ✅ No escritório: http://$(hostname).local:$PORTA  ou  http://$(hostname -I | awk '{print $1}'):$PORTA"
[ -z "$NOVA" ] || echo "     🔒 Senha da equipe (para usar de fora): $NOVA   — para trocar: sudo ifc-merger senha"

if [ -f "$DEST/tour/index.html" ]; then ifc-merger texturas || echo "⚠️  O Tour virtual funciona com acabamentos simples até copiar as texturas: sudo ifc-merger texturas"; fi

echo "4/4  Acesso de fora do escritório…"
if grep -q '^ENDERECO_PUBLICO=https' "$ENV"; then echo "     ✅ Já configurado: $(sed -n 's/^ENDERECO_PUBLICO=//p' "$ENV")"
elif [ -t 0 ]; then ifc-merger internet || echo "⚠️  O acesso de fora ainda não ficou pronto. Repita quando quiser: sudo ifc-merger internet"
else echo "⚠️  Falta configurar o acesso de fora: sudo ifc-merger internet"; fi
echo; [ -n "$(le IA_PROVEDOR)" ] || echo "Para ligar a IA: sudo ifc-merger ia"
echo "Para guardar os modelos em um SSD: sudo ifc-merger armazenamento    ·    Ver tudo: ifc-merger ajuda"
