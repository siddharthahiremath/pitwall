// A dedicated page keeps tokens out of analytics, the router and third-party scripts.
(async () => {
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", "/discord-callback.html");
  const state = sessionStorage.getItem("pw_discord_state");
  sessionStorage.removeItem("pw_discord_state");
  const session = localStorage.getItem("pw_token");
  if (!session || !state || state !== params.get("state") || !params.get("access_token")) {
    throw new Error("Connection canceled or expired. Return to Pitwall and try again.");
  }
  const r = await fetch("https://pyzhost.tailca0a48.ts.net/api/my/discord", {
    method: "POST", redirect: "error", credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session },
    body: JSON.stringify({ action: "finish", state, token: params.get("access_token") })
  });
  const result = await r.json();
  if (!r.ok || !result.linked) throw new Error(result.error || "Could not connect Discord.");
  location.replace("/discord");
})().catch(e => { document.querySelector('[role="status"]').textContent = e.message; });
