// Cloudflare handler for POST /api/roles.
// Only signed snapshots from the race server can change these specific roles.
// Keep the bot token out of the race host, the web app and preview builds.
const guild = "1581160365130260649";
const roles = {
  linked: "1585538403586408598", engineer: "1585538410779648041",
  f1: "1585538430442410106", f2: "1585538424092491817", f3: "1585538417582940211",
  podium: "1585538437262606346", winner: "1585538444497526856",
  ten: "1585538451212865606", champion: "1585538457768300544",
  second: "1585542364599025788", third: "1585542367555887156",
};
const HEADERS = { "Cache-Control": "no-store" };
const empty = status => new Response(null, { status, headers: HEADERS });
const json = (body, status = 200) => Response.json(body, { status, headers: HEADERS });

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function onRequest({ request, env }) {
  const { ROLE_KEY, DISCORD_BOT_TOKEN } = env;
  if (!ROLE_KEY || !DISCORD_BOT_TOKEN) return empty(503);
  if (request.method !== "POST") return empty(405);
  let body;
  try {
    body = await request.json();
  } catch {
    return empty(400);
  }
  const { payload, signature } = body || {};
  if (typeof payload !== "string" || payload.length > 512 ||
      typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return empty(400);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(ROLE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
  );
  const valid = await crypto.subtle.verify("HMAC", key, hexToBytes(signature), enc.encode(payload));
  if (!valid) return empty(403);
  let parsed;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return empty(400);
  }
  const { at, id, badges } = parsed || {};
  if (!Number.isInteger(at) || Math.abs(Date.now() / 1000 - at) > 60 ||
      typeof id !== "string" || !/^\d{17,20}$/.test(id) ||
      !Array.isArray(badges) || badges.some(k => !Object.hasOwn(roles, k))) return empty(400);
  const member = "https://discord.com/api/v10/guilds/" + guild + "/members/" + id;
  const call = (url, method) => fetch(url, {
    // Workers supports manual redirects. Both callers reject 3xx without forwarding the bot token.
    method, redirect: "manual",
    headers: {
      Authorization: "Bot " + DISCORD_BOT_TOKEN,
      "User-Agent": "DiscordBot (https://pitwalls.live, 1.0)",
    },
    signal: AbortSignal.timeout(5000),
  });
  try {
    const current = await call(member, "GET");
    if (current.status === 404) return json({ member: false });
    if (!current.ok) return json({ step: "member", status: current.status }, 502);
    const held = (await current.json()).roles;
    for (const [name, role] of Object.entries(roles)) {
      const grant = badges.includes(name);
      if (held.includes(role) === grant) continue;
      const result = await call(member + "/roles/" + role, grant ? "PUT" : "DELETE");
      if (!result.ok) return json({ step: "role", status: result.status }, 502);
    }
    return json({ member: true });
  } catch {
    return json({ step: "discord-request" }, 502);
  }
}
