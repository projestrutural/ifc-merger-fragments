#!/usr/bin/env python3
"""Capturas do manual (public/manual/*.webp), feitas na versão montada em dist/ com o prédio fictício do tour.

Uso: npm run build && python3 scripts/manual-capturas.py [pasta do ifc-visita-3d, já montada com npm run build]
Precisa de playwright, Pillow e Google Chrome. Só usa o prédio de exemplo: nunca arquivos de clientes, porque o site é público.
Depois de rodar, confira as imagens e acerte os tamanhos em src/lib/manual/images.ts (o roteiro imprime os valores).
"""
import base64, functools, http.server, json, pathlib, re, sys, tempfile, threading, time
from PIL import Image
from playwright.sync_api import sync_playwright

RAIZ = pathlib.Path(__file__).resolve().parent.parent
TOUR = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else RAIZ.parent / "ifc-visita-3d").resolve()
SAI = RAIZ / "public" / "manual"; SAI.mkdir(parents=True, exist_ok=True)
TMP = pathlib.Path(tempfile.mkdtemp()); ESC = 1.5
medidas, falhas = {}, []
CLARO = "for (const [k, v] of Object.entries({'ifm-side-w': '350', 'ifm-theme': 'light', 'ifm-theme-set': '1', 'ifm-bg': 'sky'})) localStorage.setItem(k, v)"  # tema claro e fundo Céu

class Mudo(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def servir(pasta):
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Mudo, directory=str(pasta))); threading.Thread(target=s.serve_forever, daemon=True).start()
    return f"http://localhost:{s.server_port}/"

ifc = {}
for nome in ("Estrutura", "Arquitetura", "Hidraulica"):
    ifc[nome] = TMP / f"{nome}.ifc"; ifc[nome].write_bytes((TOUR / "public" / "exemplo" / f"{nome.lower()}.txt").read_bytes())
# Uma "revisão" da estrutura: duas vigas mais altas e um pilar trocado por outro.
(TMP / "r2").mkdir(); t = ifc["Estrutura"].read_text()
def solido(linha):  # peça -> forma -> representação -> sólido
    n = re.search(r"#\d+,\$,\$\);|#(\d+),#(\d+),", linha); ref = re.search(r",#13,#(\d+)", linha)[1]
    for _ in range(4):
        l = re.search(rf"^#{ref}=(\w+)\((.*)\);", t, re.M)
        if l[1] == "IFCEXTRUDEDAREASOLID": return l[0]
        ref = re.findall(r"#(\d+)", l[2])[-1]
vigas = [l for l in re.findall(r"^#\d+=IFCBEAM\(.*", t, re.M)][:2]
r2 = t
for v in vigas:
    s = solido(v); r2 = r2.replace(s, re.sub(r",([\d.]+)\);$", lambda m: f",{float(m[1]) + .15:.3f});", s))
pilar = re.search(r"^#\d+=IFCCOLUMN\('([^']+)'", t, re.M)[1]; r2 = r2.replace(pilar, pilar[:-3] + "Z9a")
(TMP / "r2" / "Casa-EST-R00.ifc").write_text(t); (TMP / "r2" / "Casa-EST-R01.ifc").write_text(r2)

def gravar(id, png, largura, q=82):
    im = Image.open(png).convert("RGB"); h = round(im.height * largura / im.width)
    if im.width > largura * ESC: im = im.resize((round(largura * ESC), round(h * ESC)), Image.LANCZOS)
    im.save(SAI / f"{id}.webp", quality=q, method=6); medidas[id] = (largura, h)

with sync_playwright() as p:
    chrome = next((c for c in ("/usr/bin/google-chrome", "/usr/bin/google-chrome-stable") if pathlib.Path(c).exists()), None)
    b = p.chromium.launch(executable_path=chrome, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    merger, visita = servir(RAIZ / "dist"), servir(TOUR / "dist")
    def abrir(url, **k):
        c = b.new_context(locale="pt-BR", timezone_id="America/Sao_Paulo", device_scale_factor=k.pop("dpr", ESC), **k); g = c.new_page(); g.set_default_timeout(9000)
        c.add_init_script(CLARO); g.on("pageerror", lambda e: print("ERRO NA PÁGINA", str(e)[:200])); g.goto(url); g.wait_for_timeout(3000); return g
    def foto(g, id, alvo=None, largura=None, corta=None, margem=0):
        g.wait_for_timeout(900); f = TMP / f"{id}.png"
        if alvo:
            e = g.locator(alvo).first.bounding_box(); corta = dict(x=max(0, e["x"] - margem), y=max(0, e["y"] - margem), width=e["width"] + 2 * margem, height=e["height"] + 2 * margem)
        g.screenshot(path=str(f), clip=corta) if corta else g.screenshot(path=str(f))
        gravar(id, f, largura or (1100 if not corta else round(corta["width"])))
    def passo(nome, *fs):
        try:
            for f in fs: f()
        except Exception as e: falhas.append(nome); print("FALHOU", nome, str(e)[:240]); g.screenshot(path=str(TMP / f"falha-{len(falhas)}.png")); print("  ver", TMP / f"falha-{len(falhas)}.png")
    aba = lambda t: g.locator(f".tb-tabs [role=tab]:has-text('{t}')").click()
    bt = lambda t: g.locator(f".toolbar button:has-text('{t}'):visible").first.click()
    topo = lambda t: g.locator(f".top button:has-text('{t}')").click()
    guia = lambda t: g.locator(f".side .tabs button:has-text('{t}')").click()
    esperar = lambda s: g.wait_for_timeout(s * 1000)
    titulo = lambda: (g.locator(".top input").first.fill("Casa de exemplo"), g.keyboard.press("Tab"))
    entrar = "input[type=file][accept*='.ifc']"
    todos = [str(ifc[k]) for k in ("Estrutura", "Arquitetura", "Hidraulica")]

    # Computador
    g = abrir(merger, viewport=dict(width=1280, height=800))
    passo("tela-vazia", lambda: foto(g, "tela-vazia"))
    g.set_input_files(entrar, todos); esperar(25); titulo(); esperar(2)
    def perto():
        g.mouse.move(700, 420)
        for _ in range(3): g.mouse.wheel(0, -240); g.wait_for_timeout(250)
    passo("visao-geral", lambda: bt("Cor por modelo"), perto, lambda: foto(g, "visao-geral"))
    def capa(id, some, **corta):
        e = g.add_style_tag(content=some + "{visibility:hidden!important}"); foto(g, id, corta=corta, largura=700); e.evaluate("e => e.remove()")
    passo("capa-merger", lambda: capa("capa-merger", ".stage > :not(canvas):not(:has(canvas)), .top", x=180, y=140, width=960, height=480))
    passo("barra-titulo", lambda: foto(g, "barra-titulo", ".top", 1100))
    passo("cartao-modelo", lambda: foto(g, "cartao-modelo", ".side", 350))
    passo("elementos", lambda: guia("Elementos"), lambda: esperar(2), lambda: foto(g, "elementos", ".side", 350))
    passo("materiais", lambda: guia("Materiais"), lambda: esperar(1), lambda: foto(g, "materiais", ".side", 350))
    passo("volta a Modelos", lambda: guia("Modelos"))
    # As quatro abas da barra, uma sobre a outra
    def barras():
        fs = []
        for k, a in enumerate(("Visualização", "Montar", "Conferir", "Apresentar")):
            aba(a); g.mouse.move(640, 300); g.wait_for_timeout(500); fs.append(TMP / f"b{k}.png"); g.locator(".toolbar").screenshot(path=str(fs[-1]))
        I = [Image.open(f).convert("RGB") for f in fs]; w = max(i.width for i in I); v = 14; o = Image.new("RGB", (w, sum(i.height + v for i in I) - v), "#e9edf2"); y = 0
        for i in I: o.paste(i, ((w - i.width) // 2, y)); y += i.height + v
        o.save(TMP / "barra.png"); gravar("barra-ferramentas", TMP / "barra.png", 620); aba("Visualização")
    passo("barra-ferramentas", barras)
    passo("viewcube", lambda: foto(g, "viewcube", corta=dict(x=1086, y=62, width=184, height=258)))
    passo("aparencia", lambda: topo("Aparência"), lambda: foto(g, "aparencia", ".app-menu", 384), lambda: g.keyboard.press("Escape"), lambda: topo("Aparência"))
    passo("projetos", lambda: topo("Projetos"), lambda: foto(g, "projetos", ".modal > *", 576), lambda: g.keyboard.press("Escape"))
    def corte():
        bt("Caixa de corte"); esperar(1); z = g.locator(".section input[aria-label='Z máximo']"); z.fill("4,6"); z.press("Enter"); esperar(3); g.mouse.move(640, 60); foto(g, "caixa-corte"); bt("Remover corte")
    passo("caixa-corte", corte)
    passo("localizacao", lambda: aba("Montar"), lambda: bt("Mapa"), lambda: g.locator(".tool-pop input[type=number]").nth(0).fill("-23.5505"), lambda: g.locator(".tool-pop input[type=number]").nth(1).fill("-46.6333"), lambda: g.keyboard.press("Tab"), lambda: foto(g, "localizacao", ".tool-pop .pop"))
    passo("encaixe-mapa", lambda: g.locator(".tool-pop button:has-text('Mostrar satélite')").click(), lambda: esperar(2), lambda: g.locator(".tool-pop button:has-text('Encaixe')").click(), lambda: foto(g, "encaixe-mapa", ".tool-pop .pop"))
    # Sobre o satélite, em um terreno qualquer
    def satelite():
        g.locator(".tool-pop button[aria-label='Fechar']").click(); esperar(8); foto(g, "sat-perspectiva"); g.locator(".tb-tabs [role=tab]:has-text('Montar')").click(); bt("Mapa"); g.locator(".tool-pop label:has-text('Satélite ligado')").click(); esperar(1)
    passo("sat-perspectiva", satelite)
    passo("fecha mapa", lambda: g.locator(".tool-pop button[aria-label='Fechar']").click())
    passo("selecao", lambda: g.mouse.click(690, 360), lambda: esperar(2), lambda: foto(g, "selecao", ".props", 380), lambda: g.locator(".props button[aria-label*='Fechar'], .props .icon").first.click())
    def rascunho():
        aba("Conferir"); bt("Desenhar"); bt("Nuvem"); g.mouse.click(620, 330); g.wait_for_timeout(500); g.mouse.click(760, 440); esperar(2)
        g.locator(".sk-edit textarea").fill("Conferir a viga sob esta parede."); g.locator(".sk-edit textarea").blur(); esperar(1); foto(g, "rascunhos"); g.locator(".sk-edit button:has-text('Ok')").click()
    passo("rascunhos", rascunho)
    passo("resultado-merge", lambda: aba("Visualização"), lambda: topo("merge"), lambda: esperar(12), lambda: g.mouse.move(640, 60), lambda: foto(g, "resultado-merge"))
    passo("Resultado liga e desliga", lambda: bt("Resultado"), lambda: esperar(1), lambda: print("  Resultado:", g.locator(".toolbar button:has-text('Resultado')").get_attribute("aria-pressed")), lambda: bt("Resultado"), lambda: print("  Resultado:", g.locator(".toolbar button:has-text('Resultado')").get_attribute("aria-pressed")))
    passo("pacote", lambda: topo("Baixar"), lambda: esperar(1), lambda: foto(g, "pacote", ".modal > *", 448), lambda: g.keyboard.press("Escape"))
    g.context.close()

    # Comparação de revisões
    g = abrir(merger, viewport=dict(width=1280, height=800)); g.set_input_files(entrar, str(TMP / "r2" / "Casa-EST-R00.ifc")); esperar(10); titulo(); g.set_input_files(entrar, str(TMP / "r2" / "Casa-EST-R01.ifc")); esperar(10)
    passo("nova-revisao", lambda: foto(g, "nova-revisao", ".rev-ask"), lambda: g.locator(".rev-ask button:has-text('separado')").click())
    passo("comparar-dialogo", lambda: g.locator("button:has-text('Comparar revisões')").click(), lambda: foto(g, "comparar-dialogo", ".modal > *"), lambda: g.locator(".modal button.primary").click(), lambda: esperar(12))
    passo("comparar", lambda: foto(g, "comparar"))
    passo("diferenca", lambda: g.locator(".cmp-list button, .cmp-list li").first.click(), lambda: esperar(3), lambda: foto(g, "diferenca", ".diff-card"))
    g.context.close()

    # Celular: a tela com a barra aberta e a janela dos modelos
    g = abrir(merger, viewport=dict(width=400, height=866), is_mobile=True, has_touch=True, dpr=2); g.set_input_files(entrar, todos); esperar(25); titulo()
    def celular():
        aba("Visualização"); bt("Cor por modelo"); esperar(2); g.screenshot(path=str(TMP / "c1.png")); g.locator(".side-btn").click(); esperar(1); g.screenshot(path=str(TMP / "c2.png"))
        a, c = Image.open(TMP / "c1.png").convert("RGB"), Image.open(TMP / "c2.png").convert("RGB"); o = Image.new("RGB", (a.width * 2 + 40, a.height), "#e9edf2"); o.paste(a, (0, 0)); o.paste(c, (a.width + 40, 0)); o.save(TMP / "cel.png"); gravar("celular", TMP / "cel.png", 640)
    passo("celular", celular); g.context.close()

    # Menu da conta, com uma conta inventada: nada sai para o servidor
    b64 = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("="); fim = int(time.time()) + 86400
    pessoa = dict(id="u", aud="authenticated", email="cliente@exemplo.com", app_metadata={}, user_metadata={}, created_at="2026-01-01")
    sessao = dict(access_token=f"{b64(dict(alg='HS256', typ='JWT'))}.{b64(dict(sub='u', exp=fim, role='authenticated'))}.x", refresh_token="r", expires_at=fim, expires_in=86400, token_type="bearer", user=pessoa)
    conta = dict(equipe=False, diasLink=30, limiteArquivoMB=600, email="cliente@exemplo.com", limiteLinks=5, linksCriados=2, linksAtivos=2, espacoMB=640, cotaMB=1500, semMarca=False, imagensLargura=1920, imagensProntas=7,
                 imagensEnvios=dict(usados=4, limite=10, andamento=0, volta=time.time() + 9 * 86400, dias=30), recursos=dict(ifc=True, unreal=False, imagens=True))
    c = b.new_context(locale="pt-BR", timezone_id="America/Sao_Paulo", device_scale_factor=ESC, viewport=dict(width=1280, height=800)); c.add_init_script(CLARO); c.add_init_script(f"localStorage.setItem('ifm-nuvem-equipe', {json.dumps(json.dumps(sessao))})"); g = c.new_page(); g.set_default_timeout(9000)
    g.route("**/*supabase.co/**", lambda q: q.fulfill(status=200, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*"}, json=conta if "minha_conta" in q.request.url else pessoa if "/user" in q.request.url else []))
    g.goto(merger); esperar(4); passo("conta-uso", lambda: g.locator(".account-btn").click(), lambda: foto(g, "conta-uso", ".account-menu")); c.close()

    # Tour
    g = abrir(visita, viewport=dict(width=1280, height=800)); g.set_default_timeout(90000); g.locator("button:has-text('Ver um exemplo')").click(); esperar(9)
    for nome in ("Entrar na visita", "Fazer o tour", "Tour", "Visitar"):
        l = g.locator(f"button:has-text('{nome}'):visible")
        if l.count(): l.first.click(); break
    for _ in range(60):
        esperar(1.5)
        if g.locator(".v-skip").count(): g.evaluate("document.querySelector('.v-skip').click()"); break
    esperar(4); clica = lambda t: g.evaluate("t=>[...document.querySelectorAll('.v-dock button,.v-tiles button')].find(e=>e.offsetParent&&e.innerText.includes(t)).click()", t)
    passo("tour-barra", lambda: clica("Percorrer"), lambda: foto(g, "tour-barra"))
    passo("tour-voo", lambda: clica("Voo"), lambda: esperar(4), lambda: g.locator(".v-slide input").nth(0).fill("9"), lambda: g.locator(".v-slide input").nth(1).evaluate("e => { const v = Math.round(+e.min + (+e.max - +e.min) * .12); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); }"), lambda: esperar(9), lambda: g.mouse.move(640, 300), lambda: foto(g, "tour-voo"))
    passo("capa-tour", lambda: capa("capa-tour", ".visit-ui, .visit-ui *", x=370, y=215, width=500, height=250))
    b.close()

print("\nTamanhos para src/lib/manual/images.ts:")
for k, (w, h) in sorted(medidas.items()): print(f'  "{k}": {{ w: {w}, h: {h} }},')
print("Falhas:", falhas or "nenhuma")
