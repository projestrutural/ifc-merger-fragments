"""Calcula as imagens de um pedido no Blender (Cycles). Chamado pelo trabalhador.py:
  blender --background --factory-startup --python render.py -- cena.gz pasta_de_saida config.json [largura]
As linhas "IMAGENS …" dizem ao trabalhador.py em que ponto está; mude os dois juntos.
Lê o arquivo feito por src/lib/visit/fotos.ts no repositório ifc-visita-3d; mude os dois juntos. Testado no Blender 5.3."""
import json, math, os, re, sys, time, urllib.parse, urllib.request, zlib
import bpy, numpy as np
from mathutils import Euler, Matrix, Vector

_a = sys.argv[sys.argv.index("--") + 1:]; arq, saida, conf = _a[:3]
CF = json.load(open(conf, encoding="utf-8")); CACHE = CF.get("cache") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache")
SITE = CF.get("tour", "https://projestrutural.github.io/ifc-visita-3d/")
def aviso(*a): print("IMAGENS", *a, flush=True)

# ---- cena
d = zlib.decompressobj(31); BRUTO = d.decompress(open(arq, "rb").read(), 420_000_000)
if d.unconsumed_tail or not d.eof: raise SystemExit("A cena é grande demais ou veio cortada.")
if BRUTO[:4] != b"IFCF" or int.from_bytes(BRUTO[4:8], "little") not in (1, 2): raise SystemExit("Formato de cena desconhecido. Atualize a pasta imagens.")
_n = int.from_bytes(BRUTO[8:12], "little"); H = json.loads(BRUTO[12:12 + _n]); BASE = 12 + _n; NUM = range(1, 25)
SO = {int(x) for x in _a[4].split(",")} if len(_a) > 4 and _a[4] else None  # só estas vistas (as outras já existem)
if "conjuntos" in H:  # vistas tiradas com modelos diferentes ligados: uma cena para cada conjunto, uma de cada vez (join-scenes.ts, no IFC Merger)
    if "CONJUNTO" not in globals():
        _c = compile(open(__file__, encoding="utf-8").read(), __file__, "exec"); BRUTO = None
        for _k, _q in enumerate(H["conjuntos"]):
            if SO is None or any(x + 1 in SO for x in _q["vistas"]): exec(_c, {"__name__": "__main__", "__file__": __file__, "CONJUNTO": _k})
        sys.stdout.flush(); os._exit(0)
    _q = H["conjuntos"][CONJUNTO]; BASE += int(_q["base"]); NUM = [int(x) + 1 for x in _q["vistas"]]; H = _q["cena"]  # noqa: F821
def ler(em, n, tipo):
    r = np.frombuffer(BRUTO, tipo, int(n), BASE + int(em)); return r
def eixos(a): return np.stack([a[:, 0], -a[:, 2], a[:, 1]], 1).astype(np.float32)  # Y para cima -> Z para cima

def baixar(caminho):
    if not re.fullmatch(r"(texturas/[A-Za-z0-9_]+/(cor|normal)\.webp|pessoas/[a-z0-9_]+\.bin)", caminho): raise ValueError(caminho)
    p = os.path.join(CACHE, *caminho.split("/"))
    if not os.path.exists(p):
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with urllib.request.urlopen(SITE + caminho, timeout=90) as r: b = r.read()
        with open(p + ".tmp", "wb") as f: f.write(b)
        os.replace(p + ".tmp", p)
    return p

bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; sc.render.engine = "CYCLES"

# ---- materiais
def novo(nome):
    m = bpy.data.materials.new(nome); m.use_nodes = True; t = m.node_tree; return m, t, t.nodes["Principled BSDF"], t.nodes.new, t.links.new
def coordenada(t, metros):
    """Metros sobre a face (ver medidas), em ladrilhos da textura."""
    g = t.nodes.new("ShaderNodeUVMap"); g.uv_map = "UV"
    s = t.nodes.new("ShaderNodeVectorMath"); s.operation = "SCALE"; s.inputs[3].default_value = 1 / max(.01, metros); t.links.new(g.outputs[0], s.inputs[0]); return s.outputs[0]
def imagem(caminho, dados=False):
    im = bpy.data.images.load(caminho, check_existing=True)
    if dados: im.colorspace_settings.name = "Non-Color"
    return im
def caixa(t, caminho, metros):
    i = t.nodes.new("ShaderNodeTexImage"); i.image = imagem(caminho); t.links.new(coordenada(t, metros), i.inputs[0]); return i.outputs[0]
def misturar(t, modo, a, b, fator=1.0):
    x = t.nodes.new("ShaderNodeMix"); x.data_type = "RGBA"; x.blend_type = modo; x.clamp_result = False
    if isinstance(fator, float): x.inputs[0].default_value = fator
    else: t.links.new(fator, x.inputs[0])
    for k, v in ((6, a), (7, b)):
        if isinstance(v, tuple): x.inputs[k].default_value = (*v, 1)
        else: t.links.new(v, x.inputs[k])
    return x.outputs[2]
def vestir(nome, cor, aspereza, relevo=.15, metal=0.0, varia=.1):
    """cor(t) devolve a saída com a cor; o relevo e o brilho saem dela."""
    m, t, b, N, K = novo(nome); c = cor(t); K(c, b.inputs["Base Color"]); w = N("ShaderNodeRGBToBW"); K(c, w.inputs[0])
    if relevo: r = N("ShaderNodeBump"); r.inputs["Strength"].default_value = relevo; r.inputs["Distance"].default_value = .01; K(w.outputs[0], r.inputs["Height"]); K(r.outputs[0], b.inputs["Normal"])
    a = N("ShaderNodeMapRange"); a.inputs[3].default_value = min(1, aspereza + varia); a.inputs[4].default_value = max(.03, aspereza - varia); K(w.outputs[0], a.inputs[0]); K(a.outputs[0], b.inputs["Roughness"]); b.inputs["Metallic"].default_value = metal; return m
def grama(nome):
    """Gramado: a foto da grama em duas escalas misturadas por manchas (some a repetição), trechos mais secos e mais escuros,
    relevo forte e o brilho aveludado das folhas quando a luz vem rasante."""
    p = baixar("texturas/Grass001/cor.webp")
    def cor(t):
        N, K = t.nodes.new, t.links.new
        def ruido(escala, detalhe=4):
            n = N("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = escala; n.inputs["Detail"].default_value = detalhe; K(coordenada(t, 1.0), n.inputs["Vector"]); return n.outputs[0]
        def faixa(x, a, b, de=0.0, ate=1.0):
            g = N("ShaderNodeMapRange"); g.inputs[1].default_value = a; g.inputs[2].default_value = b; g.inputs[3].default_value = de; g.inputs[4].default_value = ate; K(x, g.inputs[0]); return g.outputs[0]
        perto = caixa(t, p, 1.3); u = N("ShaderNodeUVMap"); u.uv_map = "UV"; r = N("ShaderNodeVectorRotate"); r.rotation_type = "Z_AXIS"; r.inputs["Angle"].default_value = .9; K(u.outputs[0], r.inputs["Vector"])
        e = N("ShaderNodeVectorMath"); e.operation = "SCALE"; e.inputs["Scale"].default_value = 1 / 4.1; K(r.outputs[0], e.inputs[0]); i = N("ShaderNodeTexImage"); i.image = imagem(p); K(e.outputs[0], i.inputs[0])
        foto_ = misturar(t, "MIX", perto, i.outputs[0], faixa(ruido(.35), .42, .58))  # duas escalas, trocadas por manchas: a repetição some
        seca = misturar(t, "MIX", misturar(t, "MULTIPLY", foto_, (1.0, 1.0, 1.0)), misturar(t, "MULTIPLY", foto_, (1.35, 1.2, .55)), faixa(ruido(.08, 3), .55, .75, 0, .45))  # trechos mais secos
        escura = misturar(t, "MULTIPLY", seca, faixa(ruido(.6, 5), .3, .7, .72, 1.08))  # tufos mais escuros e mais claros
        return misturar(t, "MULTIPLY", escura, (.92, 1.0, .9))
    return vestir(nome, cor, .9, .9, 0.0, .08)
def gramado_em_volta():
    try: return grama("gramado em volta")
    except (OSError, ValueError) as e: aviso("textura:", e); return liso("fundo claro", (.2, .205, .21), .85)  # sem internet: o piso cinza de antes
def liso(nome, cor, aspereza, metal=0.0):
    m, _, b, _, _ = novo(nome); b.inputs["Base Color"].default_value = (*cor, 1); b.inputs["Roughness"].default_value = aspereza; b.inputs["Metallic"].default_value = metal; return m
def foto(id_, metros, tom=(1, 1, 1), ganho=1.0):
    p = baixar(f"texturas/{id_}/cor.webp"); return lambda t: misturar(t, "MULTIPLY", caixa(t, p, metros), tuple(x * ganho for x in tom))
def placas(claro, lado, junta):
    """Porcelanato: placas grandes com manchas leves e junta fina."""
    p = baixar("texturas/Concrete034/cor.webp")
    def f(t):
        k = t.nodes.new("ShaderNodeTexBrick"); k.offset = 0; k.inputs["Scale"].default_value = 1; k.inputs["Mortar Size"].default_value = .0015 / lado; k.inputs["Brick Width"].default_value = 1; k.inputs["Row Height"].default_value = 1
        k.inputs["Color1"].default_value = (1, 1, 1, 1); k.inputs["Color2"].default_value = (.95, .95, .95, 1); k.inputs["Mortar"].default_value = (junta, junta, junta, 1); t.links.new(coordenada(t, lado), k.inputs["Vector"])
        base = misturar(t, "MIX", misturar(t, "MULTIPLY", caixa(t, p, 3.1), tuple(x * 1.9 for x in claro)), claro, .6); return misturar(t, "MULTIPLY", base, k.outputs["Color"])
    return f
def pintura(cor):
    """Tinta sobre reboco: a textura do reboco aparece por baixo da cor, com manchas largas e leves, como numa parede de verdade."""
    p = baixar("texturas/beige_wall_001/cor.webp")
    def f(t):
        bw = t.nodes.new("ShaderNodeRGBToBW"); t.links.new(caixa(t, p, 1.6), bw.inputs[0])  # só o relevo do reboco, sem a cor bege da foto
        base = misturar(t, "MIX", misturar(t, "MULTIPLY", bw.outputs[0], tuple(min(1.0, c) * 2.6 for c in cor)), tuple(cor), .25)
        def manchas(escala, de, ate):
            n = t.nodes.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = escala; n.inputs["Detail"].default_value = 5; n.inputs["Roughness"].default_value = .6; t.links.new(coordenada(t, 1.0), n.inputs["Vector"])
            g = t.nodes.new("ShaderNodeMapRange"); g.inputs[1].default_value = .3; g.inputs[2].default_value = .7; g.inputs[3].default_value = de; g.inputs[4].default_value = ate; t.links.new(n.outputs[0], g.inputs[0]); return g.outputs[0]
        return misturar(t, "MULTIPLY", misturar(t, "MULTIPLY", base, manchas(.6, .9, 1.03)), manchas(7, .96, 1.02))
    return f
def rgb(h): return tuple(((x / 12.92) if x <= .04045 else ((x + .055) / 1.055) ** 2.4) for x in (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)))

PISO = {"porcelain": (placas, ((.62, .6, .565), .9, .55), .16, .04), "porcelainGrey": (placas, ((.27, .275, .28), .9, .6), .24, .04), "marble": (foto, ("floor_tiles_02", 2.0, (1, 1, 1), 1.0), .1, .03), "granite": (foto, ("granite_tile", 2.0), .16, .03),
        "wood": (foto, ("laminate_floor_02", 2.0), .32, .06), "woodDark": (foto, ("laminate_floor", 2.0, (.8, .75, .7)), .32, .06), "herringbone": (foto, ("herringbone_parquet", 2.0), .34, .08), "cement": (foto, ("Concrete034", 3.0, (1, .99, .97), .8), .3, .06),
        "vinyl": (foto, ("Concrete034", 4.0, (.92, 1, 1.04), .95), .35, .02), "carpet": (foto, ("Carpet001", 1.0), .95, .4)}
PAREDE = {"white": "#f4f2ee", "sand": "#e6dccb", "grey": "#d3d5d6", "green": "#cbd6c9", "blue": "#c5d3de", "terracotta": "#c07c5e", "graphite": "#55595e"}
PAREDE_FOTO = {"brick": ("brick_wall_006", 2.0, .85, .6), "slats": ("oak_veneer_03", 1.2, .55, .1), "tile": ("Tiles107", 1.5, .12, .3), "cementWall": ("Concrete034", 3.0, .6, .15), "marbleWall": ("Travertine009", 1.2, .15, .03)}
PORTA = {"veneer": ("oak_veneer_01", (1, 1, 1)), "oak": ("ash_veneer", (1, 1, 1)), "walnut": ("smoked_walnut_veneer", (1, 1, 1)), "slats": ("oak_veneer_03", (.9, .85, .8))}
PORTA_COR = {"white": "#f1f0ed", "grey": "#a4a8ab", "graphite": "#3b3e42", "blue": "#3d5a78", "green": "#5f7d68", "wine": "#6d2c34"}

def pontos(nome, aspereza, metal=0.0, movel=False):
    """Cor de cada ponto do IFC; o que tem cor de madeira ganha veios. Móvel: quinas arredondadas e, nas cores de estofado (vivas, que não são madeira), tecido."""
    p = baixar("texturas/oak_veneer_01/cor.webp"); m, t, b, N, K = novo(nome); a = N("ShaderNodeVertexColor"); a.layer_name = "Cor"; s = N("ShaderNodeSeparateColor"); K(a.outputs[0], s.inputs[0])
    def conta(op, x, y):
        n = N("ShaderNodeMath"); n.operation = op
        for i, v in enumerate((x, y)):
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: K(v, n.inputs[i])
        return n.outputs[0]
    r, g, bl = s.outputs[0], s.outputs[1], s.outputs[2]
    e = conta("MULTIPLY", conta("MULTIPLY", conta("GREATER_THAN", conta("DIVIDE", r, conta("ADD", bl, .004)), 2.2), conta("GREATER_THAN", r, .06)), conta("MULTIPLY", conta("LESS_THAN", r, .62), conta("LESS_THAN", conta("DIVIDE", r, conta("ADD", g, .004)), 2.6)))
    veio = N("ShaderNodeRGBToBW"); K(caixa(t, p, 1.0), veio.inputs[0]); w = N("ShaderNodeMapRange"); w.inputs[1].default_value = .1; w.inputs[2].default_value = .45; w.inputs[3].default_value = .6; w.inputs[4].default_value = 1.35; K(veio.outputs[0], w.inputs[0])
    K(misturar(t, "MIX", a.outputs[0], misturar(t, "MULTIPLY", a.outputs[0], w.outputs[0]), e), b.inputs["Base Color"]); b.inputs["Roughness"].default_value = aspereza; b.inputs["Metallic"].default_value = metal
    if movel:
        bv = N("ShaderNodeBevel"); bv.inputs["Radius"].default_value = .018; bv.samples = 6  # quina de móvel de verdade: pega um fio de luz
        mx = conta("MAXIMUM", conta("MAXIMUM", r, g), bl); mn = conta("MINIMUM", conta("MINIMUM", r, g), bl)
        tecido = conta("MULTIPLY", conta("GREATER_THAN", conta("DIVIDE", conta("SUBTRACT", mx, mn), conta("ADD", mx, .02)), .35), conta("SUBTRACT", 1, e))  # cor viva e não é madeira
        tx = N("ShaderNodeTexNoise"); tx.inputs["Scale"].default_value = 900; tx.inputs["Detail"].default_value = 2; tr = N("ShaderNodeTexWave"); tr.inputs["Scale"].default_value = 450; tr.inputs["Distortion"].default_value = 2
        h_ = conta("MULTIPLY", conta("ADD", tx.outputs[0], conta("MULTIPLY", tr.outputs[1], .5)), tecido); bp = N("ShaderNodeBump"); bp.inputs["Strength"].default_value = .25; bp.inputs["Distance"].default_value = .002; K(h_, bp.inputs["Height"]); K(bv.outputs[0], bp.inputs["Normal"]); K(bp.outputs[0], b.inputs["Normal"])
        rg = N("ShaderNodeMapRange"); rg.inputs[3].default_value = aspereza; rg.inputs[4].default_value = .92; K(tecido, rg.inputs[0]); K(rg.outputs[0], b.inputs["Roughness"])
        for k_ in ("Sheen Weight",):
            if k_ in b.inputs: sw = N("ShaderNodeMath"); sw.operation = "MULTIPLY"; sw.inputs[1].default_value = .5; K(tecido, sw.inputs[0]); K(sw.outputs[0], b.inputs[k_])
    return m
def vidro():
    m, t, b, N, K = novo("vidro"); t.nodes.remove(b); o = t.nodes["Material Output"]; tr = N("ShaderNodeBsdfTransparent"); tr.inputs[0].default_value = (.93, .965, .955, 1); gl = N("ShaderNodeBsdfGlossy"); gl.inputs["Roughness"].default_value = .01
    lw = N("ShaderNodeLayerWeight"); lw.inputs[0].default_value = .5; pw = N("ShaderNodeMath"); pw.operation = "POWER"; pw.inputs[1].default_value = 4; K(lw.outputs["Facing"], pw.inputs[0]); f = N("ShaderNodeMath"); f.operation = "MULTIPLY_ADD"; f.inputs[1].default_value = .75; f.inputs[2].default_value = .045; K(pw.outputs[0], f.inputs[0])
    lp = N("ShaderNodeLightPath"); inv = N("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1; K(lp.outputs["Is Shadow Ray"], inv.inputs[1]); s = N("ShaderNodeMath"); s.operation = "MULTIPLY"; K(f.outputs[0], s.inputs[0]); K(inv.outputs[0], s.inputs[1])
    x = N("ShaderNodeMixShader"); K(s.outputs[0], x.inputs[0]); K(tr.outputs[0], x.inputs[1]); K(gl.outputs[0], x.inputs[2]); K(x.outputs[0], o.inputs[0]); return m
def agua(nome):
    """Lâmina de água: deixa ver o fundo azulado e reflete o céu, com ondas leves."""
    m, t, b, N, K = novo(nome); t.nodes.remove(b); o = t.nodes["Material Output"]; tr = N("ShaderNodeBsdfTransparent"); tr.inputs[0].default_value = (.5, .8, .88, 1); gl = N("ShaderNodeBsdfGlossy"); gl.inputs["Roughness"].default_value = .02
    g = N("ShaderNodeNewGeometry"); r = N("ShaderNodeTexNoise"); r.inputs["Scale"].default_value = 2.2; r.inputs["Detail"].default_value = 3; K(g.outputs["Position"], r.inputs["Vector"]); bp = N("ShaderNodeBump"); bp.inputs["Strength"].default_value = .12; bp.inputs["Distance"].default_value = .1; K(r.outputs[0], bp.inputs["Height"]); K(bp.outputs[0], gl.inputs["Normal"])
    fr = N("ShaderNodeFresnel"); fr.inputs[0].default_value = 1.33; K(bp.outputs[0], fr.inputs["Normal"]); lp = N("ShaderNodeLightPath"); inv = N("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1; K(lp.outputs["Is Shadow Ray"], inv.inputs[1]); s = N("ShaderNodeMath"); s.operation = "MULTIPLY"; K(fr.outputs[0], s.inputs[0]); K(inv.outputs[0], s.inputs[1])
    fora = N("ShaderNodeMath"); fora.operation = "SUBTRACT"; fora.inputs[0].default_value = 1; K(g.outputs["Backfacing"], fora.inputs[1]); w = N("ShaderNodeMath"); w.operation = "MULTIPLY"; K(s.outputs[0], w.inputs[0]); K(fora.outputs[0], w.inputs[1])  # só a face de cima reflete
    x = N("ShaderNodeMixShader"); K(w.outputs[0], x.inputs[0]); K(tr.outputs[0], x.inputs[1]); K(gl.outputs[0], x.inputs[2]); K(x.outputs[0], o.inputs[0]); return m
def material(n, m):
    tipo, ac, cor, asp, met = m.get("tipo") or "", m.get("acabamento") or "", [float(x) for x in m["cor"]], float(m["aspereza"]), float(m["metal"]); nome = f"{n} {tipo}"
    if m.get("foto"):
        p = os.path.join(saida, f"foto{n}.jpg"); open(p, "wb").write(ler(m["foto"][0], m["foto"][1], np.uint8).tobytes()); return vestir(nome, lambda t: misturar(t, "MULTIPLY", caixa(t, p, float(m["metros"])), tuple(cor)), asp, .15, met)
    if tipo == "glass": return vidro()
    if tipo == "water": return agua(nome)
    if tipo == "mirror": return liso(nome, (.9, .92, .92), .01, 1.0)
    if tipo == "floor": f, a, r, b = PISO.get(ac, PISO["porcelain"]); return vestir(nome, f(*a), r, b, 0.0, .05)
    if tipo == "wall" and ac in PAREDE_FOTO: i, k, r, b = PAREDE_FOTO[ac]; return vestir(nome, foto(i, k), r, b)
    if tipo == "wall": return vestir(nome, pintura(rgb(PAREDE.get(ac, "#f4f2ee"))), .75, .4)
    if tipo == "ceiling":
        if ac == "modular": return vestir(nome, foto("OfficeCeiling001", 2.5, (1, 1, 1), .85), .85, .2)
        if ac == "woodSlats": return vestir(nome, foto("oak_veneer_03", 1.2), .5, .1)
        if ac == "concrete": return vestir(nome, foto("Concrete034", 3.0, (1, .99, .97), .7), .7, .2)
        return vestir(nome, pintura(rgb({"grey": "#b9bcbe", "black": "#2b2d30"}.get(ac, "#f7f6f3"))), .85, .1)
    if tipo == "door": return liso(nome, rgb(PORTA_COR[ac]), .4) if ac in PORTA_COR else liso(nome, (.4, .43, .46), .3, 1.0) if ac == "steel" else vestir(nome, foto(PORTA.get(ac, PORTA["veneer"])[0], 1.0, PORTA.get(ac, PORTA["veneer"])[1]), .4, .08)
    if tipo in ("concrete", "steel") and m.get("pontos"): return pontos(nome, asp, met)  # estrutura nas cores vivas
    if tipo in ("concrete", "archConcrete"): return vestir(nome, foto("Concrete034", 3.0, (1, .98, .95), {"light": .95, "white": 1.2, "dark": .4}.get(ac, .62)), .65, .3)
    if tipo in ("furniture", "generic", "mep"): return pontos(nome, {"furniture": .42, "generic": .5, "mep": .4}[tipo], 0.0, tipo == "furniture")
    if tipo == "vizinhos": return pontos(nome, .85)
    if tipo == "site": return grama(nome)
    if tipo == "clay": return vestir(nome, foto("clay_roof_tiles_02", 2.0), .8, .4)
    if tipo == "ceramic": return liso(nome, (.85, .85, .85), .08)
    if tipo in ("frame", "rail", "trim", "steel", "sheet"): return liso(nome, cor if tipo != "steel" else [.45, .48, .5], asp, max(met, .5))
    return pontos(nome, asp, met) if m.get("pontos") else liso(nome, cor, asp, met)
feitos = {}  # material pronto -> (material, tipo)
def preparar(lista, k):
    """Os materiais de uma aparência do prédio; os que não mudam entre as vistas são feitos uma vez só."""
    l = []
    for n, m in enumerate(lista):
        c = f"{n} {json.dumps(m, sort_keys=True)}"
        if c not in feitos:
            try: x = material(f"{k}.{n}", m)
            except (OSError, ValueError) as e: aviso("textura:", e); x = liso(f"{k}.{n} {m.get('tipo') or ''}", [min(.85, float(x)) for x in m["cor"]], float(m["aspereza"]))  # sem internet: cor lisa
            feitos[c] = (x, m.get("tipo") or "")
        l.append(feitos[c][0])
    return l
APARENCIAS = [preparar(H["materiais"], 0)] + [preparar(a["materiais"], k + 1) for k, a in enumerate(H.get("aparencias") or [])]; MATS = APARENCIAS[0]

# ---- geometria
RUMO = float(H.get("rumo") or 0); CR, SR = math.cos(RUMO), math.sin(RUMO)
def medidas(P, I):
    """Como no tour: pisos e tetos na direção principal do prédio, paredes ao longo da própria face, com a altura na vertical."""
    p = P[I].astype(np.float64); a, b, c = p[0::3], p[1::3], p[2::3]; n = np.cross(b - a, c - a); n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]; n = np.repeat(n, 3, 0)
    f = np.abs(n[:, 2]) > .6; l = np.maximum(np.hypot(n[:, 0], n[:, 1]), 1e-9); return np.stack([np.where(f, p[:, 0] * CR - p[:, 1] * SR, (p[:, 1] * n[:, 0] - p[:, 0] * n[:, 1]) / l), np.where(f, p[:, 0] * SR + p[:, 1] * CR, p[:, 2])], 1)
def malha(nome, P, I, mats, cor=None, uv=None, mi=None):
    n = len(I) // 3; me = bpy.data.meshes.new(nome); me.vertices.add(len(P)); me.vertices.foreach_set("co", P.astype(np.float32).ravel()); me.loops.add(n * 3); me.loops.foreach_set("vertex_index", I[:n * 3].astype(np.int32)); me.polygons.add(n); me.polygons.foreach_set("loop_start", np.arange(0, n * 3, 3, dtype=np.int32))
    for m in mats: me.materials.append(m)
    if mi is not None: me.polygons.foreach_set("material_index", mi.astype(np.int32))
    if cor is not None: me.color_attributes.new("Cor", "FLOAT_COLOR", "POINT").data.foreach_set("color", np.concatenate([cor / 255., np.ones((len(cor), 1))], 1).astype(np.float32).ravel())
    me.uv_layers.new(name="UV").data.foreach_set("uv", (medidas(P, I[:n * 3]) if uv is None else uv[I]).astype(np.float32).ravel())
    me.polygons.foreach_set("use_smooth", np.ones(n, dtype=bool)); me.update(); o = bpy.data.objects.new(nome, me); sc.collection.objects.link(o); return o
def posicoes(n, m):
    lo, hi = np.array(m["de"], float), np.array(m["ate"], float); q = np.cumsum(ler(m["p"], n * 3, np.uint16).reshape(3, n), axis=1, dtype=np.uint16).T; return q * (np.maximum(1e-6, hi - lo) / 65535) + lo
def cores(em, n): return ler(em, n * 3, np.uint8).reshape(3, n).T
soltas = {int(f[0]) for v in H["vistas"] for f in v.get("folhas") or []}; obras, folhas = [], {}  # obras: (objeto, material, malhas dele); folhas de porta que mudam de lugar ficam separadas
juntas = {}
LIDAS = []
for k, m in enumerate(H["malhas"]):
    n = int(m["v"]); P = posicoes(n, m)
    I = np.cumsum(ler(m["x"], m["i"], np.int32)); C = cores(m["c"], n) if m["c"] >= 0 else np.full((n, 3), 200, np.uint8)
    if len(I) and (I.min() < 0 or I.max() >= n): raise SystemExit("A cena veio danificada.")
    LIDAS.append((P, I, C))

# ---- árvores do próprio modelo: copa verde, de pé, do tamanho de uma árvore, com ou sem tronco embaixo. Os triângulos delas vão para objetos à parte;
# depois de montada a cena, as que estão ao ar livre (sem laje ou telhado em cima) dão lugar a uma árvore de verdade do mesmo tamanho.
# Dentro do prédio nada é trocado: o arquivo da cena não traz o nome dos elementos, e só o nome poderia dizer que aquilo é uma árvore.
def partes_de(P, I):
    """Pedaços ligados da malha (vértices no mesmo milímetro contam como um só): um rótulo por triângulo."""
    _, u = np.unique(np.round(P * 1000).astype(np.int64), axis=0, return_inverse=True); u = u.ravel(); T = u[I].reshape(-1, 3); lab = np.arange(u.max() + 1)
    for _ in range(400):
        m_ = np.minimum(np.minimum(lab[T[:, 0]], lab[T[:, 1]]), lab[T[:, 2]]); nl = lab.copy()
        for c_ in range(3): np.minimum.at(nl, T[:, c_], m_)
        nl = nl[nl]
        if np.array_equal(nl, lab): break
        lab = nl
    return lab[T[:, 0]]
ARV_TRI = {}  # malha -> número da árvore de cada triângulo (-1: não é árvore)
ARVORES_MODELO = []  # (centro da copa, topo, base provável, raio) em coordenadas da cena (y para cima)
def achar_arvores():
    if CF.get("arvores_do_modelo") is False: return
    copas, troncos = [], []
    for k, (P, I, C) in enumerate(LIDAS):
        tipo = H["materiais"][int(H["malhas"][k]["m"])].get("tipo") or ""
        if tipo not in ("furniture", "generic", "site", "") or len(I) < 24 or len(I) > 3_000_000: continue
        Cf = C.astype(float); verde = (Cf[:, 1] > Cf[:, 0] * 1.12) & (Cf[:, 1] > Cf[:, 2] * 1.08) & (Cf[:, 1] > 25)
        marrom = (Cf[:, 0] >= Cf[:, 1]) & (Cf[:, 1] >= Cf[:, 2] * .9) & (Cf[:, 0] < 200)
        if not verde.any() and tipo == "site": continue
        lab = partes_de(P, I); T = I.reshape(-1, 3)
        for c_ in np.unique(lab):
            tri = lab == c_
            if tri.sum() < 8: continue
            vs = np.unique(T[tri]); lo, hi = P[vs].min(0), P[vs].max(0); alt = hi[1] - lo[1]; larg = max(hi[0] - lo[0], hi[2] - lo[2]); estreito = min(hi[0] - lo[0], hi[2] - lo[2])
            if verde[vs].mean() > .6 and 1.8 <= alt <= 30 and .8 <= larg <= 22 and .25 <= larg / alt <= 4 and estreito >= larg * .35: copas.append((k, c_, lo, hi, tri))  # de pé e com a planta mais ou menos redonda: banco, cerca e grama não entram
            elif marrom[vs].mean() > .5 and larg <= 1.2 and alt >= .4 and alt > larg * 1.5: troncos.append((k, c_, lo, hi, tri))
    for k, c_, lo, hi, tri in copas:
        cx, cz = (lo[0] + hi[0]) / 2, (lo[2] + hi[2]) / 2; raio = max(hi[0] - lo[0], hi[2] - lo[2]) / 2; base = lo[1]
        i_ = len(ARVORES_MODELO); ARV_TRI.setdefault(k, np.full(len(LIDAS[k][1]) // 3, -1))[tri] = i_
        for k2, c2, lo2, hi2, tri2 in troncos:  # o tronco embaixo da copa
            if abs((lo2[0] + hi2[0]) / 2 - cx) < raio * .6 and abs((lo2[2] + hi2[2]) / 2 - cz) < raio * .6 and hi2[1] >= lo[1] - .3 and lo2[1] < lo[1]:
                ARV_TRI.setdefault(k2, np.full(len(LIDAS[k2][1]) // 3, -1))[tri2] = i_; base = min(base, lo2[1])
        ARVORES_MODELO.append({"centro": (cx, (lo[1] + hi[1]) / 2, cz), "topo": hi[1], "base": base, "raio": raio, "objetos": []})
try: achar_arvores()
except Exception as e: ARV_TRI.clear(); ARVORES_MODELO.clear(); aviso("árvores do modelo: nenhuma,", e)
# ---- móveis de verdade: a cena traz o nome e o tipo de cada móvel (sofá, poltrona, cadeira, banqueta, mesa, mesa de centro, cama, criado-mudo); os que
# forem reconhecidos saem e dão lugar a um modelo 3D realista (Poly Haven, CC0, copiado para o site do aplicativo), girado para o mesmo lado e esticado
# para a mesma caixa. Elementos com "árvore" no nome viram árvore de verdade mesmo dentro do prédio.
MOV_TRI = {}  # malha -> triângulos que saem
def _sem_acento(s):
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")
MOVEL_RE = [("sofa", r"\b(sofa|sofas|couch|settee|chaise|recamier|divan)\b"), ("poltrona", r"\b(poltronas?|armchairs?|arm chair|lounge chair|bergere)\b"),
            ("centro", r"(mesa (de )?centro|coffee table)"), ("criado", r"(criado|cabeceira|nightstand|bedside|mesa lateral|mesa de apoio|side table|end table)"),
            ("banqueta", r"\b(banquetas?|banco alto|stools?|puff|pufe|pouf)\b"), ("cadeira", r"\b(cadeiras?|chairs?)\b"), ("cama", r"\b(camas?|beds?)\b"),
            ("mesa", r"\b(mesas?|tables?)\b")]
MOVEL_FORA = r"(rodas|wheel|escritorio|escrivaninha|desk|bancada|sinuca|pingue|bilhar|maca|hospital|berco|crib|trocador|cozinha|kitchen|bwc|banheiro|sanit|lavat|pia|sink|cuba)"
MEDIDAS = {"sofa": (1.1, 4.6, .45, 1.3), "poltrona": (.5, 1.4, .5, 1.4), "cadeira": (.3, .95, .6, 1.3), "banqueta": (.25, .75, .35, 1.15), "mesa": (.5, 4.5, .6, 1.0),
           "centro": (.35, 2.2, .2, .6), "cama": (1.7, 2.8, .2, 1.7), "criado": (.25, .8, .3, .85)}  # maior lado e altura, em metros
def tipo_movel(nome, fam):
    t = _sem_acento(f"{nome} {fam}").replace("_", " ").replace("-", " ")
    if re.search(MOVEL_FORA, t): return None
    for k_, r_ in MOVEL_RE:
        if re.search(r_, t): return k_
    return None
def caixa_xy(V):
    """Caixa de menor área na planta: centro, ângulo do lado maior, comprimento, largura, z de baixo e de cima."""
    q = V[:, :2]
    if len(q) > 4000: q = q[np.random.default_rng(0).choice(len(q), 4000, replace=False)]
    melhor = None
    for g in range(90):
        a = math.radians(g); u = np.array([math.cos(a), math.sin(a)]); v = np.array([-u[1], u[0]]); pu, pv = q @ u, q @ v; ar = (pu.max() - pu.min()) * (pv.max() - pv.min())
        if melhor is None or ar < melhor[0] - 1e-9: melhor = (ar, a, pu.min(), pu.max(), pv.min(), pv.max())
    _, a, u0, u1, v0, v1 = melhor
    if v1 - v0 > u1 - u0: a += math.pi / 2; u0, u1, v0, v1 = v0, v1, -u1, -u0
    u = np.array([math.cos(a), math.sin(a)]); v = np.array([-u[1], u[0]]); c = u * (u0 + u1) / 2 + v * (v0 + v1) / 2
    return c, a, u1 - u0, v1 - v0, float(V[:, 2].min()), float(V[:, 2].max())
def costas(V, c, a, L, W, z0, z1, tipo):
    """Para que lado fica o encosto (ou a cabeceira): o lado em que está a parte mais alta, olhando só a faixa do meio (os braços do sofá não contam). Devolve o ângulo dele, ou None."""
    u = np.array([math.cos(a), math.sin(a)]); v = np.array([-u[1], u[0]]); d = V[:, :2] - c; pu, pv = d @ u, d @ v; alto = V[:, 2] > z0 + .62 * (z1 - z0); r = []
    for eixo, meio, lado, outro in ((0, pu, L, np.abs(pv) < W * .3), (1, pv, W, np.abs(pu) < L * .3)):
        if (tipo == "sofa" and eixo == 0) or (tipo == "cama" and eixo == 1): continue
        q = alto & outro
        if q.sum() < 3: continue
        r.append((abs(float(meio[q].mean())) / max(.05, lado / 2), float(meio[q].mean()), eixo))
    if not r: return None
    f, m_, eixo = max(r)
    if f < .12: return None
    return a + (0 if m_ > 0 else math.pi) if eixo == 0 else a + (math.pi / 2 if m_ > 0 else -math.pi / 2)
MOLDES = {}
def molde(m):
    """Importa um móvel (uma vez) e guarda as malhas, já na posição dele, fora da cena."""
    if m["id"] in MOLDES: return MOLDES[m["id"]]
    app = str(CF.get("aplicativo") or "https://projestrutural.github.io/ifc-merger-fragments/").rstrip("/") + "/central/moveis/"
    d = os.path.join(CACHE, "moveis", m["id"])
    for a_ in m["arquivos"]:
        p = os.path.join(d, *a_.split("/"))
        if not os.path.exists(p):
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with urllib.request.urlopen(app + m["id"] + "/" + "/".join(urllib.parse.quote(x) for x in a_.split("/")), timeout=300) as r: b = r.read()
            open(p + ".tmp", "wb").write(b); os.replace(p + ".tmp", p)
    antes = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=os.path.join(d, m["arquivos"][0])); bpy.context.view_layer.update()
    novos = [o for o in bpy.data.objects if o not in antes]; mal = []
    for o in novos:
        if o.type == "MESH" and len(o.data.vertices): me = o.data.copy(); me.transform(o.matrix_world); mal.append(me)
    for o in novos: bpy.data.objects.remove(o, do_unlink=True)
    if not mal: MOLDES[m["id"]] = None; return None
    V = np.concatenate([(lambda me: (lambda a: (me.vertices.foreach_get("co", a), a.reshape(-1, 3))[1])(np.empty(len(me.vertices) * 3, np.float32)))(me) for me in mal]).astype(float)
    if len(V) > 20000: V = V[np.random.default_rng(1).choice(len(V), 20000, replace=False)]
    MOLDES[m["id"]] = (mal, V); return MOLDES[m["id"]]
def encaixe(V, tipo, alvo):
    """Matriz que leva os pontos V (um móvel) para a caixa alvo (c, ângulo das costas, largura, fundo, z0, z1). None se a forma não combina."""
    c, a, L, W, z0, z1 = caixa_xy(V); tras = costas(V, c, a, L, W, z0, z1, tipo)
    if tras is None: tras = a + math.pi / 2  # mesa, banqueta: o lado maior fica de frente, como no móvel do modelo
    R = Matrix.Rotation(math.pi / 2 - tras, 4, "Z"); Vr = np.asarray(V @ np.array(R.to_3x3()).T)
    lo, hi = Vr.min(0), Vr.max(0); ec, ea, eW, eD, ez0, ez1 = alvo
    s = np.array([eW / max(1e-3, hi[0] - lo[0]), eD / max(1e-3, hi[1] - lo[1]), (ez1 - ez0) / max(1e-3, hi[2] - lo[2])])
    if s.max() / s.min() > (1.35 if tipo == "cama" else 1.8): return None, s.max() / s.min()  # cama esticada demais vira outra coisa
    M = Matrix.Translation((ec[0], ec[1], ez0)) @ Matrix.Rotation(ea - math.pi / 2, 4, "Z") @ Matrix.Diagonal((*s, 1)) @ Matrix.Translation((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])) @ R
    return M, s.max() / s.min()
def amostra(P, T, n=1500):
    """Pontos espalhados pela superfície, na proporção da área."""
    a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]; ar = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    if not ar.sum() > 0: return P[:n]
    g = np.random.default_rng(2); k = g.choice(len(T), n, p=ar / ar.sum()); u, v = g.random(n), g.random(n); f = u + v > 1; u[f], v[f] = 1 - u[f], 1 - v[f]
    return a[k] + (b[k] - a[k]) * u[:, None] + (c[k] - a[k]) * v[:, None]
def diferenca(A, B):
    """Quanto a forma de dois móveis difere, em metros: (média, a dos 10% mais afastados), o pior dos dois sentidos."""
    from mathutils.kdtree import KDTree
    pior = [0., 0.]
    for X, Y in ((A, B), (B, A)):
        t = KDTree(len(Y))
        for i, q in enumerate(Y): t.insert(q, i)
        t.balance(); d = np.array([t.find(q)[2] for q in X]); pior = [max(pior[0], float(d.mean())), max(pior[1], float(np.quantile(d, .9)))]
    return pior
PARECIDO = (.035, .075)  # acima disto é outro móvel: fica o do modelo, como a pessoa viu na hora da captura
def triangulos(me):
    me.calc_loop_triangles(); P = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", P); T = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get("vertices", T); return P.reshape(-1, 3).astype(float), T.reshape(-1, 3)
FORMAS = {}
def forma(id_):
    if id_ not in FORMAS:
        Ps, Ts, n = [], [], 0
        for me in MOLDES[id_][0]: P, T = triangulos(me); Ps.append(P); Ts.append(T + n); n += len(P)
        FORMAS[id_] = amostra(np.concatenate(Ps), np.concatenate(Ts))
    return FORMAS[id_]
def preparar_moveis():
    if CF.get("moveis") is False: return 0
    grupos = {}
    for k, m in enumerate(H["malhas"]):
        for it in m.get("itens") or []:
            eid, nome, ifc, fam, t0, t1 = it; t0, t1 = int(t0), int(t1)
            if t1 <= t0: continue
            g = grupos.setdefault(int(eid), {"nome": str(nome), "fam": str(fam), "ifc": str(ifc), "partes": []}); g["partes"].append((k, t0, t1))
    if not grupos: return 0
    # árvores com nome de árvore: viram árvore de verdade mesmo dentro do prédio
    for g in grupos.values():
        if not re.search(r"\b(arvores?|trees?|palmeiras?|palm)\b", _sem_acento(f"{g['nome']} {g['fam']}")) or CF.get("arvores_do_modelo") is False: continue
        if any(k in ARV_TRI and (ARV_TRI[k][t0:t1] >= 0).any() for k, t0, t1 in g["partes"]): continue
        V = np.concatenate([LIDAS[k][0][np.unique(LIDAS[k][1][t0 * 3:t1 * 3])] for k, t0, t1 in g["partes"]]); lo, hi = V.min(0), V.max(0)
        if hi[1] - lo[1] < .8: continue
        i_ = len(ARVORES_MODELO)
        for k, t0, t1 in g["partes"]: ARV_TRI.setdefault(k, np.full(len(LIDAS[k][1]) // 3, -1))[t0:t1] = i_
        ARVORES_MODELO.append({"centro": ((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2), "topo": hi[1], "base": lo[1], "raio": max(hi[0] - lo[0], hi[2] - lo[2]) / 2, "objetos": [], "nome": True})
    lista = None
    app = str(CF.get("aplicativo") or "https://projestrutural.github.io/ifc-merger-fragments/").rstrip("/") + "/central/moveis/"
    d = os.path.join(CACHE, "moveis"); os.makedirs(d, exist_ok=True); arq = os.path.join(d, "moveis.json")
    try:
        if not os.path.exists(arq) or time.time() - os.path.getmtime(arq) > 86400:
            with urllib.request.urlopen(app + "moveis.json", timeout=30) as r: b = r.read()
            json.loads(b); open(arq + ".tmp", "wb").write(b); os.replace(arq + ".tmp", arq)
    except Exception as e: aviso("móveis: lista não baixada,", e)
    try: lista = [x for x in json.load(open(arq, encoding="utf-8")) if re.fullmatch(r"\w+", str(x.get("id"))) and x.get("arquivos") and all(re.fullmatch(r"[\w][\w./-]*", a_) and ".." not in a_ for a_ in x["arquivos"])]
    except (OSError, ValueError): lista = []
    if not lista: return 0
    col = bpy.data.collections.new("móveis"); sc.collection.children.link(col); feitos = 0; usado = {}; diferentes = set()
    for g in grupos.values():
        tipo = tipo_movel(g["nome"], g["fam"])
        if not tipo: continue
        V = eixos(np.concatenate([LIDAS[k][0][np.unique(LIDAS[k][1][t0 * 3:t1 * 3])] for k, t0, t1 in g["partes"]])).astype(float)
        if len(V) < 4: continue
        c, a, L, W, z0, z1 = caixa_xy(V); h = z1 - z0
        if tipo == "mesa" and h < .55: tipo = "centro" if L > .8 else "criado"
        lo_, hi_, hl, hh = MEDIDAS[tipo]
        if not (lo_ <= L <= hi_ and hl <= h <= hh): continue
        tras = costas(V, c, a, L, W, z0, z1, tipo) if tipo not in ("mesa", "centro", "banqueta", "criado") else None
        if tras is None: tras = a + math.pi / 2  # sem encosto achado: o lado maior fica de frente
        larg = abs(L * math.sin(tras - a)) + abs(W * math.cos(tras - a)); fundo = abs(L * math.cos(tras - a)) + abs(W * math.sin(tras - a))
        alvo = (c, tras, larg, fundo, z0, z1); melhor = None; orig = None
        cands = [x for x in lista if x.get("tipo") == tipo]; cands.sort(key=lambda x: x["id"] != usado.get(tipo))  # o mesmo modelo para os iguais, se servir
        for m_ in cands:
            try: mo = molde(m_)
            except Exception as e: aviso("móvel", m_["id"], "não carregou,", e); MOLDES[m_["id"]] = None; continue
            if not mo: continue
            M, r_ = encaixe(mo[1], tipo, alvo)
            if M is None: continue
            if orig is None: orig = amostra(eixos(np.concatenate([LIDAS[k][0][LIDAS[k][1][t0 * 3:t1 * 3]] for k, t0, t1 in g["partes"]])).astype(float), np.arange(sum(t1 - t0 for _, t0, t1 in g["partes"]) * 3).reshape(-1, 3))
            Mn = np.array(M); dm, d9 = diferenca(orig, forma(m_["id"]) @ Mn[:3, :3].T + Mn[:3, 3])
            if dm > PARECIDO[0] or d9 > PARECIDO[1]: diferentes.add(g["nome"].split(":")[0][:40]); continue
            if melhor is None or r_ < melhor[2] - .15: melhor = (m_, M, r_)
            if melhor and melhor[2] < 1.25: break
        if not melhor: continue
        m_, M, _ = melhor; usado[tipo] = m_["id"]
        for j_, me in enumerate(MOLDES[m_["id"]][0]): o = bpy.data.objects.new(f"móvel {tipo} {m_['id']} {j_}", me); o.matrix_world = M; col.objects.link(o)
        for k, t0, t1 in g["partes"]: MOV_TRI.setdefault(k, np.zeros(len(LIDAS[k][1]) // 3, bool))[t0:t1] = True
        feitos += 1
    if diferentes: aviso("móveis mantidos como no modelo (nenhum parecido):", ", ".join(sorted(diferentes)[:12]))
    return feitos
try: aviso("móveis trocados:", preparar_moveis())
except Exception as e: MOV_TRI.clear(); aviso("móveis: nenhum trocado,", e)
for k, m in enumerate(H["malhas"]):
    P, I, C = LIDAS[k]; n = len(P)
    if k in MOV_TRI:  # móveis trocados por um de verdade: os triângulos do original saem
        fica = ~MOV_TRI[k]; T = I.reshape(-1, 3)
        if k in ARV_TRI: ARV_TRI[k] = ARV_TRI[k][fica]
        I = T[fica].ravel()
    if k in ARV_TRI:  # as árvores achadas ficam num objeto só delas (o resto da malha não muda: as cores por vértice continuam valendo)
        x = ARV_TRI[k]; T = I.reshape(-1, 3)
        for a_ in np.unique(x[x >= 0]): arv = juntas.setdefault((int(m["m"]), "arvore", -2 - int(a_)), [[], [], [], 0, []]); arv[0].append(P); arv[1].append(T[x == a_].ravel() + arv[3]); arv[2].append(C); arv[3] += n
        I = T[x < 0].ravel()
    j = juntas.setdefault((int(m["m"]), "solta" if k in soltas else "folha" if m.get("folha") else "obra", k if k in soltas else -1), [[], [], [], 0, []]); j[4].append(k); j[0].append(P); j[1].append(I + j[3]); j[2].append(C); j[3] += n
LIDAS = None
for (k, grupo, i), (P, I, C, _, quais) in juntas.items():
    o = malha(f"{grupo} {k} {H['materiais'][k].get('tipo')}", eixos(np.concatenate(P)), np.concatenate(I), [MATS[k]], np.concatenate(C))
    if grupo != "arvore": obras.append((o, k, quais))
    else: ARVORES_MODELO[-2 - i]["objetos"].append(o)
    if i >= 0: folhas[i] = (o, o.data)
if not any(m.get("tipo") == "site" for m in H["materiais"]) and juntas:  # sem terreno: um piso claro sob o ponto mais baixo, para as sombras
    q = np.array([[*m["de"], *m["ate"]] for m in H["malhas"]], float); x0, y0, z0 = q[:, 0].min(), q[:, 1].min() - .02, q[:, 2].min(); x1, z1 = q[:, 3].max(), q[:, 5].max(); g = 400; P = eixos(np.array([[x0 - g, y0, z0 - g], [x0 - g, y0, z1 + g], [x1 + g, y0, z1 + g], [x1 + g, y0, z0 - g]]))
    malha("piso de fundo", P, np.array([0, 1, 2, 0, 2, 3]), [gramado_em_volta()])
aviso("triângulos", sum(int(m["i"]) for m in H["malhas"]) // 3)

# ---- cenário: os prédios vizinhos (OpenStreetMap, brancos) ganham fachadas de verdade, e onde não há nada em volta, prédios de fundo, longe do modelo.
# Fachadas: "Super Low-poly Background Buildings", de Jungle Jim (Sketchfab), CC BY 4.0 — publicadas junto com o aplicativo em cenario/fachadas.
CEN = {"fachadas": [], "cobertura": None}
def baixar_cenario(nome, pasta="fachadas"):
    if not re.fullmatch(r"[a-z]+\.(jpg|json|glb)", nome) or pasta not in ("fachadas", "predios"): raise ValueError(nome)
    d = os.path.join(CACHE, "cenario", pasta); os.makedirs(d, exist_ok=True); p = os.path.join(d, nome)
    if not os.path.exists(p) or (nome.endswith(".json") and time.time() - os.path.getmtime(p) > 86400):
        app = str(CF.get("aplicativo") or "https://projestrutural.github.io/ifc-merger-fragments/").rstrip("/") + f"/cenario/{pasta}/"
        with urllib.request.urlopen(app + nome, timeout=60) as r: b = r.read()
        with open(p + ".tmp", "wb") as f: f.write(b)
        os.replace(p + ".tmp", p)
    return p
def fachada(nome, caminho, largura, altura, tom=1.0, aspereza=.75):
    m, t, b, N, K = novo(nome); g = N("ShaderNodeUVMap"); g.uv_map = "UV"; s = N("ShaderNodeVectorMath"); s.operation = "MULTIPLY"; s.inputs[1].default_value = (1 / largura, 1 / altura, 1)
    K(g.outputs[0], s.inputs[0]); i = N("ShaderNodeTexImage"); i.image = imagem(caminho); K(s.outputs[0], i.inputs[0])
    x = N("ShaderNodeMix"); x.data_type = "RGBA"; x.blend_type = "MULTIPLY"; x.inputs[0].default_value = 1; x.inputs[7].default_value = (tom, tom, tom, 1); K(i.outputs[0], x.inputs[6]); K(x.outputs[2], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = aspereza; return m
def preparar_cenario():
    if CF.get("cenario") is False: return False
    try:
        d = json.load(open(baixar_cenario("fachadas.json"), encoding="utf-8"))
        for f in d["fachadas"]: CEN["fachadas"].append({**f, "mat": fachada(f"fachada {f['id']}", baixar_cenario(f["id"] + ".jpg"), float(f["largura"]), float(f["altura"]))})
        c = d["cobertura"]; CEN["cobertura"] = fachada("cobertura", baixar_cenario(c["id"] + ".jpg"), float(c["largura"]), float(c["altura"]), .8, .9)
        return bool(CEN["fachadas"])
    except Exception as e: aviso("cenário sem fachadas:", e); return False
COM_DEFEITO = {"europeu_01", "europeu_03", "europeu_04", "europeu_05", "europeu_08", "cidade_01", "cidade_02", "bairro_05"}  # saem pretos no cálculo, são só um telhado ou várias peças soltas
MODELOS = []  # prédios de verdade para o fundo (cenario/predios, CC BY 4.0): {"me", "largura", "fundo", "altura"}
def preparar_predios():
    if CF.get("predios_modelos") is False: return 0
    try: d = json.load(open(baixar_cenario("predios.json", "predios"), encoding="utf-8"))
    except Exception as e: aviso("sem prédios de fundo de verdade:", e); return 0
    for pac in d.get("pacotes") or []:
        try:
            antes = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=baixar_cenario(pac["arquivo"], "predios")); bpy.context.view_layer.update()
            novos = [o for o in bpy.data.objects if o not in antes]; por = {x["id"]: x for x in pac["predios"]}
            for o in novos:
                x = por.get(o.name.split(".")[0])
                if o.type == "MESH" and x and x["id"] not in COM_DEFEITO: me = o.data.copy(); me.transform(Matrix.Translation(-o.matrix_world.translation) @ o.matrix_world); MODELOS.append({**x, "me": me})
            for o in novos: bpy.data.objects.remove(o, do_unlink=True)
        except Exception as e: aviso(f"pacote {pac.get('id')} de prédios não entrou:", e)
    return len(MODELOS)
def modelo_para(h, rng, maior):
    """Um prédio de verdade com altura perto de h (de 0,6 a 1,6 vez) e planta que cabe; None se nenhum serve."""
    l = [m for m in MODELOS if .6 * h <= m["altura"] <= 1.6 * h and max(m["largura"], m["fundo"]) <= maior]
    return l[int(rng.integers(0, len(l)))] if l else None
def faixa_de(h):
    return "baixo" if h < 12 else "medio" if h < 36 else "alto"
def escolher(h, chave):
    l = [f for f in CEN["fachadas"] if f.get(faixa_de(h))] or CEN["fachadas"]; return l[int(chave) % len(l)]
def uv_paredes(P, T, rot):
    """Paredes: metros ao longo da face (u) e altura acima da base do prédio (v), para os andares da textura começarem no chão; coberturas: planta."""
    a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]; n = np.cross(b - a, c - a); n /= np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None]
    tet = np.abs(n[:, 2]) > .6; l = np.maximum(np.hypot(n[:, 0], n[:, 1]), 1e-9); uv = np.zeros((len(T), 3, 2))
    for j in range(3):
        q = P[T[:, j]]; uv[:, j, 0] = np.where(tet, q[:, 0], (q[:, 1] * n[:, 0] - q[:, 0] * n[:, 1]) / l) + rot[:, 0]; uv[:, j, 1] = np.where(tet, q[:, 1], q[:, 2] - rot[:, 1])
    return uv, tet
VIZ = {"partes": [], "pontos": []}  # (centro x, y, base, altura) de cada prédio vizinho, para o fundo não cair em cima deles
CHAO_VIZ = []  # altura do chão que vem junto com os prédios vizinhos
def chao_vizinho():
    """O chão em volta do lote vem na mesma malha dos prédios vizinhos (city.ts do Tour): vira gramado, um objeto à parte, onde se pode plantar. Sem isto ficava com a cara de uma laje e sem árvores."""
    for o, k, quais in list(obras):
        if (H["materiais"][k].get("tipo") or "") != "vizinhos": continue
        me = o.data; P = np.zeros(len(me.vertices) * 3); me.vertices.foreach_get("co", P); P = P.reshape(-1, 3); I = np.zeros(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", I); T = I.reshape(-1, 3); z = P[T][:, :, 2]
        if not len(T): continue
        a, b, c = P[T[:, 0]], P[T[:, 1]], P[T[:, 2]]; plana = np.ptp(z, 1) < .02
        if not plana.any(): continue
        nivel = float(z[plana].min()); chao_ = plana & (z.max(1) < nivel + .05)  # as faces deitadas mais baixas: os prédios só têm cobertura, sempre acima
        area = np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2
        if area[chao_].sum() < 20_000: continue
        malha("chão da vizinhança site", P, T[chao_].ravel(), [gramado_em_volta()]).pass_index = 3; CHAO_VIZ.append(nivel)
        import bmesh
        bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table(); bmesh.ops.delete(bm, geom=[bm.faces[int(i)] for i in np.flatnonzero(chao_)], context="FACES"); bm.to_mesh(me); bm.free(); me.update()
    return len(CHAO_VIZ)
def fechar_chao():
    """O chão da vizinhança para em degraus de 1 m em volta do lote; onde, visto de cima, só aparece o piso de fundo, bem mais baixo, o gramado continua até encostar no modelo."""
    if not CHAO_VIZ or not any(o.name.startswith("piso de fundo") for o in bpy.data.objects): return 0
    q = np.array([[*m["de"], *m["ate"]] for m in H["malhas"] if (H["materiais"][int(m["m"])].get("tipo") or "") not in ("vizinhos", "site")], float)
    if not len(q): return 0
    x0, x1, y0, y1 = q[:, 0].min() - 34, q[:, 3].max() + 34, -q[:, 5].max() - 34, -q[:, 2].min() + 34; c = max(.4, math.sqrt((x1 - x0) * (y1 - y0) / 120_000)); nx, ny = int((x1 - x0) / c) + 1, int((y1 - y0) / c) + 1; topo = float(q[:, 4].max()) + 50
    bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); ab = np.zeros((ny, nx), bool); z = CHAO_VIZ[0]
    for j in range(ny):
        for i in range(nx):
            ok, h, _, _, o, _ = sc.ray_cast(dg, Vector((x0 + (i + .5) * c, y0 + (j + .5) * c, topo)), Vector((0, 0, -1)), distance=topo - z + 200); ab[j, i] = not ok or (o.name.startswith("piso de fundo") and h.z < z - .015)
    if not ab.any(): return 0
    g = ab.copy()
    for _ in range(max(1, round(.8 / c))): v = np.pad(g, 1); g = v[1:-1, 1:-1] | v[:-2, 1:-1] | v[2:, 1:-1] | v[1:-1, :-2] | v[1:-1, 2:]  # entra um pouco por baixo da borda da laje
    l = []
    for j in range(ny):
        i = 0
        while i < nx:
            if not g[j, i]: i += 1; continue
            e = i
            while e + 1 < nx and g[j, e + 1]: e += 1
            a, b, u, w = x0 + i * c, x0 + (e + 1) * c, y0 + j * c, y0 + (j + 1) * c; l.append([[a, u, z - .004], [b, u, z - .004], [b, w, z - .004], [a, w, z - .004]]); i = e + 1
    I = np.array([[k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3] for k in range(len(l))]).ravel(); malha("chão até o modelo site", np.array(l, float).reshape(-1, 3), I, [gramado_em_volta()]).pass_index = 3; return int(ab.sum())
def vestir_vizinhos():
    n_ = 0
    for o, k, quais in obras:
        if (H["materiais"][k].get("tipo") or "") != "vizinhos": continue
        me = o.data; P = np.zeros(len(me.vertices) * 3); me.vertices.foreach_get("co", P); P = P.reshape(-1, 3)
        I = np.zeros(len(me.polygons) * 3, np.int64); me.polygons.foreach_get("vertices", I); T = I.reshape(-1, 3)
        lab = partes_de(P, I); _, ix = np.unique(lab, return_inverse=True); ix = ix.ravel(); np_ = ix.max() + 1 if len(ix) else 0
        zt = P[T][:, :, 2]; lo = np.full(np_, np.inf); hi = np.full(np_, -np.inf); np.minimum.at(lo, ix, zt.min(1)); np.maximum.at(hi, ix, zt.max(1))
        cx = np.zeros(np_); cy = np.zeros(np_); cnt = np.zeros(np_); ctr = P[T].mean(1); np.add.at(cx, ix, ctr[:, 0]); np.add.at(cy, ix, ctr[:, 1]); np.add.at(cnt, ix, 1); cx /= np.maximum(cnt, 1); cy /= np.maximum(cnt, 1)
        alt = hi - lo; chave = np.abs(np.round(cx * 7.3 + cy * 3.1)).astype(np.int64)
        esc = [escolher(alt[i], chave[i]) for i in range(np_)]; mats = list(dict.fromkeys(id(f["mat"]) for f in esc)); por = {id(f["mat"]): f["mat"] for f in esc}
        rot = np.stack([(chave % 97) * .37, lo], 1)[ix]; uv, tet = uv_paredes(P, T, rot)
        while len(me.materials) > 1: me.materials.pop()
        for mid in mats: me.materials.append(por[mid])
        me.materials.append(CEN["cobertura"]); idx = {mid: j + 1 for j, mid in enumerate(mats)}
        mi = np.array([len(mats) + 1 if tet[t] else idx[id(esc[ix[t]]["mat"])] for t in range(len(T))], np.int32)
        me.polygons.foreach_set("material_index", mi); me.uv_layers["UV"].data.foreach_set("uv", uv.astype(np.float32).ravel()); me.update()
        VIZ["partes"] += [(cx[i], cy[i], lo[i], alt[i]) for i in range(np_) if alt[i] > .5]; n_ += int((alt > .5).sum())
    return n_
try: aviso("chão da vizinhança:", chao_vizinho(), "gramado até o modelo:", fechar_chao())
except Exception as e: aviso("chão da vizinhança: como veio,", e)
if preparar_cenario():
    try: aviso("prédios vizinhos com fachada:", vestir_vizinhos())
    except Exception as e: aviso("vizinhos sem fachada:", e)
    if CF.get("predios_de_fundo") is not False: aviso("modelos de prédios:", preparar_predios())

# ---- árvores em volta do prédio, no terreno, fora da frente das câmeras (as do modelo ficam como estão)
def tubos(seg, lados=7):
    """Galhos: um tronco de cone para cada trecho (início, fim, raio no início, raio no fim)."""
    P, I = [], []
    for a, b, ra, rb in seg:
        d = (b - a); comp = d.length
        if comp < 1e-4: continue
        d /= comp; u = d.orthogonal().normalized(); v = d.cross(u); k = len(P)
        for c, r in ((a, ra), (b, rb)):
            for j in range(lados): ang = 2 * math.pi * j / lados; P.append(tuple(c + (u * math.cos(ang) + v * math.sin(ang)) * r))
        for j in range(lados): j2 = (j + 1) % lados; I += [k + j, k + j2, k + lados + j2, k + j, k + lados + j2, k + lados + j]
    return np.array(P, float).reshape(-1, 3), np.array(I, np.int64)
def copa(rng, seg, pontas, base, altura):
    """Folhas: pequenos cartões com o desenho da folha, em tufos em volta das pontas dos galhos."""
    q, uv, cor = [], [], []
    tufo = max(.45, altura * .085)
    for pt in pontas:
        for _ in range(110):
            c = pt + Vector(np.clip(rng.normal(0, tufo, 3), -1.8 * tufo, 1.8 * tufo)) * Vector((1, 1, .75)); n = Vector(rng.normal(0, 1, 3)) + Vector((0, 0, .8)); n.normalize()
            a = n.orthogonal().normalized(); a.rotate(Matrix.Rotation(rng.uniform(0, 6.283), 3, n)); b = n.cross(a); w, h = rng.uniform(.04, .06), rng.uniform(.08, .12)
            q += [c - a * w - b * h, c + a * w - b * h, c + a * w + b * h, c - a * w + b * h]; uv += [(0, 0), (1, 0), (1, 1), (0, 1)]
            g = rng.uniform(.75, 1.15); cor += [(13 * g + rng.uniform(-2, 4), 34 * g + rng.uniform(-3, 5), 9 * g)] * 4
    P = np.array([tuple(x) for x in q], float); I = np.array([[k, k + 1, k + 2, k, k + 2, k + 3] for k in range(0, len(P), 4)], np.int64).ravel()
    return P, I, np.array(uv, float), np.clip(np.array(cor, float), 0, 255)
def arvore(rng, base, altura, raio=None):
    seg, pontas = [], []; tronco = altura * rng.uniform(.3, .4); rt = .08 + altura * .014; e = 1.0 if not raio else max(.5, min(2.0, raio / (altura * .33)))  # e: copa mais larga ou mais estreita que o normal
    topo = base + Vector((rng.normal(0, .12), rng.normal(0, .12), tronco)); seg.append((base, topo, rt, rt * .8))
    def galho(p, d, comp, r, nivel):
        q = p + d * comp; seg.append((p, q, r, r * .62))
        if nivel == 0: pontas.append(q); pontas.append(p.lerp(q, .5)); return
        for _ in range(3 if nivel == 3 else 2):
            nd = (d + Vector(rng.normal(0, .5, 3)) + Vector((0, 0, .3))).normalized(); galho(q, nd, comp * rng.uniform(.55, .72), r * .62, nivel - 1)
    k = int(rng.integers(4, 7))
    for i in range(k):
        ang = 2 * math.pi * i / k + rng.uniform(-.4, .4); el = rng.uniform(.45, .95); d = Vector((math.cos(ang) * math.cos(el), math.sin(ang) * math.cos(el), math.sin(el)))
        galho(topo - Vector((0, 0, rng.uniform(0, tronco * .2))), Vector((d.x * e, d.y * e, d.z)).normalized(), altura * rng.uniform(.2, .26) * (1 + e) / 2, rt * .55, 3)
    galho(topo, Vector((rng.normal(0, .1), rng.normal(0, .1), 1)).normalized(), altura * .24, rt * .6, 3)
    return seg, pontas
def casca():
    m, t, b, N, K = novo("casca"); n = N("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = 18; n.inputs["Detail"].default_value = 8; c = N("ShaderNodeValToRGB"); c.color_ramp.elements[0].color = (.045, .033, .024, 1); c.color_ramp.elements[1].color = (.16, .125, .09, 1)
    K(n.outputs[0], c.inputs[0]); K(c.outputs[0], b.inputs["Base Color"]); r = N("ShaderNodeBump"); r.inputs["Strength"].default_value = .6; K(n.outputs[0], r.inputs["Height"]); K(r.outputs[0], b.inputs["Normal"]); b.inputs["Roughness"].default_value = .9; return m
def folha():
    """O desenho da folha sai das coordenadas do cartão: fora dele, transparente. Passa um pouco de luz, como uma folha de verdade."""
    m, t, b, N, K = novo("folha"); o = t.nodes["Material Output"]; a = N("ShaderNodeVertexColor"); a.layer_name = "Cor"; K(a.outputs[0], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = .55
    uv = N("ShaderNodeUVMap"); uv.uv_map = "UV"; s = N("ShaderNodeSeparateXYZ"); K(uv.outputs[0], s.inputs[0])
    def op(nome, x, y):
        n = N("ShaderNodeMath"); n.operation = nome
        for i, v in enumerate((x, y)):
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: K(v, n.inputs[i])
        return n.outputs[0]
    x = op("ABSOLUTE", op("MULTIPLY", op("SUBTRACT", s.outputs[0], .5), 2), 0); y = op("MULTIPLY", op("SUBTRACT", s.outputs[1], .5), 2)
    dentro = op("LESS_THAN", x, op("MULTIPLY", op("SUBTRACT", 1, op("MULTIPLY", y, y)), .95))
    tr = N("ShaderNodeBsdfTranslucent"); K(a.outputs[0], tr.inputs[0]); mx = N("ShaderNodeMixShader"); mx.inputs[0].default_value = .3; K(b.outputs[0], mx.inputs[1]); K(tr.outputs[0], mx.inputs[2])
    vz = N("ShaderNodeBsdfTransparent"); fim = N("ShaderNodeMixShader"); K(dentro, fim.inputs[0]); K(vz.outputs[0], fim.inputs[1]); K(mx.outputs[0], fim.inputs[2]); K(fim.outputs[0], o.inputs[0]); return m
def trocar_arvores(dg):
    """As árvores do modelo ao ar livre saem e voltam como árvore de verdade, do mesmo tamanho e no mesmo lugar. Com laje ou telhado em cima, ficam como estão."""
    l = []
    for a in ARVORES_MODELO:
        cx, _, cz = a["centro"]; p = Vector(eixos(np.array([[cx, a["topo"], cz]]))[0]) + Vector((0, 0, .05)); coberta = False
        for _ in range(30):
            ok, h, _, _, o, _ = sc.ray_cast(dg, p, Vector((0, 0, 1)), distance=80)
            if not ok: break
            if not o.name.startswith("arvore "): coberta = True; break
            p = h + Vector((0, 0, .01))
        if (coberta and not a.get("nome")) or not a["objetos"]: continue
        for o in a["objetos"]: bpy.data.objects.remove(o, do_unlink=True)
        l.append(a)
    bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); r = []
    for a in l:
        cx, _, cz = a["centro"]; b = Vector(eixos(np.array([[cx, a["base"], cz]]))[0]); topo = eixos(np.array([[cx, a["topo"], cz]]))[0][2]
        ok, h, _, _, o, _ = sc.ray_cast(dg, b + Vector((0, 0, .6)), Vector((0, 0, -1)), distance=2.5)
        if ok and not o.name.startswith("árvores"): b = Vector((b.x, b.y, h.z))  # no chão ou no vaso, se houver
        r.append((b, max(1.5, topo - b.z), a["raio"]))
    return r
PLANTADAS = []  # (x, y) das árvores em volta do prédio
def plantar():
    if not H["vistas"]: return 0
    bpy.context.view_layer.update(); dg0 = bpy.context.evaluated_depsgraph_get()
    try: do_modelo = trocar_arvores(dg0)
    except Exception as e: do_modelo = []; aviso("árvores do modelo: ficaram como estão,", e)
    galhos, folhas_, n = [[], [], 0], [[], [], [], [], 0], 0; rng0 = np.random.default_rng(11)
    def pôr(rng, base, alt, raio=None):
        nonlocal n; PLANTADAS.append((base.x, base.y))
        seg, pontas = arvore(rng, base, alt, raio); P, I = tubos(seg); galhos[0].append(P); galhos[1].append(I + galhos[2]); galhos[2] += len(P)
        P, I, U, C = copa(rng, seg, pontas, base, alt); folhas_[0].append(P); folhas_[1].append(I + folhas_[4]); folhas_[2].append(U); folhas_[3].append(C); folhas_[4] += len(P); n += 1
    for b, alt, raio in do_modelo: pôr(rng0, b, alt, raio)
    if do_modelo: aviso("árvores do modelo trocadas:", len(do_modelo))
    def fechar():
        if not n: return 0
        malha("árvores troncos", np.concatenate(galhos[0]), np.concatenate(galhos[1]), [casca()])
        malha("árvores folhas", np.concatenate(folhas_[0]), np.concatenate(folhas_[1]), [folha()], np.concatenate(folhas_[3]), np.concatenate(folhas_[2])); return n
    obra = [m for m in H["malhas"] if (H["materiais"][int(m["m"])].get("tipo") or "") not in ("site", "vizinhos")]
    if CF.get("arvores") is False or not obra: return fechar()
    q = np.array([[*m["de"], *m["ate"]] for m in obra], float); x0, y0, z0 = q[:, :3].min(0); x1, y1, z1 = q[:, 3:].max(0)
    if max(x1 - x0, z1 - z0) > 400: return fechar()  # um bairro inteiro: as árvores ficam com quem modelou
    rng = np.random.default_rng(int.from_bytes(str(H.get("titulo") or "").encode()[:8].ljust(8, b"x"), "little") % (2 ** 32))
    bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); R = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
    cams = []
    for v in H["vistas"]:
        mw = R @ Matrix.Translation(Vector(v["p"])) @ Euler((0, float(v["giro"]), 0)).to_matrix().to_4x4() @ Euler((max(-1.55, min(1.55, float(v["olhar"]))), 0, 0)).to_matrix().to_4x4()
        c = mw.translation.copy(); f = (mw.to_3x3() @ Vector((0, 0, -1))).normalized(); ok, h, *_ = sc.ray_cast(dg, c, f, distance=500); cams.append((c, f, (h - c).length if ok else 500, math.tan(math.radians(max(15, min(80, float(v["campo"])))) / 2)))
    lados = [((x0, z0), (x1, z0)), ((x1, z0), (x1, z1)), ((x1, z1), (x0, z1)), ((x0, z1), (x0, z0))]; cand = []
    for (ax, az), (bx, bz) in lados:
        comp = math.hypot(bx - ax, bz - az); nx, nz = (bz - az) / max(comp, 1e-6), -(bx - ax) / max(comp, 1e-6)  # para fora (o retângulo é percorrido no sentido certo)
        for t in np.arange(rng.uniform(0, 4), comp + 6, rng.uniform(6.5, 9)):
            d = rng.uniform(4.5, 10); px, pz = ax + (bx - ax) * min(1.0, t / max(comp, 1e-6)) + nx * d + rng.normal(0, 1), az + (bz - az) * min(1.0, t / max(comp, 1e-6)) + nz * d + rng.normal(0, 1)
            cand.append(Vector(eixos(np.array([[px, y0, pz]]))[0]))
    perto = [b for b, _, _ in do_modelo]; topo = eixos(np.array([[0, y1 + 50, 0]]))[0][2]
    for p in cand:
        if n >= 24 + len(do_modelo): break
        if any((Vector((p.x, p.y, b.z)) - b).length < 6 for b in perto): continue  # já há uma árvore do modelo ali
        ok, h, nor, _, o_, _ = sc.ray_cast(dg, Vector((p.x, p.y, topo)), Vector((0, 0, -1)), distance=topo - p.z + 30)
        if ok and (nor.z < .7 or h.z > p.z + 2.5): continue  # caiu em telhado, muro ou talude: ali não
        terra_ = lambda x, y: (lambda q: not q[0] or "site" in q[4].name.split() or q[4].name.startswith("piso de fundo"))(sc.ray_cast(dg, Vector((x, y, topo)), Vector((0, 0, -1)), distance=topo - p.z + 30))
        if not all(terra_(p.x + a, p.y + b) for a, b in ((0, 0), (1.5, 0), (-1.5, 0), (0, 1.5), (0, -1.5))): continue  # só na terra: a laje e os pisos do modelo ficam livres
        base = Vector((p.x, p.y, h.z if ok else p.z))
        if any((base - c).length < 7 or (lambda u, al: 0 < al < D + 3 and (u - f * al).length < al * tg * .55 + 2)(Vector((base.x, base.y, c.z)) - c, (Vector((base.x, base.y, c.z)) - c).dot(f)) for c, f, D, tg in cams): continue  # na frente do que a câmera mostra
        pôr(rng, base, rng.uniform(5.5, 9.5)); perto.append(base)
    return fechar()
def capim():
    """Perto das câmeras de fora, folhas de grama de verdade sobre o gramado: de perto a foto da grama parece carpete."""
    if CF.get("capim") is False: return 0
    bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); R = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
    gramado = lambda o: o is not None and (o.name.startswith("piso de fundo") or o.name.endswith(" site") or "site" in o.name.split())
    rng = np.random.default_rng(7); P, C = [], []
    for v in H["vistas"]:
        mw = R @ Matrix.Translation(Vector(v["p"])) @ Euler((0, float(v["giro"]), 0)).to_matrix().to_4x4() @ Euler((max(-1.55, min(1.55, float(v["olhar"]))), 0, 0)).to_matrix().to_4x4()
        c = mw.translation.copy(); ok, h, nor, _, o, _ = sc.ray_cast(dg, c, Vector((0, 0, -1)), distance=6)
        if not ok or not gramado(o): continue  # dentro do prédio, no alto ou sobre piso: sem capim
        f = mw.to_3x3() @ Vector((0, 0, -1)); f.z = 0
        if f.length < .05: continue
        f.normalize(); passo = .5
        for gx in np.arange(-25, 25, passo):
            for gy in np.arange(-6, 25, passo):
                q = c + f * gy + Vector((-f.y, f.x, 0)) * gx; d = (q - c).length
                if d > 25: continue
                ok, h, nor, _, o, _ = sc.ray_cast(dg, Vector((q.x, q.y, c.z + 2)), Vector((0, 0, -1)), distance=12)
                if not ok or not gramado(o) or nor.z < .8: continue
                n = int(passo * passo * (1500 if d < 5 else 550 if d < 11 else 160 if d < 18 else 50))
                x = rng.uniform(-passo / 2, passo / 2, (n, 2)) + (h.x, h.y); alt = rng.uniform(.05, .13, n) * rng.choice([1, 1, 1, 1.6], n); ang = rng.uniform(0, 6.283, n); larg = rng.uniform(.004, .009, n)
                inc = rng.uniform(.05, .45, n); dirx, diry = np.cos(ang + 1.3), np.sin(ang + 1.3)
                b0 = np.stack([x[:, 0] - np.cos(ang) * larg, x[:, 1] - np.sin(ang) * larg, np.full(n, h.z - .005)], 1); b1 = np.stack([x[:, 0] + np.cos(ang) * larg, x[:, 1] + np.sin(ang) * larg, np.full(n, h.z - .005)], 1)
                tp = np.stack([x[:, 0] + dirx * alt * inc, x[:, 1] + diry * alt * inc, h.z + alt], 1)
                P.append(np.stack([b0, b1, tp], 1).reshape(-1, 3)); g = rng.uniform(.75, 1.2, n)[:, None]
                C.append(np.stack([np.stack([6 * g[:, 0], 13 * g[:, 0], 3 * g[:, 0]], 1)] * 2 + [np.stack([20 * g[:, 0], 36 * g[:, 0], 9 * g[:, 0]], 1)], 1).reshape(-1, 3))
    if not P: return 0
    P = np.concatenate(P); C = np.concatenate(C); I = np.arange(len(P))
    m, t, b, N, K = novo("capim"); a = N("ShaderNodeVertexColor"); a.layer_name = "Cor"; K(a.outputs[0], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = .6
    o = t.nodes["Material Output"]; tr = N("ShaderNodeBsdfTranslucent"); K(a.outputs[0], tr.inputs[0]); mx = N("ShaderNodeMixShader"); mx.inputs[0].default_value = .35; K(b.outputs[0], mx.inputs[1]); K(tr.outputs[0], mx.inputs[2]); K(mx.outputs[0], o.inputs[0])
    malha("capim", P, I, [m], np.clip(C, 0, 255)); return len(P) // 3
try: aviso("árvores:", plantar())
except Exception as e: aviso("árvores: nenhuma,", e)  # elas não podem impedir a imagem
try: aviso("capim:", capim())
except Exception as e: aviso("capim: nenhum,", e)

# ---- o bairro em volta: quadras com casas, prédios, praças e árvores, ruas entre elas, do terreno do modelo até o horizonte.
# Perto, cada peça é escolhida uma a uma (nenhuma fica entre uma câmera e o modelo); longe, quadras prontas repetidas. Tudo são cópias de poucas malhas: a memória quase não muda.
QU, QV, RUA = 84.0, 48.0, 12.0  # quadra e rua, em metros
def arvores_de_longe():
    """Copas inteiras, sem folhas soltas: de longe parecem iguais e pesam cem vezes menos."""
    m, t, b, N, K = novo("copa de longe"); n = N("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = 2.2; n.inputs["Detail"].default_value = 6; g = N("ShaderNodeTexCoord"); K(g.outputs["Object"], n.inputs["Vector"])
    c = N("ShaderNodeValToRGB"); c.color_ramp.elements[0].position = .35; c.color_ramp.elements[1].position = .7; c.color_ramp.elements[0].color = (.008, .022, .006, 1); c.color_ramp.elements[1].color = (.055, .105, .024, 1); K(n.outputs[0], c.inputs[0])
    i = N("ShaderNodeObjectInfo"); r = N("ShaderNodeMapRange"); r.inputs[3].default_value = .7; r.inputs[4].default_value = 1.35; K(i.outputs["Random"], r.inputs[0]); x = N("ShaderNodeHueSaturation"); K(r.outputs[0], x.inputs["Value"]); K(c.outputs[0], x.inputs["Color"]); K(x.outputs[0], b.inputs["Base Color"])
    b.inputs["Roughness"].default_value = .85; u = N("ShaderNodeBump"); u.inputs["Strength"].default_value = 1; u.inputs["Distance"].default_value = .35; K(n.outputs[0], u.inputs["Height"]); K(u.outputs[0], b.inputs["Normal"]); tronco = casca(); l = []
    import bmesh
    for k in range(6):
        rng = np.random.default_rng(300 + k); bm = bmesh.new(); bmesh.ops.create_cone(bm, segments=7, radius1=.2, radius2=.13, depth=3.2, matrix=Matrix.Translation((0, 0, 1.5))); nt = len(bm.faces); alto = rng.uniform(.85, 1.25)
        for j in range(int(rng.integers(6, 10))):
            d, ang = (0 if j == 0 else rng.uniform(.9, 1.9)), rng.uniform(0, 6.283); raio = rng.uniform(1.1, 1.8) * (1.25 if j == 0 else 1); antes = set(bm.verts)
            bmesh.ops.create_icosphere(bm, subdivisions=2, radius=raio, matrix=Matrix.Translation((d * math.cos(ang), d * math.sin(ang), 3.6 + rng.uniform(-.7, 1.9) * alto)) @ Matrix.Scale(.82, 4, (0, 0, 1)))
            for v in bm.verts:
                if v not in antes: v.co += Vector(rng.normal(0, .13, 3))
        me = bpy.data.meshes.new(f"árvore de longe {k}"); bm.faces.ensure_lookup_table()
        for j, f in enumerate(bm.faces): f.material_index = 0 if j < nt else 1; f.smooth = True
        bm.to_mesh(me); bm.free(); me.materials.append(tronco); me.materials.append(m); l.append(me)
    return l
def torres():
    """Prédios altos com as fotografias de fachada: corpo, casa de máquinas e, às vezes, um embasamento."""
    l = []; altos = [f for f in CEN["fachadas"] if f.get("alto")] or CEN["fachadas"]; medios = [f for f in CEN["fachadas"] if f.get("medio")] or CEN["fachadas"]
    for k in range(16):
        rng = np.random.default_rng(500 + k); w, d, h = rng.uniform(15, 26), rng.uniform(14, 21), (rng.uniform(16, 32) if k < 6 else rng.uniform(34, 78)); P, U, M = [], [], []; f = (medios if k < 6 else altos)[k % len(medios if k < 6 else altos)]
        def bloco(w, d, z0, z1, mat, cx=0.0, cy=0.0):
            c = [(cx - w / 2, cy - d / 2), (cx + w / 2, cy - d / 2), (cx + w / 2, cy + d / 2), (cx - w / 2, cy + d / 2)]
            for j in range(4):
                (x0, y0), (x1, y1) = c[j], c[(j + 1) % 4]; L = math.hypot(x1 - x0, y1 - y0); P.append([[x0, y0, z0], [x1, y1, z0], [x1, y1, z1], [x0, y0, z1]]); U.append([[0, z0], [L, z0], [L, z1], [0, z1]]); M.append(mat)
            P.append([[*q, z1] for q in c]); U.append([list(q) for q in c]); M.append(CEN["cobertura"])
        base = 0.0
        if k % 3 == 0: base = 6.6; bloco(w + 8, d + 8, -1, base, medios[(k + 1) % len(medios)]["mat"])
        bloco(w, d, base - 1 if not base else base, h, f["mat"]); bloco(w * .35, d * .4, h, h + 3.2, CEN["cobertura"], w * rng.uniform(-.15, .15), 0)
        mats = list(dict.fromkeys(M)); I = np.array([[q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3] for q in range(len(P))]).ravel()
        o = malha(f"torre {k}", np.array(P, float).reshape(-1, 3), I, mats, uv=np.array(U, float).reshape(-1, 2), mi=np.repeat([mats.index(m) for m in M], 2)); me = o.data; bpy.data.objects.remove(o, do_unlink=True)
        l.append({"me": me, "largura": w + (8 if base else 0), "fundo": d + (8 if base else 0), "altura": h + 3})
    return l
def casas_simples():
    """Casas térreas e sobrados: paredes pintadas, telhado de quatro águas de cerâmica, janelas, porta e muro da frente."""
    pare = [liso(f"casa parede {i}", rgb(c), .85) for i, c in enumerate(("#efece4", "#e3d3b4", "#d9c39a", "#c9d0cc", "#d8a98a", "#e9dfc9", "#b9c6cf"))]; telhas = [liso(f"casa telha {i}", rgb(c), .8) for i, c in enumerate(("#7d432f", "#8a5039", "#6d3a2a", "#675a52"))]
    vao = liso("casa vidro", (.03, .038, .045), .12); porta = liso("casa porta", rgb("#6b4a33"), .6); l = []
    for k in range(14):
        rng = np.random.default_rng(700 + k); w, d, h = rng.uniform(8, 12.5), rng.uniform(9, 13), (5.9 if k % 3 == 0 else 3.0); P, M = [], []; pa = pare[k % len(pare)]; te = telhas[int(rng.integers(0, len(telhas)))]
        def q(a, b, c, e, m): P.append([a, b, c, e]); M.append(m)
        def caixa_(x0, x1, y0, y1, z0, z1, m):
            c = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
            for j in range(4): (a, b), (c_, e) = c[j], c[(j + 1) % 4]; q((a, b, z0), (c_, e, z0), (c_, e, z1), (a, b, z1), m)
            q(*[(*x, z1) for x in c], m)
        X, Y = w / 2, d / 2; caixa_(-X, X, -Y, Y, -1, h, pa); ab = .55; A, B = X + ab, Y + ab; alt = min(A, B) * .5; cu_ = max(0.0, A - B); cv_ = max(0.0, B - A)
        a, b, c, e = (-A, -B, h), (A, -B, h), (A, B, h), (-A, B, h); t0, t1 = ((-cu_, 0, h + alt), (cu_, 0, h + alt)) if cu_ else ((0, -cv_, h + alt), (0, cv_, h + alt))
        if cu_: q(a, b, t1, t0, te); q(c, e, t0, t1, te); q(b, c, t1, t1, te); q(e, a, t0, t0, te)
        else: q(b, c, t1, t0, te); q(e, a, t0, t1, te); q(a, b, t0, t0, te); q(c, e, t1, t1, te)
        q(a, e, c, b, pa)
        for z in ([0.0, 3.0] if h > 4 else [0.0]):
            for lado in (-1, 1):
                for x in np.linspace(-X + 1.5, X - 1.5, 3 if w > 9.5 else 2): y = lado * (Y + .03); q((x - .7, y, z + 1.0), (x + .7, y, z + 1.0), (x + .7, y, z + 2.2), (x - .7, y, z + 2.2), porta if z == 0 and lado < 0 and abs(x) < 1 else vao)
                for y in np.linspace(-Y + 2, Y - 2, 3): x = lado * (X + .03); q((x, y - .6, z + 1.0), (x, y + .6, z + 1.0), (x, y + .6, z + 2.2), (x, y - .6, z + 2.2), vao)
        if k % 2: x0 = X if k % 4 == 1 else -X - 3.2; caixa_(x0, x0 + 3.2, -Y + .6, Y - 3, -1, 2.5, pa); q((x0 + .3, -Y + .57, 0), (x0 + 2.9, -Y + .57, 0), (x0 + 2.9, -Y + .57, 2.1), (x0 + .3, -Y + .57, 2.1), porta)
        mats = list(dict.fromkeys(M)); I = np.array([[j * 4, j * 4 + 1, j * 4 + 2, j * 4, j * 4 + 2, j * 4 + 3] for j in range(len(P))]).ravel(); o = malha(f"casa {k}", np.array(P, float).reshape(-1, 3), I, mats, mi=np.repeat([mats.index(m) for m in M], 2)); me = o.data
        me.polygons.foreach_set("use_smooth", np.zeros(len(me.polygons), dtype=bool)); bpy.data.objects.remove(o, do_unlink=True); l.append({"me": me, "largura": w + (6.4 if k % 2 else 1), "fundo": d + 1, "altura": h + alt})
    return l
def bairro():
    if CF.get("predios_de_fundo") is False or not CEN["fachadas"] or not H["vistas"]: return 0
    tipo = lambda m: H["materiais"][int(m["m"])].get("tipo") or ""
    mod = [m for m in H["malhas"] if tipo(m) not in ("vizinhos", "site")]
    if not mod: return 0
    ca, sa = math.cos(RUMO), math.sin(RUMO)
    def caixas(l):  # retângulo em planta, nos eixos do bairro
        q = np.array([[*m["de"], *m["ate"]] for m in l], float); c = np.concatenate([np.stack([q[:, a], -q[:, b]], 1) for a in (0, 3) for b in (2, 5)]); u, v = c[:, 0] * ca + c[:, 1] * sa, -c[:, 0] * sa + c[:, 1] * ca; return u.min(), u.max(), v.min(), v.max()
    u0, u1, v0, v1 = caixas(mod); cu, cv, raio_mod = (u0 + u1) / 2, (v0 + v1) / 2, math.hypot(u1 - u0, v1 - v0) / 2
    if raio_mod > 600: return 0  # o modelo já é um bairro
    mundo = lambda u, v: (u * ca - v * sa, u * sa + v * ca); X, Y = mundo(cu, cv); rng = np.random.default_rng(int(abs(X * 13 + Y * 7)) % 100000)
    sitio = [m for m in H["malhas"] if tipo(m) == "site"]; base_mod = min(float(m["de"][1]) for m in mod); chao = float(np.median([p[2] for p in VIZ["partes"]])) if VIZ["partes"] else None
    bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); topo = max(float(m["ate"][1]) for m in H["malhas"]) + 60
    def altura(x, y):
        """O terreno do modelo naquele ponto; None onde ele não chega."""
        p = Vector((x, y, topo))
        for _ in range(12):
            ok, h, _, _, o, _ = sc.ray_cast(dg, p, Vector((0, 0, -1)), distance=topo - base_mod + 80)
            if not ok: return None
            if "site" in o.name.split() or o.name.startswith("piso de fundo"): return h.z
            p = h - Vector((0, 0, .02))
        return None
    margem = 26.0
    if chao is None:
        zs = [z for z in (altura(*mundo(cu + (u1 - u0 + 2 * margem) / 2 * a, cv + (v1 - v0 + 2 * margem) / 2 * b)) for a, b in ((-1, -1), (0, -1), (1, -1), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0))) if z is not None]; chao = float(np.median(zs)) if zs else base_mod
    # A quadra do modelo: um retângulo inteiro de células, com rua em volta.
    PU, PV = QU + RUA, QV + RUA; nu, nv = math.ceil((u1 - u0 + 2 * margem + RUA) / PU), math.ceil((v1 - v0 + 2 * margem + RUA) / PV); a0, b0 = cu - nu * PU / 2, cv - nv * PV / 2
    perto_, longe = raio_mod + 330, raio_mod + 1500
    olhos = []
    for v in H["vistas"]:
        x, y, z = eixos(np.array([v["p"]], float))[0]; u, w = x * ca + y * sa, -x * sa + y * ca; olhos.append((float(x), float(y), float(z), u0 - 3 < u < u1 + 3 and v0 - 3 < w < v1 + 3))
    larg_mod = max(u1 - u0, v1 - v0) / 2
    def livre(x, y, r, h, frente=False):
        """Nem em cima de um vizinho de verdade, nem em cima de uma câmera, nem entre ela e o modelo."""
        if any(math.hypot(x - a, y - b) < r + 13 for a, b, _, _ in VIZ["partes"]): return False
        for ex, ey, ez, dentro in olhos:
            d = math.hypot(x - ex, y - ey)
            if d < r + 7 and chao + h > ez - 4: return False
            if dentro: continue
            D = math.hypot(X - ex, Y - ey); fx, fy = (X - ex) / max(D, 1e-6), (Y - ey) / max(D, 1e-6); al = (x - ex) * fx + (y - ey) * fy
            if not 0 < al < D: continue
            if frente and al < 9: return False
            if abs((x - ex) * fy - (y - ey) * fx) - r * (.4 if frente else 1) < (larg_mod * .5 if frente else larg_mod) * al / D + (0 if frente else 4) and chao + h > ez + (chao - ez) * al / D - 1: return False  # as da frente emolduram o prédio: só o meio dele fica livre
        return True
    casas = [m for m in MODELOS if 3.4 <= m["altura"] <= 9.5 and max(m["largura"], m["fundo"]) <= 22 and min(m["largura"], m["fundo"]) >= 5.5]; medios = [m for m in MODELOS if 9.5 < m["altura"] <= 30 and max(m["largura"], m["fundo"]) <= 42 and min(m["largura"], m["fundo"]) >= 8]
    tr = torres(); medios = medios + tr[:6]; altos = tr[6:]; casas = casas_simples() * 4 + casas; copas = arvores_de_longe(); folhudas = []
    for k in range(4):  # as que ficam perto de uma câmera têm folhas de verdade
        r_ = np.random.default_rng(40 + k); seg, pontas = arvore(r_, Vector((0, 0, -.1)), 6.4); mt, mf = (casca(), folha()) if not k else folhudas[0][1]; P, I = tubos(seg); a = malha(f"árvore perto {k}", P, I, [mt]); P, I, U, C = copa(r_, seg, pontas, Vector((0, 0, 0)), 6.4); b = malha(f"copa perto {k}", P, I, [mf], C, U)
        folhudas.append(((a.data, b.data), (mt, mf))); bpy.data.objects.remove(a, do_unlink=True); bpy.data.objects.remove(b, do_unlink=True)
    def quadra(rng, zona):
        """As peças de uma quadra, em volta do centro dela: (malha, x, y, giro, escala, raio, altura)."""
        l = []; ocup = []
        def por(m, x, y, g, e=1.0): r = math.hypot(m["largura"], m["fundo"]) / 2; l.append((m["me"], x, y, g, e, r * .8, m["altura"])); ocup.append((x, y, m, g))
        def plantar_em(x, y, e):
            for a, b, m, g in ocup:
                w, d = (m["largura"], m["fundo"]) if abs(math.sin(g)) < .5 else (m["fundo"], m["largura"])
                if abs(x - a) < w / 2 + 1.3 * e and abs(y - b) < d / 2 + 1.3 * e: return
            l.append((copas[int(rng.integers(0, len(copas)))], x, y, rng.uniform(0, 6.283), e, 2.4 * e, 6.4 * e))
        if zona == "casas":
            for lado in (-1, 1):
                x = -QU / 2 + rng.uniform(2, 4)
                while True:
                    m = casas[int(rng.integers(0, len(casas)))]; g = 0.0 if lado < 0 else math.pi; w, d = m["largura"], m["fundo"]
                    if d > QV / 2 - 4 or (w > d * 1.4 and rng.random() < .5): g += math.pi / 2; w, d = d, w
                    if d > QV / 2 - 3 or w > 24: continue
                    if x + w > QU / 2 - 1.5: break
                    por(m, x + w / 2, lado * (QV / 2 - rng.uniform(3, 5) - d / 2), g); x += w + rng.uniform(1.6, 4.5)
        elif zona == "praca":
            for _ in range(int(rng.integers(34, 52))): plantar_em(rng.uniform(-QU / 2 + 3, QU / 2 - 3), rng.uniform(-QV / 2 + 3, QV / 2 - 3), rng.uniform(.9, 1.7))
        else:
            x = -QU / 2 + rng.uniform(3, 6)
            while True:
                m = (altos if zona == "altos" and rng.random() < .75 else medios)[int(rng.integers(0, 1000)) % (len(altos) if zona == "altos" else len(medios))] if zona != "altos" else (altos if rng.random() < .75 else medios)[int(rng.integers(0, min(len(altos), len(medios))))]
                g = 0.0; w, d = m["largura"], m["fundo"]
                if d > w: g = math.pi / 2; w, d = d, w
                if x + w > QU / 2 - 2: break
                cabe2 = d < QV / 2 - 5 and zona == "medios"
                por(m, x + w / 2, -(QV / 4) if cabe2 else rng.uniform(-3, 3), g)
                if cabe2:
                    m2 = casas[int(rng.integers(0, len(casas)))] if rng.random() < .5 else m
                    if min(m2["largura"], m2["fundo"]) < QV / 2 - 5: g2 = math.pi if m2["fundo"] <= m2["largura"] else math.pi / 2; por(m2, x + w / 2, QV / 4, g2)
                x += w + rng.uniform(4, 11)
        if zona != "praca":
            for _ in range(16 if zona == "casas" else 20): plantar_em(rng.uniform(-QU / 2 + 3, QU / 2 - 3), rng.uniform(-QV / 2 + 3, QV / 2 - 3), rng.uniform(.6, 1.25))
        for lado in (-1, 1):  # na calçada
            for x in np.arange(-QU / 2 + rng.uniform(3, 9), QU / 2 - 2, 10.5):
                if rng.random() < .72: e = rng.uniform(.65, 1.05); l.append((copas[int(rng.integers(0, len(copas)))], x + rng.normal(0, 1), lado * (QV / 2 + 1.0), rng.uniform(0, 6.283), e, 2.4 * e, 6.4 * e))
        return l
    sem = rng.uniform(0, 6.283, 4)
    def zona_de(u, v, d):
        n = math.sin(u / 190 + sem[0]) * math.cos(v / 230 + sem[1]) + .6 * math.sin(u / 83 + v / 97 + sem[2]) + rng.normal(0, .28)
        if rng.random() < .07: return "praca"
        return "altos" if n > .95 and d > raio_mod + 110 else "medios" if n > .45 else "casas"
    # O bairro fica sobre um chão próprio; onde o terreno do modelo não é plano, cada peça desce ou sobe até ele.
    plano = True
    if sitio: plano = max(float(m["ate"][1]) for m in sitio) - min(float(m["de"][1]) for m in sitio) < 1.2
    asf, cal = liso("asfalto do bairro", (.045, .047, .05), .9), liso("calçada do bairro", (.17, .165, .155), .9); R2 = longe + 700
    def tapete(nome, l, z, mat):
        P = np.array([[*mundo(u, v), z] for a, b, c, d in l for u, v in ((a, c), (b, c), (b, d), (a, d))], float); I = np.array([[k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3] for k in range(len(l))]).ravel(); return malha(nome, P, I, [mat])
    tapete("chão do bairro", [(cu - R2, cu + R2, cv - R2, cv + R2)], chao - (.12 if plano else 2.0), gramado_em_volta())
    A0, A1, B0, B1 = a0 - RUA / 2, a0 + nu * PU + RUA / 2, b0 - RUA / 2, b0 + nv * PV + RUA / 2; G = longe
    a0i, a1i, b0i, b1i = A0 + RUA, A1 - RUA, B0 + RUA, B1 - RUA  # o terreno do modelo fica gramado
    col = bpy.data.collections.new("bairro"); sc.collection.children.link(col); quadras, gramas, n = [], [], [0, 0]; prontas = {}
    def pronta(z):
        k = (z, int(rng.integers(0, {"casas": 9, "medios": 6, "altos": 6, "praca": 2}[z])))
        if k not in prontas:
            c = prontas[k] = bpy.data.collections.new(f"quadra {k}"); r_ = np.random.default_rng(900 + k[1] * 7 + len(z))
            for me, x, y, g, e, _, _ in quadra(r_, z):
                o = bpy.data.objects.new(me.name, me); o.location = (x, y, 0); o.rotation_euler = (0, 0, g); o.scale = (e, e, e); c.objects.link(o)
        return prontas[k]
    feitas_ = list(PLANTADAS); pecas = []
    def pôr_peca(me, px, py, zp, g, e):
        ms = folhudas[int(rng.integers(0, len(folhudas)))][0] if me in copas and any(math.hypot(px - x, py - y) < 170 and z < chao + 140 for x, y, z, _ in olhos) else (me,)
        for m in ms: o = bpy.data.objects.new(m.name, m); o.location = (px, py, zp); o.rotation_euler = (0, 0, g + RUMO); o.scale = (e, e, e); col.objects.link(o)
        n[0] += 1; pecas.append((px, py))
    def gramado(x, y):
        ok, h, nor, _, o, _ = sc.ray_cast(dg, Vector((x, y, topo)), Vector((0, 0, -1)), distance=topo - base_mod + 80); return h.z if ok and nor.z > .8 and ("site" in o.name.split() or o.name.startswith("piso de fundo")) else None
    for lado, (p, q, r, s_) in enumerate(((a0i, a1i, b0i, b0i), (a1i, a1i, b0i, b1i), (a1i, a0i, b1i, b1i), (a0i, a0i, b1i, b0i))):  # uma fileira de árvores na borda do terreno do modelo
        c = math.hypot(q - p, s_ - r)
        for t in np.arange(6, c - 4, 9.0):
            if rng.random() > .8: continue
            nx, ny = (0, 1) if lado == 0 else (-1, 0) if lado == 1 else (0, -1) if lado == 2 else (1, 0); e = rng.uniform(.7, 1.25); px, py = mundo(p + (q - p) * t / c + nx * rng.uniform(2, 5), r + (s_ - r) * t / c + ny * rng.uniform(2, 5))
            if livre(px, py, 2.4 * e, 6.4 * e) and all(gramado(px + a, py + b) is not None for a, b in ((0, 0), (1.5, 0), (-1.5, 0), (0, 1.5), (0, -1.5))): z = altura(px, py); pôr_peca(copas[0], px, py, (chao if z is None else z) - .05, rng.uniform(0, 6.283), e); feitas_.append((px, py))
    # Na frente do prédio, do lado de onde se olha: árvores no gramado entre a câmera e ele, sem tapar o meio; do alto, em todo o terreno.
    ja = [p for p in list(feitas_)]; fora_ = [q for q in olhos if not q[3]]
    def plantar_na_frente(x, y, longe_=6.5):
        u, w = x * ca + y * sa, -x * sa + y * ca
        if not (a0i + 2 < u < a1i - 2 and b0i + 2 < w < b1i - 2) or any(math.hypot(x - a, y - b) < longe_ for a, b in ja): return False
        e = rng.uniform(.75, 1.35); z = gramado(x, y)
        if z is None or not livre(x, y, 2.4 * e, 6.4 * e, True) or any(gramado(x + r_ * a, y + r_ * b) is None for r_ in (1.8, 4.5) for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1), (.7, .7), (-.7, .7), (.7, -.7), (-.7, -.7))): return False  # só no gramado, longe das paredes: um lote com blocos espalhados tem muito chão livre dentro da caixa dele
        pôr_peca(copas[0], x, y, z - .05, rng.uniform(0, 6.283), e); ja.append((x, y)); return True
    na_frente = 0
    for ex, ey, ez, _ in fora_:
        D = math.hypot(X - ex, Y - ey); fx, fy = (X - ex) / max(D, 1e-6), (Y - ey) / max(D, 1e-6); k = 0
        for _ in range(160):
            if k >= (14 if ez > chao + 8 else 8) or na_frente > 120: break
            t = rng.uniform(.12, .9); lado = rng.normal(0, 1) * (larg_mod * 1.1 + 8) * (.35 + t * .8); q = plantar_na_frente(ex + fx * D * t - fy * lado, ey + fy * D * t + fx * lado); k += q; na_frente += q
    area_ = (a1i - a0i) * (b1i - b0i)
    if fora_:
        for _ in range(int(min(2500, area_ / 12))):
            if na_frente > min(260, 60 + area_ / 160): break
            na_frente += plantar_na_frente(*mundo(rng.uniform(a0i, a1i), rng.uniform(b0i, b1i)), 9.5)
    aviso("árvores à frente do prédio:", na_frente)
    for i in range(-int(G / PU) - 1, nu + int(G / PU) + 1):
        for j in range(-int(G / PV) - 1, nv + int(G / PV) + 1):
            if 0 <= i < nu and 0 <= j < nv: continue
            u, v = a0 + (i + .5) * PU, b0 + (j + .5) * PV; d = math.hypot(u - cu, v - cv)
            if d > longe: continue
            x, y = mundo(u, v); z = zona_de(u, v, d); viz = any(math.hypot(x - a, y - b) < 62 for a, b, _, _ in VIZ["partes"]) if VIZ["partes"] else False
            if viz: z = "casas"
            else: (gramas if z == "praca" else quadras).append((u - QU / 2 - 1.8, u + QU / 2 + 1.8, v - QV / 2 - 1.8, v + QV / 2 + 1.8))
            if d > perto_ and not viz and plano:
                o = bpy.data.objects.new("quadra", None); o.instance_type = "COLLECTION"; o.instance_collection = pronta(z); o.location = (x, y, chao + .08); o.rotation_euler = (0, 0, RUMO + (math.pi if rng.random() < .5 else 0)); col.objects.link(o); n[1] += 1; continue
            for me, x_, y_, g, e, r, h in quadra(rng, z):
                px, py = mundo(u + x_, v + y_)
                if not livre(px, py, r, h * e if e != 1 else h): continue
                zp = chao + .08
                if not plano: q = altura(px, py); zp = zp if q is None else q - .15
                pôr_peca(me, px, py, zp, g, e)
    if VIZ["partes"] and fora_:  # entre o lote e os prédios vizinhos: o gramado em volta ganha árvores, em grupos, até 130 m além do modelo
        Rm = raio_mod + 130; grade = {}
        for a, b in [*ja, *pecas]: grade.setdefault((int(a // 8), int(b // 8)), []).append((a, b))
        volta_ = 0; alvo_ = int(min(520, 3.1416 * Rm * Rm / 95))
        for _ in range(alvo_ * 7):
            if volta_ >= alvo_: break
            d = Rm * math.sqrt(rng.random()); g_ = rng.uniform(0, 6.283); x, y = X + d * math.cos(g_), Y + d * math.sin(g_); longe_ = 5.5 if math.sin(x / 17 + sem[0]) + math.sin(y / 21 + sem[1]) > -.2 else 10.5  # manchas mais cheias e clareiras
            cx, cy = int(x // 8), int(y // 8)
            if any(math.hypot(x - a, y - b) < longe_ for i in range(-2, 3) for j in range(-2, 3) for a, b in grade.get((cx + i, cy + j), ())): continue
            e = rng.uniform(.7, 1.4); z = gramado(x, y)
            if z is None or not livre(x, y, 2.4 * e, 6.4 * e, True) or any(gramado(x + 3.6 * a, y + 3.6 * b) is None for a, b in ((1, 0), (-1, 0), (0, 1), (0, -1))): continue
            pôr_peca(copas[int(rng.integers(0, len(copas)))], x, y, z - .05, rng.uniform(0, 6.283), e); grade.setdefault((cx, cy), []).append((x, y)); volta_ += 1
        aviso("árvores entre o lote e os vizinhos:", volta_)
    if plano and not VIZ["partes"]:
        tapete("ruas do bairro", [(cu - G, cu + G, B1 - RUA, cv + G), (cu - G, cu + G, cv - G, B0 + RUA), (cu - G, A0 + RUA, B0 + RUA, B1 - RUA), (A1 - RUA, cu + G, B0 + RUA, B1 - RUA)], chao + .02, asf)
        calc = quadras + gramas; tapete("calçadas do bairro", calc, chao + .07, cal)
        verde = lambda l, k: [(a + k, b - k, c + k, d - k) for a, b, c, d in l]; tapete("quintais do bairro", verde(calc, 3.4), chao + .09, gramado_em_volta())
    aviso("bairro:", n[0], "peças perto,", n[1], "quadras longe"); return n[0] + n[1]
_antes = set(bpy.data.objects)
try: bairro()
except Exception as e: aviso("sem bairro em volta:", e)
for o in bpy.data.objects:
    if o not in _antes and not (o.data and o.data.name.startswith(("árvore", "copa"))): o.pass_index = 2  # vizinhança, para a vista aérea esmaecida; as árvores vão pela distância

# ---- luminárias: as do modelo acendem; onde não há nenhuma à vista, linhas de luz rentes ao teto, em volta dos pontos de vista.
# Só iluminam para baixo: rentes ao teto e à parede, para os outros lados fariam manchas brancas.
olhos = [eixos(np.array([v["p"]], float))[0] for v in H["vistas"]]; FLUXO = 7.5  # luz de cada uma, seja qual for o tamanho
bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); V, T, feitas, luzes = [], [], set(), []; paineis = {}
def livre(p, d, ate): ok, q, *_ = sc.ray_cast(dg, Vector(p), Vector(d), distance=ate); return (q - Vector(p)).length if ok else ate
def painel(x, y, z, a, b, nome="luminaria", giro=0):
    f = round(min(140, FLUXO / max(.01, a * b)), -1) or 5; V, T = paineis.setdefault((nome, f), ([], [])); k = len(V); c, s = math.cos(giro), -math.sin(giro); V += [(x + p * a / 2 * c - q * b / 2 * s, y + p * a / 2 * s + q * b / 2 * c, z) for p, q in ((-1, -1), (1, -1), (1, 1), (-1, 1))]; T += [k, k + 2, k + 1, k, k + 3, k + 2]; luzes.append((x, y, z))
for l in H.get("luzes") or []:
    x, y, z = eixos(np.array([l[:3]], float))[0]; z -= .006
    if livre((x, y, z), (0, 0, -1), 9) < .5 or livre((x, y, z), (0, 0, -1), 9) >= 9: continue  # no entreforro ou do lado de fora, no alto
    painel(x, y, z, max(.06, min(1.3, float(l[3]) * .9)), max(.06, min(1.3, float(l[4]) * .9)), "lampada", float(l[5]) if len(l) > 5 else 0)  # esta aparece também no raio X
modelo = len(luzes)
for ex, ey, ez in olhos:
    for gx in range(-7, 8):
        for gy in range(-8, 9):
            c = (round(ex / 3.2) + gx, round(ey / 2.6) + gy, round(ez / 2)); x, y, de = c[0] * 3.2, c[1] * 2.6, float(ez) + .3
            if c in feitas: continue
            feitas.add(c); ok, p, _, _, ob, _ = sc.ray_cast(dg, Vector((x, y, de)), Vector((0, 0, 1)), distance=9)
            if not ok or not re.search(r"ceiling|floor|oncrete|furniture|generic|roof|sheet", ob.name): continue
            z = p.z - .03; m = max(de, z - .7)
            if sum(sc.ray_cast(dg, Vector((x, y, m)), Vector((np.cos(k * .785 + .2), np.sin(k * .785 + .2), 0)), distance=30)[0] for k in range(8)) < 5: continue  # beiral, guarda-sol, varanda aberta: ali a luz é a do dia
            # longe das paredes; em um corredor, no meio
            a, b = livre((x, y, m), (-1, 0, 0), 3), livre((x, y, m), (1, 0, 0), 3); x += max(0, min(1.1, (a + b) / 2) - a) - max(0, min(1.1, (a + b) / 2) - b)
            c1, d1 = livre((x, y, m), (0, -1, 0), 3), livre((x, y, m), (0, 1, 0), 3); y += max(0, min(.9, (c1 + d1) / 2) - c1) - max(0, min(.9, (c1 + d1) / 2) - d1); meio = min(.6, (a + b) / 2 - .1)
            if meio < .12: continue
            def alcanca(q, ate):
                s = Vector((q[0], q[1], min(q[2], z) - .12)) - Vector((x, y, min(q[2], z) - .12)); return s.length < .3 or (s.length < ate and livre((x, y, min(q[2], z) - .12), s.normalized(), s.length) >= s.length - .05)
            if any(abs(q[2] - z) < 1.2 and alcanca(q, 3.6 if k < modelo else 1.6) for k, q in enumerate(luzes)): continue
            if any(sc.ray_cast(dg, Vector((x + a, y + b, de)), Vector((0, 0, 1)), distance=max(.01, z - de - .02))[0] for a in (-meio, meio) for b in (-.05, .05)): continue
            painel(x, y, z, meio * 2, .09)
aviso("luminárias:", modelo, "do modelo,", len(luzes) - modelo, "acrescentadas")
for (nome, f), (V, T) in paineis.items():
    lm = bpy.data.materials.new(f"{nome} {f:g}"); lm.use_nodes = True; t = lm.node_tree; t.nodes.clear(); N, K = t.nodes.new, t.links.new; e = N("ShaderNodeEmission"); e.inputs[0].default_value = (1, .98, .95, 1); o = N("ShaderNodeOutputMaterial")
    g = N("ShaderNodeNewGeometry"); sx = N("ShaderNodeSeparateXYZ"); K(g.outputs["Incoming"], sx.inputs[0]); q = N("ShaderNodeMath"); q.operation = "LESS_THAN"; K(sx.outputs[2], q.inputs[0]); q.inputs[1].default_value = 0; lp_ = N("ShaderNodeLightPath"); r_ = N("ShaderNodeMapRange"); K(lp_.outputs["Is Camera Ray"], r_.inputs[0]); r_.inputs[3].default_value = f; r_.inputs[4].default_value = min(f, 25); k = N("ShaderNodeMath"); k.operation = "MULTIPLY"; K(q.outputs[0], k.inputs[0]); K(r_.outputs[0], k.inputs[1]); K(k.outputs[0], e.inputs[1]); K(e.outputs[0], o.inputs[0]); malha(f"{nome}s {f:g}", np.array(V), np.array(T), [lm])

# ---- televisores e computadores ligados, com a imagem que mostravam em cada vista
telas = {}
for i, v in enumerate(H["vistas"]):
    for k, q in enumerate(v.get("telas") or []):
        try:
            p = os.path.join(saida, f"tela{i}-{k}.jpg"); open(p, "wb").write(ler(q["foto"][0], q["foto"][1], np.uint8).tobytes()); c = np.array(q["onde"], float).reshape(-1, 5); n = len(c) // 4
            m = bpy.data.materials.new(f"tela {i}-{k}"); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); im = t.nodes.new("ShaderNodeTexImage"); im.image = bpy.data.images.load(p); im.extension = "EXTEND"; e = t.nodes.new("ShaderNodeEmission"); e.inputs[1].default_value = 1.6; o = t.nodes.new("ShaderNodeOutputMaterial"); t.links.new(im.outputs[0], e.inputs[0]); t.links.new(e.outputs[0], o.inputs[0])
            o = malha(f"tela {i}-{k}", eixos(c[:, :3]), np.array([[j * 4 + x for x in (0, 2, 1, 2, 3, 1)] for j in range(n)]).ravel(), [m], uv=c[:, 3:]); o.hide_render = True; telas.setdefault(i, []).append(o)
        except Exception as e: aviso("tela:", e)

# ---- pessoas: a biblioteca do tour, com a pose de cada vista
TINTAS = [None, (.62, .66, .74), (.95, .78, .55), (.72, .88, .55), (1.15, .5, .55), (.4, .95, .95), (.45, .62, 1.3)]; quem_ = {}; roupa = {}
def pessoa(quem):
    if quem not in quem_:
        b = open(baixar(f"pessoas/{quem}.bin"), "rb").read(); n = int.from_bytes(b[:4], "little"); h = json.loads(b[4:4 + n]); base = 4 + n; tipos = {"Float32Array": np.float32, "Int8Array": np.int8, "Uint8Array": np.uint8, "Uint16Array": np.uint16, "Int16Array": np.int16}
        pega = lambda k: np.frombuffer(b, tipos[h["off"][k][2]], h["off"][k][1], base + h["off"][k][0])
        for i in range(len(h["mats"])):
            p = os.path.join(CACHE, "pessoas", f"{quem}_{i}.webp")
            if not os.path.exists(p): open(p, "wb").write(pega(f"c{i}").tobytes())
        quem_[quem] = dict(h=h, pos=pega("pos").reshape(-1, 3), uv=pega("uv").reshape(-1, 2), si=pega("si").reshape(-1, 4), sw=pega("sw").reshape(-1, 4) / 255., idx=pega("index"))
    return quem_[quem]
def roupas(quem, i, tipo, tinta):
    chave = (quem, i, tinta if tipo == "body" else 0)
    if chave in roupa: return roupa[chave]
    m, t, b, N, K = novo(str(chave)); im = N("ShaderNodeTexImage"); im.image = imagem(os.path.join(CACHE, "pessoas", f"{quem}_{i}.webp"))
    if chave[2]:
        w, h = im.image.size; a = np.empty(w * h * 4, np.float32); im.image.pixels.foreach_get(a); a = a.reshape(-1, 4); q = a[:, :3]; q = np.where(q <= .04045, q / 12.92, ((q + .055) / 1.055) ** 2.4); l = q @ np.array([.2126, .7152, .0722]); s = lambda x, y, v: (lambda u: u * u * (3 - 2 * u))(np.clip((v - x) / (y - x), 0, 1))
        pano = (1 - s(1.18, 1.42, q[:, 0] / np.maximum(q[:, 2], .004))) * (.9 - .6 * s(.3, .65, l)); alvo = np.array(TINTAS[tinta]) * l[:, None] * (.7 if tinta == 1 else 1.05); q = np.clip(q + (alvo - q) * pano[:, None], 0, 1); a[:, :3] = np.where(q <= .0031308, q * 12.92, 1.055 * q ** (1 / 2.4) - .055)
        nova = bpy.data.images.new(str(chave), w, h); nova.pixels.foreach_set(a.ravel()); nova.update(); im.image = nova
    K(im.outputs[0], b.inputs["Base Color"]); b.inputs["Roughness"].default_value = .55 if tipo == "head" else .85
    if "Specular IOR Level" in b.inputs: b.inputs["Specular IOR Level"].default_value = .35
    if tipo == "head" and "Subsurface Weight" in b.inputs: b.inputs["Subsurface Weight"].default_value = .12; b.inputs["Subsurface Radius"].default_value = (.01, .004, .002)
    if tipo == "opacity": K(im.outputs[1], b.inputs["Alpha"]); b.inputs["Specular IOR Level"].default_value = .12  # cabelo: o brilho das luminárias o deixava branco
    roupa[chave] = m; return m
# O feitio de cada pessoa (variety.ts do tour): traços de outro rosto, pele, cabelo, barba, porte e cores da roupa. Contas iguais às da tela.
de_feitio = {}; rostos_ = []  # não pode se chamar feitos: são os materiais do prédio, que o raio X abre
def rostos():
    if not rostos_:
        try: b = open(baixar("pessoas/rostos1.bin"), "rb").read(); n = int.from_bytes(b[:4], "little"); rostos_.append((json.loads(b[4:4 + n]), b[4 + n:]))
        except (OSError, ValueError) as e: aviso("rostos:", e); rostos_.append(None)
    return rostos_[0]
def pontos(im): w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); return a.reshape(h, w, 4)[::-1]
def recorte(par, nome):
    p = os.path.join(CACHE, "pessoas", f"{nome}_{par[0]}_{par[1]}.webp")
    if not os.path.exists(p): open(p, "wb").write(rostos()[1][par[0]:par[0] + par[1]])
    im = bpy.data.images.load(p, check_existing=True); return pontos(im)[..., :3]
def amplia(a, h, w):
    y = np.clip((np.arange(h) + .5) * a.shape[0] / h - .5, 0, a.shape[0] - 1); x = np.clip((np.arange(w) + .5) * a.shape[1] / w - .5, 0, a.shape[1] - 1); y0 = y.astype(int); x0 = x.astype(int); y1 = np.minimum(y0 + 1, a.shape[0] - 1); x1 = np.minimum(x0 + 1, a.shape[1] - 1); fy = (y - y0)[:, None, None]; fx = (x - x0)[None, :, None]
    return (a[y0][:, x0] * (1 - fx) + a[y0][:, x1] * fx) * (1 - fy) + (a[y1][:, x0] * (1 - fx) + a[y1][:, x1] * fx) * fy
para_lin = lambda q: np.where(q <= .04045, q / 12.92, ((q + .055) / 1.055) ** 2.4); para_tela = lambda q: np.where(q <= .0031308, q * 12.92, 1.055 * np.maximum(q, 1e-9) ** (1 / 2.4) - .055); CLARO = np.array([.2126, .7152, .0722])
def sobe(a, b, v): u = np.clip((v - a) / (b - a), 0, 1); return u * u * (3 - 2 * u)
def pinta(quem, tipo, a, f):
    """A imagem da cabeça, do corpo ou das mechas, já com o feitio."""
    J = rostos()[0]; g = J["gente"][quem]; q = para_lin(a[..., :3].astype(float)); h, w = q.shape[:2]; pele = np.array(f["pele"]) / np.array(g["pele"]); fio = np.array(f["cabelo"]); lum = lambda c: c @ CLARO
    if tipo == "opacity": l = lum(q) / max(.004, g.get("mecha", g["fio"])); q = fio * np.minimum(l, 1.9)[..., None] ** .85
    elif tipo == "head":
        mk = amplia(recorte(g["cabeca"], quem + "_mk"), h, w); y, x = np.mgrid[0:h, 0:w]; x = (x + .5) / w; y = (y + .5) / h; e = lambda cx, cy, sx, sy, p: np.exp(-(np.abs((x - cx) / sx) ** p + np.abs((y - cy) / sy) ** p)); r = int(f["rosto"])
        if 0 <= r < len(J["rostos"]):
            o = J["rostos"][r]; c = para_lin(recorte(o["img"], "rosto").astype(float)); u = np.clip((x - .325) / .35, .01, .99); v = np.clip((y - .135) / .4, .01, .99); X = u * c.shape[1] - .5; Y = v * c.shape[0] - .5; x0 = np.clip(X.astype(int), 0, c.shape[1] - 2); y0 = np.clip(Y.astype(int), 0, c.shape[0] - 2); fx = np.clip(X - x0, 0, 1)[..., None]; fy = np.clip(Y - y0, 0, 1)[..., None]
            t = (c[y0, x0] * (1 - fx) + c[y0, x0 + 1] * fx) * (1 - fy) + (c[y0 + 1, x0] * (1 - fx) + c[y0 + 1, x0 + 1] * fx) * fy; i = e(.5, .335, .128, .125, 4)[..., None]; q = q * (1 - i) + t * (np.array(g["pele"]) / np.array(o["pele"])) * i
        q = q * (1 + (pele - 1) * mk[..., :1]); l = np.minimum(lum(q) / max(.004, g["fio"]), 1.9)[..., None] ** .85; q = q + (fio * l - q) * mk[..., 1:2]
        if f["barba"]: z = np.clip(e(.5, .462, .118, .062, 4) + .9 * e(.5, .381, .056, .012, 2), 0, 1) * (1 - e(.5, .407, .052, .017, 4)); grao = np.random.default_rng(3).random((h, w)); k = np.minimum(z * f["barba"] * (.72 + .5 * grao), .93)[..., None]; q = q + (fio * .8 - q) * k
    else:
        mk = amplia(recorte(g["corpo"], quem + "_mk"), h, w); l = lum(q)[..., None]; q = q * (1 + (pele - 1) * mk[..., :1]); k = sobe(0, .5, l); tom = (.4 + 3.6 * l) * (1 - k) + (.68 + .5 * l) * k
        for cor, i in ((f.get("cima"), 1), (f.get("baixo"), 2)):
            if cor: q = q + (np.array(cor) * tom - q) * mk[..., i:i + 1] * (1 - mk[..., :1]) * .94
    b = a.copy(); b[..., :3] = para_tela(np.clip(q, 0, 1)); return b
def molde(quem, f):
    """Os pontos do corpo com o porte e o formato do rosto do feitio."""
    p = pessoa(quem); h = p["h"]; P = p["pos"].astype(float).copy(); X0 = p["pos"].astype(float)
    if "empurra" not in p:
        b = open(baixar(f"pessoas/{quem}.bin"), "rb").read(); n = int.from_bytes(b[:4], "little"); N = np.frombuffer(b, np.int8, h["off"]["nor"][1], 4 + n + h["off"]["nor"][0]).reshape(-1, 3) / 127.; _, inv = np.unique(np.round(X0, 2), axis=0, return_inverse=True); S = np.zeros((inv.max() + 1, 3)); np.add.at(S, inv.ravel(), N); S /= np.maximum(np.linalg.norm(S, axis=1), 1e-6)[:, None]; S = S[inv.ravel()]
        def peso(o): return 1 if re.search("Pelvis|Spine", o) else .8 if "Thigh" in o else .6 if "UpperArm" in o else .4 if re.search("Calf|Clavicle", o) else .3 if re.search("Fore[Aa]rm", o) else 0
        g = np.array([peso(x["n"]) for x in h["bones"]]); w = (p["sw"] * g[p["si"]]).sum(1) / np.maximum(p["sw"].sum(1), 1e-6); w *= 1 - np.clip((X0[:, 1] - 126) / 14, 0, 1) * np.clip((24 - np.abs(X0[:, 0])) / 6, 0, 1); p["empurra"] = S * w[:, None]; p["barriga"] = np.where(np.abs(X0[:, 0]) < 26, np.maximum(0, S[:, 2]) * w * np.exp(-((X0[:, 1] - 108) / 13) ** 2) * np.exp(-(X0[:, 0] / 15) ** 2), 0)
        u = p["uv"][:, 0] % 1; v = 1 - p["uv"][:, 1] % 1; G = lambda cx, cy, sx, sy: np.exp(-(((u - cx) / sx) ** 2 + ((v - cy) / sy) ** 2)); olho = 1 - np.maximum(G(.43, .281, .042, .022), G(.57, .281, .042, .022)); cab = np.zeros(len(P))
        for a, q, m in h["groups"]:
            if h["mats"][m] == "head": cab[p["idx"][a:a + q]] = 1
        p["traco"] = np.stack([G(.5, .342, .04, .026), G(.5, .485, .13, .045) * (1 - G(.5, .405, .06, .03)), G(.5, .405, .05, .02), np.maximum(G(.4, .37, .05, .05), G(.6, .37, .05, .05)) * olho, G(.5, .238, .1, .02) * olho], 1) * cab[:, None]
    t = p["traco"]; n, q, b, m, s = f["forma"]; P += p["empurra"] * f["corpo"][0]; P[:, 2] += p["barriga"] * f["corpo"][1]; P[:, 0] += X0[:, 0] * (t[:, 0] * n * .30 + t[:, 1] * q * .13 + t[:, 2] * b * .10 + t[:, 3] * m * .11); P[:, 1] -= t[:, 1] * q * .45 + t[:, 0] * n * .10
    P[:, 2] += t[:, 0] * abs(n) * .22 + t[:, 2] * b * .22 + t[:, 3] * m * .25 + t[:, 1] * q * .22 + t[:, 4] * s * .22; return P
def feitio(h):
    f = h.get("feitio"); ok = isinstance(f, dict) and f.get("pele") and f.get("cabelo") and rostos() and h["quem"] in rostos()[0]["gente"]; return f if ok else None
def vestido(quem, i, tipo, f):
    """O material de `roupas`, com a imagem do feitio."""
    if tipo not in ("head", "body", "opacity"): return roupas(quem, i, tipo, 0)
    chave = (quem, i, json.dumps({k: v for k, v in f.items() if k not in ("chave", "forma", "corpo")}, sort_keys=True)); m = de_feitio.get(chave)
    if m is None:
        base = roupas(quem, i, tipo, 0); m = de_feitio[chave] = base.copy(); im = next(x for x in m.node_tree.nodes if x.type == "TEX_IMAGE"); a = pinta(quem, tipo, pontos(im.image), f); nova = bpy.data.images.new(f"{quem}_{i}_{len(de_feitio)}", a.shape[1], a.shape[0], alpha=True); nova.pixels.foreach_set(a[::-1].astype(np.float32).ravel()); nova.update(); im.image = nova
    return m
def celular(n, M):
    """O telefone na mão de quem o olha (medidas de sitting.ts): caixa com os cantos quebrados e a tela acesa."""
    w, h, d, r = .0365, .075, .0045, .009; A = np.array([(sx * (w - r) + r * np.cos(a), sy * (h - r) + r * np.sin(a)) for sx, sy, a0 in ((1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)) for a in np.linspace(a0, a0 + 1, 5) * np.pi / 2]); k = len(A)
    P = np.r_[np.c_[A, np.full(k, d)], np.c_[A, np.full(k, -d)], np.c_[A, np.full(k, d)], np.c_[A, np.full(k, -d)], [(x * .92 * w, y * .95 * h, d + .0004) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]]
    T = [(0, i, i + 1) for i in range(1, k - 1)] + [(k, k + i + 1, k + i) for i in range(1, k - 1)] + [t for i in range(k) for j in [(i + 1) % k] for t in ((2 * k + i, 3 * k + i, 3 * k + j), (2 * k + i, 3 * k + j, 2 * k + j))] + [(4 * k, 4 * k + 1, 4 * k + 2), (4 * k, 4 * k + 2, 4 * k + 3)]
    if not telefones:
        for nome, cor in (("escuro", (.012, .014, .018)), ("claro", (.6, .62, .64)), ("azul", (.03, .06, .12))): telefones.append(liso(f"celular {nome}", cor, .35, .3))
        for i, (fundo, faixa) in enumerate((((.8, .85, .9), (.05, .22, .34)), ((.85, .85, .82), (.35, .3, .2)), ((.02, .03, .04), (.12, .3, .55)))): # telas claras, com faixas: conversa, fotos e vídeo
            m = bpy.data.materials.new(f"tela de celular {i}"); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); N, K = t.nodes.new, t.links.new; u = N("ShaderNodeUVMap"); u.uv_map = "UV"; x = N("ShaderNodeSeparateXYZ"); K(u.outputs[0], x.inputs[0]); q = N("ShaderNodeMath"); q.operation = "MULTIPLY"; K(x.outputs[1], q.inputs[0]); q.inputs[1].default_value = (7, 2, 1.6)[i]; f = N("ShaderNodeMath"); f.operation = "FRACT"; K(q.outputs[0], f.inputs[0]); c = N("ShaderNodeMath"); c.operation = "GREATER_THAN"; K(f.outputs[0], c.inputs[0]); c.inputs[1].default_value = (.7, .4, .55)[i]
            e = N("ShaderNodeEmission"); K(misturar(t, "MIX", fundo, faixa, c.outputs[0]), e.inputs[0]); e.inputs[1].default_value = 1.4; o = N("ShaderNodeOutputMaterial"); K(e.outputs[0], o.inputs[0]); telefones.append(m)
    uv = np.zeros((len(P), 2)); uv[-4:] = ((0, 0), (1, 0), (1, 1), (0, 1)); mi = np.zeros(len(T), int); mi[-2:] = 1
    o = malha(f"celular {n}", eixos((np.c_[P, np.ones(len(P))] @ M.T)[:, :3]), np.array(T).ravel(), [telefones[n % 3], telefones[3 + n % 3]], uv=uv, mi=mi); o.data.polygons.foreach_set("use_smooth", np.zeros(len(T), dtype=bool)); return o
telefones = []
def tablet(n, M):
    """O tablet de quem compartilha a tela, ou a vê em tela cheia (medidas de tablet.ts). A imagem vem em "telas", logo à frente deste vidro escuro."""
    w, h, d, r = .238, .1396, .009, .016; A = np.array([(sx * (w - r) + r * np.cos(a), sy * (h - r) + r * np.sin(a)) for sx, sy, a0 in ((1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)) for a in np.linspace(a0, a0 + 1, 6) * np.pi / 2]); k = len(A)
    P = np.r_[np.c_[A, np.zeros(k)], np.c_[A, np.full(k, -d)], np.c_[A, np.zeros(k)], np.c_[A, np.full(k, -d)]]
    T = [(0, i, i + 1) for i in range(1, k - 1)] + [(k, k + i + 1, k + i) for i in range(1, k - 1)] + [t for i in range(k) for j in [(i + 1) % k] for t in ((2 * k + i, 3 * k + i, 3 * k + j), (2 * k + i, 3 * k + j, 2 * k + j))]
    if not capas: capas.extend([liso("tablet: corpo", (.018, .021, .025), .4, .35), liso("tablet: vidro", (.004, .005, .006), .12, 0)])
    mi = np.zeros(len(T), int); mi[:k - 2] = 1; o = malha(f"tablet {n}", eixos((np.c_[P, np.ones(len(P))] @ M.T)[:, :3]), np.array(T).ravel(), capas, mi=mi); o.data.polygons.foreach_set("use_smooth", np.zeros(len(T), dtype=bool)); return o
capas = []
def povo(vista):
    l = []
    for n, h in enumerate(vista["pessoas"][:80]):
        try:
            p = pessoa(h["quem"]); f = feitio(h); O = ler(h["ossos"], int(h["n"]) * 12, np.float32).reshape(-1, 3, 4); X = np.c_[molde(h["quem"], f) if f else p["pos"], np.ones(len(p["pos"]))]; P = np.zeros((len(X), 3)); s = p["sw"].sum(1)
            for k in range(4): P += p["sw"][:, k:k + 1] * np.einsum("nij,nj->ni", O[p["si"][:, k]], X)
            P /= np.maximum(s, 1e-6)[:, None]; mi = np.zeros(len(p["idx"]) // 3, int)
            for a, q, m in p["h"]["groups"]: mi[a // 3:(a + q) // 3] = m
            l.append(malha(f"pessoa {n}", eixos(P), p["idx"], [vestido(h["quem"], i, x, f) if f else roupas(h["quem"], i, x, int(h["tinta"]) % 7) for i, x in enumerate(p["h"]["mats"])], uv=p["uv"], mi=mi))
            if h.get("tablet"): l.append(tablet(n, np.array(h["tablet"], float).reshape(4, 4).T))
            if h.get("celular"): l.append(celular(n, np.array(h["celular"], float).reshape(4, 4).T))
        except (OSError, ValueError, IndexError) as e: aviso("pessoa:", e)
    return l

# ---- raio X: dentro de uma esfera à frente de quem olha, a arquitetura vira um véu e mostra a estrutura e as instalações (igual a finishes.ts)
LENTE = {"mirror", "wall", "archConcrete", "ceiling", "floor", "roof", "sheet", "clay", "frame", "trim", "generic", "site"}; raios, guardados, terra = [], [], None
if any(v.get("raio") for v in H["vistas"]):
    guardados = [o for o in sc.objects if re.fullmatch(r"(folha|solta) .*|obra \d+ (door|furniture|ceramic)(\.\d+)?", o.name)] + [o for c in bpy.data.collections if c.name.startswith("móveis") for o in c.objects]  # e os móveis de verdade
    for m, tipo in feitos.values():
        if tipo not in LENTE: continue
        t = m.node_tree; o = next((x for x in t.nodes if x.type == "OUTPUT_MATERIAL"), None)
        if not o or not o.inputs[0].is_linked: continue
        raios.append((m, t, o, o.inputs[0].links[0].from_socket, .2 if tipo == "floor" else .07, tipo == "site"))
    for m in [x for x in bpy.data.materials if x.name in ("gramado em volta", "fundo claro", "capim")]:  # a grama posta em volta e as folhas de grama também abrem: o que está enterrado aparece
        t = m.node_tree; o = next(x for x in t.nodes if x.type == "OUTPUT_MATERIAL"); raios.append((m, t, o, o.inputs[0].links[0].from_socket, 0, True))
    for m in [x for x in bpy.data.materials if x.name.startswith("luminaria")]: t = m.node_tree; o = next(x for x in t.nodes if x.type == "OUTPUT_MATERIAL"); raios.append((m, t, o, o.inputs[0].links[0].from_socket, 0, False))
    veus = []; aviso("raio X:", len(raios), "materiais abrem", len(guardados), "objetos guardados")
    for m, t, o, antes, fraco, chao in raios:
        N, K = t.nodes.new, t.links.new; g = N("ShaderNodeNewGeometry"); d = N("ShaderNodeVectorMath"); d.operation = "DISTANCE"; K(g.outputs["Position"], d.inputs[0]); f = N("ShaderNodeMapRange"); f.interpolation_type = "SMOOTHSTEP"; K(d.outputs["Value"], f.inputs["Value"]); f.inputs["To Min"].default_value = .06 if fraco > .1 else fraco; f.inputs["To Max"].default_value = 1; a = f.outputs[0]
        if chao or m.name.startswith("luminaria"):  # a terra embaixo do gramado recebe a luz do dia; a luminária dentro da esfera ilumina, mas não aparece
            lp_ = N("ShaderNodeLightPath"); x = N("ShaderNodeMath"); K(a, x.inputs[0])
            if chao: x.operation = "MULTIPLY"; K(lp_.outputs["Is Camera Ray"], x.inputs[1])
            else: y = N("ShaderNodeMath"); y.operation = "SUBTRACT"; y.inputs[0].default_value = 1; K(lp_.outputs["Is Camera Ray"], y.inputs[1]); x.operation = "MAXIMUM"; K(y.outputs[0], x.inputs[1])
            a = x.outputs[0]
        nada = N("ShaderNodeBsdfTransparent"); fim = N("ShaderNodeMixShader"); K(a, fim.inputs[0]); K(nada.outputs[0], fim.inputs[1]); K(antes, fim.inputs[2]); veus.append((t, o, antes, fim, d, f))
    P = eixos(np.array([[-300, 0, -300], [-300, 0, 300], [300, 0, 300], [300, 0, -300]], float)); terra = malha("terra", P, np.array([0, 1, 2, 0, 2, 3]), [liso("terra", (.195, .144, .098), 1)]); b = terra.data.materials[0].node_tree.nodes["Principled BSDF"]; b.inputs["Emission Color"].default_value = (.195, .144, .098, 1); b.inputs["Emission Strength"].default_value = 2.5; terra.hide_render = True
T_ = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1))); vestida, cor_agora = [0], {}
def arrumar(v):
    """Portas e acabamentos como estavam quando a pessoa fotografou esta vista."""
    a = int(v.get("aparencia") or 0); a = a if a < len(APARENCIAS) else 0; de = {int(k): int(x) for k, x in (H["aparencias"][a - 1]["cores"] if a else {}).items()}
    if a != vestida[0]:
        vestida[0] = a
        for o, k, quais in obras: o.data.materials[0] = APARENCIAS[a][k]
    for o, k, quais in obras:
        c = tuple(de.get(q, int(H["malhas"][q]["c"])) for q in quais); antes = cor_agora.get(o.name, tuple(int(H["malhas"][q]["c"]) for q in quais))
        if c == antes: continue
        cor_agora[o.name] = c; x = np.concatenate([cores(e, int(H["malhas"][q]["v"])) if e >= 0 else np.full((int(H["malhas"][q]["v"]), 3), 200, np.uint8) for q, e in zip(quais, c)])
        o.data.color_attributes["Cor"].data.foreach_set("color", np.concatenate([x / 255., np.ones((len(x), 1))], 1).astype(np.float32).ravel()); o.data.update()
    mudou = {int(f[0]): f for f in v.get("folhas") or []}
    for i, (o, base) in folhas.items():
        f = mudou.get(i); o.hide_render = bool(f) and f[1] is None; o.matrix_world = Matrix(); co = None
        if f and f[1]: o.matrix_world = T_ @ Matrix((f[1][0:4], f[1][4:8], f[1][8:12], (0, 0, 0, 1))) @ T_.inverted()
        if f and len(f) > 2 and f[2]: co = eixos(posicoes(int(H["malhas"][i]["v"]), f[2]))
        elif o.get("enrolada"): co = eixos(posicoes(int(H["malhas"][i]["v"]), H["malhas"][i]))
        if co is not None: base.vertices.foreach_set("co", co.astype(np.float32).ravel()); base.update(); o["enrolada"] = bool(f)
def raio(v):
    """Liga ou desliga o raio X para esta vista."""
    if not raios: return
    q = v.get("raio"); terra.hide_render = not q or q.get("terra") is None
    for o in guardados: o.hide_render = bool(q) or (o.hide_render and o.name.startswith("solta"))
    if q: c = eixos(np.array([q["centro"]], float))[0]; terra.location = (float(c[0]), float(c[1]), float(q.get("terra") or 0))
    for t, o, antes, fim, d, f in veus:
        de = fim.outputs[0] if q else antes
        t.links.new(de, t.nodes["raio saida"].inputs[0])
        if q: d.inputs[1].default_value = tuple(float(x) for x in c); f.inputs["From Min"].default_value = .8 * float(q["alcance"]); f.inputs["From Max"].default_value = float(q["alcance"])
if raios:  # um ponto fixo entre o raio X e a caixa de corte
    for t, o, antes, fim, d, f in veus: z = t.nodes.new("ShaderNodeAddShader"); z.name = "raio saida"; t.links.new(antes, z.inputs[0]); t.links.new(z.outputs[0], o.inputs[0])

# ---- caixa de corte: fora dela tudo some; o avesso das faces, que o corte deixa à vista, fica cinza como em um desenho
corte = None
if any(v.get("corte") for v in H["vistas"]):
    # um grupo só, usado por todos os materiais: seis planos, que podem estar girados; vale 1 fora da caixa
    corte = bpy.data.node_groups.new("corte", "ShaderNodeTree"); corte.interface.new_socket("fora", in_out="OUTPUT", socket_type="NodeSocketFloat"); N, K = corte.nodes.new, corte.links.new; g = N("ShaderNodeNewGeometry"); ult = None; planos = []
    for i in range(6):
        d = N("ShaderNodeVectorMath"); d.operation = "DOT_PRODUCT"; K(g.outputs["Position"], d.inputs[0]); f = N("ShaderNodeMath"); f.operation = "LESS_THAN"; K(d.outputs["Value"], f.inputs[0]); planos.append((d, f))
        if ult is None: ult = f.outputs[0]
        else: x = N("ShaderNodeMath"); x.operation = "MAXIMUM"; K(ult, x.inputs[0]); K(f.outputs[0], x.inputs[1]); ult = x.outputs[0]
    K(ult, N("NodeGroupOutput").inputs[0])
    for m in list(bpy.data.materials):
        t = m.node_tree; o = next((x for x in t.nodes if x.type == "OUTPUT_MATERIAL"), None) if t else None
        if not o or not o.inputs[0].is_linked: continue
        antes = o.inputs[0].links[0].from_socket; N, K = t.nodes.new, t.links.new; f = N("ShaderNodeGroup"); f.node_tree = corte
        nada = N("ShaderNodeBsdfTransparent"); fim = N("ShaderNodeMixShader"); K(f.outputs[0], fim.inputs[0]); K(nada.outputs[0], fim.inputs[2])
        if re.search(r" (wall|floor|ceiling|concrete|archConcrete|roof)$", m.name):
            g = N("ShaderNodeNewGeometry"); g.name = "costas"; cz = N("ShaderNodeBsdfDiffuse"); cz.inputs[0].default_value = (.16, .17, .19, 1); av = N("ShaderNodeMixShader"); av.name = "avesso"; K(g.outputs["Backfacing"], av.inputs[0]); K(antes, av.inputs[1]); K(cz.outputs[0], av.inputs[2]); antes = av.outputs[0]
        K(antes, fim.inputs[1]); K(fim.outputs[0], o.inputs[0])
# ---- céu, sol, câmera e cálculo
w = bpy.data.worlds.new("ceu"); sc.world = w; w.use_nodes = True; t = w.node_tree; ceu = t.nodes.new("ShaderNodeTexSky")
for tipo in ("MULTIPLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
    try: ceu.sky_type = tipo; break
    except TypeError: pass
if hasattr(ceu, "sun_disc"): ceu.sun_disc = False
bg = t.nodes["Background"]; hs = t.nodes.new("ShaderNodeHueSaturation"); hs.inputs["Saturation"].default_value = .55; t.links.new(ceu.outputs[0], hs.inputs["Color"]); t.links.new(hs.outputs[0], bg.inputs[0]); bg.inputs[1].default_value = .7
ve = t.nodes.new("ShaderNodeBackground"); 
# abaixo do horizonte, onde não há terreno, um cinza claro no lugar do escuro do céu
tc = t.nodes.new("ShaderNodeTexCoord"); sx = t.nodes.new("ShaderNodeSeparateXYZ"); t.links.new(tc.outputs["Generated"], sx.inputs[0]); hz = t.nodes.new("ShaderNodeMapRange"); hz.inputs[1].default_value = -.02; hz.inputs[2].default_value = .01; t.links.new(sx.outputs[2], hz.inputs[0]); mc = t.nodes.new("ShaderNodeMix"); mc.data_type = "RGBA"; mc.clamp_result = False; t.links.new(hz.outputs[0], mc.inputs[0]); mc.inputs[6].default_value = (6, 6.2, 6.5, 1); t.links.new(ceu.outputs[0], mc.inputs[7]); t.links.new(mc.outputs[2], ve.inputs[0]); lp = t.nodes.new("ShaderNodeLightPath"); mx = t.nodes.new("ShaderNodeMixShader"); t.links.new(lp.outputs["Is Camera Ray"], mx.inputs[0]); t.links.new(bg.outputs[0], mx.inputs[1]); t.links.new(ve.outputs[0], mx.inputs[2]); t.links.new(mx.outputs[0], t.nodes["World Output"].inputs[0])
# céu de foto (HDRI da Poly Haven, CC0, publicado junto com o aplicativo): nuvens, horizonte e reflexos de verdade. Sem ele, fica o céu calculado acima.
def ceu_real():
    if CF.get("ceu_arquivo"): return CF["ceu_arquivo"]  # para testar
    if CF.get("ceu") is False: return None
    app = str(CF.get("aplicativo") or "https://projestrutural.github.io/ifc-merger-fragments/").rstrip("/") + "/central/ceus/"
    d = os.path.join(CACHE, "ceus"); os.makedirs(d, exist_ok=True); lista = os.path.join(d, "ceus.json")
    try:
        if not os.path.exists(lista) or time.time() - os.path.getmtime(lista) > 7 * 86400:
            with urllib.request.urlopen(app + "ceus.json", timeout=30) as r: b = r.read()
            json.loads(b); open(lista + ".tmp", "wb").write(b); os.replace(lista + ".tmp", lista)
    except Exception as e: aviso("céu: lista não baixada,", e)
    try: l = [x for x in json.load(open(lista, encoding="utf-8")) if re.fullmatch(r"[\w-]+\.hdr", str(x.get("arquivo")))]
    except (OSError, ValueError): return None
    c = next((x for x in l if x.get("id") == CF.get("ceu")), l[0] if l else None)
    if not c: return None
    p = os.path.join(d, c["arquivo"])
    if not os.path.exists(p):
        with urllib.request.urlopen(app + c["arquivo"], timeout=600) as r: b = r.read()
        open(p + ".tmp", "wb").write(b); os.replace(p + ".tmp", p)
    return p
CEU = None
try:
    a_ = ceu_real()
    if a_:
        im = bpy.data.images.load(a_, check_existing=True); W_, H_ = im.size; px = np.empty(W_ * H_ * 4, np.float32); im.pixels.foreach_get(px); px = px.reshape(H_, W_, 4)[:, :, :3]
        L = px @ np.array([.2126, .7152, .0722], np.float32); cima = L[H_ // 2:]; pesos = np.cos((np.arange(H_ // 2, H_) + .5) / H_ * math.pi - math.pi / 2)[:, None]
        media = float((cima * pesos).sum() / (pesos.sum() * W_)); teto = float(np.percentile(cima, 99.3)); ys, xs = np.unravel_index(int(np.argmax(L)), L.shape)
        mediac = float((np.minimum(cima, teto) * pesos).sum() / (pesos.sum() * W_))
        CEU = {"az": math.pi - 2 * math.pi * (xs + .5) / W_, "teto": teto, "ganho": 5.5 / max(1e-6, mediac)}  # 5.5: o brilho médio do céu calculado, para a luz do sol e a do céu continuarem na mesma proporção
        env = t.nodes.new("ShaderNodeTexEnvironment"); env.image = im; mp = t.nodes.new("ShaderNodeMapping"); t.links.new(tc.outputs["Generated"], mp.inputs[0]); t.links.new(mp.outputs[0], env.inputs[0])
        cl = t.nodes.new("ShaderNodeVectorMath"); cl.operation = "MINIMUM"; cl.inputs[1].default_value = (teto, teto, teto); t.links.new(env.outputs[0], cl.inputs[0])  # o sol da foto sai: quem faz o sol e as sombras é a luz "sol"
        gn = t.nodes.new("ShaderNodeVectorMath"); gn.operation = "SCALE"; gn.inputs["Scale"].default_value = CEU["ganho"]; t.links.new(cl.outputs[0], gn.inputs[0])
        for l_ in list(ceu.outputs[0].links): t.links.new(gn.outputs[0], l_.to_socket)
        hs.inputs["Saturation"].default_value = 1.0; CEU["mapa"] = mp; aviso("céu:", os.path.basename(a_))
except Exception as e: CEU = None; aviso("céu: calculado,", e)
sol = bpy.data.lights.new("sol", "SUN"); sol.angle = .009; sol.color = (1, .94, .86); so = bpy.data.objects.new("sol", sol); sc.collection.objects.link(so)
co = bpy.data.cameras.new("camera"); cam = bpy.data.objects.new("camera", co); sc.collection.objects.link(cam); co.sensor_fit = "VERTICAL"; co.clip_start = .05; co.clip_end = 5000; sc.camera = cam
r, cy = sc.render, sc.cycles; cortada = corte is not None or bool(raios); cy.max_bounces = 8; cy.diffuse_bounces = 5; cy.glossy_bounces = 4; cy.transparent_max_bounces = 128 if cortada else 16; cy.sample_clamp_indirect = 6; cy.caustics_reflective = cy.caustics_refractive = False; cy.use_adaptive_sampling = True
placa = None
if CF.get("placa", "auto") != "cpu":
    pr = bpy.context.preferences.addons["cycles"].preferences
    for tipo in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
        try: pr.compute_device_type = tipo; pr.get_devices()
        except TypeError: continue
        l = [x for x in pr.devices if x.type == tipo]
        if l:
            for x in pr.devices: x.use = x.type == tipo
            cy.device = "GPU"; placa = f"{l[0].name} ({tipo})"; break
aviso("cálculo:", placa or "processador"); amostras = int(os.environ.get("IMAGENS_AMOSTRAS") or CF.get("amostras") or (160 if placa else 48)); limiar = float(os.environ.get("IMAGENS_LIMIAR") or (.02 if placa else .04)); aviso("qualidade:", amostras, limiar)  # quem ajuda recebe as amostras e o limiar do dono do pedido
def _larg(x): x = int(x); return 5120 if x >= 5120 else max(640, min(3840, x))  # 5120: SUPERWIDE (montar.tamanho)
largura = _larg(_a[3] if len(_a) > 3 else CF.get("largura") or 1920)
try: LARGURAS = {int(k): _larg(w) for k, w in json.loads(os.environ.get("IMAGENS_LARGURAS") or "{}").items()}  # a resolução escolhida para cada imagem no envio
except (ValueError, TypeError, AttributeError): LARGURAS = {}
sc.view_settings.view_transform = "AgX"
try: sc.view_settings.look = "AgX - Medium High Contrast"
except TypeError: pass

_dito = [0.0]
def andamento(texto, *_):
    """O Cycles conta em que amostra está; vai para o trabalhador.py, no máximo duas vezes por segundo."""
    m = re.search(r"Sample (\d+)/(\d+)", str(texto))
    if m and time.time() - _dito[0] > .5: _dito[0] = time.time(); aviso("amostra", m[1], m[2])
bpy.app.handlers.render_stats.append(andamento)
def claridade(l): return math.exp(np.mean(np.log(np.clip(l, 1e-3, np.percentile(l, 97)))))
def alvo(v):
    """Quão clara a imagem deve ficar: como na tela de quem fotografou. Uma sala de madeira escura não vira uma sala clara."""
    try:
        p = os.path.join(saida, "alvo.jpg"); open(p, "wb").write(ler(v["previa"][0], v["previa"][1], np.uint8).tobytes()); im = bpy.data.images.load(p); im.colorspace_settings.name = "Non-Color"; a = np.empty(im.size[0] * im.size[1] * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im); os.remove(p)
        a = a.reshape(-1, 4)[:, :3]; a = np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4); return float(np.clip(.34 * (claridade(a @ np.array([.2126, .7152, .0722])) / .44) ** .7, .1, .34))
    except Exception: return .27
def medir(quadro, meta):
    """Uma prova pequena diz quanta luz há na vista; a exposição sai dela, dentro e fora do prédio."""
    p = os.path.join(saida, "prova.exr"); w, h = tamanho(192, quadro); r.resolution_x, r.resolution_y = w, h; cy.samples = 24; cy.use_denoising = False; r.image_settings.file_format = "OPEN_EXR"; r.filepath = p; bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(p); a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im); os.remove(p); l = a.reshape(-1, 4)[:, :3] @ np.array([.2126, .7152, .0722]); return float(np.clip(math.log2(min(meta / claridade(l), (.15 + 3.1 * meta) / max(1e-4, float(np.percentile(l, 88))))), -5, 5))  # e o que está sob a luminária não estoura
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from montar import abrir, legendar, miniatura, limpa, tamanho, filme  # noqa: E402
# ---- vista aérea com a vizinhança esmaecida, para o edifício se destacar: a mesma imagem, em mais duas versões (esmaecida-N-1.jpg e esmaecida-N-2.jpg), sem outro cálculo de luz.
ESMAECER = os.environ.get("IMAGENS_ESMAECER") == "1"; SEPARA = None
def separador():
    """Material que pinta tudo pelo que é: vermelho = o modelo, verde = qualquer objeto (o céu fica preto). Índice do objeto: 1 modelo, 2 vizinhança, 3 terreno do modelo, 0 árvores plantadas, pessoas e o resto. O terreno e o resto vão se apagando com a distância da obra."""
    global SEPARA
    if SEPARA: return SEPARA
    tp = lambda m: H["materiais"][int(m["m"])].get("tipo") or ""; mod = [m for m in H["malhas"] if tp(m) not in ("vizinhos", "site")]
    if not mod: return None
    for o in bpy.data.objects:
        if o.type == "MESH" and o.name.startswith("piso de fundo"): o.pass_index = 2
    for o, k, quais in obras: t_ = H["materiais"][k].get("tipo") or ""; o.pass_index = 2 if t_ == "vizinhos" else 3 if t_ == "site" else 1
    q = np.array([[*m["de"], *m["ate"]] for m in mod], float); x0, x1, y0, y1 = q[:, 0].min(), q[:, 3].max(), -q[:, 5].max(), -q[:, 2].min()
    m = bpy.data.materials.new("separa"); m.use_nodes = True; t = m.node_tree; t.nodes.clear(); N, K = t.nodes.new, t.links.new
    def conta(op, a, b=None):
        n = N("ShaderNodeMath"); n.operation = op
        for j, v in enumerate((a, b)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[j].default_value = v
            else: K(v, n.inputs[j])
        return n.outputs[0]
    g = N("ShaderNodeNewGeometry"); s_ = N("ShaderNodeSeparateXYZ"); K(g.outputs["Position"], s_.inputs[0]); fora = lambda v, c, l: conta("MAXIMUM", conta("SUBTRACT", conta("ABSOLUTE", conta("SUBTRACT", v, float(c))), float(l)), 0.0)
    a, b = fora(s_.outputs[0], (x0 + x1) / 2, (x1 - x0) / 2), fora(s_.outputs[1], (y0 + y1) / 2, (y1 - y0) / 2); d_ = conta("SQRT", conta("ADD", conta("MULTIPLY", a, a), conta("MULTIPLY", b, b)))  # distância, em planta, até o retângulo do modelo
    i = N("ShaderNodeObjectInfo").outputs["Object Index"]; e_ = lambda n: conta("COMPARE", i, float(n))
    terreno = N("ShaderNodeMapRange"); terreno.interpolation_type = "SMOOTHSTEP"; K(d_, terreno.inputs[0]); ini = max(6.0, min(20.0, .35 * math.hypot(x1 - x0, y1 - y0) / 2)); terreno.inputs[1].default_value = ini; terreno.inputs[2].default_value = ini * 2.75; terreno.inputs[3].default_value = 1; terreno.inputs[4].default_value = 0
    soma = conta("ADD", e_(1), conta("MULTIPLY", conta("ADD", e_(3), e_(0)), terreno.outputs[0]))
    for n_ in t.nodes:
        if n_.type == "MATH" and n_.operation == "COMPARE": n_.inputs[2].default_value = .5
    c = N("ShaderNodeCombineColor"); K(soma, c.inputs[0]); c.inputs[1].default_value = 1; em = N("ShaderNodeEmission"); K(c.outputs[0], em.inputs[0]); K(em.outputs[0], N("ShaderNodeOutputMaterial").inputs[0])
    SEPARA = (m, float(min(x["de"][1] for x in mod))); return SEPARA
def aerea(v):
    if not ESMAECER or v.get("corte") or v.get("raio") or float(v["olhar"]) > -.12: return False
    z = separador(); return bool(z) and float(v["p"][1]) - z[1] > 10
def separar():
    """Quanto de cada ponto da imagem é o modelo e quanto é a vizinhança, da câmera e no tamanho de agora."""
    p = os.path.join(saida, "separa.exr"); vl = bpy.context.view_layer; mundo_ = sc.world; antes = cy.samples
    try:
        vl.material_override = SEPARA[0]; sc.world = None; cy.samples = 24; cy.use_denoising = False; r.image_settings.file_format = "OPEN_EXR"; r.filepath = p; bpy.ops.render.render(write_still=True)
    finally: vl.material_override = None; sc.world = mundo_; cy.use_denoising = True; cy.samples = antes
    im = bpy.data.images.load(p); w_, h_ = im.size; z = np.empty(w_ * h_ * 4, np.float32); im.pixels.foreach_get(z); bpy.data.images.remove(im); os.remove(p)
    z = np.clip(z.reshape(h_, w_, 4), 0, 1); obra_ = z[:, :, :1]; return obra_, np.clip(z[:, :, 1:2] - obra_, 0, 1)
def luz_de(x): return (x @ np.array([.2126, .7152, .0722], np.float32))[:, :, None]
def quanto_clarear(x, obra_):
    """Quanto clarear o edifício: até as partes claras chegarem perto do branco, sem estourar."""
    claro = float(np.percentile(luz_de(x)[obra_ > .9], 90)) if (obra_ > .9).any() else .9; k = 0.0
    while k < 2.1 and (1 - math.exp(-(k + .1) * claro)) / (1 - math.exp(-(k + .1))) < .9: k += .1
    return k
def misturar_volta(x, obra_, volta, t, k):
    """t: quanto a vizinhança se apaga (0 a 1); k: quanto o edifício clareia."""
    L_ = luz_de(x); c = x * (1 - .675 * t) + L_ * (.675 * t); c = c * (1 - .62 * t) + np.array([.784, .808, .839], np.float32) * (.62 * t); o = x if k < .02 else (1 - np.exp(-k * x)) / (1 - math.exp(-k)); return np.clip(x * (1 - obra_ - volta) + o * obra_ + c * volta, 0, 1)
def gravar_png(x, destino):
    a = np.ones((*x.shape[:2], 4), np.float32); a[:, :, :3] = x; im = bpy.data.images.new("meio", x.shape[1], x.shape[0]); im.colorspace_settings.name = "Non-Color"; im.pixels.foreach_set(a.ravel()); im.file_format = "PNG"; im.save(filepath=destino); bpy.data.images.remove(im)
def esmaecer(base, num, lv, v, q, marca):
    """base: a imagem pronta, antes da legenda. Não mexe nela."""
    obra_, volta = separar(); parte = float(obra_.mean()), float(volta.mean())
    if parte[0] < .015 or parte[1] < .12: aviso("vizinhança: não se aplica à vista", num, [round(x, 3) for x in parte]); return
    x = abrir(base)[:, :, :3]; k_ = quanto_clarear(x, obra_)
    for j, (t, k) in enumerate(((.5, 0.0), (.72, k_)), 1):
        meio = os.path.join(saida, "esmaecida.png"); gravar_png(misturar_volta(x, obra_, volta, t, k), meio)
        legendar(meio, ler(q[0], q[1], np.uint8).tobytes() if q else None, os.path.join(saida, f"esmaecida-{num}-{j}.jpg"), marca=marca, sombra=True)
    aviso("vizinhança esmaecida", num, "obra", round(parte[0], 3), "volta", round(parte[1], 3), "clareou", round(k_, 1))
R = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
# ---- vídeos: a câmera dá um leve giro de 30 graus em volta do edifício. "sol": do amanhecer ao fim da tarde; "destaque": a vizinhança se apaga e o edifício clareia.
FILME = json.loads(os.environ.get("IMAGENS_FILME") or "null")
def suave(x): x = max(0.0, min(1.0, x)); return x * x * (3 - 2 * x)
def camera_em(p, giro, olhar): cam.matrix_world = R @ Matrix.Translation(Vector(p)) @ Euler((0, giro, 0)).to_matrix().to_4x4() @ Euler((max(-1.55, min(1.55, olhar)), 0, 0)).to_matrix().to_4x4()
def sol_do_dia(v):
    """Direção e altura do sol ao longo de hoje, no lugar da obra (São Paulo quando ela não está no mapa). u: 0 = pouco depois do amanhecer, 1 = pouco antes do pôr do sol."""
    l = v.get("lugar") or []; lat = math.radians(float(l[0]) if len(l) > 2 else -23.55); f = Vector((-math.sin(float(v["giro"])), math.cos(float(v["giro"])), 0)); az = math.radians(float(l[2])) if len(l) > 2 else math.atan2(f.x, f.y)
    norte = Vector((f.x * math.cos(az) - f.y * math.sin(az), f.x * math.sin(az) + f.y * math.cos(az), 0)); leste = Vector((norte.y, -norte.x, 0))
    dec = math.radians(-23.44) * math.cos(2 * math.pi * (time.localtime().tm_yday + 10) / 365.25); h0 = math.acos(max(-1, min(1, (math.sin(math.radians(4)) - math.sin(lat) * math.sin(dec)) / (math.cos(lat) * math.cos(dec)))))
    def em(u):
        h = -h0 + 2 * h0 * u; alt = math.asin(math.sin(lat) * math.sin(dec) + math.cos(lat) * math.cos(dec) * math.cos(h)); e = -math.cos(dec) * math.sin(h); n = math.sin(dec) * math.cos(lat) - math.cos(dec) * math.cos(h) * math.sin(lat); return alt, (leste * e + norte * n + Vector((0, 0, math.sin(alt)))).normalized()
    return em
def filmar(num, n_, v):
    tipo = FILME["tipo"]
    if v.get("corte") or v.get("raio") or float(v["olhar"]) > -.12: aviso("filme não: a vista não é do alto, ou tem corte ou raio X"); return
    if tipo == "destaque" and not separador(): aviso("filme não: a cena não tem modelo"); return
    fps = int(FILME.get("fps") or (24 if placa else 12)); N = int(FILME.get("quadros") or fps * 10); lv = int(FILME["largura"]); gente = povo(v); arrumar(v); raio(v)
    for i, l in telas.items():
        for x in l: x.hide_render = i != n_
    bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); p0, giro, olhar = np.array(v["p"], float), float(v["giro"]), float(v["olhar"]); f = np.array([-math.sin(giro) * math.cos(olhar), math.sin(olhar), -math.cos(giro) * math.cos(olhar)])
    q = np.array([[*m["de"], *m["ate"]] for m in H["malhas"] if (H["materiais"][int(m["m"])].get("tipo") or "") not in ("vizinhos", "site")], float); C = (q[:, :3].min(0) + q[:, 3:].max(0)) / 2 if len(q) else p0 + f * 40
    if len(q) and (p0 > q[:, :3].min(0)).all() and (p0 < q[:, 3:].max(0)).all(): aviso("filme não: a vista é de dentro do modelo"); return
    D = float(np.dot(C - p0, f)); D = D if D > 4 else 40.0; eixo = p0 + f * D; co.angle = math.radians(max(15, min(80, float(v["campo"]))))
    def lugar_(graus, perto=0.0):
        a = math.radians(graus); d = (p0 - eixo) * (1 - perto); return eixo + np.array([d[0] * math.cos(a) + d[2] * math.sin(a), d[1], -d[0] * math.sin(a) + d[2] * math.cos(a)]), giro + a
    def tapada(g):  # um prédio ou uma árvore colados na câmera
        p_, _ = lugar_(g); a, b = eixos(np.array([p_, eixo]))[0:2]; a, b = Vector(a), Vector(b); ok, h, *_ = sc.ray_cast(dg, a, (b - a).normalized(), distance=max(6.0, D * .35)); return ok
    de, ate_ = min(((-15, 15), (0, 30), (-30, 0)), key=lambda x: sum(tapada(g) for g in np.linspace(*x, 9)))
    def luz(s, alto, k=None):
        so.rotation_euler = s.to_track_quat("Z", "Y").to_euler(); sol.energy = 9 * min(1, alto / .35 + (.15 if k is None else .05)); sol.color = (1, .94, .86) if k is None else (1, .62 + .32 * k, .34 + .52 * k); bg.inputs[1].default_value = .7 if k is None else .7 * (.45 + .55 * k)
        if hasattr(ceu, "sun_elevation"): ceu.sun_elevation = max(.02, alto); ceu.sun_rotation = math.atan2(s.x, s.y)
    s0 = Vector(eixos(np.array([v["sol"]], float))[0]); s0 = s0.normalized() if s0.length > .1 else Vector((.4, -.5, .7)).normalized(); dia = sol_do_dia(v); ve.inputs[1].default_value = .22
    def posicao(u):
        e = .55 * suave(u) + .45 * u; p_, g_ = lugar_(de + (ate_ - de) * e, .07 * e); camera_em(p_, g_, olhar)
        if tipo == "sol": alt, s = dia(u); luz(s, max(0.0, alt), min(1.0, max(0.0, alt) / .6))
        else: luz(s0, max(.05, math.asin(max(-1, min(1, s0.z)))))
    if CEU: CEU["mapa"].inputs["Rotation"].default_value = (0, 0, CEU["az"] - math.atan2(s0.y, s0.x))  # o céu fica parado: só o sol anda
    r.use_persistent_data = True; quadro_ = v.get("quadro"); posicao(.5); sc.view_settings.exposure = 0; sc.view_settings.exposure = medir(quadro_, max(.24, alvo(v))) + float(CF.get("clarear") or 0)
    am = int(FILME.get("amostras") or (max(32, min(64, amostras)) if placa else 12)); W, h_ = tamanho(lv, quadro_); r.resolution_x, r.resolution_y = W // 2 * 2, h_ // 2 * 2; leg = v.get("legenda"); png = ler(leg[0], leg[1], np.uint8).tobytes() if leg else None; marca = not (v.get("sem_marca") or H.get("sem_marca") or os.environ.get("IMAGENS_SEM_MARCA") == "1")
    base = os.path.join(saida, "filme.png")
    def calcular():
        cy.samples = am; cy.adaptive_threshold = .04 if placa else .12; cy.use_denoising = True; r.image_settings.file_format = "PNG"; r.filepath = base; bpy.ops.render.render(write_still=True)
    k_ = 0.0
    if tipo == "destaque": calcular(); k_ = quanto_clarear(abrir(base)[:, :, :3], separar()[0])
    pasta_ = os.path.join(saida, f"quadros-{tipo}-{num}-{r.resolution_x}-{N}"); os.makedirs(pasta_, exist_ok=True); prontos = []
    for i in range(N):  # os quadros prontos ficam: se o cálculo parar no meio, continua de onde estava
        q_ = os.path.join(pasta_, f"q{i:04d}.jpg"); prontos.append(q_)
        if not (os.path.exists(q_) and os.path.getsize(q_) > 1000):
            u = i / max(1, N - 1); posicao(u); calcular(); t = 0.0 if tipo == "sol" else suave((u - .15) / .55)
            if t > .001: obra_, volta = separar(); gravar_png(misturar_volta(abrir(base)[:, :, :3], obra_, volta, .72 * t, k_ * t), base)
            legendar(base, png, q_ + ".tmp.jpg", marca=marca, sombra=t); os.replace(q_ + ".tmp.jpg", q_)
        aviso("quadro", i + 1, N)
    d_ = os.path.join(saida, f"filme-{tipo}-{num}.mp4"); aviso("filme pronto", tipo, num, filme(prontos, fps, d_))
if FILME:
    for n_, v_ in enumerate(H["vistas"][:24]):
        if NUM[n_] == int(FILME["vista"]): filmar(NUM[n_], n_, v_)
    SO = set()  # só o vídeo: as imagens já foram
PERGUNTAR = os.environ.get("IMAGENS_PERGUNTAR") == "1"  # antes de cada imagem, o trabalhador.py diz se ela é deste computador (sim), de outro (nao) ou se acabou (fim)
for n, v in (reversed if os.environ.get("IMAGENS_ORDEM") == "desc" else iter)(list(enumerate(H["vistas"][:24]))):
    num = NUM[n]  # número da imagem no pedido
    lv = LARGURAS.get(num, largura)
    if SO is not None and num not in SO: continue
    if PERGUNTAR:
        aviso("posso", num); resp = sys.stdin.readline().strip()
        if resp != "sim":
            if resp == "nao": continue
            break
    aviso("vista", num)
    gente = povo(v); s = Vector(eixos(np.array([v["sol"]], float))[0]); s = s.normalized() if s.length > .1 else Vector((.4, -.5, .7)); alto = max(.05, math.asin(max(-1, min(1, s.z)))); s = Vector((s.x, s.y, 0)).normalized() * math.cos(alto) + Vector((0, 0, math.sin(alto)))
    so.rotation_euler = s.to_track_quat("Z", "Y").to_euler(); sol.energy = 9 * min(1, alto / .35 + .15); ve.inputs[1].default_value = .22
    if hasattr(ceu, "sun_elevation"): ceu.sun_elevation = alto; ceu.sun_rotation = math.atan2(s.x, s.y)
    if CEU: CEU["mapa"].inputs["Rotation"].default_value = (0, 0, CEU["az"] - math.atan2(s.y, s.x))  # o lado claro do céu da foto do lado do sol
    cam.matrix_world = R @ Matrix.Translation(Vector(v["p"])) @ Euler((0, float(v["giro"]), 0)).to_matrix().to_4x4() @ Euler((max(-1.55, min(1.55, float(v["olhar"]))), 0, 0)).to_matrix().to_4x4(); co.angle = math.radians(max(15, min(80, float(v["campo"])))) if lv < 5120 else min(math.radians(max(15, min(80, float(v["campo"])))), 2 * math.atan(math.tan(math.radians(60)) * 9 / 32))  # SUPERWIDE: mesma altura do que foi visto, aberta para os lados até 120° (mais que isso deforma)
    arrumar(v); raio(v)
    for i, l in telas.items():
        for x in l: x.hide_render = i != n
    if corte:
        q = v.get("corte"); lados = (q.get("faces") or [[*[s_ if x == k else 0 for x in range(3)], -s_ * float((q["min"] if s_ > 0 else q["max"])[k])] for k in range(3) for s_ in (1, -1)]) if q else [[0, 0, 0, 1]] * 6
        for (d, f), p in zip(planos, lados): d.inputs[1].default_value = tuple(float(x) for x in eixos(np.array([p[:3]], float))[0]); f.inputs[1].default_value = -float(p[3])
        for m in bpy.data.materials:  # sem corte, o avesso volta a ser a própria superfície
            if not m.node_tree or "avesso" not in m.node_tree.nodes: continue
            t = m.node_tree; f = t.nodes["avesso"].inputs[0]
            if q and not f.is_linked: t.links.new(t.nodes["costas"].outputs["Backfacing"], f)
            elif not q and f.is_linked: t.links.remove(f.links[0]); f.default_value = 0
    sc.view_settings.exposure = 0; sc.view_settings.exposure = e = medir(v.get("quadro"), alvo(v)) + float(CF.get("clarear") or 0); aviso("calculando", num)
    r.resolution_x, r.resolution_y = tamanho(lv, v.get("quadro")); cy.samples = amostras; cy.adaptive_threshold = limiar; cy.use_denoising = True; final = os.path.join(saida, f"imagem-{num}.jpg"); q = v.get("legenda"); marca = not (v.get("sem_marca") or H.get("sem_marca") or os.environ.get("IMAGENS_SEM_MARCA") == "1"); r.image_settings.file_format = "PNG" if q or marca or aerea(v) else "JPEG"; r.image_settings.quality = 95; r.filepath = os.path.join(saida, "sem-legenda.png") if q or marca or aerea(v) else final; bpy.ops.render.render(write_still=True)
    limpa(r.filepath, os.path.join(saida, f"limpa-{num}.jpg"))  # a limpa fica sem legenda e sem marca: serve a outros pedidos da mesma vista
    base = r.filepath
    if aerea(v):
        try: esmaecer(base, num, lv, v, q, marca)
        except Exception as e_: aviso("vizinhança: sem as versões esmaecidas,", e_)
    if base != final: legendar(base, ler(q[0], q[1], np.uint8).tobytes() if q else None, final, marca=marca)
    for o in gente: me = o.data; bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    miniatura(final, os.path.join(saida, f"mini-{num}.jpg"))
    aviso("pronta", num, "exposição", round(e, 2))
