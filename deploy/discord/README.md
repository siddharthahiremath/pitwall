# Pitwall Discord roles

The role relay runs as a Cloudflare Pages Function at `functions/api/roles.js` (`https://pitwalls.live/api/roles`). Set its **Production-only** encrypted secrets in Cloudflare Pages (**Settings → Variables and Secrets → Production**): `DISCORD_BOT_TOKEN` (`pitwall-updates`) and `ROLE_KEY` (lowercase hex HMAC-SHA256 of the literal `pitwall-discord-roles-v1` using the race server's `PITWALL_EXPORT_TOKEN` as key). Rotate the derived key whenever the export token changes. Never put the export token here, and never set these secrets on Preview builds. The public Pitwall site and race host deploy separately from `main`.

The Discord application uses the identify scope and the exact redirect https://pitwalls.live/discord-callback.html. A dedicated page clears the URL fragment before exchanging the token with the race host. The host checks the application ID, user and session-bound state. Only the Discord ID persists in discord-links.json, outside the public replay export. Keep this file with account backups. Unlink and account deletion mark the ID for removal until sync succeeds. Members who leave can rejoin with their existing link.

The race server sends a signed desired role list to /api/roles after linking, on refresh, and every five minutes. Discord role IDs are allowlisted in api/roles.js. Keep pitwall-updates above its synced roles, with Manage Roles. It needs no member list or message content for this integration. Never give synced roles staff permissions. F1–F3 use divisions.json, podiums and wins use all-time constructor tables across divisions, and World Champion, F1 #2 and F1 #3 follow the current UTC month’s F1 teams tab (v3 constructors) in standings order.

Keep #start-here visible to everyone. Existing members retain their original access via the separate Paddock role, which the relay never manages. For gated channels keep View Channel allowed for Verified Driver and the original members role. To reopen access, restore the previous @everyone View Channel setting before removing any access roles. If the invite changes, update static/js/ui/pages/discord.js.

## Role priority

The live order below the two bots is World Champion, F1 #2, F1 #3, 10 Wins, F1 Driver, Race Winner, F2 Driver, Podium Finisher, F3 Driver, Engineer, Verified Driver, maintainer, contributor, Server Booster, then Paddock · Original Members. The three leading positions appear as separate member-list groups. The website shows one division badge in its corresponding slot.

Staff titles intentionally sit below racing badges. This limits moderation of members with higher roles and puts staff roles within the Discord bot's reach. The relay only grants and removes its fixed set of racing roles. Never add staff IDs to its allowlist. To restore Discord's hierarchy protection, move staff roles above the bot.
