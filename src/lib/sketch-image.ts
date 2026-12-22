// Copied from IFC Merger Online (src/lib/sketch-image.ts).
/** Browser-only: turn a pasted or chosen picture into a compact data URL for an image sketch. */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const IMAGE_MAX_PX = 1600;
export interface SketchImage { data: string; aspect: number; note: string | null }

const bytesOf = (url: string) => Math.ceil(((url.length - url.indexOf(",") - 1) * 3) / 4);
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;

export async function prepareImage(file: Blob): Promise<SketchImage> {
  const bmp = await createImageBitmap(file);
  const aspect = bmp.width / bmp.height;
  let scale = Math.min(1, IMAGE_MAX_PX / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"), k = c.getContext("2d")!;
  const draw = () => { c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale)); k.clearRect(0, 0, c.width, c.height); k.drawImage(bmp, 0, 0, c.width, c.height); };
  draw();
  const px = k.getImageData(0, 0, c.width, c.height).data;
  let alpha = false;
  for (let i = 3; i < px.length; i += 64) if (px[i]! < 250) { alpha = true; break; }
  let data = alpha ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.85);
  let q = 0.85, squeezed = false;
  while (bytesOf(data) > IMAGE_MAX_BYTES) {
    squeezed = true;
    if (q > 0.4) q = Math.max(0.4, q - 0.15); else { scale *= 0.8; draw(); }
    data = c.toDataURL("image/jpeg", q);
    if (c.width <= 16) break;
  }
  const reduced = scale < 1;
  const note = squeezed || reduced
    ? `Imagem ${mb(file.size)} ${bmp.width}×${bmp.height} px → ${mb(bytesOf(data))} ${c.width}×${c.height} px${squeezed ? ` (comprimida, qualidade ${Math.round(q * 100)}%)` : ""}`
    : null;
  bmp.close();
  return { data, aspect, note };
}
