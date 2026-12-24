"""Calcula as imagens pedidas no Tour virtual e as envia por e-mail. Fica ligado em um computador do escritório ou da nuvem.
Só precisa do Blender: usa o Python que vem nele.
  blender --background --factory-startup --python trabalhador.py -- config.json          (fica esperando pedidos)
  blender --background --factory-startup --python trabalhador.py -- config.json --teste   (confere conta e e-mail e sai)"""
import html, json, os, shutil, smtplib, ssl, subprocess, sys, time, traceback, urllib.error, urllib.parse, urllib.request
from email.message import EmailMessage
from email.utils import make_msgid

AQUI = os.path.dirname(os.path.abspath(__file__)); args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ARQ = os.path.abspath(next((a for a in args if not a.startswith("--")), os.path.join(AQUI, "config.json")))
CF = json.load(open(ARQ, encoding="utf-8")); PASTA = os.path.abspath(CF.get("pasta") or os.path.join(AQUI, "trabalhos")); os.makedirs(PASTA, exist_ok=True)
def diga(*a): print(time.strftime("%d/%m %H:%M:%S"), *a, flush=True)

class Nuvem:
    def __init__(s): s.url, s.chave, s.token, s.ate = CF["supabase"]["url"].rstrip("/"), CF["supabase"]["chave"], "", 0.0
    def pedir(s, metodo, caminho, corpo=None, entra=True, cru=False):
        if entra and time.time() > s.ate: s.entrar()
        q = urllib.request.Request(s.url + caminho, method=metodo, data=None if corpo is None else json.dumps(corpo).encode(), headers={"apikey": s.chave, "Content-Type": "application/json", **({"Authorization": "Bearer " + s.token} if entra else {})})
        try:
            with urllib.request.urlopen(q, timeout=180) as r: b = r.read()
        except urllib.error.HTTPError as e:
            t = e.read().decode("utf-8", "replace")
            try: j = json.loads(t); t = j.get("message") or j.get("msg") or t
            except ValueError: pass
            raise RuntimeError(f"{e.code}: {t[:300]}") from None
        return b if cru else json.loads(b) if b else None
    def entrar(s):
        r = s.pedir("POST", "/auth/v1/token?grant_type=password", {"email": CF["conta"]["email"], "password": CF["conta"]["senha"]}, entra=False); s.token, s.ate = r["access_token"], time.time() + int(r.get("expires_in", 3600)) - 300
    def rpc(s, nome, **a): return s.pedir("POST", f"/rest/v1/rpc/{nome}", a)
    def baixar(s, nome): return s.pedir("GET", "/storage/v1/object/authenticated/imagens/" + urllib.parse.quote(nome), cru=True)
    def apagar(s, nomes):
        for i in range(0, len(nomes), 100): s.pedir("DELETE", "/storage/v1/object/imagens", {"prefixes": nomes[i:i + 100]})

def correio():
    c = CF["email"]; porta = int(c.get("porta", 587)); seg = ssl.create_default_context()
    if c.get("seguranca", "auto") == "nenhuma": s = smtplib.SMTP(c["servidor"], porta, timeout=60)
    elif porta == 465: s = smtplib.SMTP_SSL(c["servidor"], porta, timeout=60, context=seg)
    else: s = smtplib.SMTP(c["servidor"], porta, timeout=60); s.starttls(context=seg)
    if c.get("usuario"): s.login(c["usuario"], c["senha"])
    return s
def carta(p, fotos):
    c = CF["email"]; m = EmailMessage(); titulo = " ".join(str(p["titulo"]).split()); m["Subject"] = f"Imagens do Tour virtual: {titulo}"; m["From"] = c["remetente"]; m["To"] = p["email"]
    if c.get("responder"): m["Reply-To"] = c["responder"]
    link = f"{CF.get('aplicativo', 'https://projestrutural.github.io/ifc-merger-fragments/')}?v={p['link']}&tour=1" if p.get("link") else ""; n = len(fotos); frase = f"{'A imagem' if n == 1 else f'As {n} imagens'} do seu passeio por “{titulo}” {'ficou pronta' if n == 1 else 'ficaram prontas'}."
    m.set_content(f"Olá!\n\n{frase} {'Ela está' if n == 1 else 'Elas estão'} em anexo.\n" + (f"\nVoltar ao Tour virtual: {link}\n" if link else "") + "\nImagens calculadas a partir do modelo 3D. Móveis, pessoas, luminárias e texturas são ilustrativos.\n")
    ids = [make_msgid() for _ in fotos]; E = html.escape
    m.add_alternative(f"""<div style="font:16px/1.5 system-ui,Segoe UI,Arial,sans-serif;color:#1c232b;max-width:720px;margin:auto"><p>Olá!</p><p>{E(frase)}</p>{''.join(f'<p style="margin:0 0 14px"><img src="cid:{i[1:-1]}" alt="Imagem {k + 1}" style="width:100%;border-radius:10px;display:block"></p>' for k, i in enumerate(ids))}{f'<p><a href="{E(link)}" style="display:inline-block;background:#2f6bff;color:#fff;padding:11px 18px;border-radius:9px;text-decoration:none;font-weight:600">Voltar ao Tour virtual</a></p>' if link else ''}<p style="color:#667;font-size:13px">Imagens calculadas a partir do modelo 3D. Móveis, pessoas, luminárias e texturas são ilustrativos.</p></div>""", subtype="html")
    for k, (f, i) in enumerate(zip(fotos, ids)): m.get_payload()[1].add_related(open(f, "rb").read(), "image", "jpeg", cid=i, filename=f"imagem-{k + 1}.jpg", disposition="inline")
    return m

def blender():
    b = CF.get("blender")
    if b: return [b]
    import bpy
    return [bpy.app.binary_path] if bpy.app.binary_path else [sys.executable]  # o módulo bpy não tem programa próprio
def calcular(p, n):
    d = os.path.join(PASTA, p["id"]); os.makedirs(d, exist_ok=True); fotos = lambda: [f for f in (os.path.join(d, f"imagem-{k + 1}.jpg") for k in range(int(p["vistas"]))) if os.path.exists(f)]
    if os.path.exists(os.path.join(d, "pronto")): return d, fotos()  # da outra vez só o e-mail falhou
    cena = os.path.join(d, "cena.gz"); open(cena, "wb").write(n.baixar(p["arquivo"])); prog = blender(); cmd = [*prog, *([] if prog == [sys.executable] else ["--background", "--factory-startup", "--python-exit-code", "1", "--python"]), os.path.join(AQUI, "render.py"), "--", cena, d, ARQ]
    with open(os.path.join(d, "registro.txt"), "w", encoding="utf-8") as reg: r = subprocess.run(cmd, stdout=reg, stderr=subprocess.STDOUT, timeout=float(CF.get("limite_minutos", 150)) * 60)
    l = fotos()
    if r.returncode or len(l) != int(p["vistas"]): raise RuntimeError("o Blender não terminou: " + " | ".join(open(os.path.join(d, "registro.txt"), encoding="utf-8", errors="replace").read().strip().splitlines()[-3:])[-400:])
    os.remove(cena); open(os.path.join(d, "pronto"), "w").close(); return d, l
def atender(n):
    r = n.rpc("pegar_imagens"); p = r.get("pedido")
    if r.get("apagar"): n.apagar(r["apagar"])
    if not p: return False
    diga(f"Pedido {p['id'][:8]}: {p['vistas']} imagem(ns) de “{p['titulo']}”, tentativa {p['tentativa']}"); t0 = time.time()
    try:
        d, l = calcular(p, n)
        with correio() as s: s.send_message(carta(p, l))
    except Exception as e:
        diga("  Falhou:", e); fim = n.rpc("terminar_imagens", p_id=p["id"], p_ok=False, p_erro=str(e)[:500])
        if fim == "falhou" and CF["email"].get("avisar"):
            try:
                m = EmailMessage(); m["Subject"] = "Um pedido de imagens falhou"; m["From"] = CF["email"]["remetente"]; m["To"] = CF["email"]["avisar"]; m.set_content(f"Pedido {p['id']} de {p['email']} ({p['titulo']}):\n\n{e}")
                with correio() as s: s.send_message(m)
            except Exception as e2: diga("  E o aviso não foi enviado:", e2)
        return True
    n.rpc("terminar_imagens", p_id=p["id"], p_ok=True); n.apagar([p["arquivo"]]); diga(f"  Enviado para {p['email']} em {(time.time() - t0) / 60:.1f} min")
    if not CF.get("guardar"): shutil.rmtree(d, ignore_errors=True)
    return True

def principal():
    n = Nuvem()
    if "--teste" in args:
        n.entrar(); diga("Conta: ok")
        with correio() as s: s.noop()
        diga("E-mail: ok"); return
    diga("Esperando pedidos. Ctrl+C encerra."); vazio = 0
    while True:
        try: fez = atender(n)
        except KeyboardInterrupt: return
        except Exception as e: diga("Sem resposta do servidor:", e); fez = False
        if not fez:
            if "--uma-vez" in args: return
            time.sleep(float(CF.get("intervalo_segundos", 60)))
try: principal()
except KeyboardInterrupt: pass
except Exception: traceback.print_exc(); sys.exit(1)
