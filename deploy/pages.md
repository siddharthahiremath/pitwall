# Pitwall on Cloudflare Pages

Only publish the built frontend. The API, live WebSocket, accounts, race history
and bot files stay on the race host specified in `static/config.js`. No Pages
Functions or secrets are needed. The Discord roles relay deploys separately.

## Build and publish

For Git integration, connect the Pitwall repository to **Pages** and select
`main` as the production branch. Set the root directory to `static`, build
command to `npm ci --include=dev && npm run build:pages` and output directory
to `dist`. The build generates `_headers` from the cache and security rules
shared with Vercel. Keep the root free of a `404.html` file so Pages serves
the app on links such as `/team/name` and `/race-b`.

For [Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/),
set `PROJECT` to the Pages project name and run these commands from the
repository root. Create the project once. Each
release needs a fresh build and upload. Cloudflare requires a new project to
switch from Direct Upload to Git integration.

```sh
cd static
npm ci --include=dev
npm run build:pages
npx wrangler@4 pages project create "$PROJECT" --production-branch main
npx wrangler@4 pages deploy dist --project-name "$PROJECT" --branch main
```

For a local preview, use
`npx wrangler@4 pages dev dist` after building and run `node check-pages.mjs`
in another terminal from `static/`. For production, pass the stable HTTPS
origin printed by Cloudflare to `node check-pages.mjs`. Verify that a fresh
visit to `/race-b` shows the live feed.

## Sign-in

Use the stable production hostname assigned by Cloudflare, excluding the
per-deployment prefix. Before switching public links, add that HTTPS origin
to the Google OAuth client's **Authorized JavaScript origins** and register
`https://<project>.pages.dev/discord-callback` in the Discord app's
**OAuth2 redirects**. Pages serves this file without the HTML extension.
Keep the Vercel entries until that site is retired. Test sign-in and Discord
linking on the production domain. Browser sessions, local drafts and display
settings are scoped to the original domain. Save any unsent changes there
before switching.
