// The QR code of a link, as a picture that can be saved, sent to another app or copied. The SAME file lives in both repositories (IFC Merger and Tour virtual); change both together.
import { useEffect, useState } from "react";
import qrcode from "qrcode-generator";

/** The dark squares, row by row. Level M: still read with some 15% of it covered. */
export function squares(text: string): boolean[][] { const q = qrcode(0, "M"); q.addData(text); q.make(); const n = q.getModuleCount(); return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => q.isDark(i, j))); }
/** White card with the code, the name of the model and what to do with it: black on white whatever the theme, which is what cameras read best. */
export function qrPicture(url: string, title: string, note = ""): HTMLCanvasElement {
  const m = squares(url), n = m.length, px = Math.max(8, Math.floor(880 / (n + 8))), side = px * (n + 8), W = Math.max(side, 760), c = document.createElement("canvas"), g = c.getContext("2d")!, x0 = Math.round((W - side) / 2) + 4 * px, font = (s: number, w = 400) => `${w} ${s}px system-ui, "Segoe UI", Roboto, sans-serif`;
  const fit = (t: string, most: number) => { if (g.measureText(t).width <= most) return t; let k = t.length; while (k > 1 && g.measureText(`${t.slice(0, k)}…`).width > most) k--; return `${t.slice(0, k).trimEnd()}…`; };
  c.width = W; c.height = side + (note ? 168 : 128); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#000"; m.forEach((r, i) => r.forEach((on, j) => { if (on) g.fillRect(x0 + j * px, (4 + i) * px, px, px); }));
  g.textAlign = "center"; g.fillStyle = "#0f172a"; g.font = font(38, 700); g.fillText(fit(title, W - 80), W / 2, side + 26); g.fillStyle = "#475569"; g.font = font(28); g.fillText("Aponte a câmera do celular para abrir", W / 2, side + 74); if (note) { g.font = font(24); g.fillText(fit(note, W - 80), W / 2, side + 116); }
  return c;
}
const nameOf = (title: string) => `QR code ${title.normalize("NFC").replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "tour"}.png`;
export interface Qr { /** address of the picture */ src: string; save: () => void; /** absent where the browser cannot hand pictures to other apps */ send?: () => Promise<void>; /** true = it is on the clipboard; absent where pictures cannot be copied */ copy?: () => Promise<boolean> }
/** Made ahead: browsers only let a picture be sent or copied right after the click. */
export function useQr(url: string | undefined, title: string, note?: string): Qr | null {
  const [qr, setQr] = useState<Qr | null>(null);
  useEffect(() => {
    setQr(null); if (!url) return; let src = "", gone = false; const c = qrPicture(url, title, note);
    c.toBlob((b) => {
      if (!b || gone) return; src = URL.createObjectURL(b); const file = new File([b], nameOf(title), { type: "image/png" }), can = (() => { try { return !!navigator.canShare?.({ files: [file] }); } catch { return false; } })();
      setQr({ src, save: () => { const a = document.createElement("a"); a.href = src; a.download = file.name; document.body.append(a); a.click(); a.remove(); },
        ...(can ? { send: () => navigator.share({ files: [file], title, text: `${title}\n${url}` }).catch(() => undefined) } : {}),
        ...(typeof ClipboardItem === "function" && navigator.clipboard?.write ? { copy: () => navigator.clipboard.write([new ClipboardItem({ "image/png": b })]).then(() => true, () => false) } : {}) });
    }, "image/png");
    return () => { gone = true; if (src) URL.revokeObjectURL(src); };
  }, [url, title, note]);
  return qr;
}
