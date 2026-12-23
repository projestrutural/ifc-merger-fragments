// Address search with suggestions while typing. With a Google key (the same one saved for the satellite, with the
// Places API (New) enabled) suggestions come from Google Maps; without one, from OpenStreetMap (Photon).
import { googleKey } from "./satellite";

export interface AddrHit { id: string; text: string; sub?: string; lat?: number; lng?: number; src: "google" | "osm" }
let session = "";
const newSession = () => { session = crypto.randomUUID?.() ?? String(Math.random()); };

export async function suggestAddress(q: string, near?: { lat: number; lng: number }, signal?: AbortSignal): Promise<AddrHit[]> {
  const key = googleKey().trim();
  if (q.trim().length < 3) return [];
  if (key) {
    if (!session) newSession();
    const body: Record<string, unknown> = { input: q, languageCode: "pt-BR", regionCode: "br", sessionToken: session };
    if (near && (near.lat || near.lng)) body.locationBias = { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: 50000 } };
    const r = await fetch("https://places.googleapis.com/v1/places:autocomplete", { method: "POST", signal, headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(r.status === 403 ? "a chave do Google não tem a Places API (New) ativada" : `Google respondeu ${r.status}`);
    const j = (await r.json()) as { suggestions?: { placePrediction?: { placeId: string; text?: { text: string }; structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } } } }[] };
    return (j.suggestions ?? []).flatMap((s) => { const p = s.placePrediction; return p ? [{ id: p.placeId, text: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "", sub: p.structuredFormat?.secondaryText?.text, src: "google" as const }] : []; });
  }
  const u = new URL("https://photon.komoot.io/api/"); u.searchParams.set("q", q); u.searchParams.set("limit", "6");
  if (near && (near.lat || near.lng)) { u.searchParams.set("lat", String(near.lat)); u.searchParams.set("lon", String(near.lng)); }
  const r = await fetch(u, { signal }); if (!r.ok) throw new Error(`OpenStreetMap respondeu ${r.status}`);
  const j = (await r.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> }[] };
  return (j.features ?? []).map((f, i) => {
    const p = f.properties, main = [p.name, [p.street, p.housenumber].filter(Boolean).join(", ")].filter(Boolean)[0] ?? p.city ?? "";
    const sub = [p.street && p.name ? [p.street, p.housenumber].filter(Boolean).join(", ") : "", p.district, p.city, p.state, p.country].filter(Boolean).join(" · ");
    return { id: `osm${i}`, text: main, sub, lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], src: "osm" as const };
  });
}

/** Coordinates of a suggestion (Google: one Place Details call, which closes the billing session). */
export async function placeOf(h: AddrHit): Promise<{ lat: number; lng: number; address: string }> {
  if (h.lat !== undefined && h.lng !== undefined) return { lat: h.lat, lng: h.lng, address: [h.text, h.sub].filter(Boolean).join(" · ") };
  const r = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(h.id)}?languageCode=pt-BR&sessionToken=${encodeURIComponent(session)}`, { headers: { "X-Goog-Api-Key": googleKey().trim(), "X-Goog-FieldMask": "location,formattedAddress" } });
  newSession();
  if (!r.ok) throw new Error(`Google respondeu ${r.status}`);
  const j = (await r.json()) as { location?: { latitude: number; longitude: number }; formattedAddress?: string };
  if (!j.location) throw new Error("o endereço não tem coordenadas");
  return { lat: j.location.latitude, lng: j.location.longitude, address: j.formattedAddress ?? h.text };
}
