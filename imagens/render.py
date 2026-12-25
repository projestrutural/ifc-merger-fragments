"""Calcula as imagens de um pedido no Blender (Cycles). Chamado pelo trabalhador.py:
  blender --background --factory-startup --python render.py -- cena.gz pasta_de_saida config.json [largura]
As linhas "IMAGENS …" dizem ao trabalhador.py em que ponto está; mude os dois juntos.
Lê o arquivo feito por src/lib/visit/fotos.ts no repositório ifc-visita-3d; mude os dois juntos. Testado no Blender 5.3."""
import json, math, os, re, sys, time, urllib.request, zlib
import bpy, numpy as np
from mathutils import Euler, Matrix, Vector

_a = sys.argv[sys.argv.index("--") + 1:]; arq, saida, conf = _a[:3]
CF = json.load(open(conf, encoding="utf-8")); CACHE = CF.get("cache") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache")
SITE = CF.get("tour", "https://projestrutural.github.io/ifc-visita-3d/")
def aviso(*a): print("IMAGENS", *a, flush=True)

# ---- cena
d = zlib.decompressobj(31); BRUTO = d.decompress(open(arq, "rb").read(), 420_000_000)
if d.unconsumed_tail or not d.eof: raise SystemExit("A cena é grande demais ou veio cortada.")
if BRUTO[:4] != b"IFCF" or int.from_bytes(BRUTO[4:8], "little") != 1: raise SystemExit("Formato de cena desconhecido. Atualize a pasta imagens.")
_n = int.from_bytes(BRUTO[8:12], "little"); H = json.loads(BRUTO[12:12 + _n]); BASE = 12 + _n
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
    p = baixar("texturas/beige_wall_001/cor.webp")
    return lambda t: misturar(t, "MIX", misturar(t, "MULTIPLY", caixa(t, p, 2.0), tuple(min(1.0, c) * 2.6 for c in cor)), tuple(cor), .75)
def rgb(h): return tuple(((x / 12.92) if x <= .04045 else ((x + .055) / 1.055) ** 2.4) for x in (int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)))

PISO = {"porcelain": (placas, ((.62, .6, .565), .9, .55), .16, .04), "porcelainGrey": (placas, ((.27, .275, .28), .9, .6), .24, .04), "marble": (foto, ("floor_tiles_02", 2.0, (1, 1, 1), 1.0), .1, .03), "granite": (foto, ("granite_tile", 2.0), .16, .03),
        "wood": (foto, ("laminate_floor_02", 2.0), .32, .06), "woodDark": (foto, ("laminate_floor", 2.0, (.8, .75, .7)), .32, .06), "herringbone": (foto, ("herringbone_parquet", 2.0), .34, .08), "cement": (foto, ("Concrete034", 3.0, (1, .99, .97), .8), .3, .06),
        "vinyl": (foto, ("Concrete034", 4.0, (.92, 1, 1.04), .95), .35, .02), "carpet": (foto, ("Carpet001", 1.0), .95, .4)}
PAREDE = {"white": "#f4f2ee", "sand": "#e6dccb", "grey": "#d3d5d6", "green": "#cbd6c9", "blue": "#c5d3de", "terracotta": "#c07c5e", "graphite": "#55595e"}
PAREDE_FOTO = {"brick": ("brick_wall_006", 2.0, .85, .6), "slats": ("oak_veneer_03", 1.2, .55, .1), "tile": ("Tiles107", 1.5, .12, .3), "cementWall": ("Concrete034", 3.0, .6, .15), "marbleWall": ("Travertine009", 1.2, .15, .03)}
PORTA = {"veneer": ("oak_veneer_01", (1, 1, 1)), "oak": ("ash_veneer", (1, 1, 1)), "walnut": ("smoked_walnut_veneer", (1, 1, 1)), "slats": ("oak_veneer_03", (.9, .85, .8))}
PORTA_COR = {"white": "#f1f0ed", "grey": "#a4a8ab", "graphite": "#3b3e42", "blue": "#3d5a78", "green": "#5f7d68", "wine": "#6d2c34"}

def pontos(nome, aspereza, metal=0.0):
    """Cor de cada ponto do IFC; o que tem cor de madeira ganha veios."""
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
    K(misturar(t, "MIX", a.outputs[0], misturar(t, "MULTIPLY", a.outputs[0], w.outputs[0]), e), b.inputs["Base Color"]); b.inputs["Roughness"].default_value = aspereza; b.inputs["Metallic"].default_value = metal; return m
def vidro():
    m, t, b, N, K = novo("vidro"); t.nodes.remove(b); o = t.nodes["Material Output"]; tr = N("ShaderNodeBsdfTransparent"); tr.inputs[0].default_value = (.93, .965, .955, 1); gl = N("ShaderNodeBsdfGlossy"); gl.inputs["Roughness"].default_value = .01
    lw = N("ShaderNodeLayerWeight"); lw.inputs[0].default_value = .5; pw = N("ShaderNodeMath"); pw.operation = "POWER"; pw.inputs[1].default_value = 4; K(lw.outputs["Facing"], pw.inputs[0]); f = N("ShaderNodeMath"); f.operation = "MULTIPLY_ADD"; f.inputs[1].default_value = .75; f.inputs[2].default_value = .045; K(pw.outputs[0], f.inputs[0])
    lp = N("ShaderNodeLightPath"); inv = N("ShaderNodeMath"); inv.operation = "SUBTRACT"; inv.inputs[0].default_value = 1; K(lp.outputs["Is Shadow Ray"], inv.inputs[1]); s = N("ShaderNodeMath"); s.operation = "MULTIPLY"; K(f.outputs[0], s.inputs[0]); K(inv.outputs[0], s.inputs[1])
    x = N("ShaderNodeMixShader"); K(s.outputs[0], x.inputs[0]); K(tr.outputs[0], x.inputs[1]); K(gl.outputs[0], x.inputs[2]); K(x.outputs[0], o.inputs[0]); return m
def material(n, m):
    tipo, ac, cor, asp, met = m.get("tipo") or "", m.get("acabamento") or "", [float(x) for x in m["cor"]], float(m["aspereza"]), float(m["metal"]); nome = f"{n} {tipo}"
    if m.get("foto"):
        p = os.path.join(saida, f"foto{n}.jpg"); open(p, "wb").write(ler(m["foto"][0], m["foto"][1], np.uint8).tobytes()); return vestir(nome, lambda t: misturar(t, "MULTIPLY", caixa(t, p, float(m["metros"])), tuple(cor)), asp, .15, met)
    if tipo == "glass": return vidro()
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
    if tipo in ("concrete", "archConcrete"): return vestir(nome, foto("Concrete034", 3.0, (1, .98, .95), {"light": .95, "white": 1.2, "dark": .4}.get(ac, .62)), .65, .3)
    if tipo in ("furniture", "generic", "mep"): return pontos(nome, {"furniture": .42, "generic": .5, "mep": .4}[tipo])
    if tipo == "vizinhos": return pontos(nome, .85)
    if tipo == "site": return vestir(nome, foto("Grass001", 1.6), .95, .5)
    if tipo == "clay": return vestir(nome, foto("clay_roof_tiles_02", 2.0), .8, .4)
    if tipo == "ceramic": return liso(nome, (.85, .85, .85), .08)
    if tipo in ("frame", "rail", "trim", "steel", "sheet"): return liso(nome, cor if tipo != "steel" else [.45, .48, .5], asp, max(met, .5))
    return pontos(nome, asp, met) if m.get("pontos") else liso(nome, cor, asp, met)
MATS = []
for n, m in enumerate(H["materiais"]):
    try: MATS.append(material(n, m))
    except (OSError, ValueError) as e: aviso("textura:", e); MATS.append(liso(f"{n}", [min(.85, float(x)) for x in m["cor"]], float(m["aspereza"])))  # sem internet: cor lisa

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
juntas = {}
for m in H["malhas"]:
    n, lo, hi = int(m["v"]), np.array(m["de"], float), np.array(m["ate"], float); q = np.cumsum(ler(m["p"], n * 3, np.uint16).reshape(3, n), axis=1, dtype=np.uint16).T; P = q * (np.maximum(1e-6, hi - lo) / 65535) + lo
    I = np.cumsum(ler(m["x"], m["i"], np.int32)); C = ler(m["c"], n * 3, np.uint8).reshape(3, n).T if m["c"] >= 0 else np.full((n, 3), 200, np.uint8)
    if len(I) and (I.min() < 0 or I.max() >= n): raise SystemExit("A cena veio danificada.")
    j = juntas.setdefault(int(m["m"]), [[], [], [], 0]); j[0].append(P); j[1].append(I + j[3]); j[2].append(C); j[3] += n
for k, (P, I, C, _) in juntas.items(): malha(f"obra {k} {H['materiais'][k].get('tipo')}", eixos(np.concatenate(P)), np.concatenate(I), [MATS[k]], np.concatenate(C))
if not any(m.get("tipo") == "site" for m in H["materiais"]) and juntas:  # sem terreno: um piso claro sob o ponto mais baixo, para as sombras
    q = np.array([[*m["de"], *m["ate"]] for m in H["malhas"]], float); x0, y0, z0 = q[:, 0].min(), q[:, 1].min() - .02, q[:, 2].min(); x1, z1 = q[:, 3].max(), q[:, 5].max(); g = 400; P = eixos(np.array([[x0 - g, y0, z0 - g], [x0 - g, y0, z1 + g], [x1 + g, y0, z1 + g], [x1 + g, y0, z0 - g]]))
    malha("piso de fundo", P, np.array([0, 1, 2, 0, 2, 3]), [liso("fundo claro", (.5, .51, .52), .8)])
aviso("triângulos", sum(int(m["i"]) for m in H["malhas"]) // 3)

# ---- luminárias: linhas de luz rentes ao teto, em volta dos pontos de vista
olhos = [eixos(np.array([v["p"]], float))[0] for v in H["vistas"]]
bpy.context.view_layer.update(); dg = bpy.context.evaluated_depsgraph_get(); V, T, feitas = [], [], set()
for ex, ey, ez in olhos:
    for gx in range(-7, 8):
        for gy in range(-8, 9):
            c = (round(ex / 3.2) + gx, round(ey / 2.6) + gy, round(ez / 2)); x, y, de = c[0] * 3.2, c[1] * 2.6, float(ez) + .3
            if c in feitas: continue
            feitas.add(c); ok, p, _, _, ob, _ = sc.ray_cast(dg, Vector((x, y, de)), Vector((0, 0, 1)), distance=9)
            if not ok or not re.search(r"ceiling|floor|oncrete|furniture|generic|roof|sheet", ob.name): continue
            z = p.z - .03
            if any(sc.ray_cast(dg, Vector((x + a, y + b, de)), Vector((0, 0, 1)), distance=max(.01, z - de - .02))[0] for a in (-.6, .6) for b in (-.05, .05)): continue
            k = len(V); V += [(x - .6, y - .045, z), (x + .6, y - .045, z), (x + .6, y + .045, z), (x - .6, y + .045, z)]; T += [k, k + 2, k + 1, k, k + 3, k + 2]
if V:
    lm = bpy.data.materials.new("luminaria"); lm.use_nodes = True; t = lm.node_tree; t.nodes.clear(); e = t.nodes.new("ShaderNodeEmission"); e.inputs[0].default_value = (1, .955, .9, 1); e.inputs[1].default_value = 60; o = t.nodes.new("ShaderNodeOutputMaterial"); t.links.new(e.outputs[0], o.inputs[0]); malha("luminarias", np.array(V), np.array(T), [lm])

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
    if tipo == "opacity": K(im.outputs[1], b.inputs["Alpha"])
    roupa[chave] = m; return m
def povo(vista):
    l = []
    for n, h in enumerate(vista["pessoas"][:80]):
        try:
            p = pessoa(h["quem"]); O = ler(h["ossos"], int(h["n"]) * 12, np.float32).reshape(-1, 3, 4); X = np.c_[p["pos"], np.ones(len(p["pos"]))]; P = np.zeros((len(X), 3)); s = p["sw"].sum(1)
            for k in range(4): P += p["sw"][:, k:k + 1] * np.einsum("nij,nj->ni", O[p["si"][:, k]], X)
            P /= np.maximum(s, 1e-6)[:, None]; mi = np.zeros(len(p["idx"]) // 3, int)
            for a, q, m in p["h"]["groups"]: mi[a // 3:(a + q) // 3] = m
            l.append(malha(f"pessoa {n}", eixos(P), p["idx"], [roupas(h["quem"], i, x, int(h["tinta"]) % 7) for i, x in enumerate(p["h"]["mats"])], uv=p["uv"], mi=mi))
        except (OSError, ValueError, IndexError) as e: aviso("pessoa:", e)
    return l

# ---- caixa de corte: fora dela tudo some; o avesso das faces, que o corte deixa à vista, fica cinza como em um desenho
corte = None
if any(v.get("corte") for v in H["vistas"]):
    corte = bpy.data.objects.new("corte", None); sc.collection.objects.link(corte)
    for m in list(bpy.data.materials):
        t = m.node_tree; o = next((x for x in t.nodes if x.type == "OUTPUT_MATERIAL"), None) if t else None
        if not o or not o.inputs[0].is_linked: continue
        antes = o.inputs[0].links[0].from_socket; N, K = t.nodes.new, t.links.new; c = N("ShaderNodeTexCoord"); c.object = corte; a = N("ShaderNodeVectorMath"); a.operation = "ABSOLUTE"; K(c.outputs["Object"], a.inputs[0]); s = N("ShaderNodeSeparateXYZ"); K(a.outputs[0], s.inputs[0])
        x = N("ShaderNodeMath"); x.operation = "MAXIMUM"; K(s.outputs[0], x.inputs[0]); K(s.outputs[1], x.inputs[1]); y = N("ShaderNodeMath"); y.operation = "MAXIMUM"; K(x.outputs[0], y.inputs[0]); K(s.outputs[2], y.inputs[1]); f = N("ShaderNodeMath"); f.operation = "GREATER_THAN"; f.inputs[1].default_value = 1; K(y.outputs[0], f.inputs[0])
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
sol = bpy.data.lights.new("sol", "SUN"); sol.angle = .009; sol.color = (1, .94, .86); so = bpy.data.objects.new("sol", sol); sc.collection.objects.link(so)
co = bpy.data.cameras.new("camera"); cam = bpy.data.objects.new("camera", co); sc.collection.objects.link(cam); co.sensor_fit = "VERTICAL"; co.clip_start = .05; co.clip_end = 5000; sc.camera = cam
r, cy = sc.render, sc.cycles; cortada = corte is not None; cy.max_bounces = 8; cy.diffuse_bounces = 5; cy.glossy_bounces = 4; cy.transparent_max_bounces = 128 if cortada else 16; cy.sample_clamp_indirect = 6; cy.caustics_reflective = cy.caustics_refractive = False; cy.use_adaptive_sampling = True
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
aviso("cálculo:", placa or "processador"); amostras = int(CF.get("amostras") or (160 if placa else 48)); largura = max(640, min(3840, int(_a[3] if len(_a) > 3 else CF.get("largura") or 1920))) // 16 * 16; altura = largura * 9 // 16
sc.view_settings.view_transform = "AgX"
try: sc.view_settings.look = "AgX - Medium High Contrast"
except TypeError: pass

_dito = [0.0]
def andamento(texto, *_):
    """O Cycles conta em que amostra está; vai para o trabalhador.py, no máximo duas vezes por segundo."""
    m = re.search(r"Sample (\d+)/(\d+)", str(texto))
    if m and time.time() - _dito[0] > .5: _dito[0] = time.time(); aviso("amostra", m[1], m[2])
bpy.app.handlers.render_stats.append(andamento)
def medir():
    """Uma prova pequena diz quanta luz há na vista; a exposição sai dela, dentro e fora do prédio."""
    p = os.path.join(saida, "prova.exr"); r.resolution_x, r.resolution_y = 192, 108; cy.samples = 24; cy.use_denoising = False; r.image_settings.file_format = "OPEN_EXR"; r.filepath = p; bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(p); a = np.empty(192 * 108 * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im); os.remove(p); l = a.reshape(-1, 4)[:, :3] @ np.array([.2126, .7152, .0722]); l = np.clip(l, 1e-3, np.percentile(l, 97)); return float(np.clip(math.log2(.34 / math.exp(np.mean(np.log(l)))), -5, 6))
def miniatura(de, para):
    """Cópia pequena para a galeria do painel. Sem ela, o painel mostra a grande."""
    try: im = bpy.data.images.load(de); im.scale(480, max(1, round(480 * im.size[1] / im.size[0]))); im.file_format = "JPEG"; im.save(filepath=para, quality=85); bpy.data.images.remove(im)
    except Exception as e: print("sem miniatura:", e)
def legendar(base, png, destino):
    """Põe sobre a imagem pronta o que a pessoa pediu: nome do projeto, pavimento e minimapa (legenda.ts)."""
    def abrir(p):
        im = bpy.data.images.load(p); im.colorspace_settings.name = "Non-Color"; w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im); os.remove(p); return a.reshape(h, w, 4)
    p = os.path.join(saida, "legenda.png"); open(p, "wb").write(png); c, a = abrir(p), abrir(base); h, w = a.shape[:2]; c[:, :, :3] *= c[:, :, 3:]
    def esticar(m, n, eixo):
        x = np.clip((np.arange(n) + .5) * m.shape[eixo] / n - .5, 0, m.shape[eixo] - 1); i = np.floor(x).astype(int); k = (x - i).astype(np.float32).reshape((-1, 1, 1) if eixo == 0 else (1, -1, 1)); return np.take(m, i, eixo) * (1 - k) + np.take(m, np.minimum(i + 1, m.shape[eixo] - 1), eixo) * k
    c = esticar(esticar(c, h, 0), w, 1); a[:, :, :3] = a[:, :, :3] * (1 - c[:, :, 3:]) + c[:, :, :3]; a[:, :, 3] = 1
    im = bpy.data.images.new("pronta", w, h); im.colorspace_settings.name = "Non-Color"; im.pixels.foreach_set(a.ravel()); im.file_format = "JPEG"; im.save(filepath=destino, quality=95); bpy.data.images.remove(im)
R = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
for n, v in enumerate(H["vistas"][:24]):
    aviso("vista", n + 1)
    gente = povo(v); s = Vector(eixos(np.array([v["sol"]], float))[0]); s = s.normalized() if s.length > .1 else Vector((.4, -.5, .7)); alto = max(.05, math.asin(max(-1, min(1, s.z)))); s = Vector((s.x, s.y, 0)).normalized() * math.cos(alto) + Vector((0, 0, math.sin(alto)))
    so.rotation_euler = s.to_track_quat("Z", "Y").to_euler(); sol.energy = 9 * min(1, alto / .35 + .15); ve.inputs[1].default_value = .22
    if hasattr(ceu, "sun_elevation"): ceu.sun_elevation = alto; ceu.sun_rotation = math.atan2(s.x, s.y)
    cam.matrix_world = R @ Matrix.Translation(Vector(v["p"])) @ Euler((0, float(v["giro"]), 0)).to_matrix().to_4x4() @ Euler((max(-1.55, min(1.55, float(v["olhar"]))), 0, 0)).to_matrix().to_4x4(); co.angle = math.radians(max(15, min(80, float(v["campo"]))))
    if corte:
        q = v.get("corte"); a, b = (np.array(q["min"], float), np.array(q["max"], float)) if q else (np.full(3, -1e5), np.full(3, 1e5)); a, b = eixos(np.array([a, b])); a, b = np.minimum(a, b), np.maximum(a, b); corte.location = Vector((a + b) / 2); corte.scale = Vector(np.maximum(.01, (b - a) / 2)); bpy.context.view_layer.update()
        for m in bpy.data.materials:  # sem corte, o avesso volta a ser a própria superfície
            if not m.node_tree or "avesso" not in m.node_tree.nodes: continue
            t = m.node_tree; f = t.nodes["avesso"].inputs[0]
            if q and not f.is_linked: t.links.new(t.nodes["costas"].outputs["Backfacing"], f)
            elif not q and f.is_linked: t.links.remove(f.links[0]); f.default_value = 0
    sc.view_settings.exposure = 0; sc.view_settings.exposure = e = medir() + float(CF.get("clarear") or 0); aviso("calculando", n + 1)
    r.resolution_x, r.resolution_y = largura, altura; cy.samples = amostras; cy.adaptive_threshold = .02 if placa else .04; cy.use_denoising = True; final = os.path.join(saida, f"imagem-{n + 1}.jpg"); q = v.get("legenda"); r.image_settings.file_format = "PNG" if q else "JPEG"; r.image_settings.quality = 95; r.filepath = os.path.join(saida, "sem-legenda.png") if q else final; bpy.ops.render.render(write_still=True)
    if q: legendar(r.filepath, ler(q[0], q[1], np.uint8).tobytes(), final)
    for o in gente: me = o.data; bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    miniatura(final, os.path.join(saida, f"mini-{n + 1}.jpg"))
    aviso("pronta", n + 1, "exposição", round(e, 2))
