// Livery endpoints accept JSON or a raw PNG. Both use the current race server and session.
import { S as race } from "../store.js";

export async function liveryApi(path, body) {
  const headers = {}, png = body instanceof Blob;
  if (body != null) headers["Content-Type"] = png ? "image/png" : "application/json";
  if (race.auth.token) headers.Authorization = "Bearer " + race.auth.token;
  const r = await fetch(race.api + path, {
    method: body != null ? "POST" : "GET", headers, cache: "no-store",
    body: png ? body : JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) {
    const message = r.ok ? "The server did not confirm the request." : r.statusText || `Request failed (${r.status})`;
    throw Object.assign(new Error(j?.error || message), { status: r.status });
  }
  return j;
}

// Both a finished sheet and a baked design use the designer's authenticated race server.
export async function uploadPNG(png) {
  const j = await liveryApi("/api/my/livery", png);
  if (!j.ok || !j.livery) throw new Error("The server did not confirm the upload.");
  return j.livery;
}
