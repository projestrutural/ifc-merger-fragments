"""Acabamento das imagens: legenda, cópia limpa e miniatura. Usado pelo render.py e, sozinho, para aproveitar imagens já calculadas para outra pessoa da mesma visita:
  blender --background --factory-startup --python montar.py -- lista.json    (lista: [{base, legenda, largura, destino, mini, n}])"""
import json, math, os, shutil, sys
import bpy, numpy as np

def tamanho(largura, quadro=16 / 9):
    """Largura e altura no formato da tela de quem fotografou, com o mesmo trabalho de uma imagem 16 por 9 e o lado maior até `largura`."""
    q = max(.3, min(3.5, float(quadro or 16 / 9))); w = min(largura, math.sqrt(largura * largura * 9 / 16 * q)); h = w / q
    if h > largura: w, h = largura * q, largura
    return max(16, int(w / 2 + .5) * 2), max(16, int(h / 2 + .5) * 2)
def limpa(base, destino):
    """A imagem sem a legenda de ninguém, para outros pedidos da mesma vista."""
    if base.lower().endswith((".jpg", ".jpeg")): shutil.copyfile(base, destino); return
    im = bpy.data.images.load(base); im.colorspace_settings.name = "Non-Color"; w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im)
    im = bpy.data.images.new("limpa", w, h); im.colorspace_settings.name = "Non-Color"; im.pixels.foreach_set(a); im.file_format = "JPEG"; im.save(filepath=destino, quality=95); bpy.data.images.remove(im)  # uma imagem nova: a carregada seria gravada no formato de origem
def miniatura(de, para):
    """Cópia pequena para a galeria do painel. Sem ela, o painel mostra a grande."""
    try: im = bpy.data.images.load(de); im.scale(480, max(1, round(480 * im.size[1] / im.size[0]))); im.file_format = "JPEG"; im.save(filepath=para, quality=85); bpy.data.images.remove(im)
    except Exception as e: print("sem miniatura:", e)
def legendar(base, png, destino, tirar=True):
    """Põe sobre a imagem pronta o que a pessoa pediu: nome do projeto, pavimento e minimapa (legenda.ts)."""
    def abrir(p):
        im = bpy.data.images.load(p); im.colorspace_settings.name = "Non-Color"; w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); bpy.data.images.remove(im); return a.reshape(h, w, 4)
    p = destino + ".legenda.png"; open(p, "wb").write(png); c, a = abrir(p), abrir(base); os.remove(p)
    if tirar: os.remove(base)
    h, w = a.shape[:2]; c[:, :, :3] *= c[:, :, 3:]
    def esticar(m, n, eixo):
        x = np.clip((np.arange(n) + .5) * m.shape[eixo] / n - .5, 0, m.shape[eixo] - 1); i = np.floor(x).astype(int); k = (x - i).astype(np.float32).reshape((-1, 1, 1) if eixo == 0 else (1, -1, 1)); return np.take(m, i, eixo) * (1 - k) + np.take(m, np.minimum(i + 1, m.shape[eixo] - 1), eixo) * k
    c = esticar(esticar(c, h, 0), w, 1); a[:, :, :3] = a[:, :, :3] * (1 - c[:, :, 3:]) + c[:, :, :3]; a[:, :, 3] = 1
    im = bpy.data.images.new("pronta", w, h); im.colorspace_settings.name = "Non-Color"; im.pixels.foreach_set(a.ravel()); im.file_format = "JPEG"; im.save(filepath=destino, quality=95); bpy.data.images.remove(im)

def aproveitar(x):
    im = bpy.data.images.load(x["base"]); w, h = im.size; larg = min(tamanho(int(x["largura"]), w / h)[0], w); meio = x["destino"] + ".meio.png"
    if w - larg < 4 and not x.get("legenda"): bpy.data.images.remove(im); shutil.copyfile(x["base"], x["destino"])
    else:
        if w - larg >= 4: im.scale(larg, max(1, round(larg * h / w)))
        if x.get("legenda"): im.file_format = "PNG"; im.save(filepath=meio); legendar(meio, open(x["legenda"], "rb").read(), x["destino"])
        else: im.file_format = "JPEG"; im.save(filepath=x["destino"], quality=95)
        bpy.data.images.remove(im)
    miniatura(x["destino"], x["mini"]); print("IMAGENS aproveitada", x["n"], flush=True)
if __name__ == "__main__":
    for x in json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8")): aproveitar(x)
