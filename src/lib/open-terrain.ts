// Open ground heights, no account: AWS Terrain Tiles (Terrarium PNG: height = R·256 + G + B/256 − 32768 m), built
// from SRTM, Copernicus and national surveys (about 30 m in Brazil). Used to lay the satellite floor on the relief.
const URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
const Z = 14, N = 1 << Z;
const tiles = new Map<string, Promise<Float32Array | null>>();

function tile(x: number, y: number): Promise<Float32Array | null> {
  const k = `${x}/${y}`; const hit = tiles.get(k); if (hit) return hit;
  const p = (async () => {
    try {
      const r = await fetch(`${URL}/${Z}/${x}/${y}.png`); if (!r.ok) return null;
      const bmp = await createImageBitmap(await r.blob());
      const c = document.createElement("canvas"); c.width = c.height = 256;
      const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(bmp, 0, 0, 256, 256);
      const d = g.getImageData(0, 0, 256, 256).data, h = new Float32Array(256 * 256);
      for (let i = 0; i < h.length; i++) h[i] = d[i * 4]! * 256 + d[i * 4 + 1]! + d[i * 4 + 2]! / 256 - 32768;
      return h;
    } catch { return null; }
  })();
  tiles.set(k, p); return p;
}
const px = (lat: number, lng: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * N * 256, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N * 256 };
};

/** Loads the height tiles over the given points and returns a sampler (m above sea level), or null when none came. */
export async function heightSampler(pts: { lat: number; lng: number }[]): Promise<((lat: number, lng: number) => number | null) | null> {
  const need = new Set<string>();
  for (const p of pts) { const q = px(p.lat, p.lng); need.add(`${Math.floor(q.x / 256)}/${Math.floor(q.y / 256)}`); }
  if (need.size > 64) return null;
  const got = new Map<string, Float32Array>();
  await Promise.all([...need].map(async (k) => { const [x, y] = k.split("/").map(Number); const h = await tile(x!, y!); if (h) got.set(k, h); }));
  if (!got.size) return null;
  const at = (X: number, Y: number) => { const tx = Math.floor(X / 256), ty = Math.floor(Y / 256), h = got.get(`${tx}/${ty}`); if (!h) return null; return h[(Math.min(255, Math.max(0, Y - ty * 256))) * 256 + Math.min(255, Math.max(0, X - tx * 256))]!; };
  return (lat, lng) => {
    const q = px(lat, lng), x0 = Math.floor(q.x - 0.5), y0 = Math.floor(q.y - 0.5), fx = q.x - 0.5 - x0, fy = q.y - 0.5 - y0;
    const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
    if (a === null || b === null || c === null || d === null) return a ?? b ?? c ?? d;
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
}
