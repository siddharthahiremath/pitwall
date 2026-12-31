import { S, on } from "../../store.js";
import { api } from "../../net.js";
import { openLogin, openScript } from "../account.js";
import { esc } from "../../fmt.js";
import { page } from "./common.js";

// Match Discord's hierarchy while showing a single current division badge.
const badges = [
  ["champion", "👑", "World Champion", "Hold first place in the current F1 team standings"],
  ["second", "🥈", "F1 #2", "Hold second place in the current F1 team standings"],
  ["third", "🥉", "F1 #3", "Hold third place in the current F1 team standings"],
  ["ten", "🏁", "10 Wins", "Win ten races across divisions"],
  ["f1", "🏎", "Division driver", "Join an F1, F2 or F3 grid"],
  ["winner", "🏆", "Race Winner", "Win in any division"],
  ["f2", "🏎", "Division driver", "Join an F1, F2 or F3 grid"],
  ["podium", "🥉", "Podium Finisher", "Finish in the top three"],
  ["f3", "🏎", "Division driver", "Join an F1, F2 or F3 grid"],
  ["engineer", "🛠", "Engineer", "Deploy a race bot"],
  ["linked", "✓", "Verified Driver", "Link your account"]
];
const visibleBadges = tier => badges.filter(([key]) => !/^f[123]$/.test(key) || key === (tier || "f3"));
const send = action => api("/api/my/discord", { action });
const invite = "https://discord.gg/dUDpwAyKnH";

export function mount(el) {
  const main = page(el, "");
  main.classList.add("driver-pass");
  let timer, waitingForJoin = false, generation = 0;
  async function render() {
    clearTimeout(timer);
    const run = ++generation;
    const user = S.auth.user;
    let status = {};
    if (user) {
      try { status = await send("status"); }
      catch (e) { status = { error: e.message }; }
    }
    if (generation !== run) return;
    const { linked, state, badges: earned = [] } = status;
    const tier = earned.find(key => /^f[123]$/.test(key));
    const ready = state === "ready";
    if (!linked || ready) waitingForJoin = false;
    let message, actions;
    if (!user) {
      message = "Talk race strategy, get help with your bot and share highlights. Create a Pitwall account or log in, then connect Discord to join.";
      actions = '<button class="btn btn--primary" data-do="signup">Create account</button><button class="btn" data-do="login">Log in</button>';
    } else if (status.error) {
      message = esc(status.error);
      actions = '<button class="btn" data-do="refresh">Retry</button>';
    } else if (!linked && location.origin !== "https://pitwalls.live") {
      message = "Open Pitwall on pitwalls.live and sign in there to connect Discord.";
      actions = '<a class="btn btn--primary" href="https://pitwalls.live/discord">Open pitwalls.live</a>';
    } else if (!linked) {
      message = "Connect your account, then join the server to unlock chat and racing badges. We use your Discord ID to sync roles. You can unlink anytime.";
      actions = '<button class="btn btn--primary" data-do="connect">Connect Discord</button>';
    } else {
      message = { ready: "You're verified. Your roles update automatically as you race.",
        join: "Your accounts are linked. Join the server and come back here to collect your roles.",
        retry: "Your accounts are linked. Role sync is delayed. We'll retry automatically.",
        pending: "Linked. Updating your Discord roles…" }[state];
      actions = `<a class="btn btn--primary" href="${ready ? "https://discord.com/channels/1581160365130260649/1581160366875082865" : invite}" target="_blank" rel="noopener"${ready ? "" : " data-join"}>${ready ? "Open Discord" : "Join Discord"}</a>
        <button class="btn" data-do="${ready ? "drive" : "refresh"}">${ready ? "My bot" : "Refresh"}</button>
        <button class="btn btn--ghost" data-do="unlink">Unlink</button>`;
      if (state === "pending" || state === "retry") timer = setTimeout(render, state === "pending" ? 3000 : 30000);
    }
    main.innerHTML = `<section><strong class="pass-label">PITWALL &nbsp; / &nbsp; DISCORD</strong>
      <h1>${ready ? "Paddock unlocked" : "Join the Pitwall Discord"}</h1>
      ${user ? `<p>Signed in as <b>${esc(user)}</b></p>` : ""}
      <p role="status" class="muted">${message}</p>
      <div class="pass-actions">${actions}</div><p role="alert" class="err"></p></section>
      <section><h2>Driver badges</h2>
      <ul>${visibleBadges(tier).map(([key, icon, name, desc]) => {
        const held = ready && earned.includes(key);
        return `<li><span aria-hidden="true">${icon}</span><div><b>${held && key === tier ? tier.toUpperCase() + " Driver" : name}</b><div class="muted">${desc}</div></div>${held ? '<strong>Earned</strong>' : ""}</li>`;
      }).join("")}</ul></section>`;
  }
  main.onclick = async e => {
    if (e.target.closest("[data-join]")) waitingForJoin = true;
    const button = e.target.closest("[data-do]");
    if (!button) return;
    try {
      switch (button.dataset.do) {
        case "signup": return openLogin(true);
        case "login": return openLogin();
        case "drive": return openScript();
        case "unlink":
          if (!confirm("Unlink Discord and remove your synced roles? You may lose access to Pitwall channels.")) return;
          await send("unlink");
          return render();
        case "refresh":
          await send("refresh");
          return render();
        case "connect": {
          button.disabled = true;
          const { state } = await send("start");
          sessionStorage.setItem("pw_discord_state", state);
          const query = new URLSearchParams({ client_id: "1575696927100502056", state,
            redirect_uri: "https://pitwalls.live/discord-callback", response_type: "token", scope: "identify" });
          location.assign("https://discord.com/oauth2/authorize?" + query);
        }
      }
    } catch (x) {
      button.disabled = false;
      main.querySelector('[role="alert"]').textContent = x.message;
    }
  };
  // Discord opens in another tab or app. Check membership when the driver comes back.
  async function onReturn() {
    if (document.hidden || !waitingForJoin || !S.auth.user) return;
    waitingForJoin = false;
    const run = generation;
    try { await send("refresh"); } catch { /* render still offers a manual retry */ }
    if (generation === run) render();
  }
  window.addEventListener("focus", onReturn);
  document.addEventListener("visibilitychange", onReturn);
  const off = on("auth", render);
  render();
  return () => {
    generation++;
    clearTimeout(timer);
    window.removeEventListener("focus", onReturn);
    document.removeEventListener("visibilitychange", onReturn);
    off();
  };
}
