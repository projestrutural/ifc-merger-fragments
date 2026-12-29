"""Calcula as imagens pedidas no Tour virtual e no IFC Merger e as envia por e-mail. Fica ligado em um computador do escritório ou da nuvem.
Só precisa do Blender: usa o Python que vem nele.
  blender --background --factory-startup --python trabalhador.py -- config.json --painel  (com a janela para acompanhar: painel.html)
  blender --background --factory-startup --python trabalhador.py -- config.json           (sem janela, para a nuvem)
  blender --background --factory-startup --python trabalhador.py -- config.json --teste   (confere conta e e-mail e sai)"""
import glob, gzip, hashlib, html, io, ipaddress, json, math, os, re, secrets, select, shutil, smtplib, socket, ssl, struct, subprocess, sys, threading, time, traceback, unicodedata, urllib.error, urllib.parse, urllib.request, webbrowser, zlib
from email.message import EmailMessage
from email.utils import make_msgid, parseaddr
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

AQUI = os.path.dirname(os.path.abspath(__file__)); args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ARQ = os.path.abspath(next((a for a in args if not a.startswith("--")), os.path.join(AQUI, "config.json"))); PAINEL = "--painel" in args
CF = {}
def ler_config():
    a = ARQ if os.path.exists(ARQ) else os.path.join(AQUI, "config.exemplo.json"); CF.clear(); CF.update(json.load(open(a, encoding="utf-8-sig")))
    if a != ARQ: CF["conta"] = {"email": "", "senha": ""}; CF["email"] = {"servidor": "", "porta": 587, "usuario": "", "senha": "", "remetente": "", "responder": "", "avisar": ""}
if not os.path.exists(ARQ) and not PAINEL: raise SystemExit(f"Falta o arquivo {ARQ}. Copie config.exemplo.json e preencha, ou use --painel.")
def caminho(t):
    """A pasta das imagens escrita nas configurações; vazia, é a "trabalhos", ao lado do programa."""
    t = os.path.expanduser(os.path.expandvars(str(t or "").strip().strip('"').strip()))
    if t and not os.path.isabs(t): raise ValueError("Escreva o caminho completo da pasta, por exemplo D:\\Imagens do tour")
    return os.path.normpath(t) if t else os.path.join(AQUI, "trabalhos")
ler_config(); SEM_PASTA = ""
REDE = {"fora": False, "desde": 0.0, "motivo": "", "n": 0, "leu": True}  # a pasta das imagens não responde (unidade de rede fora do ar): ver "a reserva"
try: PASTA = caminho(CF.get("pasta"))
except ValueError: SEM_PASTA = str(CF.get("pasta")); PASTA = caminho("")  # caminho inválido: continua na pasta do programa e avisa
try: os.makedirs(PASTA, exist_ok=True)
except OSError as e:
    if PASTA == caminho(""): raise
    REDE.update(fora=True, desde=time.time(), motivo=str(e)[:200], leu=False)  # rede fora do ar já na abertura: trabalha com a reserva até ela voltar
def preenchido(): return bool(CF.get("conta", {}).get("email") and CF["conta"].get("senha") and CF.get("email", {}).get("servidor") and CF["email"].get("remetente"))
def diga(*a): print(time.strftime("%d/%m %H:%M:%S"), *a, flush=True)
def maquina():
    """Um código deste computador, para a pasta das imagens poder ser a mesma em vários."""
    x = socket.gethostname()
    if os.name == "nt":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography", 0, winreg.KEY_READ | winreg.KEY_WOW64_64KEY) as k: x += str(winreg.QueryValueEx(k, "MachineGuid")[0])
        except OSError: pass
    return hashlib.sha256(x.encode()).hexdigest()[:12]
MAQ = os.environ.get("CENTRAL_MAQUINA") or maquina()  # a variável é só para testar dois computadores na mesma máquina
def insistir(f, vezes=8):
    """Em pasta de rede ou de nuvem, e com antivírus, um arquivo pode estar preso por um instante."""
    for k in range(vezes):
        try: return f()
        except FileNotFoundError: raise
        except OSError:
            if k == vezes - 1: raise
            time.sleep(min(1, .05 * 2 ** k))
def escrever(a, dados):
    with open(a, "wb") as f: f.write(dados)
def gravar_em(caminho, dados):
    """Troca o arquivo de uma vez. O provisório tem o código do computador: dois podem gravar na mesma pasta.
    Imagens, e tudo o que fica na pasta compartilhada, vão direto, sem provisório: cada uma tem um só autor, e trocar um arquivo por outro numa unidade do Google Drive montada pelo rclone
    chegou a deixar imagens, e depois as fichas dos pedidos, com 0 bytes. Depois de gravar, confere o tamanho e, se não bateu, grava de novo direto."""
    if caminho.lower().endswith((".jpg", ".png")) or compartilhado(caminho): insistir(lambda: escrever(caminho, dados), 3)
    else:
        t = f"{caminho}.{MAQ}-{threading.get_ident()}.tmp"
        try: insistir(lambda: escrever(t, dados)); insistir(lambda: os.replace(t, caminho))
        except OSError:
            insistir(lambda: escrever(caminho, dados), 3)  # há pastas de rede que não trocam um arquivo por outro
            try: os.remove(t)
            except OSError: pass
    try: ok = os.path.getsize(caminho) == len(dados)
    except OSError: ok = False
    if not ok:
        insistir(lambda: escrever(caminho, dados), 3)
        if os.path.getsize(caminho) != len(dados): raise OSError(f"{caminho} ficou com {os.path.getsize(caminho)} de {len(dados)} bytes")
# ---- a reserva: se a pasta das imagens (unidade de rede, Google Drive) parar de responder, tudo o que iria para ela é gravado em ESPERA, no disco deste computador,
# com os mesmos nomes. A Galeria e o cálculo leem dos dois lugares. Quando a pasta volta, vigiar_pasta() leva os arquivos para lá e apaga a reserva.
def dentro(a, base): return os.path.normcase(os.path.abspath(a)).startswith(os.path.normcase(os.path.join(os.path.abspath(base), "")))
def compartilhado(a): return dentro(a, PASTA)
def espera(): return os.path.join(LOCAL, "espera")
def da_espera(a):
    """O lugar, na reserva, de um arquivo da pasta das imagens."""
    return os.path.join(espera(), os.path.relpath(os.path.abspath(a), os.path.abspath(PASTA))) if compartilhado(a) else a
def onde(a):
    """Onde o arquivo está agora: na reserva, se estiver lá (é o mais novo), ou no lugar dele."""
    t = da_espera(a); return t if t != a and os.path.exists(t) else a
def existe(a): t = onde(a); return t != a or (not (REDE["fora"] and compartilhado(a)) and os.path.exists(a))
def e_minha(dir_, d): return os.path.normcase(dir_) in (os.path.normcase(d), os.path.normcase(da_espera(d)))
def criar(d):
    if not compartilhado(d): os.makedirs(d, exist_ok=True)
    elif not REDE["fora"] and os.path.isdir(PASTA):
        try: os.makedirs(d, exist_ok=True)
        except OSError: pass  # gravar() decide: tenta de novo ou usa a reserva
def com_prazo(f, s):
    """Uma unidade de rede pode travar em vez de dar erro: ninguém espera por ela para sempre."""
    r = {}
    def g():
        try: r["ok"] = f()
        except BaseException as e: r["erro"] = e
    t = threading.Thread(target=g, daemon=True); t.start(); t.join(s)
    if t.is_alive(): raise TimeoutError(f"a pasta não respondeu em {s} segundos")
    if "erro" in r: raise r["erro"]
    return r.get("ok")
def gravar_la(caminho, dados):
    if not os.path.isdir(PASTA): raise OSError(f"{PASTA} não está disponível")
    os.makedirs(os.path.dirname(caminho), exist_ok=True); gravar_em(caminho, dados)
def gravar(caminho, dados):
    if not compartilhado(caminho): return gravar_em(caminho, dados)
    t = da_espera(caminho)
    if not REDE["fora"]:
        try:
            com_prazo(lambda: gravar_la(caminho, dados), 120)
            if os.path.exists(t): os.remove(t)  # o que estava na reserva ficou velho
            return
        except OSError as e: caiu(e)
    os.makedirs(os.path.dirname(t), exist_ok=True); gravar_em(t, dados)
SONDA = {"t": None}
def responde():
    """A pasta lista e, se tinha caído, também grava."""
    if SONDA["t"] and SONDA["t"].is_alive(): return False  # a pergunta anterior ainda está presa
    r = {}
    def f():
        try:
            os.listdir(PASTA)
            if REDE["fora"]:
                a = os.path.join(PASTA, f".teste-{MAQ}")
                with open(a, "wb") as q: q.write(b"ok")
                with open(a, "rb") as q: r["ok"] = q.read() == b"ok"
                os.remove(a)
            else: r["ok"] = True
        except OSError as e: r["erro"] = e
    SONDA["t"] = threading.Thread(target=f, daemon=True); SONDA["t"].start(); SONDA["t"].join(15); REDE["ultimo"] = str(r.get("erro") or "sem resposta")[:200]; return bool(r.get("ok"))
def caiu(e):
    """Um arquivo não pôde ser gravado. Se a pasta toda não responde, trabalha com a reserva até ela voltar; se foi só este arquivo, ele vai para a reserva e é levado em seguida."""
    if REDE["fora"] or responde(): diga("  Um arquivo ficou na reserva deste computador:", e); return
    fora(str(e))
def fora(motivo):
    if REDE["fora"]: return
    REDE.update(fora=True, desde=time.time(), motivo=motivo[:200]); anotar("aviso", f"A pasta das imagens ({PASTA}) não está respondendo: {motivo[:160]}. O trabalho continua, gravando em {espera()}, e vai para lá sozinho quando ela voltar")
def na_reserva():
    """Os arquivos à espera, na ordem de levar: quem lê do outro lado olha primeiro a imagem, depois a ficha e o "pronto"."""
    l = [os.path.join(d, x) for d, _, q in os.walk(espera()) for x in q if not x.endswith(".tmp")]
    return sorted(l, key=lambda a: (3 if os.path.basename(a) == "pronto" else 2 if a.endswith((".json", ".jsonl")) else 1 if os.path.basename(a).startswith("imagem-") else 0, a))
def levar():
    """Leva a reserva para a pasta das imagens. Cada arquivo só sai da reserva depois de conferido do outro lado."""
    n = 0
    for t in na_reserva():
        i = next((x for x in t.replace("\\", "/").split("/") if re.fullmatch(r"[0-9a-f]{32}", x)), None)
        if i and ((AGORA and AGORA["id"] == i and AGORA.get("etapa") == "enviando") or (PARCIAL.get(i) and PARCIAL[i].is_alive())): continue  # o e-mail está lendo estas: vão em seguida
        a = os.path.join(PASTA, os.path.relpath(t, espera()))
        try:
            if t.endswith(".jsonl"):
                with TRANCA:  # o histórico é somado ao que já está lá
                    novas = open(t, encoding="utf-8", errors="replace").read().splitlines()
                    def somar():
                        try: ja = set(open(a, encoding="utf-8", errors="replace").read().splitlines())
                        except FileNotFoundError: ja = set(); os.makedirs(os.path.dirname(a), exist_ok=True)
                        with open(a, "a", encoding="utf-8") as f: f.write("".join(l + "\n" for l in novas if l and l not in ja))
                    com_prazo(somar, 120); os.remove(t)
            else:
                m = os.stat(t).st_mtime_ns
                with open(t, "rb") as f: dados = f.read()
                def leva():
                    try: velho = os.stat(a)
                    except FileNotFoundError: velho = None
                    if velho and velho.st_size and velho.st_mtime_ns > m + 2_000_000_000 and (not a.endswith(".jpg") or jpeg_ok(a)): return  # já foi gravado de novo lá
                    gravar_la(a, dados)
                    if a.endswith(".jpg") and not jpeg_ok(a): raise OSError(f"{a} não chegou inteira")
                com_prazo(leva, 300)
                if os.stat(t).st_mtime_ns == m: os.remove(t)
            n += 1
        except FileNotFoundError: continue  # saiu da reserva enquanto isso
        except OSError as e:
            if not responde(): fora(str(e))
            else: diga("  Não consegui levar da reserva, tento de novo:", e)
            break
    for d, _, _ in sorted(os.walk(espera()), key=lambda x: -len(x[0])):
        try: os.rmdir(d)
        except OSError: pass
    return n
def olhar_pasta(falhas=0):
    """Uma volta da vigia: devolve quantas vezes seguidas a pasta não respondeu."""
    if not responde():
        falhas += 1
        if falhas >= 2: fora(REDE.get("ultimo") or "sem resposta")
    else:
        falhas = 0
        if REDE["fora"]: REDE["fora"] = False; anotar("aviso", f"A pasta das imagens voltou, depois de {tempo(time.time() - REDE['desde'])}")
        if not REDE["leu"]:
            with TRANCA: REDE["leu"] = True; HISTORICO.clear(); ler_historico()
        if na_reserva():
            n = levar()
            if n: anotar("aviso", f"{n} arquivo(s) levado(s) da reserva deste computador para a pasta das imagens"); FICHAS.clear()
    REDE["n"] = len(na_reserva()); return falhas
def vigiar_pasta():
    k = 0
    while True:
        try: k = olhar_pasta(k)
        except Exception as e: diga("  A vigia da pasta das imagens tropeçou:", e)
        time.sleep(10)
def jpeg_inteiro(b): return b[:2] == b"\xff\xd8" and b.rstrip(b"\0")[-2:] == b"\xff\xd9"
def ler_imagem(a):
    """A imagem pronta, inteira: a da pasta compartilhada ou, se ela veio vazia ou cortada, a cópia que ficou no trabalho deste computador."""
    try: b = open(a, "rb").read()
    except OSError: b = b""
    if jpeg_inteiro(b): return b
    m = re.search(r"([0-9a-f]{32})[\\/]([\w.-]+)$", a)
    if m:
        try:
            c = open(os.path.join(local(m[1], False), m[2]), "rb").read()
            if jpeg_inteiro(c): return c
        except OSError: pass
    return b
def tamanho_jpeg(a):
    """Largura e altura, do cabeçalho do JPEG."""
    try:
        with open(a, "rb") as f:
            if f.read(2) != b"\xff\xd8": return None
            while True:
                m = f.read(2)
                if len(m) < 2 or m[0] != 0xFF: return None
                if m[1] == 0xFF: f.seek(-1, 1); continue
                n = int.from_bytes(f.read(2), "big")
                if 0xC0 <= m[1] <= 0xCF and m[1] not in (0xC4, 0xC8, 0xCC): b = f.read(5); return int.from_bytes(b[3:5], "big"), int.from_bytes(b[1:3], "big")
                f.seek(n - 2, 1)
    except OSError: return None
def na_resolucao(a, largura):
    """A resolução é a largura de uma imagem 16:9: o lado menor é largura × 9/16. SUPERWIDE é sempre 5120 × 1440."""
    t = tamanho_jpeg(a)
    if not t: return False
    return t == (5120, 1440) if int(largura) == 5120 else t != (5120, 1440) and abs(min(t) - int(largura) * 9 / 16) <= 3
def jpeg_ok(a):
    """Sem ler a imagem toda: começo e fim de um JPEG."""
    try:
        with open(a, "rb") as f:
            h = f.read(2); f.seek(0, 2); t = f.tell(); f.seek(max(0, t - 4096)); fim = f.read()
        return h == b"\xff\xd8" and fim.rstrip(b"\0")[-2:] == b"\xff\xd9"
    except OSError: return False
def faltantes():
    """Os pedidos prontos deste computador com alguma imagem que sumiu, ficou vazia ou cortada na pasta compartilhada (e sem cópia inteira aqui)."""
    if REDE["fora"]: return []  # sem ver a pasta, não falta nada
    r = []; base = os.path.join(PASTA, SUB)
    try: ids = [x for x in os.listdir(base) if re.fullmatch(r"[0-9a-f]{32}", x)]
    except OSError: return r
    for i in ids:
        d = os.path.join(base, i)
        if not os.path.exists(os.path.join(d, "pronto")): continue
        f = ficha(i); v = int(f.get("vistas") or 0)
        if not v or f.get("sem_cena") or int(f.get("refazer_falhas") or 0) >= 2: continue
        falta = [k for k in range(1, v + 1) if not any(jpeg_ok(os.path.join(x, f"imagem-{k}.jpg")) for x in [*pastas(i), local(i, False)])]
        if falta: r.append((i, falta))
    return r
REFAZ = {"proximo": 0.0, "agora": False}
GALERIA = {"falhou": ""}
def galeria_nuvem():
    """A dashboard (site/dashboard/) mostra as imagens que cada Central guarda no Supabase (bucket "galeria", base_20):
    a miniatura, a imagem e a foto de antes de cada imagem que este computador calculou. Some de lá junto com a pasta compartilhada.
    Desliga em Configurações › "Mostrar as imagens na dashboard" (galeria_celular)."""
    while True:
        try:
            if not preenchido(): pass
            elif REDE["fora"]: pass  # sem ver a pasta, não dá para saber o que saiu dela: a galeria continua quando ela voltar
            elif CF.get("galeria_celular", True) is not False: subir_galeria(nuvem())
            else: tirar_galeria(nuvem())
        except Exception as e:
            t = str(e)
            if t != GALERIA["falhou"]: GALERIA["falhou"] = t; diga("  Galeria da dashboard:", t if getattr(e, "codigo", 0) != 404 else "falta a base_20 no Supabase")
        time.sleep(60)
def tirar_galeria(n):
    """Desligada nas Configurações: apaga da nuvem o que este computador já tinha enviado."""
    reg = os.path.join(LOCAL, "galeria-celular.json")
    try: feito = json.load(open(reg, encoding="utf-8"))
    except (OSError, ValueError): return
    for i in list(feito):
        nomes = [x for x in feito[i] if x not in ("@", "fim")]
        if nomes and not feito[i].get("fim"): n.apagar_de("galeria", [f"{i}/{x}" for x in nomes])
        del feito[i]; gravar(reg, json.dumps(feito).encode())
    GALERIA["falhou"] = ""
def subir_galeria(n):
    """Cada pedido fica na galeria da dashboard por galeria_dias (Configurações), contados do primeiro envio, à parte de guardar_dias (a pasta neste computador):
    pode ficar na nuvem depois de sair da pasta, ou sair antes. Registro: {pedido: {"@": quando entrou, nome: "tamanho:data"}}; "fim" marca o que já saiu."""
    reg = os.path.join(LOCAL, "galeria-celular.json")
    try: feito = json.load(open(reg, encoding="utf-8"))
    except (OSError, ValueError): feito = {}
    agora = time.time(); dias = float(CF.get("galeria_dias", 30) or 30); limite = agora - max(1, dias) * 86400; mudou = False; vez = 0
    base = os.path.join(PASTA, SUB)
    try: ids = [x for x in os.listdir(base) if re.fullmatch(r"[0-9a-f]{32}", x)]
    except OSError: ids = []
    for i in ids:
        r = feito.get(i, {})
        if r.get("fim"): continue
        d = os.path.join(base, i)
        try:
            if not r and os.path.getmtime(d) < limite: continue  # pedido mais velho que o prazo da galeria: não sobe
            nomes = sorted(x for x in os.listdir(d) if re.fullmatch(r"(imagem|mini|previa)-\d{1,2}\.jpg", x))
        except OSError: continue
        for x in nomes:
            a = os.path.join(d, x)
            try: st = os.stat(a)
            except OSError: continue
            marca = f"{st.st_size}:{int(st.st_mtime)}"
            if r.get(x) == marca or not jpeg_ok(a): continue
            with open(a, "rb") as f: n.subir("galeria", f"{i}/{x}", f.read())
            r = feito.setdefault(i, {}); r.setdefault("@", agora); r[x] = marca; mudou = True; vez += 1
            if vez >= 60: break  # aos poucos: a próxima volta continua
        if vez >= 60: break
    # passou do prazo da galeria: sai da nuvem (a pasta deste computador segue o seu próprio prazo)
    for i, r in list(feito.items()):
        if r.get("fim"):
            if i not in ids: del feito[i]; mudou = True  # já saiu da pasta também: esquece
            continue
        if r.get("@", agora) < limite:
            nomes = [x for x in r if x != "@"]
            if nomes: n.apagar_de("galeria", [f"{i}/{x}" for x in nomes])
            feito[i] = {"@": r["@"], "fim": 1}; mudou = True
    if mudou: gravar(reg, json.dumps(feito).encode())
    GALERIA["falhou"] = ""
def refazer(n):
    """Imagem que não pode ser encontrada volta para a fila deste computador, que a calculou: quando não há pedido, ele a calcula de novo, com a cena que guardou.
    Sem novo e-mail (as imagens já foram enviadas); "Reenviar" no painel manda de novo, se for preciso."""
    global AGORA
    if not REFAZ["agora"] and time.time() < REFAZ["proximo"]: return False
    REFAZ["proximo"] = time.time() + 600; REFAZ["agora"] = False
    for i, falta in faltantes():
        f = ficha(i); cena = os.path.join(local(i, False), "cena.gz"); titulo = f.get("titulo") or "pedido"
        if not os.path.exists(cena):
            ficha(i, sem_cena=True); anotar("falha", f"{len(falta)} imagem(ns) de “{titulo}” sumiram ou ficaram vazias na pasta compartilhada e não dá para calcular de novo: a cena deste pedido já foi apagada", f); continue
        p = {k: v for k, v in f.items() if not k.startswith("_") and k not in ("tempos", "estado", "erro")}; p["id"] = i
        anotar("aviso", f"{len(falta)} imagem(ns) de “{titulo}” não foram encontradas na pasta compartilhada: voltaram para a fila deste computador ({', '.join(map(str, falta))})", p)
        AGORA = {**p, "etapa": "montando", "imagem": falta[0], "parte": 0.0, "tempos": {}, "desde": time.time(), "parar": False, "ajuda": True}; acordado(True)
        try:
            renderizar(p, cena, pasta(i), int(f.get("feita") or largura_de(p)), falta, perguntar=lambda k: "sim", ambiente={"IMAGENS_ORDEM": "asc"})
            ainda = [k for k in falta if not jpeg_ok(onde(os.path.join(pasta(i), f"imagem-{k}.jpg")))]
            if ainda: raise RuntimeError(f"o Blender não entregou a(s) imagem(ns) {', '.join(map(str, ainda))}")
            anotar("aviso", f"Calculadas de novo: {len(falta)} imagem(ns) de “{titulo}”", p)
        except Cancelado: anotar("aviso", "Cálculo das imagens que faltavam interrompido", p)
        except Exception as e: ficha(i, refazer_falhas=int(f.get("refazer_falhas") or 0) + 1); anotar("falha", f"Não deu para calcular de novo as imagens que faltavam: {e}", p)
        finally: AGORA = None; acordado(False)
        return True
    return False
def reparar():
    """As imagens deste computador que ficaram vazias ou cortadas na pasta compartilhada voltam da cópia do trabalho local, enquanto ela existir."""
    if REDE["fora"]: return 0
    n = 0; base = os.path.join(PASTA, SUB)
    try: ids = [x for x in os.listdir(base) if re.fullmatch(r"[0-9a-f]{32}", x)]
    except OSError: return 0
    for i in ids:
        d = os.path.join(base, i)
        try: nomes = [x for x in os.listdir(d) if re.fullmatch(r"(imagem|mini|limpa)-\d{1,2}\.jpg", x)]
        except OSError: continue
        for x in nomes:
            a = os.path.join(d, x)
            try: b = open(a, "rb").read()
            except OSError: b = b""
            if jpeg_inteiro(b): continue
            try: c = open(os.path.join(local(i, False), x), "rb").read()
            except OSError: continue
            if jpeg_inteiro(c):
                try: gravar(a, c); n += 1
                except OSError as e: diga("  Não consegui refazer", a, e)
    if n: anotar("aviso", f"{n} imagem(ns) que estavam vazias ou cortadas na pasta compartilhada foram refeitas a partir da cópia deste computador")
    return n
def ler_json(a, vezes=4):
    def ler():
        with open(a, encoding="utf-8") as f: return json.load(f)
    for k in range(vezes):
        try: return insistir(ler, 4)
        except ValueError:  # pego no meio de uma gravação do outro computador
            if k == vezes - 1: raise
            time.sleep(.1)

class Nuvem:
    def __init__(s): s.url, s.chave, s.token, s.ate, s.tranca = CF["supabase"]["url"].rstrip("/"), CF["supabase"]["chave"], "", 0.0, threading.Lock(); s.recusas = {}
    def pedir(s, metodo, caminho, corpo=None, entra=True, cru=False):
        if entra:
            with s.tranca:
                if time.time() > s.ate: s.entrar()
        q = urllib.request.Request(s.url + caminho, method=metodo, data=None if corpo is None else json.dumps(corpo).encode(), headers={"apikey": s.chave, "Content-Type": "application/json", **({} if cru else {"Accept-Encoding": "gzip"}), **({"Authorization": "Bearer " + s.token} if entra else {})})
        abrir = lambda r: gzip.decompress(r.read()) if (r.headers.get("Content-Encoding") or "").lower() == "gzip" and not cru else r.read()  # as listas vêm comprimidas: conta na franquia de dados
        try:
            with urllib.request.urlopen(q, timeout=180) as r: b = abrir(r)
        except urllib.error.HTTPError as e:
            t = abrir(e).decode("utf-8", "replace"); j = None
            try: j = json.loads(t); t = j.get("message") or j.get("msg") or t
            except ValueError: pass
            if not str((j if isinstance(j, dict) else {}).get("code", "")).startswith("PT"): s.recusou("envio" if metodo == "POST" and "/storage/" in caminho else "download" if "/storage/" in caminho else "conta" if "/auth/" in caminho else "dados", e.code, t)
            x = RuntimeError(f"{e.code}: {t[:300]}"); x.codigo = e.code; raise x from None
        if s.recusas and entra and "registrar_recusas" not in caminho: s.avisar_recusas()
        return b if cru else json.loads(b) if b else None
    def entrar(s):
        r = s.pedir("POST", "/auth/v1/token?grant_type=password", {"email": CF["conta"]["email"], "password": CF["conta"]["senha"]}, entra=False); s.token, s.ate = r["access_token"], time.time() + int(r.get("expires_in", 3600)) - 300
    def rpc(s, nome, **a): return s.pedir("POST", f"/rest/v1/rpc/{nome}", a)
    def baixar(s, nome): return s.pedir("GET", "/storage/v1/object/authenticated/imagens/" + urllib.parse.quote(nome), cru=True)
    def baixar_de(s, balde, nome): return s.pedir("GET", f"/storage/v1/object/authenticated/{balde}/" + urllib.parse.quote(nome), cru=True)
    def subir(s, balde, nome, dados, tipo="image/jpeg"):
        """Guarda um arquivo no armazenamento do Supabase (troca o que houver)."""
        with s.tranca:
            if time.time() > s.ate: s.entrar()
        q = urllib.request.Request(s.url + f"/storage/v1/object/{balde}/" + urllib.parse.quote(nome), method="POST", data=dados, headers={"apikey": s.chave, "Authorization": "Bearer " + s.token, "Content-Type": tipo, "x-upsert": "true", "Cache-Control": "max-age=86400"})
        try:
            with urllib.request.urlopen(q, timeout=180) as r: r.read()
        except urllib.error.HTTPError as e:
            t = e.read().decode("utf-8", "replace")[:300]; s.recusou("envio", e.code, t); x = RuntimeError(f"{e.code}: {t}"); x.codigo = e.code; raise x from None
    def recusou(s, onde, codigo, texto):
        """Guarda o que foi recusado por passar de um limite do plano gratuito, para a Dashboard avisar (base_36)."""
        m = "tamanho" if codigo == 413 or re.search(r"maximum allowed size|payload too large", texto, re.I) else "cota" if codigo == 402 or re.search(r"quota|read-only transaction|project (is )?(paused|restricted)", texto, re.I) else "taxa" if codigo == 429 or re.search(r"too many|rate.?limit", texto, re.I) else None
        if m:
            n, _ = s.recusas.get((onde, m), (0, 0)); s.recusas[(onde, m)] = (n + 1, time.time())
    def avisar_recusas(s):
        """Vai no primeiro pedido que der certo depois. Sem a base_36, desiste em silêncio."""
        l, s.recusas = s.recusas, {}
        try: s.rpc("registrar_recusas", p_itens=[{"origem": "central", "onde": o, "motivo": m, "n": min(n, 100), "ha": int(time.time() - t)} for (o, m), (n, t) in l.items()])
        except Exception: pass
    def apagar_de(s, balde, nomes):
        for i in range(0, len(nomes), 100): s.pedir("DELETE", f"/storage/v1/object/{balde}", {"prefixes": nomes[i:i + 100]})
    def apagar(s, nomes):
        for i in range(0, len(nomes), 100): s.pedir("DELETE", "/storage/v1/object/imagens", {"prefixes": nomes[i:i + 100]})

def correio():
    c = CF["email"]; porta = int(c.get("porta", 587)); seg = ssl.create_default_context()
    if c.get("seguranca", "auto") == "nenhuma": s = smtplib.SMTP(c["servidor"], porta, timeout=60)
    elif porta == 465: s = smtplib.SMTP_SSL(c["servidor"], porta, timeout=60, context=seg)
    else: s = smtplib.SMTP(c["servidor"], porta, timeout=60); s.starttls(context=seg)
    if c.get("usuario"): s.login(c["usuario"], c["senha"])
    s.sock.settimeout(900)  # o prazo vale para a mensagem inteira: com 60 s, imagens em 4K numa internet lenta caíam com "Server not connected"
    return s
def partes(fotos, limite=17_000_000):
    """Um e-mail comum leva 25 MB com a codificação: muitas imagens grandes vão em mais de um."""
    l, soma = [[]], 0
    for f in fotos:
        t = os.path.getsize(f)
        if l[-1] and soma + t > limite: l.append([]); soma = 0
        l[-1].append(f); soma += t
    return l
def enviar(p, fotos, modo=None):
    """modo: ("primeiras", total do pedido) no e-mail das primeiras imagens; ("resto", quantas já foram) no das que faltavam."""
    l = partes(fotos); k = 0
    for vez in range(4):  # a conexão caiu no meio: tenta de novo, sem repetir o que já foi e, se nada foi ainda, em mensagens menores
        try:
            with correio() as s:
                while k < len(l): s.send_message(carta(p, l[k], len(fotos), f" ({k + 1} de {len(l)})" if len(l) > 1 else "", modo)); k += 1
            return
        except (smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError, TimeoutError, ConnectionError, ssl.SSLError, socket.gaierror) as e:
            if k >= len(l): return  # só a despedida falhou
            motivo = " · ".join(dict.fromkeys(str(x) for x in (e, e.__context__) if x and str(x)))
            if vez == 3: raise RuntimeError(f"as imagens estão prontas, mas o e-mail não saiu: {motivo}") from e
            diga(f"  O e-mail caiu no meio do envio ({motivo}); tentando de novo")
            if k == 0: l = partes(fotos, 17_000_000 // 2 ** (vez + 1))
            time.sleep(ESPERA_EMAIL * (vez + 1))
ESPERA_EMAIL = 20
PARCIAL = {}  # pedido -> envio das primeiras imagens, em andamento
def parcial(p):
    """Com as primeiras imagens prontas ("enviar_primeiras" nas Configurações; 0 desliga), quem pediu já as recebe; as outras vão num segundo e-mail."""
    n = int(CF.get("enviar_primeiras", 3) or 0); total = int(p["vistas"]); d = pasta(p["id"])
    if n <= 0 or total <= n or p["id"] in PARCIAL: return
    f = ficha(p["id"])
    if f.get("parcial") or f.get("dono_recebeu"): return
    l = [a for a in fotos(p["id"]) if e_minha(os.path.dirname(a), d)]
    if len(l) < n or len(l) >= total: return  # todas prontas: vão juntas no e-mail do fim
    def mandar():
        try:
            assinar(p, l, "Imagem renderizada no Blender a partir do modelo 3D"); enviar(p, l, modo=("primeiras", total))
            ficha(p["id"], parcial=[int(re.search(r"(\d+)\.jpg$", a)[1]) for a in l]); anotar("aviso", f"As primeiras {len(l)} imagens foram enviadas para {p['email']}; as outras {total - len(l)} vão quando ficarem prontas", p)
        except Exception as e: anotar("aviso", f"As primeiras imagens não foram enviadas ({e}); vão todas juntas no fim", p)
    PARCIAL[p["id"]] = th = threading.Thread(target=mandar, daemon=True); th.start()
OPCOES = ("como sempre", "vizinhança esmaecida", "vizinhança esmaecida e edifício mais claro")
def avalia_vizinhanca(p):
    """Vistas aéreas em três versões, em avaliação: só nos pedidos da própria empresa. "opcoes_vizinhanca": false no config.json desliga. Quem ajuda outro computador pode não saber o e-mail: calcula, e o dono decide se envia."""
    if CF.get("opcoes_vizinhanca") is False: return False
    e = str(p.get("email") or "").strip().lower(); return not e or e.endswith("@projestrutural.com.br") or e in {str(CF["conta"].get("email") or "").lower(), str(CF["email"].get("avisar") or "").lower(), str(CF["email"].get("capturas") or "").lower()}
def enviar_opcoes(p):
    """Um e-mail a mais para cada vista aérea, com as três versões lado a lado. Uma falha aqui não refaz o pedido."""
    if not avalia_vizinhanca(p) or ficha(p["id"]).get("opcoes"): return
    try:
        pastas_ = [local(p["id"], False), *reversed(pastas(p["id"]))]; feitas = []
        for a in fotos(p["id"]):
            k = int(re.search(r"-(\d+)\.jpg$", a)[1]); l = [next((x for d in pastas_ for x in [os.path.join(d, f"esmaecida-{k}-{j}.jpg")] if jpeg_ok(x)), None) for j in (1, 2)]
            if None in l: continue
            c = CF["email"]; m = EmailMessage(); titulo = " ".join(str(p["titulo"]).split()); m["Subject"] = f"Três opções de vizinhança: {titulo}, {nome(p, k)}"; m["From"] = c["remetente"]; m["To"] = p["email"]
            if c.get("responder"): m["Reply-To"] = c["responder"]
            m.set_content(f"A vista aérea {nome(p, k)} de “{titulo}” em três versões, para comparar:\n\n" + "\n".join(f"{j}. {t}" for j, t in enumerate(OPCOES, 1)) + "\n"); l = [a, *l]; ids = [make_msgid() for _ in l]
            m.add_alternative(f'''<div style="font:16px/1.5 system-ui,Segoe UI,Arial,sans-serif;color:#1c232b;max-width:720px;margin:auto"><p>A vista aérea de “{html.escape(titulo)}” em três versões, para comparar:</p>{"".join(f'<p style="margin:18px 0 6px;font-weight:600">{j}. {t[0].upper() + t[1:]}</p><img src="cid:{i[1:-1]}" alt="Opção {j}" style="width:100%;border-radius:10px;display:block">' for j, (t, i) in enumerate(zip(OPCOES, ids), 1))}</div>''', subtype="html")
            for j, (f, i) in enumerate(zip(l, ids), 1): m.get_payload()[1].add_related(ler_imagem(f), "image", "jpeg", cid=i, filename=f"{nome(p, k)}-opcao-{j}.jpg", disposition="inline")
            with correio() as s: s.send_message(m)
            feitas.append(k)
        if feitas: ficha(p["id"], opcoes=feitas); anotar("aviso", f"Três opções de vizinhança enviadas de {len(feitas)} vista(s) aérea(s)", p)
    except Exception as e: anotar("aviso", f"As opções de vizinhança não foram enviadas: {e}", p)
FILMES = {"sol": ("Sobrevoo com o sol", "O edifício em um leve sobrevoo, do amanhecer ao fim da tarde."), "destaque": ("Destaque do edifício", "Um leve sobrevoo em que a vizinhança se apaga e o edifício fica em destaque.")}
def filmes_de(cena):
    """O que foi marcado em "Vídeos", na hora do envio (flyover.tsx): vem depois da cena, em um segundo bloco gzip que as Centrais antigas ignoram."""
    try:
        with open(cena, "rb") as f: f.seek(max(0, os.path.getsize(cena) - 4096)); b = f.read()
        k = b.rfind(b"\x1f\x8b\x08"); x = zlib.decompress(b[k:], 31) if k >= 0 else b""
        if not x.startswith(b"IFCVIDEO"): return None
        j = json.loads(x[8:]); t = [y for y in j.get("tipos") or [] if y in FILMES]; return {"vista": int(j["vista"]), "tipos": t, "largura": max(640, min(2560, int(j.get("largura") or 1280)))} if t else None
    except (OSError, ValueError, KeyError, TypeError, zlib.error): return None
def filmar(p, n):
    """Os vídeos pedidos, depois de as imagens já terem ido por e-mail. Se um deles falhar, o pedido termina assim mesmo."""
    global PROCESSO
    cena = baixar_cena(p, n); q = filmes_de(cena)
    if not q or not 1 <= q["vista"] <= int(p["vistas"]): return
    saida = local(p["id"]); largura = max(854, min(q["largura"], largura_de(p)))
    for i, tipo in enumerate(q["tipos"]):
        if tipo in (ficha(p["id"]).get("filmes") or []): continue
        nome_, texto = FILMES[tipo]; t0 = time.time(); anotar("aviso", f"Vídeo “{nome_}”: começou, a partir da imagem {q['vista']}", p); AGORA.update(etapa="filmando", filme=[nome_, 0, 0], imagem=q["vista"], parte=0.0)
        try:
            cmd = rodar("render.py", cena, saida, ARQ, str(largura), str(q["vista"])); amb = {**os.environ, "PYTHONIOENCODING": "utf-8", "IMAGENS_FILME": json.dumps({"vista": q["vista"], "tipo": tipo, "largura": largura}), **({"IMAGENS_SEM_MARCA": "1"} if sem_marca(p) else {})}
            PROCESSO = x = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace", env=amb, **({"creationflags": 0x00004000} if os.name == "nt" else {})); ult = []; motivo = ""
            relogio = threading.Timer(1800, x.kill); relogio.daemon = True; relogio.start()
            try:
                for l in x.stdout:
                    l = l.rstrip()
                    if l.startswith("IMAGENS quadro "):  # o prazo é de cada quadro
                        relogio.cancel(); relogio = threading.Timer(1800, x.kill); relogio.daemon = True; relogio.start(); w = l.split(); a_, b_ = int(w[2]), int(w[3]); AGORA.setdefault("vez_filme", time.time()); AGORA["filme"] = [nome_, a_, b_]; AGORA["parte"] = round(a_ / max(1, b_), 3)
                        if ATUALIZAR["pedida"] or AGORA["parar"]: x.kill()
                    elif l.startswith("IMAGENS filme não"): motivo = l[8:]
                    if l: ult = [*ult[-2:], l]
                x.wait()
            finally:
                relogio.cancel(); PROCESSO = None
                if x.poll() is None: x.kill()
            if AGORA["parar"]: raise Cancelado()
            if ATUALIZAR["pedida"] or ATUALIZAR.get("ja"): raise ParaAtualizar()  # os quadros prontos ficam para depois
            a = os.path.join(saida, f"filme-{tipo}-{q['vista']}.mp4")
            if not os.path.exists(a): raise RuntimeError(motivo or "o Blender não terminou: " + " | ".join(ult)[-300:])
            AGORA["etapa"] = "enviando"; b = open(a, "rb").read()
            try: gravar(os.path.join(pasta(p["id"]), os.path.basename(a)), b)
            except OSError: pass
            c = CF["email"]; m = EmailMessage(); titulo = " ".join(str(p["titulo"]).split()); m["Subject"] = f"Vídeo: {nome_}, {titulo}"; m["From"] = c["remetente"]; m["To"] = p["email"]
            if c.get("responder"): m["Reply-To"] = c["responder"]
            m.set_content(f"Olá!\n\nO vídeo “{nome_}” de “{titulo}” está em anexo. {texto}\n\nCalculado a partir do modelo 3D. Vizinhança, árvores e texturas são ilustrativas.\n"); m.add_attachment(b, "video", "mp4", filename=f"{nome(p, q['vista'])}-{tipo}.mp4")
            with correio() as s: s.send_message(m)
            ficha(p["id"], filmes=[*(ficha(p["id"]).get("filmes") or []), tipo]); anotar("email", f"Vídeo “{nome_}” enviado para {p['email']}, {tempo(time.time() - t0)} depois de começar", p);
        except (Cancelado, ParaAtualizar): raise
        except Exception as e:
            anotar("aviso", f"O vídeo “{nome_}” não foi feito: {e}", p)
            try:
                c = CF["email"]; m = EmailMessage(); m["Subject"] = f"O vídeo “{nome_}” não pôde ser feito"; m["From"] = c["remetente"]; m["To"] = p["email"]; m.set_content("As suas imagens já foram enviadas, mas este vídeo não ficou pronto." + (" " + motivo.split(":", 1)[-1].strip().capitalize() + "." if motivo else "") + "\n\nEscolha uma vista do alto, sem corte nem raio X, e peça de novo.\n")
                with correio() as s: s.send_message(m)
            except Exception as e2: diga("  E o aviso não foi enviado:", e2)
        AGORA.pop("filme", None); AGORA.pop("vez_filme", None)
def enviar_plateia(p, fotos):
    """Visita guiada: quem assistiu com a conta recebe as mesmas imagens, uma mensagem para cada um, sem ver o endereço dos outros. Uma falha aqui não refaz o pedido."""
    feitos = ficha(p["id"]).get("plateia") or []; faltam = [e for e in p.get("tambem") or [] if e not in feitos and re.fullmatch(r"[^@\s<>\"]+@[^@\s<>\"]+", str(e))]
    for vez in range(3):
        for e in list(faltam):
            try: enviar({**p, "email": e, "plateia": True}, fotos); faltam.remove(e); feitos.append(e); ficha(p["id"], plateia=feitos)
            except Exception as x: diga(f"  Participante {e}: {x}")
        if not faltam: break
        time.sleep(20 * (vez + 1))
    if feitos or faltam: anotar("aviso", f"Imagens enviadas também para {len(feitos)} participante(s) da apresentação" + (f"; {len(faltam)} não receberam: {', '.join(faltam)}" if faltam else ""), p)
def capturas(p, fotos):
    """As imagens como foram capturadas, para a caixa do serviço (é o que a pessoa lê antes de enviar)."""
    c = CF["email"]; para = str(c.get("capturas") or "").strip()  # vazio: não envia
    if not para or not fotos: return
    l = partes(fotos)
    with correio() as s:
        for k, q in enumerate(l):
            m = EmailMessage(); m["Subject"] = " ".join(f"Prints da tela (antes do cálculo) de {p['email']}: {p['titulo']}, {nome(p, 1)}".split()) + (f" ({k + 1} de {len(l)})" if len(l) > 1 else ""); m["From"] = c["remetente"]; m["To"] = para; m["Reply-To"] = p["email"]
            m.set_content(f"Pedido {p['id']}\nDe: {p['email']}\nProjeto: {p['titulo']}\nImagens: {p['vistas']}, como foram capturadas. As renderizadas vão para quem pediu.\n")
            for f in q: m.add_attachment(open(f, "rb").read(), "image", "jpeg", filename=nome(p, int(re.search(r"(\d+)\.jpg$", f)[1])) + "-captura.jpg")
            s.send_message(m)
def nome(p, n):
    """Nome do arquivo: a numeração segue de um pedido para o outro da mesma pessoa. Sem o número (banco antigo), o do pedido evita repetição."""
    return f"imagem-{int(p['primeira']) + n - 1:04d}" if p.get("primeira") else f"imagem-{p['id'][:6]}-{n}"
def carta(p, fotos, total, parte="", modo=None):
    c = CF["email"]; m = EmailMessage(); titulo = " ".join(str(p["titulo"]).split()); m["Subject"] = f"Imagens fotorrealistas: {titulo}, {nome(p, 1)}" + (f" a {nome(p, total).split('-')[-1]}" if total > 1 else "") + parte; m["From"] = c["remetente"]; m["To"] = p["email"]
    if modo and modo[0] == "primeiras": m.replace_header("Subject", f"Imagens fotorrealistas: {titulo}, as primeiras {total} de {modo[1]}{parte}")
    if modo and modo[0] == "resto": m.replace_header("Subject", f"Imagens fotorrealistas: {titulo}, {'a última' if total == 1 else f'as {total} restantes'}{parte}")
    if c.get("responder"): m["Reply-To"] = c["responder"]
    link = f"{CF.get('aplicativo', 'https://projestrutural.github.io/ifc-merger-fragments/')}?v={p['link']}&tour=1" if p.get("link") else ""; n = total; frase = f"{'A imagem' if n == 1 else f'As {n} imagens'} de “{titulo}” {'ficou pronta' if n == 1 else 'ficaram prontas'}."
    if modo and modo[0] == "primeiras": frase = f"As primeiras {n} de {modo[1]} imagens de “{titulo}” ficaram prontas e estão em anexo. As outras {modo[1] - n} irão em outro e-mail assim que ficarem prontas."
    if modo and modo[0] == "resto": frase = f"{'A última imagem' if n == 1 else f'As {n} imagens restantes'} de “{titulo}” {'ficou pronta e está' if n == 1 else 'ficaram prontas e estão'} em anexo. As primeiras {modo[1]} foram enviadas antes."
    quais = f"Este é o e-mail{parte.replace('(', '').replace(')', '')}, com {len(fotos)} delas." if parte else "Ela está em anexo." if n == 1 else "Elas estão em anexo."; num = [int(re.search(r'(\d+)\.jpg$', f)[1]) for f in fotos]
    if modo and not parte: quais = ""  # a frase já diz que estão em anexo
    porque = "Você recebeu estas imagens porque participou da apresentação com a sua conta." if p.get("plateia") else ""
    m.set_content(f"Olá!\n\n{frase} {quais}\n" + (f"\n{porque}\n" if porque else "") + (f"\nVoltar ao Tour virtual: {link}\n" if link else "") + "\nImagens calculadas a partir do modelo 3D. Móveis, pessoas, luminárias e texturas são ilustrativos.\n")
    ids = [make_msgid() for _ in fotos]; E = html.escape
    m.add_alternative(f"""<div style="font:16px/1.5 system-ui,Segoe UI,Arial,sans-serif;color:#1c232b;max-width:720px;margin:auto"><p>Olá!</p><p>{E(frase)}{' ' + E(quais) if parte else ''}</p>{f'<p>{E(porque)}</p>' if porque else ''}{''.join(f'<p style="margin:0 0 14px"><img src="cid:{i[1:-1]}" alt="{nome(p, num[k])}" style="width:100%;border-radius:10px;display:block"></p>' for k, i in enumerate(ids))}{f'<p><a href="{E(link)}" style="display:inline-block;background:#2f6bff;color:#fff;padding:11px 18px;border-radius:9px;text-decoration:none;font-weight:600">Voltar ao Tour virtual</a></p>' if link else ''}<p style="color:#667;font-size:13px">Imagens calculadas a partir do modelo 3D. Móveis, pessoas, luminárias e texturas são ilustrativos.</p></div>""", subtype="html")
    for k, (f, i) in enumerate(zip(fotos, ids)): m.get_payload()[1].add_related(ler_imagem(f), "image", "jpeg", cid=i, filename=nome(p, num[k]) + ".jpg", disposition="inline")
    return m

# ---------------------------------------------------------------- metadados das imagens (Exif)
SITE = "www.projestrutural.com.br"; MERGER = "https://projestrutural.github.io/ifc-merger-fragments/"; TOUR = "https://projestrutural.github.io/ifc-visita-3d/"
def exif(titulo, nota, quando, lugar=None, campo=None, pavimento=None):
    """O que o Windows, o celular e o Google Fotos leem: aplicativo, endereços e, com o modelo no mapa, latitude, longitude e direção da vista."""
    puro = lambda t: unicodedata.normalize("NFKD", t).encode("ascii", "ignore") + b"\0"; largo = lambda t: t.encode("utf-16-le") + b"\0\0"
    rac = lambda *v: b"".join(struct.pack("<II", round(x * n), n) for x, n in v)
    def dir_(itens, ini):  # cada item: marca, tipo, quantidade, dados
        itens = sorted(itens); fora = ini + 2 + 12 * len(itens) + 4; a = struct.pack("<H", len(itens)); b = b""
        for m, t, n, d in itens:
            if len(d) <= 4: a += struct.pack("<HHI", m, t, n) + d.ljust(4, b"\0")
            else: a += struct.pack("<HHII", m, t, n, fora + len(b)); b += d + b"\0" * (len(d) % 2)
        return a + b"\0" * 4 + b
    A = lambda m, t: (m, 2, len(puro(t)), puro(t)); X = lambda m, t: (m, 1, len(largo(t)), largo(t)); hora = time.strftime("%Y:%m:%d %H:%M:%S", time.localtime(quando))
    andar = " ".join(str(pavimento or "").replace(";", ",").split())[:100]; texto = (f"Pavimento: {andar}. " if andar else "") + f"{nota}. Feita com IFC Merger ({MERGER}) e Tour virtual IFC 3D ({TOUR}). {SITE}"
    um = [A(0x10E, f"{titulo}. {texto}"), A(0x131, "IFC Merger e Tour virtual IFC 3D"), A(0x132, hora), A(0x13B, f"Projestrutural, {SITE}"), X(0x9C9B, titulo), X(0x9C9C, texto), X(0x9C9D, f"Projestrutural, {SITE}"), X(0x9C9E, (f"{andar};" if andar else "") + "IFC Merger;Tour virtual IFC 3D;Projestrutural;BIM;IFC;renderização"), X(0x9C9F, f"Tour virtual IFC 3D, IFC Merger, {SITE}")]
    foto = [(0x9000, 7, 4, b"0232"), A(0x9003, hora), A(0x9004, hora), (0x9286, 7, 0, b"UNICODE\0" + texto.encode("utf-16-le"))]; foto[3] = (*foto[3][:2], len(foto[3][3]), foto[3][3])
    if campo and 1 < campo < 170: foto.append((0xA405, 3, 1, struct.pack("<H", round(12 / math.tan(math.radians(campo) / 2)))))
    gps = []
    if lugar:
        la, lo, rumo = (float(x) for x in lugar)
        if abs(la) <= 90 and abs(lo) <= 180:
            def gms(x): s = round(abs(x) * 3600 * 10000); return rac((s // 36000000, 1), (s % 36000000 // 600000, 1), (s % 600000 / 10000, 10000))
            gps = [(0, 1, 4, b"\2\3\0\0"), A(1, "S" if la < 0 else "N"), (2, 5, 3, gms(la)), A(3, "W" if lo < 0 else "E"), (4, 5, 3, gms(lo)), A(16, "T"), (17, 5, 1, rac((rumo % 360, 100))), A(18, "WGS-84")]
    um += [(0x8769, 4, 1, b"\0" * 4)] + ([(0x8825, 4, 1, b"\0" * 4)] if gps else []); n = len(dir_(um, 8)); e = 8 + n; g = e + len(dir_(foto, e))
    um = [(m, t, q, struct.pack("<I", e if m == 0x8769 else g)) if m in (0x8769, 0x8825) else (m, t, q, d) for m, t, q, d in um]
    return b"Exif\0\0II*\0\x08\0\0\0" + dir_(um, 8) + dir_(foto, e) + (dir_(gps, g) if gps else b"")
def com_exif(jpg, dados):
    """Troca o Exif de um JPEG sem mexer na imagem."""
    i = 2; antes = b""; resto = b""
    while jpg[i] == 0xFF and (0xE0 <= jpg[i + 1] <= 0xEF or jpg[i + 1] == 0xFE):
        n = 2 + int.from_bytes(jpg[i + 2:i + 4], "big"); s = jpg[i:i + n]; i += n
        if s[1] == 0xE0: antes += s
        elif s[1] != 0xFE and s[4:10] != b"Exif\0\0": resto += s  # o comentário do Blender traz pastas deste computador
    return jpg[:2] + antes + b"\xff\xe1" + (len(dados) + 2).to_bytes(2, "big") + dados + resto + jpg[i:]
def assinar(p, l, nota):
    try: v = json.load(open(achar(p["id"], "vistas.json") or os.path.join(local(p["id"], False), "vistas.json"), encoding="utf-8"))
    except (OSError, ValueError): v = []
    for f in l:
        try:
            k = int(re.search(r"-(\d+)\.jpg$", f)[1]) - 1; x = v[k] if k < len(v) else {}
            gravar(f, com_exif(open(f, "rb").read(), exif(" ".join(str(p["titulo"]).split())[:200], nota, time.time(), x.get("lugar"), x.get("campo"), x.get("pavimento"))))
        except Exception as e: diga("  Sem os metadados:", e)  # a imagem vale mais do que eles

# ---------------------------------------------------------------- o que aconteceu (fica neste computador, em trabalhos/)
# Na pasta das imagens, cada computador grava só na sua subpasta (nome do computador e um código): pasta/<computador>/<pedido>/... e pasta/<computador>/historico.jsonl.
# Ler, lê de todas: a Galeria mostra as de todos e o dono do pedido acha as imagens de quem ajudou. Versões antigas gravavam direto em pasta/<pedido>: também são lidas.
SUB = re.sub(r"[^\w.-]+", "_", str(CF.get("nome_pasta") or f"{socket.gethostname()}-{MAQ[:4]}")).strip("._")[:60] or MAQ
TRANCA = threading.RLock(); ANTIGO = "historico.jsonl"; NOME_HIST = f"historico-{MAQ}.jsonl"; HIST = os.path.join(PASTA, SUB, "historico.jsonl"); HISTORICO = []  # um por computador; o antigo, sem código, só é lido
GUARDAR = "imagens-guardadas"  # na mesma pasta: as cópias que não são apagadas com o prazo (ver "imagens guardadas")
def pasta(id_): return os.path.join(PASTA, SUB, id_)  # onde este computador grava
def subpastas():
    """As subpastas dos computadores (a deste primeiro) e a raiz, das versões antigas."""
    r = [os.path.join(espera(), SUB)]  # a reserva primeiro: é o mais novo deste computador
    if REDE["fora"]: return r
    try: l = [x for x in os.listdir(PASTA) if x not in (SUB, GUARDAR) and not re.fullmatch(r"[0-9a-f]{32}", x) and os.path.isdir(os.path.join(PASTA, x))]
    except OSError: l = []
    return [*r, os.path.join(PASTA, SUB), *(os.path.join(PASTA, x) for x in sorted(l)), PASTA]
def pastas(id_):
    """Todas as pastas deste pedido, de qualquer computador; a deste primeiro."""
    return [a for a in (os.path.join(b, id_) for b in subpastas()) if os.path.isdir(a)]
def achar(id_, nome):
    """O arquivo do pedido, de preferência o deste computador."""
    return next((a for a in (os.path.join(d, nome) for d in pastas(id_)) if os.path.exists(a)), None)
def livre_na_pasta():
    """Espaço livre, ou None: a unidade de rede pode estar fora do ar por um instante."""
    try: return shutil.disk_usage(AQUI if REDE["fora"] else PASTA).free
    except OSError: return None
def tem_pronto(id_): return achar(id_, "pronto") is not None
# O que é só deste computador fica fora da pasta compartilhada (Google Drive, rede): a cena, o cálculo do Blender e as prévias da fila.
# Na pasta compartilhada cada arquivo tem um só autor: a ficha de cada computador, as imagens de quem as calculou e o resto, do computador que pegou o pedido.
LOCAL = os.path.normpath(os.path.expanduser(os.path.expandvars(str(CF.get("pasta_local") or "")))) if CF.get("pasta_local") else os.path.join(os.environ.get("LOCALAPPDATA") or os.path.join(os.path.expanduser("~"), ".cache"), "CentralDeImagens", "trabalho")
def local(id_, criar=True):
    a = os.path.join(LOCAL, id_)
    if criar: os.makedirs(a, exist_ok=True)
    return a
def anotar(tipo, texto, p=None, **a):
    """tipo: ligou, inicio, imagem, email, falha, cancelado, aviso. As contas do painel saem das linhas "imagem" e "email"."""
    e = {"t": round(time.time(), 1), "tipo": tipo, "texto": texto, **({"pedido": p["id"], "titulo": p["titulo"], "email": p["email"]} if p else {}), **a}; diga(texto if not p else f"{texto} · {p['titulo']}")
    with TRANCA:
        HISTORICO.append(e)
        def por():
            if not os.path.isdir(PASTA): raise OSError("a pasta das imagens não está disponível")
            anexar(HIST)
        def anexar(a):
            os.makedirs(os.path.dirname(a), exist_ok=True)
            with open(a, "a", encoding="utf-8") as f: f.write(json.dumps(e, ensure_ascii=False) + "\n")
        try:
            if REDE["fora"]: raise OSError
            com_prazo(lambda: insistir(por), 30)
        except OSError:
            try: anexar(da_espera(HIST))
            except OSError as x: diga("  Não gravei esta linha do histórico:", x)
def ler_historico():
    for a in (*(() if REDE["fora"] else (os.path.join(PASTA, ANTIGO), os.path.join(PASTA, NOME_HIST), HIST)), da_espera(HIST)):  # as duas primeiras, de versões antigas, só são lidas
        q = []
        try: linhas = insistir(lambda: open(a, encoding="utf-8", errors="replace").read()).splitlines()
        except OSError: continue
        for l in linhas:
            try: q.append(json.loads(l))
            except ValueError: pass  # linha cortada por uma queda de energia
        if a == HIST and len(q) > 30000: del q[:-20000]; gravar(HIST, "".join(json.dumps(e, ensure_ascii=False) + "\n" for e in q).encode())
        HISTORICO.extend(q)
    HISTORICO.sort(key=lambda e: e.get("t", 0))
PENDENTE = {}  # o que não coube gravar na ficha: vale daqui até a próxima gravação
def copia_da_ficha(id_): return os.path.join(LOCAL, "fichas", f"{id_}.json")
FICHA = f"pedido-{MAQ}.json"  # cada computador grava só a sua: dois nunca mexem no mesmo arquivo da pasta compartilhada
def fichas_de(id_):
    """A ficha do pedido juntando a de cada computador (e a antiga, pedido.json), da mais velha para a mais nova; os tempos de todos se somam."""
    l = []
    for d in pastas(id_):
        try: nomes = [x for x in os.listdir(d) if x == "pedido.json" or re.fullmatch(r"pedido-[0-9a-f]{12}\.json", x)]
        except OSError: nomes = []
        for x in nomes:
            try: l.append(ficha_rapida(os.path.join(d, x)))
            except (OSError, ValueError): pass
    if any(e_minha(d, pasta(id_)) for d in pastas(id_)):  # a deste computador tem uma cópia fora da pasta compartilhada: vale quando a de lá estiver vazia, cortada ou mais velha
        try: l.append(ficha_rapida(copia_da_ficha(id_)))
        except (OSError, ValueError): pass
    r = {}; tempos = {}
    for f in sorted(l, key=lambda f: f.get("_t", 0)): r.update(f); tempos.update(f.get("tempos") or {})
    if l: r["tempos"] = tempos
    return r
def ficha(id_, **muda):
    """O que se sabe do pedido. Grava em trabalhos/<pedido>/pedido-<computador>.json só o que este computador sabe."""
    a = os.path.join(pasta(id_), FICHA)
    with TRANCA:
        if muda:
            f = {}
            for x in (*(() if REDE["fora"] else (a,)), da_espera(a), copia_da_ficha(id_)):
                try: g = dict(ler_json(x))
                except (OSError, ValueError): continue
                if g.get("_t", 0) >= f.get("_t", 0): f = g
            f.update(PENDENTE.get(id_, {})); f.update(muda); f["_t"] = time.time()
            try: os.makedirs(os.path.dirname(copia_da_ficha(id_)), exist_ok=True); gravar(copia_da_ficha(id_), json.dumps(f, ensure_ascii=False).encode())
            except OSError as e: diga("  A cópia da ficha não foi gravada:", e)
            try: gravar(a, json.dumps(f, ensure_ascii=False).encode()); PENDENTE.pop(id_, None)
            except OSError as e: PENDENTE.setdefault(id_, {}).update(muda); diga("  A ficha do pedido não foi gravada agora:", e)  # não derruba o cálculo
        r = fichas_de(id_); r.update(PENDENTE.get(id_, {}))
        if muda and "tempos" in muda: r["tempos"] = {**r.get("tempos", {}), **muda["tempos"]}
        return r
def fotos(id_, nome="imagem"):
    """Só os nomes exatos: a pasta do Google Drive cria cópias como "imagem-3 (1).jpg" quando há conflito. As prévias da fila podem estar só neste computador."""
    r = {}
    for d in [*([local(id_, False)] if nome == "previa" else []), *reversed(pastas(id_))]:  # a deste computador por último: vale mais
        try: l = os.listdir(d)
        except OSError: continue
        for x in l:
            m = re.fullmatch(re.escape(nome) + r"-(\d{1,2})\.jpg", x)
            if m: r[int(m[1])] = os.path.join(d, x)
    return [r[k] for k in sorted(r)]
def publicar(id_):
    """Leva as prévias, legendas e vistas, tiradas da cena neste computador, para a pasta compartilhada. Só quem pegou o pedido chama."""
    de = local(id_, False)
    try: l = os.listdir(de)
    except OSError: return
    for x in l:
        if (x == "vistas.json" or re.fullmatch(r"(previa-\d{1,2}\.jpg|legenda-\d{1,2}\.png)", x)) and not existe(os.path.join(pasta(id_), x)):
            with open(os.path.join(de, x), "rb") as f: gravar(os.path.join(pasta(id_), x), f.read())
def faxina_local():
    """O trabalho deste computador de pedidos que já saíram daqui (ou de mais de 2 dias)."""
    for a in [] if REDE["fora"] else glob.glob(os.path.join(glob.escape(LOCAL), "fichas", "*.json")):
        try:
            if not os.path.isdir(pasta(os.path.basename(a)[:-5])) and not os.path.isdir(da_espera(pasta(os.path.basename(a)[:-5]))) and os.path.getmtime(a) < time.time() - 2 * 86400: os.remove(a)
        except OSError: pass
    try: l = os.listdir(LOCAL)
    except OSError: return
    if LISTA["pedidos"] is not None and PASSOU: limpar_passagem({p["id"] for p in LISTA["pedidos"] if p["estado"] in ("fila", "fazendo")})
    if LISTA["pedidos"] is not None: tirar_cenas({p["id"] for p in LISTA["pedidos"] if p["estado"] in ("fila", "fazendo")})
    vivos = None if LISTA["pedidos"] is None else {p["id"] for p in LISTA["pedidos"] if p["estado"] in ("fila", "fazendo") or p.get("meu")}
    for d in l:
        a = os.path.join(LOCAL, d)
        if not (re.fullmatch(r"[0-9a-f]{32}", d) and os.path.isdir(a)) or (AGORA and AGORA["id"] == d): continue
        if vivos is not None and d not in vivos and os.path.exists(os.path.join(a, "ajudou")): shutil.rmtree(a, ignore_errors=True); continue  # a cena de quem ajudou: o pedido terminou
        if os.path.getmtime(a) < time.time() - 7 * 86400 or (not tem_pronto(d) and os.path.getmtime(a) < time.time() - 2 * 86400): shutil.rmtree(a, ignore_errors=True)
        # pronto: a cena e as imagens ficam 7 dias, para refazer a que a pasta compartilhada estragar (reparar) ou perder (refazer)
def faxina():
    """guardar_dias: quanto tempo as imagens ficam aqui depois de enviadas; 0 = para sempre."""
    faxina_local()
    if REDE["fora"]: return  # sem ver a pasta, nada é apagado
    reparar(); dias = 0 if CF.get("guardar") is True else float(CF.get("guardar_dias", 30))
    if not dias: return
    conferido = False  # antes de apagar o primeiro: a lista mais nova de imagens guardadas; sem ela, nada é apagado
    for b in (os.path.join(PASTA, SUB), PASTA):  # só o que este computador gravou, e o das versões antigas
      try: ls = os.listdir(b)
      except OSError: continue
      for d in ls:
        a = os.path.join(b, d)
        if re.fullmatch(r"[0-9a-f]{32}", d) and os.path.isdir(a) and os.path.getmtime(a) < time.time() - dias * 86400 and not (AGORA and AGORA["id"] == d):
            if not conferido:
                try: ler_guardadas(); conferido = True
                except Exception: return
            if any(g["id"] == d and g["estado"] == "pedida" for g in GUARDADAS["lista"]): continue  # ainda falta copiar uma imagem deste pedido
            for f in os.listdir(a):  # por 8 dias, as imagens limpas ainda servem a quem pedir a mesma vista
                if os.path.getmtime(a) < time.time() - 8 * 86400 or not re.fullmatch(r"limpa-\d+\.jpg", f):
                    try: os.remove(os.path.join(a, f))
                    except OSError: pass
            if not os.listdir(a): os.rmdir(a)
    try: ls = os.listdir(os.path.join(PASTA, SUB))
    except OSError: ls = []
    for d in ls:  # o que este computador calculou para ajudar: o dono já copiou para a pasta dele e enviou
        a = os.path.join(PASTA, SUB, d)
        if re.fullmatch(r"[0-9a-f]{32}", d) and "pronto" not in os.listdir(a) and tem_pronto(d) and not (AGORA and AGORA["id"] == d):
            shutil.rmtree(a, ignore_errors=True)

# ---------------------------------------------------------------- imagens guardadas (base_28)
# Marcadas na Central ou na dashboard, são copiadas para PASTA/imagens-guardadas/<projeto> (<pedido>)/, que a faxina não toca: imagem-N.jpg e antes-N.jpg.
# A lista fica no Supabase, igual para todos os computadores; só um deles copia ou apaga cada uma (pegar_guardada).
GUARDADAS = {"lista": [], "velho": False, "falhou": ""}; ACORDA_G = threading.Event()
def ler_guardadas(l=None):
    try: GUARDADAS["lista"] = nuvem().rpc("imagens_guardadas") if l is None else l; GUARDADAS["velho"] = False
    except RuntimeError as e:
        if getattr(e, "codigo", 0) != 404: raise
        GUARDADAS.update(lista=[], velho=True)  # falta a base_28: não há nada guardado
def pasta_guardada(g):
    t = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", unicodedata.normalize("NFC", str(g.get("titulo") or ""))); t = re.sub(r"\s+", " ", t)[:60].strip(" .") or "Imagens"
    return os.path.join(PASTA, GUARDAR, f"{t} ({g['id'][:8]})")
def arquivos_guardados(g): d = pasta_guardada(g); n = g["n"]; return {"imagem": os.path.join(d, f"imagem-{n}.jpg"), "antes": os.path.join(d, f"antes-{n}.jpg"), "mini": os.path.join(PASTA, GUARDAR, "miniaturas", f"{g['id']}-{n}.jpg")}
def cuidar_guardadas():
    """Copia as que foram pedidas e apaga as que deixaram de ser guardadas."""
    ler_guardadas(); n = nuvem()
    if REDE["fora"]: return  # copia e apaga quando a pasta voltar
    copiadas, tiradas = [], 0
    for g in GUARDADAS["lista"]:
        id_, k, a = g["id"], g["n"], arquivos_guardados(g)
        if g["estado"] == "pedida":
            nomes = {"imagem": f"imagem-{k}.jpg", "antes": f"previa-{k}.jpg", "mini": f"mini-{k}.jpg"}; meus = [pasta(id_), local(id_, False)]
            de = lambda x, ds: next((b for b in (os.path.join(d, nomes[x]) for d in ds) if jpeg_ok(b)), None)
            todos = [*meus, *(pastas(id_) if g["ha"] > 180 else [])]  # primeiro quem calculou, que lê do próprio disco; depois de 3 minutos, qualquer um que a encontre
            fonte = a["imagem"] if jpeg_ok(a["imagem"]) else de("imagem", todos)
            if not fonte or not n.rpc("pegar_guardada", p_id=id_, p_n=k): continue
            os.makedirs(os.path.dirname(a["imagem"]), exist_ok=True); os.makedirs(os.path.dirname(a["mini"]), exist_ok=True)
            for x in ("mini", "antes", "imagem"):  # a imagem por último: com ela inteira, está guardada
                f = fonte if x == "imagem" else de(x, [*meus, *pastas(id_)])
                if not f or f == a[x] or jpeg_ok(a[x]): continue
                with open(f, "rb") as q: gravar(a[x], q.read())
                if not jpeg_ok(a[x]): raise OSError(f"{a[x]} não ficou inteira")
            if CF.get("galeria_celular", True) is not False and jpeg_ok(a["mini"]):
                with open(a["mini"], "rb") as q: n.subir("galeria", f"guardadas/{id_}/mini-{k}.jpg", q.read())  # para a dashboard continuar mostrando depois que a imagem grande sair da nuvem
            if n.rpc("concluir_guardada", p_id=id_, p_n=k, p_feito="guardada"): g["estado"] = "guardada"; copiadas.append(g)
        elif g["estado"] == "tirar":
            if not os.path.exists(a["imagem"]) and g["ha"] < 600: continue  # pode estar na pasta de outro computador
            if not n.rpc("pegar_guardada", p_id=id_, p_n=k): continue
            for f in a.values():
                if os.path.exists(f): insistir(lambda f=f: os.remove(f))
            try: os.rmdir(os.path.dirname(a["imagem"]))
            except OSError: pass  # ainda há outras deste pedido
            n.apagar_de("galeria", [f"guardadas/{id_}/mini-{k}.jpg"])
            if n.rpc("concluir_guardada", p_id=id_, p_n=k, p_feito="tirada"): g["estado"] = "tirada"; tiradas += 1
    if copiadas: anotar("guardada", f"{len(copiadas)} {'imagem copiada' if len(copiadas) == 1 else 'imagens copiadas'} para a pasta de imagens guardadas: " + ", ".join(dict.fromkeys(g["titulo"] for g in copiadas))[:200])
    if tiradas: anotar("guardada", f"{tiradas} {'cópia apagada' if tiradas == 1 else 'cópias apagadas'} da pasta de imagens guardadas")
    if copiadas or tiradas: ler_guardadas()  # alguém pode ter marcado outras enquanto copiava
    GUARDADAS["falhou"] = ""
VISTA_G = {}  # para o painel, que pergunta a cada segundo e meio: olha cada arquivo na pasta no máximo uma vez por minuto
def tem_guardada(g):
    c = (g["id"], g["n"], g["estado"], PASTA); t, r = VISTA_G.get(c, (0, False))
    if time.time() - t > 60 and not REDE["fora"]: r = g["estado"] != "pedida" and os.path.exists(arquivos_guardados(g)["imagem"]); VISTA_G[c] = (time.time(), r)
    return r
def laco_guardadas():
    while True:
        try:
            if preenchido() and not (sem_novidade("guardadas", LIDA_G) and not any(g["estado"] in ("pedida", "tirar") for g in GUARDADAS["lista"])):
                m = MARCA["guardadas"]
                with MUDANDO_G: cuidar_guardadas()
                LIDA_G.update(marca=m, t=time.time())
        except Exception as e:
            t = str(e)[:300]
            if t != GUARDADAS["falhou"]: GUARDADAS["falhou"] = t; anotar("aviso", f"Imagens guardadas: {t}. A Central tenta de novo")
        ACORDA_G.wait(30); ACORDA_G.clear()
MUDANDO_G = threading.Lock()  # trocar a pasta e copiar para ela não andam juntos

# ---------------------------------------------------------------- a cena
UMA = threading.Lock()  # um arquivo grande por vez
MUDANDO = threading.Lock()  # quem atende um pedido e quem troca a pasta não andam juntos
class Ocupado(ValueError): pass  # não dá agora, por causa do pedido em andamento
def mudar_pasta(nova):
    """Leva o que está guardado para a pasta nova. Copia tudo antes de trocar; devolve o que pode ser apagado da antiga."""
    global PASTA, HIST, SEM_PASTA
    if os.path.normcase(nova) == os.path.normcase(PASTA): SEM_PASTA = ""; return []
    try:
        os.makedirs(nova, exist_ok=True); t = os.path.join(nova, ".teste-" + secrets.token_hex(4)); open(t, "w").close(); os.remove(t)
    except OSError as e: raise ValueError(f"Não consigo gravar em {nova}: {e.strerror or e}")
    if AGORA or not MUDANDO.acquire(timeout=5): raise Ocupado("Há um pedido em andamento.")
    if not MUDANDO_G.acquire(timeout=20): MUDANDO.release(); raise Ocupado("As imagens guardadas estão sendo copiadas.")
    try:
        if not UMA.acquire(timeout=20): raise Ocupado("Há uma cena sendo baixada.")
        try:
            with TRANCA:
                def ids(b):
                    try: return [os.path.join(b, d) for d in os.listdir(b) if re.fullmatch(r"[0-9a-f]{32}", d) and os.path.isdir(os.path.join(b, d))]
                    except OSError: return []
                # os deste computador: a subpasta dele e, das versões antigas (direto na pasta), os pedidos que ele atendeu
                l = ids(os.path.join(PASTA, SUB)) + [a for a in ids(PASTA) if fichas_de(os.path.basename(a)).get("maquina", MAQ) == MAQ]
                gd = os.path.join(PASTA, GUARDAR); gd = [gd] if os.path.isdir(gd) else []  # as imagens guardadas vão junto, inteiras
                peso = sum(os.path.getsize(os.path.join(a, f)) for d in [*l, *gd] for a, _, q in os.walk(d) for f in q)
                if shutil.disk_usage(nova).free < peso + 1e9: raise ValueError(f"Falta espaço em {nova}: as imagens guardadas ocupam {peso / 1e9:.1f} GB.")
                try:
                    for d in l: shutil.copytree(d, os.path.join(nova, SUB, os.path.basename(d)), dirs_exist_ok=True)
                    for d in gd: shutil.copytree(d, os.path.join(nova, GUARDAR), dirs_exist_ok=True)
                    velhos = [os.path.join(PASTA, NOME_HIST), HIST]; novo = os.path.join(nova, SUB, "historico.jsonl"); linhas = {}
                    for h in (novo, *velhos):
                        if os.path.exists(h): linhas.update(dict.fromkeys(open(h, encoding="utf-8", errors="replace").read().splitlines()))
                    if linhas: os.makedirs(os.path.dirname(novo), exist_ok=True); gravar(novo, "".join(x + "\n" for x in linhas if x).encode())
                    outros = any(os.path.basename(x) != NOME_HIST for x in glob.glob(os.path.join(glob.escape(PASTA), "historico-*.jsonl"))) or any(os.path.basename(b) != SUB for b in subpastas()[1:-1])
                except (OSError, shutil.Error) as e: raise ValueError(f"Não consegui copiar as imagens; nada mudou. {str(e)[:200]}")
                PASTA, HIST, SEM_PASTA = nova, novo, ""; REDE.update(fora=False, leu=True); HISTORICO.clear(); ler_historico(); return [] if outros else [*l, *gd, *velhos]  # outro computador ainda usa a pasta antiga: nada é apagado dela
        finally: UMA.release()
    finally: MUDANDO_G.release(); MUDANDO.release()
# Entre as Centrais, a cena (20 a 30 MB) passa pela pasta compartilhada: quem a baixa do Supabase deixa uma cópia na sua subpasta (cena.gz) e as outras a pegam dali.
# O cálculo usa sempre a cópia deste computador. Pasta fora do ar, ou cópia que não chega: baixa do Supabase, como antes.
ESPERA_CENA = 300; COPIAS = {"ids": None, "falhou": 0.0}  # falhou: a última vez que a cópia não chegou; por meia hora, vai direto ao Supabase
def outras(): return [c for c in computadores() if not c.get("eu")]
def pasta_comum():
    """Outro computador grava nesta mesma pasta."""
    return not REDE["fora"] and any(dentro(b, PASTA) and os.path.basename(b) != SUB for b in subpastas())
def cena_inteira(b):
    """Numa pasta de rede ou do Drive, a cópia pode estar pela metade ou vazia: descomprime tudo e confere."""
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(b)) as f:
            while f.read(1 << 22): pass
        return len(b) > 0
    except (OSError, EOFError, zlib.error): return False
def cena_da_pasta(id_, vistos):
    """A cena que outra Central deixou, já conferida. vistos: as que não serviram, para não ler de novo o mesmo arquivo incompleto."""
    if REDE["fora"]: return None
    for d in pastas(id_):
        a = os.path.join(d, "cena.gz")
        try:
            s = os.stat(a); k = (s.st_size, s.st_mtime)
            if not s.st_size or vistos.get(a) == k: continue
            with open(a, "rb") as f: b = f.read()
        except OSError: continue
        if cena_inteira(b): return b
        vistos[a] = k
def buscar_cena(p, n, esperar=0):
    """Da pasta compartilhada, se estiver lá; quem ajuda espera a cópia do dono do pedido chegar; senão, do Supabase."""
    vistos = {}; fim = time.time() + esperar
    while True:
        try: b = com_prazo(lambda: cena_da_pasta(p["id"], vistos), 300)
        except OSError as e: diga("  A cena não foi lida da pasta compartilhada:", e); break
        if b: diga(f"  Cena do pedido {p['id'][:6]} copiada da pasta compartilhada ({len(b) / 1e6:.1f} MB)"); return b
        if time.time() >= fim or REDE["fora"]: break
        if AGORA and AGORA.get("parar"): raise Cancelado()
        if ATUALIZAR.get("ja"): raise ParaAtualizar()
        time.sleep(3)
    if esperar: COPIAS["falhou"] = time.time(); anotar("aviso", "A cena não chegou pela pasta compartilhada: baixando do Supabase", p)
    return n.baixar(p["arquivo"])
# A pasta compartilhada fora do ar (ou o Google Drive sem sincronizar): as imagens de quem ajudou passam pelo Supabase até ela voltar, e saem de lá assim que o dono as recebe.
# Quem ajuda manda sozinho se a pasta caiu no computador dele; se caiu no do dono, ou se a imagem não chegou em 2 minutos, o dono a pede no aviso de andamento.
PASSOU, TENTOU = {}, {}
def na_passagem(id_, k): return [f"passagem/{id_}/{x}-{k}.jpg" for x in ("limpa", "mini", "imagem")]
def passar(n, id_, k):
    """Manda a imagem k, deste computador, para o Supabase. Devolve o tamanho dela, ou None se não está aqui."""
    ds = [da_espera(pasta(id_)), *([] if REDE["fora"] else [pasta(id_)]), local(id_, False)]; d = next((x for x in ds if jpeg_ok(os.path.join(x, f"imagem-{k}.jpg"))), None)
    if not d: return None
    PASSOU[(id_, k)] = time.time()
    try:
        for nome in na_passagem(id_, k):  # a imagem por último: com ela, está completa
            a = os.path.join(d, os.path.basename(nome))
            if os.path.exists(a):
                with open(a, "rb") as f: b = f.read()
                n.subir("galeria", nome, b)
    except Exception: PASSOU.pop((id_, k), None); raise
    diga(f"  Imagem {k} do pedido {id_[:6]} enviada ao dono pelo Supabase: a pasta compartilhada não respondeu"); return len(b)
def atender_pede():
    """O dono de um pedido não recebeu, pela pasta, imagens que este computador calculou."""
    for c in outras():
        q = (c.get("andamento") or {}).get("pede") or {}
        for k in q.get("n") or []:
            if time.time() - PASSOU.get((q.get("id"), k), 0) < 300 or not re.fullmatch(r"[0-9a-f]{32}", str(q.get("id"))): continue
            PASSOU[(q["id"], k)] = time.time()
            def f(id_=q["id"], k=k):
                try:
                    if not passar(nuvem(), id_, k): PASSOU.pop((id_, k), None)
                except Exception as e: diga("  A imagem não foi enviada pelo Supabase:", e)
            threading.Thread(target=f, daemon=True).start()
def receber(n, p, k, d, tamanho):
    """A imagem k, de quem ajudou, pelo Supabase. Falso: ainda não está lá, ou não está inteira."""
    if time.time() < TENTOU.get((p["id"], k), 0): return False
    TENTOU[(p["id"], k)] = time.time() + 20; l = na_passagem(p["id"], k)
    try: b = n.baixar_de("galeria", l[2])
    except Exception: return False
    if not jpeg_inteiro(b) or (tamanho and len(b) != int(tamanho)): return False
    for nome in l[:2]:
        try: x = n.baixar_de("galeria", nome)
        except Exception: continue  # sem a miniatura: a Central a refaz
        if jpeg_inteiro(x): gravar(os.path.join(d, os.path.basename(nome)), x)
    gravar(os.path.join(d, os.path.basename(l[2])), b); anotar("aviso", f"A imagem {k} veio pelo Supabase: a pasta compartilhada não a entregou", p)
    try: n.apagar_de("galeria", l)
    except Exception as e: diga("  A cópia de passagem não foi apagada agora:", e); PASSOU[(p["id"], k)] = time.time()
    return True
def limpar_passagem(ativos):
    for id_ in {i for i, _ in list(PASSOU) if i not in ativos}:
        ks = [k for i, k in list(PASSOU) if i == id_]
        try: nuvem().apagar_de("galeria", [x for k in ks for x in na_passagem(id_, k)])
        except Exception as e: diga("  As cópias de passagem não foram apagadas agora:", e); return
        for k in ks: PASSOU.pop((id_, k), None)
def dividir_cena(id_):
    """Deixa a cena na pasta compartilhada, sem atrasar o cálculo."""
    if REDE["fora"] or not outras() or id_ in COPIANDO: return
    COPIANDO.add(id_)
    def f():
        try:
            with open(os.path.join(local(id_, False), "cena.gz"), "rb") as q: b = q.read()
            for d in pastas(id_):
                try:
                    if os.path.getsize(os.path.join(d, "cena.gz")) == len(b): return  # já está lá
                except OSError: pass
            if (livre_na_pasta() or 0) < 5e9: return
            a = os.path.join(pasta(id_), "cena.gz"); gravar_la(a, b); (COPIAS["ids"] if COPIAS["ids"] is not None else set()).add(id_)
        except OSError as e: diga("  A cena não foi copiada para a pasta compartilhada:", e)  # as outras baixam do Supabase
        finally: COPIANDO.discard(id_)
    threading.Thread(target=f, daemon=True).start()
COPIANDO = set()
def tirar_cenas(ativos):
    """A cópia da pasta compartilhada só serve enquanto o pedido está na fila ou em cálculo."""
    if REDE["fora"]: return
    b = os.path.join(PASTA, SUB)
    if COPIAS["ids"] is None:
        try: COPIAS["ids"] = {d for d in os.listdir(b) if re.fullmatch(r"[0-9a-f]{32}", d) and os.path.exists(os.path.join(b, d, "cena.gz"))}
        except OSError: return
    for d in [x for x in COPIAS["ids"] if x not in ativos and x not in COPIANDO and not (AGORA and AGORA["id"] == x)]:
        try: os.remove(os.path.join(b, d, "cena.gz"))
        except FileNotFoundError: pass
        except OSError: continue  # presa agora: na próxima
        COPIAS["ids"].discard(d)
        try: os.rmdir(os.path.join(b, d))
        except OSError: pass  # há imagens nela
def vez_de_baixar():
    """Duas Centrais ocupadas não adiantam a mesma cena: a primeira da lista baixa e deixa na pasta; a outra a pega dali na leitura seguinte."""
    l = [c for c in computadores() if c["visto"] < 90 and ((c.get("andamento") or {}).get("cena") or c.get("eu"))]; ocupada = lambda c: c.get("eu") or (c.get("andamento") or {}).get("etapa") not in (None, "livre")
    l = sorted(str(c["id"]) for c in l if ocupada(c)); eu = next((str(c["id"]) for c in COMPS["lista"] if c.get("eu")), None)
    return not l or eu is None or l[0] == eu or not pasta_comum()
def baixar_cena(p, n, esperar=0):
    """Busca a cena e tira dela as fotos de antes, feitas na tela de quem pediu. A fila é baixada com antecedência: o painel mostra e o cálculo começa logo."""
    d = local(p["id"]); a = os.path.join(d, "cena.gz")
    b = None if os.path.exists(a) or not esperar else buscar_cena(p, n, esperar)  # a espera não prende os outros arquivos
    with UMA:
        if not os.path.exists(a): b = b or buscar_cena(p, n); gravar(a, b)
        dividir_cena(p["id"])
        if not os.path.exists(os.path.join(d, "vistas.json")):
            try: previas(a, d)
            except (ValueError, KeyError, zlib.error, IndexError, TypeError) as e: diga("  Sem as fotos de antes:", e); gravar(os.path.join(d, "vistas.json"), b"[]")
    return a
def previas(cena, saida):
    d = zlib.decompressobj(31); b = bytearray()
    with open(cena, "rb") as f:
        def ate(n):
            while len(b) < n:
                x = d.decompress(d.unconsumed_tail or f.read(1 << 20), 1 << 24)
                if not x and not d.unconsumed_tail and f.tell() >= os.path.getsize(cena): raise ValueError("cena cortada")
                b.extend(x)
                if len(b) > 420_000_000: raise ValueError("cena grande demais")
        ate(12)
        if b[:4] != b"IFCF": raise ValueError("formato desconhecido")
        k = int.from_bytes(b[8:12], "little"); ate(12 + k); h = json.loads(bytes(b[12:12 + k])); q = 0; gravar(os.path.join(saida, "vistas.json"), json.dumps([{"lugar": v.get("lugar"), "campo": v.get("campo"), "pavimento": v.get("pavimento")} for v in h["vistas"][:24]]).encode())
        for i, v in enumerate(h["vistas"][:24]):
            if not v.get("previa"): continue
            de, t = (int(x) for x in v["previa"]); de += 12 + k; ate(de + t); x = bytes(b[de:de + t])
            if x[:3] == b"\xff\xd8\xff": gravar(os.path.join(saida, f"previa-{i + 1}.jpg"), x); q += 1
        for i, v in enumerate(h["vistas"][:24]):  # a legenda de quem pediu, para pôr sobre uma imagem já calculada
            if not v.get("legenda"): continue
            de, t = (int(x) for x in v["legenda"]); de += 12 + k; ate(de + t); gravar(os.path.join(saida, f"legenda-{i + 1}.png"), bytes(b[de:de + t]))
    return q

# ---------------------------------------------------------------- o cálculo
AGORA = None; PAUSA = threading.Event(); ACORDA = threading.Event(); PLACA = ""; PROCESSO = None
class Cancelado(Exception): pass
class ParaAtualizar(Exception): pass  # parou depois da imagem em cálculo para a Central se atualizar
def blender():
    b = CF.get("blender")
    if b: return [b]
    import bpy
    return [bpy.app.binary_path] if bpy.app.binary_path else [sys.executable]  # o módulo bpy não tem programa próprio
def ouvir(linha, p, t, nomes=None):
    """Lê o que o render.py e o Cycles escrevem para saber em que ponto está."""
    global PLACA
    if linha.startswith("IMAGENS "):
        w = linha.split()
        if w[1] == "cálculo:": PLACA = " ".join(w[2:])
        elif w[1] == "qualidade:": AGORA["qualidade"] = [int(w[2]), float(w[3])] if len(w) > 3 else [int(w[2])]; ficha(p["id"], qualidade=int(w[2]), placa=PLACA[:80])  # para a Galeria filtrar; quem ajuda usa a mesma
        elif w[1] == "vista": AGORA.update(imagem=(nomes or {}).get(int(w[2]), int(w[2])), parte=0.0, etapa="calculando", vez=time.time()); t[0] = time.time()
        elif w[1] == "calculando": t[1] = True  # antes disso é só a prova da exposição
        elif w[1] == "amostra" and t[1]: AGORA["parte"] = round(int(w[2]) / max(1, int(w[3])), 3)
        elif w[1] == "pronta":
            s = round(time.time() - t[0], 1); t[1] = False; k = (nomes or {}).get(int(w[2]), int(w[2])); AGORA["tempos"][str(k)] = s; AGORA["parte"] = 1.0; ficha(p["id"], tempos=AGORA["tempos"]); anotar("imagem", f"Imagem {k} de {p['vistas']} pronta em {tempo(s)}", p, n=k, s=s, largura=p.get("largura"))
def tempo(s): s = int(round(s)); return f"{s} s" if s < 60 else f"{s // 60} min {s % 60:02d} s" if s < 3600 else f"{s // 3600} h {s % 3600 // 60:02d} min"
INFORMADO = None  # (o que foi dito ao servidor, quando)
def informar(n):
    """O aplicativo mostra, antes do envio, de que e-mail as imagens saem e em que resolução."""
    global INFORMADO
    dados = (parseaddr(CF["email"].get("remetente", ""))[1], max(640, min(3840, int(CF.get("largura_maxima") or 3840))), CF.get("garantir_contratada", True) is not False)
    if INFORMADO and INFORMADO[0] == dados and time.time() - INFORMADO[1] < 3600: return
    try: n.rpc("informar_computador", p_remetente=dados[0], p_largura=dados[1], p_garante=dados[2]); INFORMADO = (dados, time.time())
    except RuntimeError as e:
        INFORMADO = None
        if getattr(e, "codigo", 0) != 404: diga("  O servidor não aceitou os dados deste computador:", e)  # 404: banco sem a base_11
def largura_de(p):
    """Com a base_11, a resolução já vem decidida no pedido, igual à que a pessoa viu ao enviar."""
    pedida = int(p.get("largura") or CF.get("largura") or 1920); aqui = int(CF.get("largura_maxima") or 3840)
    return pedida if INFORMADO or CF.get("garantir_contratada", True) is not False else min(pedida, aqui)
RECURSOS = {}
def recursos(pid):
    """Recursos Premium de quem pediu (aba Recursos Premium) e a resolução de cada imagem, escolhida no envio. Na dúvida: com marca, todas na do pedido."""
    if pid not in RECURSOS:
        try: r = nuvem().rpc("recursos_do_pedido", p_id=pid) or {}; RECURSOS[pid] = {"sem_marca": bool(r.get("sem_marca")), "larguras": [int(x) for x in (r.get("larguras") or []) if x]}
        except Exception: return {"sem_marca": False, "larguras": []}  # banco sem a base_18/19 ou sem internet agora: pergunta de novo na próxima
    return RECURSOS[pid]
def sem_marca(p): return recursos(p["id"])["sem_marca"]
def largura_vista(pid, k, base):
    """A resolução da imagem k do pedido: a escolhida no envio, ou a do pedido."""
    l = recursos(pid)["larguras"]; return l[k - 1] if 0 < k <= len(l) else base
def calcular(p, n):
    global PROCESSO
    d = pasta(p["id"])
    if existe(os.path.join(d, "pronto")) and len(fotos(p["id"])) == int(p["vistas"]): AGORA["tempos"] = ficha(p["id"]).get("tempos", {}); return fotos(p["id"])  # da outra vez só o e-mail falhou
    AGORA["etapa"] = "baixando"; cena = baixar_cena(p, n); publicar(p["id"])
    if not ficha(p["id"]).get("capturas"):
        try: assinar(p, fotos(p["id"], "previa"), "Captura de tela do modelo 3D"); capturas(p, fotos(p["id"], "previa")); ficha(p["id"], capturas=True)
        except Exception as e: diga("  As capturas não foram enviadas:", e)
    AGORA["etapa"] = "montando"; largura = largura_de(p); reuso = {int(x["n"]): (x["de"], int(x["m"])) for x in p.get("reuso") or [] if re.fullmatch(r"[0-9a-f]{32}", str(x["de"]))}
    # as que ficaram prontas numa vez anterior (a Central parou para se atualizar, desligou ou falhou depois) são aproveitadas, deste ou de outro computador
    # A ficha pode ter se perdido na pasta compartilhada: vale o arquivo, inteiro e na resolução deste pedido (a pasta é do pedido: a cena é a mesma)
    f0 = ficha(p["id"]); t0 = f0.get("tempos") or {}; feitas = {}
    for dd in [local(p["id"], False), *reversed(pastas(p["id"]))]:  # a cópia do cálculo, neste computador; a pasta deste computador por último: vale mais
        for k in range(1, int(p["vistas"]) + 1):
            a = os.path.join(dd, f"imagem-{k}.jpg")
            if k not in reuso and jpeg_ok(a) and na_resolucao(a, largura_vista(p["id"], k, largura)): feitas[k] = a
    [insistir(lambda f=f: os.remove(f)) for f in fotos(p["id"]) if e_minha(os.path.dirname(f), d) and int(re.search(r"-(\d+)\.jpg$", f)[1]) not in feitas]  # apaga só as deste computador
    for k, a in feitas.items():
        if not e_minha(os.path.dirname(a), d):
            for x in (f"limpa-{k}.jpg", f"mini-{k}.jpg", f"imagem-{k}.jpg"):
                o = os.path.join(os.path.dirname(a), x)
                if os.path.exists(o):
                    with open(o, "rb") as h: gravar(os.path.join(d, x), h.read())
    AGORA["tempos"] = {str(k): t0.get(str(k), 0.1) for k in sorted(feitas)}; ficha(p["id"], tempos=dict(AGORA["tempos"]))
    if feitas: anotar("aviso", f"{len(feitas)} de {p['vistas']} imagens já tinham ficado prontas antes e foram aproveitadas", p)
    for k in feitas:  # avisa o servidor que estão prontas, para nenhum outro computador ajudar justamente nelas
        try:
            if n.rpc("reservar_vista", p_id=p["id"], p_n=k): n.rpc("terminar_vista", p_id=p["id"], p_n=k, p_ok=True, p_tamanho=os.path.getsize(os.path.join(d, f"imagem-{k}.jpg")))
        except Exception as e: diga("  Sem avisar das imagens já prontas:", e); break
    if reuso: aproveitar(p, n, reuso, largura)
    novas = [k for k in range(1, int(p["vistas"]) + 1) if k not in reuso and k not in feitas]
    parcial(p)  # as aproveitadas de outro pedido já contam
    if novas:
        renderizar(p, cena, d, largura, novas, perguntar=reservar(n, p), pronta=lambda k: parcial(p))
        if ATUALIZAR["pedida"]: raise ParaAtualizar()
        esperar_ajuda(p, n, cena, d, largura)
    if PARCIAL.get(p["id"]): PARCIAL.pop(p["id"]).join(600)  # o e-mail das primeiras termina antes de assinar todas de novo
    if REDE["fora"]: recuperar(p, d, range(1, int(p["vistas"]) + 1)); esperar_pasta(p)
    l = fotos(p["id"])
    if len(l) != int(p["vistas"]): raise RuntimeError(f"saíram {len(l)} de {p['vistas']} imagens")
    assinar(p, l, "Imagem renderizada no Blender a partir do modelo 3D"); gravar(os.path.join(d, "pronto"), b""); return fotos(p["id"])
def rodar(programa, *a):
    prog = blender(); return [*prog, *([] if prog == [sys.executable] else ["--background", "--factory-startup", "--python-exit-code", "1", "--python"]), os.path.join(AQUI, programa), "--", *a]
def aproveitar(p, n, reuso, largura):
    """Imagens que outra pessoa do mesmo link já pediu: recebem a legenda e os dados deste pedido, sem novo cálculo."""
    faltam = {}
    for k, (de, m) in reuso.items():
        if not achar(de, f"limpa-{m}.jpg"): faltam.setdefault(de, set()).add(m)
    for de, ms in faltam.items():  # o pedido de origem foi cancelado antes, ou a pasta foi limpa: calcula com a cena dele
        a = os.path.join(local(de), "cena.gz")
        if not os.path.exists(a):
            try: b = buscar_cena({"id": de, "arquivo": de + "/cena"}, n)
            except Exception as e: raise RuntimeError(f"a imagem aproveitada do pedido {de[:6]} não existe mais e o modelo dela também não: {e}")
            gravar(a, b)
        diga(f"  Calculando {len(ms)} vista(s) do pedido {de[:6]}, que servem para este"); base_de = max(largura, int(ficha(de).get("largura") or 0)); renderizar(p, a, pasta(de), base_de, sorted(ms), {m: k for k, (x, m) in reuso.items() if x == de}, larguras={m: largura_vista(de, m, base_de) for m in ms}); [os.remove(f) for m in ms for f in [os.path.join(pasta(de), f"imagem-{m}.jpg")] if os.path.exists(f)]
    d = da_espera(pasta(p["id"])) if REDE["fora"] else pasta(p["id"]); os.makedirs(d, exist_ok=True); lista = [{"n": k, "marca": not sem_marca(p), "base": achar(de, f"limpa-{m}.jpg"), "legenda": next((x for x in [os.path.join(d, f"legenda-{k}.png")] if os.path.exists(x)), None), "largura": largura_vista(p["id"], k, largura), "destino": os.path.join(d, f"imagem-{k}.jpg"), "mini": os.path.join(d, f"mini-{k}.jpg")} for k, (de, m) in reuso.items()]
    a = os.path.join(d, "aproveitar.json"); gravar(a, json.dumps(lista).encode()); r = subprocess.run(rodar("montar.py", a), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace", timeout=900, env={**os.environ, "PYTHONIOENCODING": "utf-8"}, **({"creationflags": 0x00004000} if os.name == "nt" else {})); os.remove(a)
    if r.returncode or any(not os.path.exists(x["destino"]) for x in lista): raise RuntimeError("não consegui aproveitar as imagens já prontas: " + r.stdout[-300:])
    for x in lista: AGORA["tempos"][str(x["n"])] = 0.1
    ficha(p["id"], tempos=AGORA["tempos"], repetidas=len(lista)); anotar("aviso", f"{len(lista)} de {p['vistas']} imagens aproveitadas: já tinham sido calculadas para outra pessoa do mesmo link", p)
def reservar(n, p):
    """Antes de cada imagem, o dono do pedido a reserva: a que outro computador já pegou para ajudar fica com ele."""
    def f(k):
        if ATUALIZAR["pedida"]: return "fim"  # a Central vai se atualizar: termina a imagem que estava calculando e para
        try: return "sim" if n.rpc("reservar_vista", p_id=p["id"], p_n=k) else "nao"
        except Exception as e:
            if getattr(e, "codigo", 0) != 404: diga("  Sem reservar a imagem no servidor; calculando assim mesmo:", e)
            return "sim"  # banco sem a base_16, ou fora do ar: quem ajuda também não consegue reservar
    return f
def recuperar(p, d, ks):
    """A pasta das imagens caiu: as que já estavam lá voltam da cópia do cálculo, para a reserva, e o pedido segue."""
    for k in ks:
        if not existe(os.path.join(d, f"imagem-{k}.jpg")) and jpeg_ok(os.path.join(local(p["id"], False), f"imagem-{k}.jpg")):
            copiar(local(p["id"], False), d, k)
def esperar_pasta(p):
    """Falta alguma imagem que só está na pasta das imagens (a de outro computador, por exemplo): espera a pasta voltar, em vez de calcular de novo."""
    fim = time.time() + 2 * 3600
    while REDE["fora"] and len(fotos(p["id"])) < int(p["vistas"]) and time.time() < fim:
        if AGORA["parar"]: raise Cancelado()
        if ATUALIZAR["pedida"]: raise ParaAtualizar()
        AGORA.update(etapa="aguardando", aguarda="a pasta das imagens voltar", parte=0.0); ACORDA.wait(5); ACORDA.clear()
def copiar(de, para, k):
    """Leva as imagens prontas do trabalho deste computador para a pasta compartilhada, cada uma de uma vez."""
    criar(para)
    for x in (f"limpa-{k}.jpg", f"mini-{k}.jpg", f"esmaecida-{k}-1.jpg", f"esmaecida-{k}-2.jpg", f"imagem-{k}.jpg"):  # a imagem por último: quem espera olha para ela
        a = os.path.join(de, x)
        if os.path.exists(a):
            with open(a, "rb") as f: gravar(os.path.join(para, x), f.read())
def renderizar(p, cena, d, largura, so=None, nomes=None, perguntar=None, pronta=None, ambiente=None, larguras=None):
    """so: números das vistas a calcular; nomes: o número de cada uma neste pedido, quando a cena é de outro.
    perguntar(k): "sim", "nao" ou "fim" antes de cada imagem; com ele o Blender trabalha na pasta deste computador e cada imagem pronta vai para d. pronta(k): depois de copiada."""
    global PROCESSO
    if not perguntar and REDE["fora"]: d = da_espera(d); os.makedirs(d, exist_ok=True)
    saida = local(p["id"]) if perguntar else d; feitas = []
    cmd = rodar("render.py", cena, saida, ARQ, str(largura), *([",".join(map(str, so))] if so else []))
    if not (ambiente or {}).get("IMAGENS_ORDEM"): ficha(p["id"], feita=int(largura))
    if ATUALIZAR.get("ja"): raise ParaAtualizar()
    if AGORA["parar"]: raise Cancelado()
    prazo = max(1, float(CF.get("limite_minutos", 330)) * 60); limite = time.time() + prazo; t = [time.time(), False]; ult = []
    with open(os.path.join(saida, "registro.txt"), "w", encoding="utf-8") as reg:
        PROCESSO = q = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.PIPE if perguntar else None, text=True, encoding="utf-8", errors="replace", env={**os.environ, "PYTHONIOENCODING": "utf-8", **({"IMAGENS_PERGUNTAR": "1"} if perguntar else {}), **({"IMAGENS_ESMAECER": "1"} if avalia_vizinhanca(p) else {}), **({"IMAGENS_SEM_MARCA": "1"} if sem_marca(p) else {}), "IMAGENS_LARGURAS": json.dumps(larguras if larguras is not None else {k: w for k, w in enumerate(recursos(p["id"])["larguras"], 1)}), **(ambiente or {})}, **({"creationflags": 0x00004000} if os.name == "nt" else {}))  # Windows: prioridade abaixo da normal; fecha junto com a janela do programa
        relogio = threading.Timer(prazo, q.kill); relogio.daemon = True; relogio.start()
        try:
            for l in q.stdout:
                l = l.rstrip()
                if not l: continue
                reg.write(l + "\n"); reg.flush(); ult = [*ult[-2:], l]
                if l.startswith(("IMAGENS vista ", "IMAGENS pronta ")):  # o limite é de cada imagem, não do pedido inteiro
                    relogio.cancel(); limite = time.time() + prazo; relogio = threading.Timer(prazo, q.kill); relogio.daemon = True; relogio.start()
                if perguntar and l.startswith("IMAGENS posso "):
                    k = int(l.split()[2]); r_ = "fim" if AGORA["parar"] else perguntar(k)
                    if r_ == "sim": feitas.append(k)
                    q.stdin.write(r_ + "\n"); q.stdin.flush(); continue
                if perguntar and l.startswith("IMAGENS pronta "):
                    k = int(l.split()[2]); copiar(saida, d, k)
                    if pronta: pronta(k)
                try: ouvir(l, p, t, nomes)
                except (ValueError, IndexError): pass
            r = q.wait()
        finally:
            relogio.cancel(); PROCESSO = None
            if q.poll() is None: q.kill()
    if ATUALIZAR.get("ja"): raise ParaAtualizar()  # "Atualizar agora" parou o Blender no meio da imagem
    if AGORA["parar"]: raise Cancelado()
    if REDE["fora"]: recuperar(p, d, feitas)
    if r or any(not existe(os.path.join(d, f"imagem-{k}.jpg")) for k in (feitas if perguntar else so or range(1, int(p["vistas"]) + 1))): raise RuntimeError(("passou do tempo limite" if time.time() >= limite else "o Blender não terminou: " + " | ".join(ult))[-400:])
def esperar_ajuda(p, n, cena, d, largura):
    """As imagens que outro computador pegou para ajudar chegam pela pasta compartilhada. Se ele parar, ou a imagem não chegar, este computador as calcula."""
    total = int(p["vistas"]); falhas = 0
    while True:
        if AGORA["parar"]: raise Cancelado()
        if ATUALIZAR["pedida"]: raise ParaAtualizar()
        try: partes = {int(x["n"]): x for x in n.rpc("partes_imagens", p_id=p["id"])}; falhas = 0
        except Exception as e:
            if getattr(e, "codigo", 0) == 409: raise Cancelado()  # base_24: o pedido foi cancelado fora deste computador
            if getattr(e, "codigo", 0) == 404: partes = {}  # banco sem a base_16: ninguém ajudou
            else:
                falhas += 1
                if falhas > 30: raise RuntimeError(f"sem resposta do servidor para saber das imagens de outro computador: {e}")
                time.sleep(10); continue
        tem = set()
        for a in fotos(p["id"]):
            k = int(re.search(r"-(\d+)\.jpg$", a)[1]); x = partes.get(k)
            try:
                if not x or x["eu"] or x["estado"] != "pronta" or not x.get("tamanho") or os.path.getsize(a) == int(x["tamanho"]): tem.add(k)  # a de outro só vale inteira
            except OSError: pass
        faltam = [k for k in range(1, total + 1) if k not in tem]
        for a in fotos(p["id"]):  # as de quem ajudou vêm para a pasta deste computador assim que chegam inteiras: o e-mail sai daqui, com os dados do pedido
            k = int(re.search(r"-(\d+)\.jpg$", a)[1])
            if not e_minha(os.path.dirname(a), d) and k in tem:
                for x in (f"limpa-{k}.jpg", f"mini-{k}.jpg", f"imagem-{k}.jpg"):
                    o = os.path.join(os.path.dirname(a), x)
                    if os.path.exists(o):
                        with open(o, "rb") as h: gravar(os.path.join(d, x), h.read())
        parcial(p)
        if not faltam: AGORA.pop("pede", None); return
        t = ficha(p["id"]).get("tempos") or {}; AGORA["tempos"].update({k: v for k, v in t.items() if int(k) in tem and k not in AGORA["tempos"]})
        dela = [k for k in faltam if partes.get(k) and not partes[k]["eu"] and partes[k]["estado"] == "pronta"]; ha = lambda k: partes[k].get("pronta_ha") or 0
        AGORA["pede"] = [k for k in dela if REDE["fora"] or ha(k) > 120]  # vai no aviso de andamento
        if [k for k in dela if (REDE["fora"] or ha(k) > 30) and receber(n, p, k, d, partes[k].get("tamanho"))]: continue
        assumir = []
        for k in faltam:
            x = partes.get(k)
            if not x or x["eu"]: assumir.append(k)  # devolvida por quem ajudava, ou deste e não chegou à pasta
            elif x["estado"] == "fazendo" and ((x.get("visto") or 1e9) > 180 or x["ha"] > 3 * 3600): assumir.append(k)  # quem ajudava parou
            elif x["estado"] == "pronta" and (x.get("pronta_ha") or 0) > (3600 if REDE["fora"] else 1200): assumir.append(k)  # pronta há 20 minutos e não chegou pela pasta
        if assumir:
            for k in assumir:
                x = partes.get(k)
                if x and not x["eu"]: n.rpc("liberar_vista", p_id=p["id"], p_n=k); anotar("aviso", f"A imagem {k} estava com {x.get('computador') or 'outro computador'}, que parou: calculando aqui", p)
            renderizar(p, cena, d, largura, assumir, perguntar=reservar(n, p)); continue
        quem = sorted({partes[k].get("computador") or "outro computador" for k in faltam if k in partes})
        AGORA.update(etapa="aguardando", aguarda=", ".join(quem), parte=0.0); ACORDA.wait(5); ACORDA.clear()
def fila_esperando():
    return any(x.get("estado") == "fila" for x in LISTA["pedidos"] or [])
def ja_tem(p, k):
    """A imagem k já está na pasta compartilhada, inteira e na resolução pedida."""
    try: return any(jpeg_ok(a) and na_resolucao(a, largura_vista(p["id"], k, largura_de(p))) for a in [os.path.join(d, f"imagem-{k}.jpg") for d in pastas(p["id"])])
    except OSError: return False
def ajudar(n):
    """Sem pedido na fila, ajuda no de outro computador: calcula as últimas imagens dele, uma por vez, e as deixa na pasta compartilhada. O e-mail continua com o dono."""
    global AGORA
    if CF.get("ajudar", True) is False: return False
    try: r = n.rpc("ajudar_imagens")
    except RuntimeError as e:
        if getattr(e, "codigo", 0) == 404: return False  # banco sem a base_16
        raise
    p = r.get("pedido")
    if not p: return False
    k0 = int(r["n"]); minhas = {k0: False}; qual = r.get("qualidade") or []
    if ja_tem(p, k0):  # ficou pronta numa vez anterior: o dono do pedido vai aproveitar
        try: n.rpc("terminar_vista", p_id=p["id"], p_n=k0, p_ok=False)
        except Exception as e: diga("  Devolvendo a imagem ao dono do pedido:", e)
        return False
    AGORA = {**p, "etapa": "baixando", "imagem": k0, "parte": 0.0, "tempos": {}, "desde": time.time(), "parar": False, "ajuda": True, "auxilio": True}; acordado(True)
    anotar("aviso", f"Ajudando {p.get('dono') or 'outro computador'} no pedido dele, a partir da imagem {k0} de {p['vistas']}", p)
    def pergunta(k):
        if k == k0: return "sim"
        if PAUSA.is_set() or fila_esperando() or ATUALIZAR["pedida"]: return "fim"  # a fila vem antes; e a atualização
        try: ok = (n.rpc("ajudar_imagens", p_id=p["id"], p_n=k) or {}).get("pedido") is not None
        except Exception: return "fim"
        if ok and ja_tem(p, k): minhas[k] = False; return "nao"  # já estava pronta: volta para o dono no fim
        if ok: minhas[k] = False; AGORA["imagem"] = k; return "sim"
        return "fim"  # do fim para o começo: as de antes são do dono
    def pronta(k):
        minhas[k] = True; a = os.path.join(pasta(p["id"]), f"imagem-{k}.jpg")
        if onde(a) != a: threading.Thread(target=avisar_depois, args=(n, p, k, a, any(c.get("nome") == p.get("dono") and (c.get("andamento") or {}).get("passa") for c in outras())), daemon=True).start(); return  # está na reserva: vai pelo Supabase; sem isso, o dono só é avisado quando ela chegar à pasta
        t = os.path.getsize(a)
        for v in range(5):
            try: n.rpc("terminar_vista", p_id=p["id"], p_n=k, p_ok=True, p_tamanho=t); return
            except Exception as e: diga("  Avisando o dono do pedido de novo:", e); time.sleep(5 * (v + 1))
        minhas[k] = False  # sem aviso, ela volta para o dono no fim
    try:
        dono = any(c.get("nome") == p.get("dono") and (c.get("andamento") or {}).get("cena") for c in outras())
        cena = baixar_cena(p, n, ESPERA_CENA if dono and pasta_comum() and time.time() - COPIAS["falhou"] > 1800 else 0); AGORA["etapa"] = "montando"
        amb = {"IMAGENS_ORDEM": "desc", **({"IMAGENS_AMOSTRAS": str(int(qual[0]))} if len(qual) > 0 else {}), **({"IMAGENS_LIMIAR": str(float(qual[1]))} if len(qual) > 1 else {})}
        renderizar(p, cena, pasta(p["id"]), largura_de(p), list(range(k0, 0, -1)), perguntar=pergunta, pronta=pronta, ambiente=amb)
        anotar("aviso", f"Ajuda terminada: {sum(minhas.values())} imagem(ns) para o pedido de {p.get('dono') or 'outro computador'}", p)
    except Cancelado:
        if not AGORA.get("acabou"): anotar("aviso", "Ajuda interrompida", p)
    except ParaAtualizar: anotar("aviso", "Ajuda interrompida para a Central se atualizar", p)
    except Exception as e: anotar("falha", f"A ajuda falhou: {e}", p)
    finally:
        for k, ok in minhas.items():
            if not ok:
                try: n.rpc("terminar_vista", p_id=p["id"], p_n=k, p_ok=False)  # volta para o dono
                except Exception: pass
        guardar_cena(p["id"], AGORA.get("acabou")); AGORA = None; acordado(False)
    return True
def guardar_cena(id_, acabou):
    """Quem ajudou pode ser chamado de novo para o mesmo pedido: a cena fica até ele terminar, em vez de ser baixada a cada vez. O resto do cálculo sai."""
    d = local(id_, False)
    if acabou or not os.path.exists(os.path.join(d, "cena.gz")): shutil.rmtree(d, ignore_errors=True); return
    for x in os.listdir(d):
        a = os.path.join(d, x)
        if re.fullmatch(r"cena\.gz|vistas\.json|(previa|imagem|limpa|mini)-\d{1,2}\.jpg|legenda-\d{1,2}\.png", x): continue
        try: shutil.rmtree(a, ignore_errors=True) if os.path.isdir(a) else os.remove(a)
        except OSError: pass
    try: gravar(os.path.join(d, "ajudou"), b"")
    except OSError: pass
def avisar_depois(n, p, k, a, passa=False):
    """A imagem feita para ajudar ficou na reserva, com a pasta fora do ar: manda pelo Supabase, se o dono sabe receber, ou avisa o dono quando ela chegar à pasta."""
    for v in range(4 if passa else 0):
        try:
            t = passar(n, p["id"], k)
            if t: n.rpc("terminar_vista", p_id=p["id"], p_n=k, p_ok=True, p_tamanho=t); return
            break
        except Exception as e: diga("  A imagem não foi enviada pelo Supabase:", e); time.sleep(5 * (v + 1))
    fim = time.time() + 3 * 3600
    while time.time() < fim:
        time.sleep(5)
        try:
            if not REDE["fora"] and onde(a) == a and jpeg_ok(a): n.rpc("terminar_vista", p_id=p["id"], p_n=k, p_ok=True, p_tamanho=os.path.getsize(a)); return
        except Exception as e: diga("  Avisando o dono do pedido de novo:", e)
def acordado(sim):
    """O Windows não dorme no meio de um cálculo."""
    if os.name == "nt":
        try: import ctypes; ctypes.windll.kernel32.SetThreadExecutionState(0x80000001 if sim else 0x80000000)
        except Exception: pass
def atender(n):
    global AGORA
    try: r = n.rpc("pegar_imagens", p_aproveita=True)
    except RuntimeError as e:
        if getattr(e, "codigo", 0) != 404: raise
        r = n.rpc("pegar_imagens")  # banco sem a base_12
    p = r.get("pedido")
    if r.get("apagar"): n.apagar(r["apagar"])
    if not p: return False
    t0 = time.time(); AGORA = {**p, "etapa": "baixando", "imagem": 0, "parte": 0.0, "tempos": {}, "desde": t0, "parar": False}
    try: fazer(n, p, t0)
    finally: AGORA = None; acordado(False)
    return True
def devolver(n, id_, erro):
    """Volta para a fila, ou desiste na terceira vez. Sem resposta do servidor, fica para o próximo soltar()."""
    for v in range(4):
        try: return n.rpc("terminar_imagens", p_id=id_, p_ok=False, p_erro=erro[:500])
        except Exception as e: diga("  Avisando o servidor de novo:", e); time.sleep(5 * (v + 1))
    return "fila"
def soltar(n, primeira):
    """Um pedido que consta como deste computador, sem ninguém cuidando dele, volta para a fila: o programa foi fechado ou algo falhou no meio."""
    dizer(n)
    if time.time() - COMPS["dupla"] < 120: return  # outro computador com a mesma conta: o pedido pode ser dele
    if COMPS["velho"] and not primeira: return
    for p in n.rpc("fila_imagens"):
        if p["estado"] != "fazendo" or not p.get("meu"): continue
        f = ficha(p["id"])
        if f.get("estado") == "pronto": n.rpc("terminar_imagens", p_id=p["id"], p_ok=True); continue
        if primeira: n.rpc("refazer_imagens", p_id=p["id"])  # fechar o programa não gasta tentativa
        else: devolver(n, p["id"], f.get("erro") or "interrompido")
        ficha(p["id"], estado="fila"); anotar("aviso", "Estava parado e voltou para a fila", p)
def fazer(n, p, t0):
    ficha(p["id"], **{**{k: v for k, v in p.items() if k != "arquivo"}, "estado": "fazendo", "maquina": MAQ, "inicio": t0, "erro": None}); acordado(True)
    anotar("inicio", f"Começou: {p['vistas']} imagem(ns) para {p['email']}" + (f", tentativa {p['tentativa']}" if p["tentativa"] > 1 else ""), p)
    try:
        l = calcular(p, n); AGORA["etapa"] = "enviando"
        if not ficha(p["id"]).get("dono_recebeu"):
            ja = set(ficha(p["id"]).get("parcial") or []); resto = [a for a in l if int(re.search(r"(\d+)\.jpg$", a)[1]) not in ja]
            if not ja: enviar(p, l)
            elif resto: enviar(p, resto, modo=("resto", len(ja)))  # as primeiras já foram
            ficha(p["id"], dono_recebeu=True)
        enviar_opcoes(p); enviar_plateia(p, l); filmar(p, n)
    except Cancelado:
        ficha(p["id"], estado="falhou", erro="Cancelado no painel", fim=time.time()); anotar("cancelado", "Pedido cancelado", p)
    except ParaAtualizar:  # volta para a fila sem gastar tentativa; as imagens prontas ficam e são aproveitadas por quem pegar o pedido
        try: n.rpc("refazer_imagens", p_id=p["id"])
        except Exception as e: diga("  O pedido não voltou para a fila agora:", e)  # volta quando a Central abrir de novo
        ficha(p["id"], estado="fila"); anotar("aviso", f"Pedido devolvido à fila com {len(AGORA['tempos'])} de {p['vistas']} imagens prontas, para a Central se atualizar; elas serão aproveitadas", p)
    except Exception as e:
        fim = devolver(n, p["id"], str(e)); ficha(p["id"], estado=fim or "falhou", erro=str(e)[:500], fim=time.time()); anotar("falha", f"Falhou: {e}", p, final=fim != "fila")
        if fim == "falhou" and CF["email"].get("avisar"):
            try:
                m = EmailMessage(); m["Subject"] = "Um pedido de imagens falhou"; m["From"] = CF["email"]["remetente"]; m["To"] = CF["email"]["avisar"]; m.set_content(f"Pedido {p['id']} de {p['email']} ({p['titulo']}):\n\n{e}")
                with correio() as s: s.send_message(m)
            except Exception as e2: diga("  E o aviso não foi enviado:", e2)
        if fim == "fila" and p["tentativa"] >= 3: anotar("aviso", "Falhou três vezes aqui e passou para outro computador", p)  # base_15: este computador não o pega de novo
        elif fim == "fila": AGORA["etapa"] = "esperando"; ACORDA.wait(min(900, 60 * p["tentativa"])); ACORDA.clear()  # um servidor fora do ar não gasta as três tentativas de uma vez
    else:
        shutil.rmtree(local(p["id"], False), ignore_errors=True)
        try: os.remove(os.path.join(pasta(p["id"]), "cena.gz"))  # a cópia para as outras Centrais
        except OSError: pass
        ficha(p["id"], estado="pronto", fim=time.time()); anotar("email", f"E-mail enviado para {p['email']}, {tempo(time.time() - t0)} depois de começar", p, s=round(time.time() - t0, 1), n=int(p["vistas"]))
        for v in range(5):  # o e-mail já foi: insiste para o pedido não ser calculado de novo
            try: n.rpc("terminar_imagens", p_id=p["id"], p_ok=True); n.apagar([p["arquivo"]]); break
            except Exception as e: diga("  Avisando o servidor de novo:", e); time.sleep(5 * (v + 1))

# ---------------------------------------------------------------- a fila
MARCA = {"fila": None, "guardadas": None, "visto": 0.0}  # base_30: vem no aviso de andamento e muda quando a fila ou as imagens guardadas mudam
LIDA_F, LIDA_G, VAZIA = ({"marca": None, "t": 0.0} for _ in range(3)); FILA_MUDOU = threading.Event()  # a última leitura da fila e das guardadas, e a última vez que não havia o que calcular
def sem_novidade(qual, lida, prazo=300):
    """Nada mudou desde a última leitura: não baixa de novo. Sem marca (banco sem a base_30, internet fora) ou depois do prazo, lê como antes."""
    return MARCA[qual] is not None and time.time() - MARCA["visto"] < 70 and lida["marca"] == MARCA[qual] and time.time() - lida["t"] < prazo
NUVEM = None; LISTA = {"pedidos": None, "visto": 0.0, "erro": "", "velho": False}
def nuvem():
    global NUVEM
    NUVEM = NUVEM or Nuvem(); return NUVEM
def parar_se_cancelado(l):
    """O pedido em cálculo foi cancelado em outro lugar (outro computador ou o banco): para o Blender já, em vez de calcular o que ninguém espera."""
    a = AGORA; p = next((x for x in l if a and x["id"] == a["id"]), None)
    if p and a.get("auxilio") and not a.get("parar") and p["estado"] in ("pronto", "falhou"):  # quem ajuda: o pedido já terminou sem esta imagem
        a.update(parar=True, acabou=True); anotar("aviso", f"O pedido {'terminou' if p['estado'] == 'pronto' else 'foi encerrado'} em {a.get('dono') or 'outro computador'}: parando de ajudar", a); q = PROCESSO
        if q: q.kill()
        ACORDA.set(); return True
    if not p or a.get("parar") or a.get("etapa") == "enviando" or p["estado"] != "falhou" or not str(p.get("erro") or "").startswith("Cancelado"): return False
    a["parar"] = True; anotar("aviso", "O pedido foi cancelado: parando a imagem em cálculo", a); q = PROCESSO
    if q: q.kill()
    ACORDA.set(); return True
def olhar_fila():
    """Para o painel: a fila inteira, com a cena de cada pedido já baixada."""
    while True:
        if preenchido():
            try:
                m = MARCA["fila"]; l = nuvem().rpc("fila_imagens"); LISTA.update(pedidos=l, visto=time.time(), erro="", velho=False); LIDA_F.update(marca=m, t=time.time()); parar_se_cancelado(l)
                for p in l if AGORA and not PAUSA.is_set() else []:  # livre, ela pega o pedido e baixa a cena na hora; pausada, talvez outra o pegue
                    try:
                        if p["estado"] == "fila" and not os.path.exists(os.path.join(local(p["id"], False), "cena.gz")) and not tem_pronto(p["id"]) and (livre_na_pasta() or 0) > 5e9 and (vez_de_baixar() or cena_da_pasta(p["id"], {})): baixar_cena(p, nuvem())
                    except Exception as e: diga(f"  A cena do pedido {p['id'][:6]} não foi baixada antes da hora:", e)  # tenta de novo na vez dele
            except Exception as e:
                if getattr(e, "codigo", 0) == 404: LISTA.update(velho=True, erro="")
                else: LISTA["erro"] = str(e)[:300]
        while True:
            FILA_MUDOU.wait(8); FILA_MUDOU.clear()
            if not sem_novidade("fila", LIDA_F): break
            LISTA.update(visto=time.time(), erro="")
COMPS = {"lista": [], "visto": 0.0, "velho": False, "dupla": 0.0}
def meu_andamento():
    a = atual(contas(time.time() - 30 * 86400)["media"]); r = {"maquina": MAQ, "etapa": "livre", "pausa": PAUSA.is_set(), "placa": PLACA[:80], "versao": VERSAO, "versao_data": data_da_minha()[:40], "ajuda": True, "cena": True, "passa": True, "voz": {"serve": VOZ["serve"] and CF.get("retransmitir_voz", True) is not False}}  # ajuda: este aceita ajuda (base_16)
    if a: r.update(ajudando=bool(a.get("ajuda")), dono=a.get("dono"), qualidade=a.get("qualidade"), aguarda=a.get("aguarda") if a["etapa"] == "aguardando" else None)
    if AGORA and AGORA.get("pede"): r["pede"] = {"id": AGORA["id"], "n": AGORA["pede"][:24]}
    if a: r.update(etapa=a["etapa"], pedido=a["id"], imagem=a["imagem"], vistas=int(a["vistas"]), prontas=len(a["tempos"]), parte=round(a["parte"], 2), pct=round(a["pct"], 3), falta=round(a["falta"]) if a.get("falta") else None)
    return r
def dizer(n):
    """Conta aos outros computadores o que este está fazendo e fica sabendo dos outros."""
    try: r = n.rpc("informar_andamento", p=meu_andamento())
    except RuntimeError as e:
        if getattr(e, "codigo", 0) != 404: raise
        COMPS.update(velho=True); return  # banco sem a base_14
    COMPS.update(lista=r["computadores"], visto=time.time(), velho=False)
    m = r.get("marca") or {}; mudou = m.get("fila") != MARCA["fila"]; MARCA.update(fila=m.get("fila"), guardadas=m.get("guardadas"), visto=time.time())
    if mudou:
        FILA_MUDOU.set()
        if not AGORA: ACORDA.set()  # calculando, não: encurtaria a espera entre uma tentativa e outra
    atender_pede()
    if r.get("voz") and VOZ["serve"] and CF.get("retransmitir_voz", True) is not False: VOZ["chamou"].set()  # base_26: alguém no Tour virtual precisa de uma ponte
    c = r.get("comando") or {}  # base_17: outra Central pediu para pausar ou continuar este computador
    if c.get("acao") == "pausar" and not PAUSA.is_set(): PAUSA.set(); anotar("aviso", f"Pausado a pedido de {c.get('de') or 'outro computador'}: o pedido em andamento termina e os outros esperam")
    elif c.get("acao") == "continuar" and PAUSA.is_set(): PAUSA.clear(); ACORDA.set(); anotar("aviso", f"Voltou a atender a fila a pedido de {c.get('de') or 'outro computador'}")
    if r.get("antes") and r["antes"] != MAQ: COMPS["dupla"] = time.time()
def contar():
    while True:
        if preenchido():
            try: dizer(nuvem())
            except Exception as e: diga("  Os outros computadores não foram avisados:", e)
        time.sleep(20 if MARCA["fila"] else 10)  # mais que isso, não: o Tour virtual conta com a Central para a ponte de voz se ela falou há menos de 45 s
def trabalhar():
    avisou = ""; largados = True; solto = 0.0; threading.Thread(target=contar, daemon=True).start(); threading.Thread(target=voz, daemon=True).start()
    while True:
        fez = False
        try: aplicar_depois()
        except Exception as e: anotar("aviso", f"A configuração guardada não foi aplicada: {e}")
        tentar_atualizar()
        parado = any(p["estado"] == "fazendo" and p.get("meu") for p in LISTA["pedidos"] or [])  # consta como deste computador, que está livre: soltar() resolve
        if preenchido() and not ATUALIZAR["pedida"] and (largados or parado or not sem_novidade("fila", VAZIA)):
            try:
                n = nuvem(); m = MARCA["fila"]
                if PAINEL and (largados or time.time() - solto > 60): soltar(n, largados); solto = time.time()
                largados = False
                if not PAUSA.is_set():
                    informar(n)
                    with MUDANDO: fez = atender(n)
                    if not fez and not PAUSA.is_set():
                        with MUDANDO: fez = ajudar(n)
                    if not fez: VAZIA.update(marca=m, t=time.time())
                if avisou: avisou = ""; anotar("aviso", "Voltou ao normal")
            except KeyboardInterrupt: raise
            except Exception as e:
                largados = largados and getattr(e, "codigo", 0) != 404
                t = f"Sem resposta do servidor: {e}" if hasattr(e, "codigo") or isinstance(e, (urllib.error.URLError, TimeoutError, ConnectionError)) else f"Algo deu errado neste computador: {e}"
                if t != avisou: avisou = t; anotar("aviso", t)
        if not fez and not PAUSA.is_set() and not ATUALIZAR["pedida"]:  # não depende do servidor: a cena e a fila destas imagens estão neste computador
            try:
                with MUDANDO: fez = refazer(None)
            except Exception as e: anotar("aviso", f"Algo deu errado ao procurar imagens que faltam: {e}")
        if not fez:
            if "--uma-vez" in args: return
            try: faxina()
            except OSError: pass
            ACORDA.wait(max(5, float(CF.get("intervalo_segundos", 60)) if not PAINEL else min(20, float(CF.get("intervalo_segundos", 20))))) and VAZIA.update(t=0.0); ACORDA.clear()

# ---------------------------------------------------------------- ponte de voz do Tour virtual (base_26)
# Quando dois participantes não conseguem se ligar diretamente, este computador encaminha os pacotes de um para o outro. Só liga para fora:
# nenhuma porta é aberta no roteador. Os pacotes passam como vieram, cifrados de um navegador ao outro; daqui não dá para ouvir.
STUN = [("stun.cloudflare.com", 3478), ("stun.l.google.com", 19302), ("stun1.l.google.com", 19302)]
VOZ = {"serve": False, "motivo": "", "visto": 0.0, "testando": False, "pontes": {}, "chamou": threading.Event(), "total": 0, "bytes": 0, "velho": False}
def servidores_stun(): return [tuple(x) for x in CF.get("stun") or STUN]
def eh_stun(b): return len(b) >= 20 and b[0] < 4 and b[4:8] == b"\x21\x12\xa4\x42"
def endereco_stun(b, tid):
    """O endereço com que este computador aparece na internet, na resposta de um servidor STUN (RFC 8489)."""
    if not eh_stun(b) or b[:2] != b"\x01\x01" or b[8:20] != tid: return None
    i = 20
    while i + 4 <= len(b):
        t, n = struct.unpack("!HH", b[i:i + 4]); v = b[i + 4:i + 4 + n]
        if t == 0x0020 and n >= 8 and v[1] == 1: return ".".join(str(x ^ y) for x, y in zip(v[4:8], b"\x21\x12\xa4\x42")), struct.unpack("!H", v[2:4])[0] ^ 0x2112
        i += 4 + n + (-n % 4)
    return None
def perguntar_stun(s, servidores, prazo=2.5):
    """[(ip, porta), …] na ordem em que respondem: um por servidor."""
    espera, r, fim, vez = {}, [], time.time() + prazo, 0.0
    for h, p in servidores:
        try: espera[secrets.token_bytes(12)] = (socket.gethostbyname(h), p)
        except OSError: pass
    while espera and time.time() < fim:
        if time.time() > vez:  # um pacote pode se perder: repete
            vez = time.time() + .6
            for tid, a in espera.items():
                try: s.sendto(b"\x00\x01\x00\x00\x21\x12\xa4\x42" + tid, a)
                except OSError: pass
        s.settimeout(.2)
        try: b, _ = s.recvfrom(2048)
        except (TimeoutError, OSError): continue
        for tid in [*espera]:
            e = endereco_stun(b, tid)
            if e: r.append(e); espera.pop(tid)
    return r
def porta_udp(): s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("0.0.0.0", 0)); return s
def ip_local():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try: s.connect(("192.0.2.1", 9)); return s.getsockname()[0]  # não manda nada: só diz por qual placa sairia
    except OSError: return ""
    finally: s.close()
def testar_ponte():
    """Este computador serve de ponte? Serve se o roteador mantém a mesma porta para destinos diferentes."""
    VOZ["testando"] = True
    try:
        s = porta_udp()
        try: r = perguntar_stun(s, servidores_stun())
        finally: s.close()
        if not r: ok, t = False, "A internet daqui não deixa passar este tipo de ligação (UDP). O roteador, o antivírus ou o provedor bloqueia."
        elif len(r) < 2: ok, t = False, "Só um servidor de teste respondeu; não deu para concluir. Tente de novo em alguns minutos."
        elif len(set(r)) > 1: ok, t = False, "O roteador ou o provedor troca a porta a cada destino, e as pessoas não conseguiriam chegar até aqui. O bate-papo e a voz pelo servidor continuam funcionando."
        else: ok, t = True, "Este computador pode retransmitir a voz."
        VOZ.update(serve=ok, motivo=t, visto=time.time())
    except OSError as e: VOZ.update(serve=False, motivo=f"O teste não pôde ser feito: {e}", visto=time.time())
    finally: VOZ["testando"] = False
    return {"serve": VOZ["serve"], "motivo": VOZ["motivo"]}
def publico(ip):
    try: a = ipaddress.ip_address(ip)
    except ValueError: return False
    return a.is_global and not a.is_multicast
class Ponte:
    """Duas portas: por uma fala o lado A, pela outra o lado B. O que chega numa sai pela outra, para quem falou por último ali."""
    def __init__(s, id_): s.id, s.t0, s.vivo, s.s, s.quem, s.furos, s.pronta, s.soma, s.seg = id_, time.time(), time.time(), [porta_udp(), porta_udp()], [None, None], [[], []], None, 0, 0
    def abrir(s):
        l = ip_local(); r = []
        for x in s.s:
            e = perguntar_stun(x, servidores_stun()[:2], 1.5); x.setblocking(False)
            r.append([f"{i}:{p}" for i, p in dict.fromkeys(e)][:1] + ([f"{l}:{x.getsockname()[1]}"] if l else []))
        s.pronta = {"id": s.id, "a": r[0], "b": r[1]}; return s
    def furar(s, a, b):
        for k, l in enumerate((a, b)):
            for e in (l or [])[:6]:
                ip, _, p = str(e).rpartition(":")
                if (publico(ip) or CF.get("stun_local")) and 1023 < int(p) < 65536 and (ip, int(p)) not in s.furos[k]: s.furos[k].append((ip, int(p)))
    def bater(s):
        """Um pacote para fora faz o roteador aceitar a resposta daquele endereço."""
        for k in (0, 1):
            if s.quem[k]: continue
            for a in s.furos[k][:6]:
                try: s.s[k].sendto(b"\x00", a)
                except OSError: pass
    def chegou(s, k):
        for _ in range(64):
            try: b, de = s.s[k].recvfrom(2048)
            except (BlockingIOError, InterruptedError): return
            except OSError: continue  # no Windows, aviso de que o outro lado fechou a porta
            if de != s.quem[k]:
                if not eh_stun(b): continue  # só quem começa uma ligação pode tomar o lugar
                if any(de == a for a in s.furos[k]) or s.quem[k] is None or b[:2] == b"\x00\x01": s.quem[k] = de
            agora = int(time.time()); s.vivo = time.time()
            if agora != s.seg: s.seg, s.soma = agora, 0
            s.soma += len(b)
            if s.soma > 130_000: continue  # uma voz usa uns 7 kB por segundo; a câmera, 12; a tela compartilhada, 45
            if s.quem[1 - k]:
                try: s.s[1 - k].sendto(b, s.quem[1 - k]); VOZ["bytes"] += len(b)
                except OSError: pass
    def morta(s): return time.time() - s.vivo > (40 if all(s.quem) else 60) or time.time() - s.t0 > 6 * 3600
    def fechar(s):
        for x in s.s: x.close()
def prioridade():
    """As imagens ocupam o processador todo; a voz não pode esperar por elas. O Blender que calcula é outro processo e fica como está."""
    if os.name == "nt":
        try:
            import ctypes
            k = ctypes.windll.kernel32; k.GetCurrentProcess.restype = ctypes.c_void_p; k.SetPriorityClass(ctypes.c_void_p(k.GetCurrentProcess()), 0x8000)
        except Exception as e: diga("  Prioridade da voz:", e)
def atender_voz():
    """Uma conversa curta com o servidor por segundo, só enquanto uma ponte está sendo aberta; fora disso, nenhuma."""
    ps, olhar = VOZ["pontes"], 0.0; prioridade()
    def servidor():
        nonlocal olhar
        n = nuvem(); prontas = [p.pronta for p in [*ps.values()] if p.pronta and not getattr(p, "avisada", False)]
        r = n.rpc("pontes_de_voz", p_prontas=prontas, p_novas=len(ps) < 12)
        for p in [*ps.values()]:
            if p.pronta in prontas: p.avisada = True
        for x in r:
            if x["id"] not in ps and x["id"] not in VISTAS and len(ps) < 14:
                VISTAS.add(x["id"]); p = Ponte(x["id"])
                try: p.abrir()
                except OSError as e: diga("  Ponte de voz:", e); p.fechar(); continue
                ps[x["id"]] = p; VOZ["total"] += 1; olhar = 0
            if x["id"] in ps: ps[x["id"]].furar(x["a"], x["b"])
    VISTAS = set(); novo = threading.Lock(); bate = 0.0
    def conversar():
        try: servidor()
        except Exception as e: diga("  Ponte de voz:", e)
        finally: novo.release()
    while VOZ["chamou"].is_set() or ps:
        abrindo = VOZ["chamou"].is_set() or any(time.time() - p.t0 < 40 and not all(p.quem) for p in [*ps.values()])
        if abrindo and time.time() > olhar and novo.acquire(blocking=False): VOZ["chamou"].clear(); olhar = time.time() + 1; threading.Thread(target=conversar, daemon=True).start()
        if time.time() > bate:
            bate = time.time() + .4
            for i, p in [*ps.items()]:
                p.bater()
                if p.morta(): p.fechar(); ps.pop(i, None)
        m = {x: (p, k) for p in [*ps.values()] for k, x in enumerate(p.s)}
        if not m: time.sleep(.1); continue
        try: l, _, _ = select.select([*m], [], [], .2)
        except (OSError, ValueError): continue
        for x in l: m[x][0].chegou(m[x][1])
def voz():
    """Confere a internet ao abrir e a cada meia hora (o roteador ou o provedor pode mudar) e espera ser chamado."""
    while True:
        if CF.get("retransmitir_voz", True) is not False and time.time() - VOZ["visto"] > 1800: testar_ponte()
        if VOZ["chamou"].wait(20):
            try: atender_voz()
            except Exception as e: diga("  Ponte de voz:", e); time.sleep(2)
def voz_agora(): return {"ligada": CF.get("retransmitir_voz", True) is not False, "serve": VOZ["serve"], "motivo": VOZ["motivo"], "visto": VOZ["visto"] or None, "testando": VOZ["testando"], "agora": sum(1 for p in [*VOZ["pontes"].values()] if all(p.quem)), "total": VOZ["total"], "mb": round(VOZ["bytes"] / 1e6, 2)}

# ---------------------------------------------------------------- o painel (só neste computador)
CHAVE = secrets.token_hex(16); PORTA = int(CF.get("porta_painel") or 8765)
def contas(desde):
    t = [e["s"] for e in HISTORICO if e["tipo"] == "imagem" and e["t"] >= desde]; m = [e for e in HISTORICO if e["tipo"] == "email" and e["t"] >= desde and e.get("s")]
    return {"imagens": len(t), "pedidos": len(m), "media": sum(t) / len(t) if t else None, "menor": min(t, default=None), "maior": max(t, default=None), "pedido": sum(e["s"] for e in m) / len(m) if m else None, "falhas": sum(1 for e in HISTORICO if e["tipo"] == "falha" and e.get("final") and e["t"] >= desde)}
FICHAS = {}
def ficha_rapida(a):
    """A janela olha todas a cada instante: só lê de novo a que mudou."""
    s = os.stat(a); k = (s.st_mtime_ns, s.st_size)
    if FICHAS.get(a, (0,))[0] != k: FICHAS[a] = (k, ler_json(a, 1))
    return FICHAS[a][1]
def atual(media):
    a = AGORA
    if not a: return None
    at = {**a, "tempos": dict(a["tempos"])}; feitos = list(at["tempos"].values()); m = sum(feitos) / len(feitos) if feitos else media
    if m and not at["parte"] and at.get("vez") and at["etapa"] != "filmando": at["parte"] = round(min(.9, (time.time() - at["vez"]) / m), 2)  # enquanto o Cycles não conta: pelo tempo das outras
    total = int(at["vistas"]); feitas = len(at["tempos"]) + (at["parte"] if at["etapa"] == "calculando" else 0)
    if at.get("ajuda"): at["pct"] = at["parte"]; at["falta"] = (1 - at["parte"]) * m if m else None  # quem ajuda: só a imagem atual
    elif at["etapa"] == "filmando": at["pct"] = at["parte"]; at["falta"] = (time.time() - at["vez_filme"]) * (1 - at["parte"]) / at["parte"] if at.get("vez_filme") and at["parte"] > .02 else None
    else: at["pct"] = 1 if at["etapa"] == "enviando" else min(1, feitas / total); at["falta"] = max(0, total - feitas) * m if m else None
    at.pop("arquivo", None); return at
def computadores():
    ha = time.time() - COMPS["visto"]; return [{**c, "visto": c["visto"] + ha, "informou": None if c.get("informou") is None else c["informou"] + ha} for c in COMPS["lista"]] if COMPS["visto"] else []
# ---------------------------------------------------------------- versão
PROGRAMA = ("trabalhador.py", "render.py", "montar.py", "painel.html", "achar-blender.ps1")  # scripts/copy-assets.mjs faz a mesma conta para o site. Sem o iniciar.bat: ele está rodando e não é trocado pela atualização
def versao_de(ler):
    h = hashlib.sha256()
    for a in PROGRAMA: h.update(a.encode() + b"\0" + (ler(a) or b"").replace(b"\r", b"") + b"\0")
    return h.hexdigest()[:12]
def minha_versao():
    """Um código dos arquivos do programa: muda quando qualquer um deles muda. Sem o \r, para não depender de como o Windows guardou as linhas."""
    def ler(a):
        try:
            with open(os.path.join(AQUI, a), "rb") as f: return f.read()
        except OSError: return b""
    return versao_de(ler)
VERSAO = minha_versao(); NOVA = {"versao": "", "data": "", "zip": "", "erro": "", "visto": 0.0}
def data_da_minha():
    """A data da versão instalada, do versao.json que vem no zip (vale só se for desta versão: os arquivos podem ter sido trocados à mão)."""
    try:
        d = json.load(open(os.path.join(AQUI, "versao.json"), encoding="utf-8"))
        if d.get("versao") == VERSAO and d.get("data"): return str(d["data"])
    except (OSError, ValueError): pass
    return NOVA["data"] if NOVA.get("versao") == VERSAO and NOVA.get("data") else ""  # instalada à mão, sem o versao.json: se é a do site, a data é a dele
ATUALIZAR = {"pedida": False, "erro": ""}
PAUSA_GUARDADA = os.path.join(AQUI, "pausada.txt")  # pausada na hora de se atualizar: continua pausada ao abrir de novo
def sem_pausa_guardada():
    try: os.remove(PAUSA_GUARDADA)
    except OSError: pass
def atualizar():
    """Baixa a versão nova do site, confere que é a anunciada, troca os arquivos do programa (o config.json e o iniciar.bat ficam) e fecha.
    O iniciar.bat abre a Central de novo sozinho, em cerca de 30 segundos, sem abrir outra janela."""
    import zipfile
    url = NOVA["zip"]
    if not url or not NOVA["versao"]: raise ValueError("Não há versão nova para baixar.")
    url += ("&" if "?" in url else "?") + "v=" + urllib.parse.quote(NOVA["versao"])  # o site guarda o zip em cache por 10 min: sem isso, logo depois de uma publicação vinha o zip anterior
    with urllib.request.urlopen(urllib.request.Request(url, headers={"Cache-Control": "no-cache"}), timeout=120) as r: z = zipfile.ZipFile(io.BytesIO(r.read()))
    novos = {}
    for i in z.infolist():
        nome = i.filename.split("/", 1)[1] if "/" in i.filename else i.filename
        if not nome or i.is_dir() or "/" in nome or "\\" in nome or nome in ("config.json", "iniciar.bat") or not re.fullmatch(r"[\w.-]+", nome): continue  # só arquivos soltos da pasta; as senhas e o que está rodando ficam
        novos[nome] = z.read(i)
    if versao_de(novos.get) != NOVA["versao"]: raise ValueError("O arquivo baixado não é a versão anunciada; tente de novo mais tarde.")
    for nome, b in novos.items():
        a = os.path.join(AQUI, nome)
        try:
            with open(a, "rb") as f:
                if f.read() == b: continue
        except OSError: pass
        t = a + ".novo"
        with open(t, "wb") as f: f.write(b)
        os.replace(t, a)
    if PAUSA.is_set(): gravar(PAUSA_GUARDADA, b"1")  # pausada antes de atualizar: abre de novo pausada
    anotar("aviso", f"Central atualizada para a versão de {NOVA['data'] or NOVA['versao']}. Abrindo de novo…" + (" Continua pausada." if PAUSA.is_set() else ""))
    sys.stdout.flush(); threading.Timer(1.5, lambda: os._exit(0)).start()  # dá tempo de o painel receber a resposta
def tentar_atualizar():
    """Na hora certa: sem pedido em andamento e sem ninguém trocando a pasta."""
    if not ATUALIZAR["pedida"] or AGORA: return
    with MUDANDO:
        try: atualizar(); ATUALIZAR.update(pedida=False, ja=False)
        except Exception as e: ATUALIZAR.update(pedida=False, ja=False, erro=str(e)[:300], falhou=NOVA["versao"]); anotar("aviso", f"A atualização não deu certo: {e}")  # a automática não insiste na mesma versão
def intervalo_versao():
    """Segundos entre uma consulta e outra: o que estiver nas Configurações ou, em "Automático", a cada 10 minutos até 05/01/2027 (15h41 em Brasília) e depois a cada hora."""
    m = float(CF.get("intervalo_atualizacao") or 0)
    return max(60, m * 60) if m > 0 else (600 if time.time() < 1799174460 else 3600)
URL_VERSAO = lambda: CF.get("atualizacoes", "https://projestrutural.github.io/ifc-merger-fragments/central/versao.json")
def consultar_versao():
    """Uma consulta ao site. O ?t= passa por cima do cache do site, que guarda a resposta por alguns minutos."""
    url = URL_VERSAO()
    if not url: return
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{url}{'&' if '?' in url else '?'}t={int(time.time())}", headers={"Cache-Control": "no-cache"}), timeout=30) as r: d = json.loads(r.read(100000))
        NOVA.update(visto=time.time(), versao=str(d.get("versao", ""))[:40], data=str(d.get("data", ""))[:40], zip=urllib.parse.urljoin(url, str(d["zip"])) if d.get("zip") else "", erro="")
        if CF.get("atualizar_sozinho") and NOVA["versao"] != VERSAO and NOVA["zip"] and not ATUALIZAR["pedida"] and NOVA["versao"] != ATUALIZAR.get("falhou"):  # sem perguntar: o laço de trabalho atualiza entre um pedido e outro
            ATUALIZAR.update(pedida=True, erro=""); ACORDA.set(); anotar("aviso", f"Versão nova da Central ({NOVA['data'] or NOVA['versao']}): atualiza assim que terminar a imagem em cálculo")
    except Exception as e: NOVA.update(erro=str(e)[:200], visto=time.time())
def procurar_versao():
    """Vê no site se há uma Central mais nova (a cada 10 minutos até 05/01/2027, depois a cada hora, ou o que estiver nas Configurações). "atualizacoes": "" no config.json desliga."""
    while True:
        try:
            if URL_VERSAO():
                # a consulta roda à parte e tem 90 s: uma conexão que trava (rede, antivírus, proxy) não para mais a procura por versões novas
                c = threading.Thread(target=consultar_versao, daemon=True); c.start(); c.join(90)
                if c.is_alive(): NOVA.update(erro="o site não respondeu em 90 segundos", visto=time.time())
            t0 = time.time()
            while time.time() - t0 < intervalo_versao():  # relido a cada segundo: mudar nas Configurações vale já
                time.sleep(1)
                if ATUALIZAR.get("olhar"): ATUALIZAR["olhar"] = False; break
        except Exception as e: NOVA.update(erro=str(e)[:200], visto=time.time()); time.sleep(60)  # nunca para de procurar
def estado():
    agora = time.time(); hoje = time.mktime((*time.localtime(agora)[:3], 0, 0, 0, 0, 0, -1)); por = {}
    for p in LISTA["pedidos"] or []: por[p["id"]] = {**p, "servidor": True}
    dirs = set()
    for b in subpastas():
        try: dirs.update(x for x in os.listdir(b) if re.fullmatch(r"[0-9a-f]{32}", x))
        except OSError: pass
    for id_ in {*por, *dirs}:
        f = fichas_de(id_)
        if not f.get("id") and id_ not in por: continue
        q = por.get(id_); d = pasta(id_); aqui = {"tempos": f.get("tempos", {}), "previas": [int(re.search(r"-(\d+)\.jpg$", x)[1]) for x in fotos(id_, "previa")], "imagens": [int(re.search(r"-(\d+)\.jpg$", x)[1]) for x in fotos(id_)], "cena": os.path.exists(os.path.join(local(id_, False), "cena.gz")), "pronto": tem_pronto(id_)}
        por[id_] = {**f, **(q or {}), **aqui, "inicio": f.get("inicio") or (q or {}).get("inicio")}
    pedidos = sorted((p for p in por.values() if p.get("titulo")), key=lambda p: -(p.get("fim") or p.get("criado") or 0)); g = contas(agora - 30 * 86400); media = g["media"] or contas(0)["media"]; at = atual(media)
    with TRANCA:
        dias = [{"dia": hoje - k * 86400, "n": 0} for k in range(13, -1, -1)]
        for e in HISTORICO:
            if e["tipo"] == "imagem":
                k = 13 - int((hoje + 86400 - e["t"]) // 86400)
                if 0 <= k <= 13: dias[k]["n"] += 1
        c = {"hoje": contas(hoje), "7": contas(agora - 7 * 86400), "30": g, "tudo": contas(0)}; hist = HISTORICO[-400:][::-1]
    fila = [p for p in pedidos if p.get("estado") == "fila"]; livre = livre_na_pasta(); livre = livre if livre is not None and livre < 5e14 else None  # discos de nuvem dizem um tamanho sem sentido
    return {"agora": agora, "placa": PLACA, "pausa": PAUSA.is_set(), "atual": at, "pedidos": pedidos, "contas": c, "dias": dias, "atividade": hist, "espera": (sum(int(p["vistas"]) for p in fila) * media + (at["falta"] or 0 if at else 0)) if media else None,
            "servidor": {"visto": LISTA["visto"], "erro": LISTA["erro"], "velho": LISTA["velho"]}, "computadores": computadores(), "versao": VERSAO, "ultima": NOVA["versao"] or VERSAO, "versoes": {"instalada": VERSAO, "data": data_da_minha(), "ultima": NOVA["versao"], "data_ultima": NOVA["data"]}, "nova": dict(NOVA) if NOVA["versao"] and NOVA["versao"] != VERSAO else None, "atualizar": dict(ATUALIZAR), "sem_computadores": COMPS["velho"], "dupla": time.time() - COMPS["dupla"] < 120, "configurado": preenchido(), "guardadas": [{**{x: g.get(x) for x in ("id", "n", "titulo", "email", "largura", "criado", "estado", "quem")}, "tem": tem_guardada(g)} for g in GUARDADAS["lista"]], "sem_guardadas": GUARDADAS["velho"], "livre": livre, "guardar_dias": CF.get("guardar_dias", 30), "sem_pasta": SEM_PASTA, "reserva": {"fora": REDE["fora"], "desde": REDE["desde"], "n": REDE["n"], "onde": espera()} if REDE["fora"] or REDE["n"] else None, "depois": [*(CF.get("depois") or {})], "pasta_depois": (CF.get("depois") or {}).get("pasta"), "pasta": PASTA, "windows": os.name == "nt"}
CAMPOS = {"conta": ("email",), "email": ("servidor", "porta", "usuario", "remetente", "responder", "avisar", "capturas"), "": ("amostras", "clarear", "placa", "largura_maxima", "guardar_dias", "garantir_contratada", "atualizar_sozinho", "intervalo_atualizacao", "enviar_primeiras", "galeria_celular", "galeria_dias", "retransmitir_voz")}
def mostrar_config():
    r = {"conta": {k: CF["conta"].get(k, "") for k in CAMPOS["conta"]}, "email": {k: CF["email"].get(k, "") for k in CAMPOS["email"]}, **{k: CF.get(k, {"guardar_dias": 30, "largura_maxima": 3840, "placa": "auto", "garantir_contratada": True, "atualizar_sozinho": False, "intervalo_atualizacao": 0, "enviar_primeiras": 3, "galeria_celular": True, "galeria_dias": 30, "retransmitir_voz": True}.get(k, 0)) for k in CAMPOS[""]}}
    d = CF.get("depois") or {}
    if d.get("conta"): r["conta"] = {k: d["conta"].get(k, "") for k in CAMPOS["conta"]}
    r["versao"] = {"instalada": VERSAO, "data": data_da_minha(), "ultima": NOVA["versao"], "data_ultima": NOVA["data"], "consultado": NOVA["visto"] or None, "agora": time.time(), "erro": NOVA["erro"], "pedida": ATUALIZAR["pedida"]}
    r["voz"] = voz_agora()
    return {**r, "pasta": d.get("pasta", CF.get("pasta") or ""), "depois": [*d], "pasta_padrao": caminho(""), "tem": {"conta": bool(CF["conta"].get("senha")), "email": bool(CF["email"].get("senha"))}, "iniciar": os.path.exists(atalho()) if os.name == "nt" else False}
def guardar_config(m):
    global NUVEM
    novo = json.loads(json.dumps(CF)); num = lambda v, a, b: max(a, min(b, float(v or 0)))
    if (CF.get("depois") or {}).get("conta"): novo["conta"] = dict(CF["depois"]["conta"])  # já trocada, à espera
    for k in CAMPOS["conta"]: novo["conta"][k] = str(m["conta"].get(k, "")).strip()
    for k in CAMPOS["email"]: novo["email"][k] = str(m["email"].get(k, "")).strip()
    novo["email"]["porta"] = int(num(m["email"].get("porta"), 1, 65535))
    for g in ("conta", "email"):
        if m[g].get("senha"): novo[g]["senha"] = str(m[g]["senha"])
    depois = {}  # o que atrapalharia o pedido em andamento espera ele terminar (aplicar_depois)
    if AGORA and novo["conta"] != CF["conta"] and CF["conta"].get("email"): depois["conta"] = novo["conta"]; novo["conta"] = dict(CF["conta"])
    novo.update(amostras=int(num(m.get("amostras"), 0, 4096)), clarear=num(m.get("clarear"), -5, 5), placa="cpu" if m.get("placa") == "cpu" else "auto", largura_maxima=int(num(m.get("largura_maxima"), 640, 3840)), guardar_dias=int(num(m.get("guardar_dias"), 0, 3650)), garantir_contratada=bool(m.get("garantir_contratada", True)), atualizar_sozinho=bool(m.get("atualizar_sozinho", False)), intervalo_atualizacao=int(num(m.get("intervalo_atualizacao"), 0, 1440)), enviar_primeiras=int(num(m.get("enviar_primeiras"), 0, 24)), galeria_celular=bool(m.get("galeria_celular", True)), galeria_dias=int(num(m.get("galeria_dias") or 30, 1, 365)));
    novo.pop("guardar", None); novo.pop("largura", None)
    if "retransmitir_voz" in m: novo["retransmitir_voz"] = bool(m["retransmitir_voz"])
    if novo["atualizar_sozinho"] and not CF.get("atualizar_sozinho"): threading.Timer(5, lambda: ATUALIZAR.update(olhar=True)).start()  # ligada agora: consulta o site já, depois de gravar
    velhos = []
    if "pasta" in m:
        t = str(m["pasta"] or "").strip().strip('"').strip()
        try: velhos = mudar_pasta(caminho(t)); novo["pasta"] = t
        except Ocupado: depois["pasta"] = t
    novo.pop("depois", None)
    if depois: novo["depois"] = depois; anotar("aviso", "Configuração guardada: " + " e ".join({"conta": "a conta", "pasta": "a pasta das imagens"}[k] for k in depois) + (" mudam" if len(depois) > 1 else " muda") + " quando o pedido atual terminar")
    gravar(ARQ, json.dumps(novo, ensure_ascii=False, indent=2).encode()); ler_config(); NUVEM = None
    limpar(velhos)
    if os.name == "nt" and "iniciar" in m:
        a = atalho()
        if m["iniciar"]: open(a, "w", encoding="mbcs").write(f'@echo off\r\nstart "Central de imagens" /min cmd /c "{os.path.join(AQUI, "iniciar.bat")}"\r\n')
        elif os.path.exists(a): os.remove(a)
    ACORDA.set()
def limpar(l):
    for a in l: shutil.rmtree(a, ignore_errors=True) if os.path.isdir(a) else os.path.exists(a) and os.remove(a)
def aplicar_depois():
    """As mudanças que esperavam o pedido em andamento. Também na abertura: o programa pode ter sido fechado antes."""
    global NUVEM
    d = CF.get("depois")
    if not d or AGORA: return
    novo = json.loads(json.dumps(CF)); novo.pop("depois"); velhos, feito, falhou = [], [], ""
    if d.get("conta"): novo["conta"] = d["conta"]; feito.append("a conta mudou")
    if "pasta" in d:
        try: velhos = mudar_pasta(caminho(d["pasta"])); novo["pasta"] = d["pasta"]; feito.append(f"as imagens agora ficam em {PASTA}")
        except Ocupado: novo["depois"] = {"pasta": d["pasta"]}
        except ValueError as e: falhou = str(e)
    if novo.get("depois") == d: return
    gravar(ARQ, json.dumps(novo, ensure_ascii=False, indent=2).encode()); ler_config(); NUVEM = None if d.get("conta") else NUVEM; limpar(velhos)
    if feito: anotar("aviso", "Configuração aplicada: " + " e ".join(feito))
    if falhou: anotar("aviso", f"A pasta das imagens não mudou: {falhou}")
def atalho(): return os.path.join(os.environ.get("APPDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "central-de-imagens.bat")
def testar():
    r = {}
    try:
        if (CF.get("depois") or {}).get("conta"): r["conta"] = "espera"
        else: n = Nuvem(); n.entrar(); n.rpc("fila_imagens"); r["conta"] = "ok"
    except Exception as e: r["conta"] = "A conta entra, mas falta atualizar o banco (base_9)." if getattr(e, "codigo", 0) == 404 else str(e)
    try:
        with correio() as s: s.noop()
        r["email"] = "ok"
    except Exception as e: r["email"] = str(e)[:300]
    return r
def agir(m):
    a, id_ = m.get("acao"), str(m.get("id") or "")
    if id_ and not re.fullmatch(r"[0-9a-f]{32}", id_): raise ValueError("pedido inválido")
    if a == "pausar":
        PAUSA.set()
        if NOVA["versao"] and NOVA["versao"] != VERSAO and NOVA["zip"]: a = "atualizar"; m = {**m, "pausa": True}; anotar("aviso", "Pausado: com versão nova, a Central termina a imagem em cálculo, se atualiza e abre de novo pausada")  # segue abaixo, como "Atualizar agora", mas sem parar a imagem
        else: anotar("aviso", "Pausado: o pedido em andamento termina e os outros esperam")
    if a == "pausar": pass
    elif a == "continuar": PAUSA.clear(); sem_pausa_guardada(); ACORDA.set(); anotar("aviso", "Voltou a atender a fila")
    elif a == "cancelar":
        if AGORA and AGORA["id"] == id_ and AGORA.get("ajuda"):  # o pedido é de outro computador: só para de ajudar
            AGORA["parar"] = True; q = PROCESSO
            if q: q.kill()
            return
        if AGORA and AGORA["id"] == id_:
            if AGORA["etapa"] == "enviando": raise ValueError("O e-mail já está saindo.")
            nuvem().rpc("cancelar_imagens", p_id=id_); AGORA["parar"] = True; q = PROCESSO
            if q: q.kill()
        else:
            if not nuvem().rpc("cancelar_imagens", p_id=id_): raise ValueError("Este pedido já não está na fila.")
            f = ficha(id_, estado="falhou", erro="Cancelado no painel", fim=time.time()); anotar("cancelado", "Pedido cancelado", f if f.get("titulo") else None)
    elif a == "refazer":
        if not nuvem().rpc("refazer_imagens", p_id=id_): raise ValueError("Este pedido não pode voltar para a fila.")
        ficha(id_, estado="fila", erro=None, fim=None); ACORDA.set()
    elif a == "reenviar":
        f = ficha(id_); l = fotos(id_)
        if not l: raise ValueError("As imagens já não estão neste computador.")
        enviar(f, l); anotar("aviso", f"E-mail enviado de novo para {f['email']}", f)
    elif a == "comandar":  # pausar ou fazer continuar outro computador
        pc, cmd = str(m.get("pc") or ""), m.get("comando")
        if not re.fullmatch(r"[0-9a-f-]{36}", pc) or cmd not in ("pausar", "continuar"): raise ValueError("pedido inválido")
        if not nuvem().rpc("comandar_computador", p_id=pc, p_comando=cmd): raise ValueError("Esse computador não foi encontrado.")
        for c in COMPS["lista"]:
            if c.get("id") == pc: c["comando"] = cmd  # aparece já, antes da próxima leitura
    elif a == "recarregar":  # "Recarregar tudo", na Galeria: esquece o que guardou das fichas e dos recursos e relê as pastas de todos os computadores
        FICHAS.clear(); RECURSOS.clear(); reparar(); REFAZ["agora"] = True; ACORDA.set()
        for d in subpastas():
            try: [os.listdir(os.path.join(d, x)) for x in os.listdir(d) if re.fullmatch(r"[0-9a-f]{32}", x)]
            except OSError: pass
    elif a == "verificar":  # "Verificar atualização agora", nas Configurações
        if not URL_VERSAO(): raise ValueError("A consulta está desligada (\"atualizacoes\": \"\" no config.json).")
        consultar_versao()
        if NOVA["erro"] and not NOVA["versao"]: raise ValueError(f"O site não respondeu: {NOVA['erro']}")
    elif a == "atualizar":  # agora, ou assim que a imagem em cálculo terminar (o pedido volta para a fila)
        ATUALIZAR.update(pedida=True, erro=""); ACORDA.set()
        if AGORA and AGORA.get("etapa") != "enviando" and not m.get("pausa"):  # clicado: não espera a imagem terminar; o Blender para já e o pedido volta para a fila (as prontas são aproveitadas)
            ATUALIZAR["ja"] = True; q = PROCESSO
            if q: q.kill()
            anotar("aviso", "Atualizar agora: parando a imagem em cálculo")
        if not AGORA: threading.Thread(target=tentar_atualizar, daemon=True).start()
    elif a == "guardar":  # guardar ou deixar de guardar: m["itens"] = [[pedido, imagem], ...]
        l = []
        for x, k in (m.get("itens") or [])[:300]:
            if not re.fullmatch(r"[0-9a-f]{32}", str(x)) or not 1 <= int(k) <= 24: raise ValueError("imagem inválida")
            f = ficha(x); l.append({"id": x, "n": int(k), **({y: str(f[y]) for y in ("titulo", "email", "criado") if f.get(y)}), **({"largura": str(int(f.get("feita") or f["largura"]))} if f.get("feita") or f.get("largura") else {})})
        try: ler_guardadas(nuvem().rpc("guardar_imagens", p_itens=l, p_guardar=bool(m.get("sim"))))
        except RuntimeError as e: raise ValueError("Falta aplicar a atualização base_28 no Supabase." if "PGRST202" in str(e) or "Could not find" in str(e) else re.sub(r"^\d{3}: ", "", str(e))) from None
        ACORDA_G.set()
    elif a == "abrir_guardadas":
        d = os.path.join(PASTA, GUARDAR); os.makedirs(d, exist_ok=True)
        if os.name == "nt": os.startfile(d)
    elif a == "abrir_pasta":
        d = pasta(id_) if id_ else PASTA
        if REDE["fora"]: d = da_espera(pasta(id_)) if id_ else espera()
        if os.name == "nt" and os.path.isdir(d): os.startfile(d)
    else: raise ValueError("ação desconhecida")
    for p in LISTA["pedidos"] or []:  # sem esperar a próxima leitura
        if p["id"] == id_ and a in ("cancelar", "refazer"): p["estado"] = "falhou" if a == "cancelar" else "fila"
TROPECO = {"erro": "", "t": 0.0}
class Pagina(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(s, *a): pass
    def mandar(s, b, tipo="application/json", cod=200, guarda=False):
        if not isinstance(b, bytes): b = json.dumps(b, ensure_ascii=False).encode()
        s.send_response(cod); s.send_header("Content-Type", tipo + ("; charset=utf-8" if "image" not in tipo else "")); s.send_header("Content-Length", str(len(b))); s.send_header("Cache-Control", "private, max-age=86400" if guarda else "no-store"); s.send_header("X-Content-Type-Options", "nosniff"); s.send_header("X-Frame-Options", "DENY")
        s.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:"); s.end_headers(); s.wfile.write(b)
    def meu(s): return s.headers.get("Host", "") in (f"127.0.0.1:{PORTA}", f"localhost:{PORTA}")  # nenhuma página da internet chega aqui por outro nome
    def do_GET(s):
        try: s.responder()
        except (ConnectionError, TimeoutError): pass  # a janela fechou no meio
        except Exception as e:  # um tropeço da rede ou do disco não enche a tela de erros: a janela pergunta de novo
            t = str(e)[:300]
            if t != TROPECO["erro"] or time.time() - TROPECO["t"] > 600: TROPECO.update(erro=t, t=time.time()); diga("  A janela ficou sem resposta agora:", t)
            try: s.mandar({"erro": t}, cod=500)
            except OSError: pass
    def responder(s):
        if not s.meu(): return s.mandar({"erro": "endereço"}, cod=403)
        c = s.path.split("?")[0]; m = re.fullmatch(r"/img/([0-9a-f]{32})/((?:previa|imagem|mini)-\d{1,2}\.jpg)", c)
        if c == "/": return s.mandar(open(os.path.join(AQUI, "painel.html"), encoding="utf-8").read().replace("%CHAVE%", CHAVE).encode(), "text/html")
        if c == "/quem": return s.mandar({"central": True})
        mg = re.fullmatch(r"/img/g/([0-9a-f]{32})/(previa|imagem|mini)-(\d{1,2})\.jpg", c)  # da pasta de imagens guardadas
        if mg:
            g = next((g for g in GUARDADAS["lista"] if g["id"] == mg[1] and g["n"] == int(mg[3])), None); a = arquivos_guardados(g) if g else {}
            for x in {} if REDE["fora"] else {"previa": ["antes"], "imagem": ["imagem"], "mini": ["mini", "imagem"]}[mg[2]]:
                try: b = open(a[x], "rb").read()
                except (OSError, KeyError): continue
                if jpeg_inteiro(b): return s.mandar(b, "image/jpeg", guarda=True)
            return s.mandar({"erro": "o arquivo não está na pasta de imagens guardadas"}, cod=404)
        if s.headers.get("X-Central") != CHAVE and not m: return s.mandar({"erro": "recarregue a página"}, cod=403)
        if m:
            # todas as cópias, de todos os computadores; as de antes não têm miniatura; as prévias da fila estão só neste computador
            nomes = [m[2]] + ([m[2].replace("mini-", "imagem-")] if m[2].startswith("mini-") else [])
            cands = [os.path.join(d, x) for x in nomes for d in pastas(m[1])] + [os.path.join(local(m[1], False), m[2])]; motivo = "não há"
            for a in cands:
                if not os.path.exists(a): continue
                try: b = open(a, "rb").read()
                except OSError as e: motivo = f"não consegui ler {a}: {e}"; continue
                if jpeg_inteiro(b): return s.mandar(b, "image/jpeg", guarda=True)
                motivo = f"{a} ainda está incompleta ({len(b)} bytes): a pasta compartilhada não terminou de trazer"  # nunca guardar no navegador uma imagem cortada
            return s.mandar({"erro": motivo}, cod=404)
        if c == "/api/estado": return s.mandar(estado())
        if c == "/api/config": return s.mandar(mostrar_config())
        if c in ("/api/premium", "/api/premium/historico"):
            q = urllib.parse.parse_qs(s.path.split("?", 1)[1] if "?" in s.path else "")
            try:
                if c == "/api/premium": return s.mandar(nuvem().rpc("premium_contas", p_busca=(q.get("busca") or [""])[0][:200]))
                e = (q.get("email") or [""])[0][:300]; return s.mandar(nuvem().rpc("premium_historico", p_email=e or None))
            except Exception as e: return s.mandar({"erro": premium_erro(e)}, cod=400)
        s.mandar({"erro": "não há"}, cod=404)
    def do_POST(s):
        n = int(s.headers.get("Content-Length") or 0); b = s.rfile.read(min(n, 100_000))
        if not s.meu() or s.headers.get("X-Central") != CHAVE: return s.mandar({"erro": "recarregue a página"}, cod=403)
        try:
            m = json.loads(b or b"{}"); c = s.path
            if c == "/api/acao": agir(m); return s.mandar({"ok": True})
            if c == "/api/config": guardar_config(m); return s.mandar(mostrar_config())
            if c == "/api/testar": return s.mandar(testar())
            if c == "/api/voz": testar_ponte(); return s.mandar(voz_agora())
            if c == "/api/premium":
                try:
                    if "padrao" in m: return s.mandar(nuvem().rpc("premium_padrao", p_campos=m.get("padrao") or {}))
                    if "estender" in m: return s.mandar(nuvem().rpc("estender_link", p_codigo=str(m["estender"])[:64], p_dias=int(m.get("dias") or 0)))  # base_22
                    return s.mandar(nuvem().rpc("premium_alterar", p_email=str(m.get("email") or "")[:300], p_campos=m.get("campos") or {}))
                except Exception as e: return s.mandar({"erro": premium_erro(e)}, cod=400)
            s.mandar({"erro": "não há"}, cod=404)
        except Exception as e: s.mandar({"erro": str(e)[:400]}, cod=400)
def premium_erro(e):
    t = str(e)
    if "premium_" in t and ("PGRST202" in t or "Could not find" in t or "não encontr" in t): return "Falta aplicar a atualização base_18 no Supabase."
    return t[:400]
class Servidor(ThreadingHTTPServer): daemon_threads = True; allow_reuse_address = os.name != "nt"
def abrir_janela():
    u = f"http://127.0.0.1:{PORTA}/"
    if "--sem-janela" in args or os.environ.get("CENTRAL_ABERTA"): return
    if os.name == "nt":
        for r in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
            for e in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
                a = os.path.join(os.environ.get(r, ""), e)
                if os.path.exists(a): subprocess.Popen([a, f"--app={u}", "--window-size=1360,900"]); return
    webbrowser.open(u)
def painel():
    try: v = Servidor(("127.0.0.1", PORTA), Pagina)
    except OSError:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORTA}/quem", timeout=5) as r: ja = json.load(r).get("central")
        except Exception: ja = False
        if not ja: raise SystemExit(f"A porta {PORTA} está em uso. Mude \"porta_painel\" no config.json.")
        diga("A Central de imagens já está aberta."); abrir_janela(); sys.stdout.flush(); os._exit(3)
    ler_historico(); anotar("ligou", "Central de imagens ligada")
    if REDE["fora"]: anotar("aviso", f"A pasta das imagens ({PASTA}) não está respondendo: {REDE['motivo']}. O trabalho continua, gravando em {espera()}, e vai para lá sozinho quando ela voltar")
    if os.path.exists(PAUSA_GUARDADA): PAUSA.set(); sem_pausa_guardada(); anotar("aviso", "Continua pausada, como estava antes de se atualizar")
    threading.Thread(target=v.serve_forever, daemon=True).start(); threading.Thread(target=olhar_fila, daemon=True).start(); threading.Thread(target=galeria_nuvem, daemon=True).start(); threading.Thread(target=laco_guardadas, daemon=True).start(); threading.Thread(target=vigiar_pasta, daemon=True).start(); threading.Thread(target=procurar_versao, daemon=True).start(); diga(f"Painel em http://127.0.0.1:{PORTA}. Feche esta janela para desligar."); abrir_janela(); trabalhar()

def principal():
    if "--teste" in args:
        r = testar()
        for k, v in r.items(): diga(f"{k}: {v}")
        if any(v != "ok" for v in r.values()): sys.exit(1)
        return
    if PAINEL: return painel()
    ler_historico(); threading.Thread(target=laco_guardadas, daemon=True).start(); threading.Thread(target=vigiar_pasta, daemon=True).start(); diga("Esperando pedidos. Ctrl+C encerra."); trabalhar()
if __name__ == "__main__":
    try: principal()
    except KeyboardInterrupt: pass
    except Exception: traceback.print_exc(); sys.exit(1)
