// Only signed snapshots from the race server can change these specific roles.
// Keep the bot token out of the race host, the web app and preview builds.
const { createHmac, timingSafeEqual } = require("node:crypto");
const guild = "1581160365130260649";
const roles = {
  linked: "1585538403586408598", engineer: "1585538410779648041",
  f1: "1585538430442410106", f2: "1585538424092491817", f3: "1585538417582940211",
  podium: "1585538437262606346", winner: "1585538444497526856",
  ten: "1585538451212865606", champion: "1585538457768300544",
  second: "1585542364599025788", third: "1585542367555887156"
};

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const { ROLE_KEY, DISCORD_BOT_TOKEN } = process.env;
  if (!ROLE_KEY || !DISCORD_BOT_TOKEN) return res.status(503).end();
  if (req.method !== "POST") return res.status(405).end();
  const { payload, signature } = req.body || {};
  if (typeof payload !== "string" || payload.length > 512 ||
      typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return res.status(400).end();
  const mac = createHmac("sha256", ROLE_KEY).update(payload).digest();
  if (!timingSafeEqual(mac, Buffer.from(signature, "hex"))) return res.status(403).end();
  const { at, id, badges } = JSON.parse(payload);
  if (!Number.isInteger(at) || Math.abs(Date.now()/1000 - at) > 60 ||
      typeof id !== "string" || !/^\d{17,20}$/.test(id) ||
      !Array.isArray(badges) || badges.some(key => !Object.hasOwn(roles, key))) return res.status(400).end();
  const member = "https://discord.com/api/v10/guilds/" + guild + "/members/" + id;
  const call = (url, method) => fetch(url, { method, redirect: "error",
    headers: { Authorization: "Bot " + DISCORD_BOT_TOKEN }, signal: AbortSignal.timeout(5000) });
  try {
    const current = await call(member, "GET");
    if (current.status === 404) return res.json({ member: false });
    if (!current.ok) return res.status(502).end();
    const held = (await current.json()).roles;
    for (const [name, role] of Object.entries(roles)) {
      const grant = badges.includes(name);
      if (held.includes(role) === grant) continue;
      const result = await call(member + "/roles/" + role, grant ? "PUT" : "DELETE");
      if (!result.ok) return res.status(502).end();
    }
    return res.json({ member: true });
  } catch {
    return res.status(502).end();
  }
};
