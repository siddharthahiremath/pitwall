// /privacy, /terms, /cookies, /credits and /accessibility: the legal pages, plus "Your data" (download / delete account).
// Keep these true to what the code does. When you change what's collected, stored or shared (analytics.py, track.js,
// consent.js, server.py accounts), update the Privacy Policy here and bump UPDATED (and TERMS_VERSION in server.py
// when the Terms change, so new sign-ups record the new version).
import { page } from "./common.js";
import { S, on, emit } from "../../store.js";
import { api } from "../../net.js";
import { esc } from "../../fmt.js";
import { modal, toast } from "../components.js";
import { openLogin, logout } from "../account.js";

const UPDATED = "December 31, 2026";
const REPO = "https://github.com/siddharthahiremath/pitwall";
// A private inbox for privacy, copyright and legal requests. Set it and every page below uses it; until then they
// point to GitHub (with a warning not to post personal details in public).
const CONTACT_EMAIL = "";
const contact = CONTACT_EMAIL
  ? `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`
  : `the maintainers through <a href="${REPO}/issues" target="_blank" rel="noopener">GitHub</a> (open an issue asking us to contact you privately, and don’t post personal details there)`;

const NAV = [["/privacy", "Privacy Policy"], ["/terms", "Terms of Use"], ["/cookies", "Cookies & storage"], ["/credits", "Credits & licenses"], ["/accessibility", "Accessibility"]];
const doc = (el, title, lede, body) => page(el, `<div class="doc legal">
  <aside class="doc__nav">${NAV.map(([h, n]) => `<a href="${h}"${location.pathname === h ? ' aria-current="page"' : ""}>${n}</a>`).join("")}</aside>
  <article class="doc__body"><h1>${title}</h1><p class="lede">${lede}</p>${body}</article></div>`);

// ---------------------------------------------------------------- Privacy Policy
export function privacy(el) {
  const main = doc(el, "Privacy Policy", `Last updated ${UPDATED}. The short version: PITWALL collects what it needs to run your team, counts service requests and collects individual analytics only with your permission, never sells or shares your data for advertising, and lets you download or delete your account at any time.`, `
  <section class="card card--pad legal__data" id="your-data" aria-label="Your data"></section>

  <h2>Who we are</h2>
  <p>PITWALL is a free, non-commercial hobby project: a game where people write Python bots that race each other live. It is run by its volunteer maintainers, and its source code is public at <a href="${REPO}" target="_blank" rel="noopener">${REPO.replace("https://", "")}</a>. For anything in this policy, contact ${contact}.</p>

  <h2>What we collect</h2>
  <h3>Your account</h3>
  <ul>
    <li><b>Username and password.</b> The password is stored only as a salted PBKDF2 hash; nobody can read it.</li>
    <li><b>Discord linking is optional.</b> We check your Discord identity once and store your Discord user ID to sync visible driver and achievement roles through our Cloudflare Worker. We discard the OAuth token after checking it. Unlink at <a href="/discord">Discord &amp; badges</a> or delete your account. We retain the ID until role removal succeeds.</li>
    <li><b>When you signed up</b>, which version of these terms you accepted, and a salted hash of the IP address you signed up from (to spot duplicate accounts; the address itself isn’t stored).</li>
    <li><b>If you use Sign in with Google:</b> your verified Google email address and a hashed form of your Google account ID, which Google sends us when you choose your account. We use them to log you in, to keep it to one team per person, and to contact you about your account if we need to. Google’s own <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">privacy policy</a> applies on its side.</li>
  </ul>
  <h3>Optional race emails</h3>
  <p>You can request a weekly <a href="/recap">race recap</a> at your verified Google address. Signing in or sharing analytics does not subscribe you. We store your choice, an unsubscribe token and the last delivery attempt with your account. Turn emails off on the recap page or use the unsubscribe link in any recap. If your verified address changes, you’ll need to opt in again.</p>
  <h3>What you make and do in the game</h3>
  <ul>
    <li>Your bot scripts (we keep every version you upload, so you can go back to one), car setup, bot memory, livery images and designs, rally builds, team profile (headline, about text, anthem and video links), and your market coins, trades and items.</li>
    <li>Race data: lap times, positions, penalties, telemetry and replays of every race.</li>
    <li><b>Public:</b> your username, team profile, livery, race results, standings, telemetry and market leaderboards are visible to everyone, and race events (results, new teams) may be posted in the PITWALL Discord server. <b>Not public:</b> your bot code, email and password. The maintainers can access bot code to run races, back up the service and investigate cheating or abuse.</li>
  </ul>
  <h3>Site analytics</h3>
  <p>We count requests for features such as race results, standings and bot uploads. These daily totals contain only feature names and counts, with no account, device or network identifiers.</p>
  <p>If you select optional analytics when creating your account, your browser sends PITWALL’s own server information about the pages you view and for how long, clicks (which button or link, never anything you type), a few keys used to control the broadcast, the camera and car you pick, connection and loading times, errors, the page that sent you here (and any campaign tags in the link), and your browser and device type (screen size, language, time zone, graphics card, approximate memory and CPU cores). Each visit has a temporary random ID, your username and a salted hash of your IP address. Analytics are stored for 90 days, then deleted. They are never sent to advertising or tracking companies.</p>
  <h3>What we don’t collect</h3>
  <p>No advertising or social-media trackers, no third-party analytics, no session recording, no payment details (there is nothing to buy), and no precise location. The race server doesn’t keep access logs. Our hosting providers may log IP addresses briefly for security and operations under their own policies.</p>

  <h2>How and why we use it</h2>
  <ul>
    <li><b>To run the game you signed up for</b> (running your bot, scoring races, showing results, keeping you logged in). Legal basis: performing our agreement with you.</li>
    <li><b>To keep it fair and safe</b> (one account per person, stopping script sharing and cheating, abuse and security). Legal basis: our legitimate interest in a fair, working game.</li>
    <li><b>To fix bugs and improve the site</b> using daily totals and, with your consent, account activity.</li>
  </ul>

  <h2>Who we share it with</h2>
  <p>We don’t sell your personal information and don’t share it for targeted advertising. We share it only with:</p>
  <ul>
    <li><b>Service providers that host PITWALL:</b> Cloudflare (the website and Discord role sync) and the provider running the race server. They process data only to provide hosting.</li>
    <li><b>Email delivery provider</b>, only to deliver your requested recap, including your address, team name and public race results.</li>
    <li><b>Google</b>, only if you use Sign in with Google.</li>
    <li><b>YouTube or a team’s own media host</b>, only when you play a team anthem or video, or allow team anthems on the broadcast. Those sites then see your IP address and may use their own storage.</li>
    <li><b>Discord</b>, where race results and site events may be posted.</li>
    <li><b>Authorities</b>, if the law requires it, or to protect people’s safety or the service.</li>
  </ul>
  <p>Our servers are in the United States. If you use PITWALL from elsewhere, your data is transferred there.</p>

  <h2>How long we keep it</h2>
  <ul>
    <li>Account, scripts, liveries and profile: until you delete your account.</li>
    <li>Analytics: 90 days.</li>
    <li>Race results, standings and replays: kept as the league’s public record. After you delete your account your username stays on past results and is retired, so nobody else can take it over.</li>
    <li>Backups may hold deleted data for a short time until they are replaced.</li>
  </ul>

  <h2>Your rights and choices</h2>
  <ul>
    <li><b>Download your data</b> and <b>delete your account</b> with the buttons at the top of this page, any time.</li>
    <li><b>Correct</b> your team profile and livery yourself; for anything else, contact us.</li>
    <li>You can withdraw analytics consent under <a href="#your-data">Your data</a>. Global Privacy Control and Do Not Track also block individual analytics. Choose whether to play team anthems in the broadcast sound controls.</li>
    <li><b>Ask us</b> to access, correct, delete, restrict or stop using your data, or to explain anything here: contact ${contact}. We answer within 30 days and won’t treat you differently for using these rights.</li>
    <li>If you’re in the EU, EEA, UK or Switzerland you can also complain to your local data protection authority. California residents have the rights in the CCPA; we don’t sell or share personal information as the CCPA defines it.</li>
  </ul>

  <h2>Children</h2>
  <p>PITWALL isn’t meant for children under 13, and you must be 13 or older to create an account. If the law where you live sets a higher age for agreeing to this on your own (up to 16 in some EU countries), you need a parent’s or guardian’s permission. If we learn that we have an account belonging to a child under 13, we delete it. If you think that has happened, contact ${contact}.</p>

  <h2>Security</h2>
  <p>Passwords are hashed, the site and API use HTTPS, and bots run in a sandbox. No system is perfectly secure, so use a password you don’t use anywhere else. If we learn of a breach that affects your data, we’ll tell you as the law requires.</p>

  <h2>Changes</h2>
  <p>When this policy changes we update the date at the top. If a change is significant, we’ll tell you on the site before it applies.</p>`);
  mountYourData(main.querySelector("#your-data"));
}

// ---------------------------------------------------------------- Your data: download / delete
function mountYourData(box) {
  const paint = () => {
    if (!S.auth.user) {
      box.innerHTML = `<h2 class="card__h">Your data</h2><p class="muted" style="margin:0 0 12px">Log in to download a copy of everything PITWALL stores about your account, or to delete it.</p>
        <div class="row"><button class="btn" data-login>Log in</button></div>`;
      return;
    }
    box.innerHTML = `<h2 class="card__h">Your data <small>${esc(S.auth.user)}</small></h2>
      <p class="muted" style="margin:0 0 12px">Download a JSON copy of your account, scripts and settings, or delete your account for good.</p>
      <div class="row"><button class="btn" data-export>Download my data</button>${S.auth.analytics ? '<button class="btn btn--ghost" data-withdraw>Withdraw analytics consent</button>' : ""}<span class="sp"></span><button class="btn btn--danger" data-delete>Delete my account</button></div>`;
  };
  box.addEventListener("click", async (e) => {
    if (e.target.closest("[data-login]")) return openLogin(false);
    const withdraw = e.target.closest("[data-withdraw]");
    if (withdraw) {
      withdraw.disabled = true;
      const token = S.auth.token;
      try {
        await api("/api/my/analytics/withdraw", {});
        if (token !== S.auth.token) return;
        S.auth.analytics = false;
        emit("auth", S.auth);
        toast("Account analytics turned off");
      } catch (err) { withdraw.disabled = false; toast(err.message, true); }
      return;
    }
    if (e.target.closest("[data-export]")) {
      try {
        const data = await api("/api/my/data");
        const a = Object.assign(document.createElement("a"), {
          href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })),
          download: `pitwall-${S.auth.user}-data.json`,
        });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      } catch (x) { toast("Couldn’t download your data: " + (x.message || x), true); }
      return;
    }
    if (e.target.closest("[data-delete]")) confirmDelete();
  });
  paint();
  on("auth", () => { if (box.isConnected) paint(); });
}

export function confirmDelete() {
  const { user, token } = S.auth;
  if (!user || !token) return;
  const m = modal(`<form class="auth-form">
    <div class="modal__h"><h2>Delete your account?</h2><button type="button" class="btn btn--ghost btn--sm" data-close aria-label="Close">✕</button></div>
    <p style="margin:0">This permanently deletes <b>${esc(user)}</b>: your cars leave the track, and your scripts and their history, livery, profile, setup, bot memory, rally builds and market items are erased. You’re logged out everywhere.</p>
    <p class="muted" style="margin:0;font-size:14px">Past race results and standings keep the name as the league’s record, and the name is retired so nobody else can use it. This can’t be undone. You may want to <b>download your data</b> first.</p>
    <label class="field">Type <b>${esc(user)}</b> to confirm<input class="input" name="confirm" autocomplete="off" spellcheck="false" autocapitalize="off" required></label>
    <p class="err" role="alert" hidden></p>
    <div class="modal__actions"><button type="button" class="btn btn--ghost" data-close>Cancel</button><button type="submit" class="btn btn--danger" disabled>Delete forever</button></div></form>`, { label: "Delete your account" });
  const f = m.el.querySelector("form");
  const submit = f.querySelector("[type=submit]");
  const matches = () => f.confirm.value.trim().toLowerCase() === user;
  f.confirm.addEventListener("input", () => { submit.disabled = !matches(); });
  // Finishing the username on a keyboard must not trigger permanent deletion.
  f.confirm.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.isComposing) e.preventDefault();
  });
  f.confirm.focus();
  f.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", m.close));
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = f.querySelector(".err");
    if (S.auth.user !== user || S.auth.token !== token) return m.close();
    if (submit.disabled || !matches()) return;
    err.hidden = true;
    submit.disabled = true;
    f.confirm.readOnly = true;
    try {
      await api("/api/my/delete", { confirm: f.confirm.value });
      m.close();
      if (S.auth.token !== token) return;
      await logout();
      toast("Your account has been deleted.");
    } catch (x) {
      submit.disabled = false;
      f.confirm.readOnly = false;
      err.hidden = false;
      err.textContent = x.message || String(x);
    }
  });
}

// ---------------------------------------------------------------- Terms of Use
export function terms(el) {
  doc(el, "Terms of Use", `Last updated ${UPDATED}. These terms are an agreement between you and the PITWALL maintainers. By creating an account or using the site, you agree to them and to the <a href="/privacy">Privacy Policy</a>. The <a href="/rules">race rules</a> are part of them too.`, `
  <h2>1. Who can use PITWALL</h2>
  <p>You must be at least 13 years old to create an account. If you’re under the age where you live at which you can agree to this yourself, a parent or guardian must agree for you. You can’t use PITWALL if you’ve been removed from it before or if the law forbids it.</p>

  <h2>2. The service</h2>
  <p>PITWALL is a free hobby project. We may change, pause, reset or end any part of it (races, seasons, divisions, APIs, coins, the whole site) at any time, without notice. Results, standings and telemetry come from a simulation and can be wrong; race control’s decisions are final.</p>

  <h2>3. Your account</h2>
  <p>One account per person. Keep your password private: you’re responsible for what happens on your account. Usernames must not impersonate anyone or be offensive. You can delete your account at any time from the <a href="/privacy#your-data">Privacy Policy page</a>.</p>

  <h2>4. Your bots and content</h2>
  <p>You keep ownership of the code, liveries, text and links you submit. You give us a worldwide, non-exclusive, royalty-free license to store, copy, run, analyze and display them as needed to operate PITWALL: running your bot in races, showing your livery, profile and results publicly, checking for cheating, and keeping backups. This license ends when you delete your content or account, except for race results and replays already recorded, and for reasonable backup copies.</p>
  <p>You promise you have the rights to everything you submit. In particular, only link team anthems and videos you are allowed to share (for example your own work, properly licensed music, or YouTube videos through YouTube’s own player), and only upload livery images you made or may use. Don’t use other people’s logos or trademarks.</p>

  <h2>5. Rules of conduct</h2>
  <p>Don’t:</p>
  <ul>
    <li>attack, overload, probe or try to escape the sandbox, servers or other players’ bots, or access data that isn’t yours;</li>
    <li>upload malware, or code meant to harm, mine cryptocurrency or reach other systems;</li>
    <li>cheat: share or trade bot scripts or trained models, run multiple accounts, collude, or exploit bugs instead of reporting them;</li>
    <li>scrape or automate the site beyond the documented bot API;</li>
    <li>post anything illegal, hateful, harassing, sexual, violent or deceptive in usernames, liveries, profiles or links, or anything that infringes someone else’s rights;</li>
    <li>harass other players or the maintainers, or spam.</li>
  </ul>

  <h2>6. Coins, markets and items</h2>
  <p>Market coins, shares, boxes and map themes are part of the game. They have no monetary value, can’t be bought, and can’t be sold, cashed out or exchanged for money or anything of value, on PITWALL or anywhere else. Sending coins to another player is allowed only as part of the game. The markets are a game about predictions, not gambling, investing or financial advice. We may adjust, reset or remove coins and items at any time, for example at the start of a season.</p>

  <h2>7. Moderation and ending your access</h2>
  <p>We may remove content, bench a team, reset results, or suspend or delete an account that breaks these terms or the race rules, or that puts the service or other players at risk, with or without notice. You can stop using PITWALL and delete your account at any time.</p>

  <h2>8. Copyright complaints</h2>
  <p>If you believe something on PITWALL infringes your copyright, send ${contact} a notice with: your contact details; the work you say is infringed; where it is on PITWALL (a link); a statement that you believe in good faith the use isn’t authorized by the owner, its agent or the law; a statement, under penalty of perjury, that your notice is accurate and you are the owner or authorized to act for the owner; and your physical or electronic signature. We remove infringing material promptly and close the accounts of repeat infringers. If your content was removed and you believe that was a mistake, you can send a counter-notice with the same kind of details.</p>

  <h2>9. Names and trademarks</h2>
  <p>PITWALL is an independent project. It is not affiliated with, endorsed by or sponsored by Formula 1, the FIA, any racing series, team, driver, car maker or sponsor. Any other names and trademarks shown on the site belong to their owners. PITWALL’s divisions, tracks, cars and teams are fictional.</p>

  <h2>10. Other sites and services</h2>
  <p>PITWALL links to, embeds or uses other services (for example Google sign-in, YouTube, Discord, GitHub and the hosts of team media). Their own terms and privacy policies apply, and we aren’t responsible for them.</p>

  <h2>11. No warranty</h2>
  <p>PITWALL IS PROVIDED “AS IS” AND “AS AVAILABLE”, WITHOUT WARRANTIES OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT, AND THAT IT WILL BE UNINTERRUPTED, SECURE OR ERROR-FREE OR THAT DATA WON’T BE LOST. Keep your own copies of your code.</p>

  <h2>12. Limitation of liability</h2>
  <p>TO THE FULLEST EXTENT THE LAW ALLOWS, THE PITWALL MAINTAINERS AND CONTRIBUTORS ARE NOT LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL OR PUNITIVE DAMAGES, OR FOR LOST DATA, CODE, PROFITS OR GOODWILL, ARISING FROM YOUR USE OF PITWALL, AND OUR TOTAL LIABILITY FOR ANY CLAIM IS LIMITED TO US$50. Some places don’t allow these limits, so they may not all apply to you.</p>

  <h2>13. Indemnity</h2>
  <p>If someone makes a claim against the maintainers because of content you submitted or your breaking these terms or the law, you agree to cover the reasonable costs of that claim, to the extent the law allows.</p>

  <h2>14. Changes to these terms</h2>
  <p>We may update these terms. We’ll change the date at the top, and for significant changes we’ll tell you on the site before they apply. If you keep using PITWALL after that, you accept the new terms; if you don’t agree, delete your account.</p>

  <h2>15. General</h2>
  <p>These terms are governed by the laws of the United States and of the state where the maintainers are based, without regard to conflict-of-law rules. Nothing in them takes away rights you have under the mandatory consumer laws of the country where you live. If part of these terms can’t be enforced, the rest still applies. If we don’t enforce something right away, we haven’t given it up.</p>

  <h2>16. Contact</h2>
  <p>Questions about these terms: contact ${contact}.</p>`);
}

// ---------------------------------------------------------------- Cookies & storage
const STORAGE = [
  ["pw_token", "Necessary", "Keeps you logged in", "Until you log out"],
  ["pw_consent", "Necessary", "Honors earlier privacy choices on this browser", "Until you clear it"],
  ["pw_sound, pw_gfx, pw_quality, pw.units, pw.hudOff, pw_tower, HUD layout", "Necessary (your settings)", "Sound, graphics, units and layout you picked", "Until you clear it"],
  ["pw_map_theme, pw_mk_how, pw_verify_snooze, pw_email_dismissed_*", "Necessary (your settings)", "Map theme, hints and reminders you dismissed", "Until you clear it"],
  ["pw_festive", "Necessary (your settings)", "Whether you turned the holiday snow and lights on or off", "Until you clear it"],
  ["pw_guest, pw_profile_draft:*, pw_fixtures", "Necessary", "A demo driver you haven’t saved yet, unsent profile drafts, developer sample data", "Until saved or cleared"],
];
export function cookies(el) {
  doc(el, "Cookies & storage", `Last updated ${UPDATED}. PITWALL itself sets no cookies. It keeps a few items in your browser’s local storage, listed below.`, `
  <h2>What PITWALL stores in your browser</h2>
  <div class="table-wrap"><table class="tbl tbl--compact"><thead><tr><th class="l">NAME</th><th class="l">TYPE</th><th class="l">WHAT IT’S FOR</th><th class="l">HOW LONG</th></tr></thead><tbody>
    ${STORAGE.map((r) => `<tr>${r.map((c, i) => `<td class="l">${i === 0 ? `<code>${esc(c)}</code>` : esc(c)}</td>`).join("")}</tr>`).join("")}
  </tbody></table></div>
  <h2>Other sites</h2>
  <ul>
    <li><b>Google</b> sets its own cookies only when you use Sign in with Google.</li>
    <li><b>YouTube</b> (through its privacy-enhanced youtube-nocookie.com player) and a team’s own media host load only when you press play on a team’s anthem or video, or when you allow team anthems on the live broadcast.</li>
  </ul>
  <p>Fonts and code libraries are served from PITWALL itself, not from third-party CDNs.</p>
  <h2>Your choices</h2>
  <p>Optional analytics are available at signup. To stop them, open <a href="/privacy#your-data">Your data</a> while signed in. Clearing browser storage logs you out.</p>`);
}

// ---------------------------------------------------------------- Credits & licenses
const CREDITS = [
  ["Grand Prix car", `Adapted from <a href="https://sketchfab.com/3d-models/f1-2022-freedownload-e3b0f2bfb00d42c98945385a5506141b" target="_blank" rel="noopener">“F1 – 2022”</a> by timo74, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>.`],
  ["Pit crew", `Microsoft Rocketbox avatar “Construction_Male_05”, © Microsoft Corporation, <a href="https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md" target="_blank" rel="noopener">MIT License</a>. Changes: hard hat and textures removed, shown in team colours.`],
  ["Sky", `<a href="https://polyhaven.com/a/kloofendal_38d_partly_cloudy_puresky" target="_blank" rel="noopener">Kloofendal 38d Partly Cloudy (Pure Sky)</a> by Greg Zaal and Jarod Guest, Poly Haven, <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener">CC0</a>.`],
  ["Exhaust sound", 'Filtered using impulse responses from <a href="https://github.com/ange-yaghi/engine-sim" target="_blank" rel="noopener">Engine Simulator</a> by Ange Yaghi, <a href="/js/sound/engine-sim-LICENSE.txt">MIT license</a>.'],
  ["Music", `<a href="https://tallbeard.itch.io/music-loop-bundle" target="_blank" rel="noopener">Free Music Loop Bundle</a> by Abstraction (Tallbeard Studios), <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener">CC0</a>.`],
  ["Rally trees, grass and soil", `Derived from <a href="https://sketchfab.com/3d-models/low-poly-tree-scene-free-89daa5e21f0d4f08a59dba0d566e88bd" target="_blank" rel="noopener">“Low Poly Tree Scene Free”</a> by Nicholas-3D, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Changes: split, decimated, textures baked into one atlas, cropped and resized.`],
  ["Font", `Titillium Web by Accademia di Belle Arti di Urbino, <a href="/assets/fonts/OFL.txt">SIL Open Font License 1.1</a>.`],
  ["3D engine", `<a href="https://threejs.org" target="_blank" rel="noopener">three.js</a>, © 2010–2023 three.js authors, <a href="/vendor/three/LICENSE">MIT License</a>, with the Draco decoder by Google (Apache License 2.0) and the meshoptimizer decoder by Arseny Kapoulkine (MIT).`],
  ["Design studio", `Web Awesome (MIT), Lit (BSD-3-Clause), Floating UI (MIT) and the Geist and IBM Plex fonts (SIL OFL 1.1); full texts in <code>static/design/studio/vendor/</code>.`],
];
export function credits(el) {
  doc(el, "Credits & licenses", `PITWALL is built on other people’s generous work. Everything else (tracks, the simulator and the site) is made for PITWALL.`, `
  <div class="table-wrap"><table class="tbl tbl--compact"><tbody>
    ${CREDITS.map(([what, text]) => `<tr><td class="l"><b>${what}</b></td><td class="l">${text}</td></tr>`).join("")}
  </tbody></table></div>
  <p class="muted">Spotted a missing or wrong credit? Contact ${contact} and we’ll fix it.</p>`);
}

// ---------------------------------------------------------------- Accessibility
export function accessibility(el) {
  doc(el, "Accessibility", `Last updated ${UPDATED}. We want everyone to be able to follow the races and write a bot.`, `
  <p>We aim to meet the <a href="https://www.w3.org/TR/WCAG21/" target="_blank" rel="noopener">Web Content Accessibility Guidelines (WCAG) 2.1</a> at level AA for the site’s pages, menus, forms, docs, standings and schedule. The live 3D broadcast is a visual simulation: its timing tower, race bar and results give the same race information as text.</p>
  <h2>What helps</h2>
  <ul>
    <li>Pages, menus and forms are built to work with a keyboard and with the browser’s zoom and text size settings.</li>
    <li>Sound is optional: mute it or turn down music, engines and effects in the sound panel. Browsers keep it silent until you interact with the page.</li>
    <li>Graphics quality can be lowered, and the HUD can be hidden or rearranged.</li>
    <li>Speeds and temperatures can be shown in metric or imperial units.</li>
  </ul>
  <h2>Known limitations</h2>
  <p>The 3D view itself can’t be read by a screen reader, and some broadcast overlays move quickly. We’re working on improving them.</p>
  <h2>Tell us</h2>
  <p>If something on PITWALL is hard to use with your setup, contact ${contact} with the page and what happened. We’ll reply and try to fix it, or get you the information another way.</p>`);
}
