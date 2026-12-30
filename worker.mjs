// Matching assets and the site's _redirects are served directly by Cloudflare.
// The signed relay is the only API on this origin. Race requests go to the race host.
import { onRequest } from "./functions/api/roles.js";

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/roles" || url.hostname !== "pitwalls.live") {
      return new Response(null, { status: 404 });
    }
    return onRequest({ request, env });
  },
};
