/**
 * Host half of the Linux status HUD.
 *
 * It owns exactly one route — `GET /plugins/linux-hud/stats` — and answers it
 * with the snapshot produced by `stats.js`. The route sits behind the same
 * browser-session fence as every other API route, so only an authenticated
 * page can read host facts. The visible panel lives in `client.js`.
 *
 * @module dsh-linux-hud
 */
import { collect } from "./stats.js";

/** Cordis function-plugin name. */
const name = "linux-hud";
/** The route carrier and the trust fence guarding it. */
const inject = ["webServer", "connection"];

const STATS_PATH = "/plugins/linux-hud/stats";

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(payload));
}

/**
 * Register the stats route.
 * @param ctx - Host context carrying the webserver and connection services.
 */
function apply(ctx) {
  const connection = Reflect.get(ctx, "connection");
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "exact",
        path: STATS_PATH,
        handler: async (req, res) => {
          const rejection = connection?.requestRejection?.(req);
          if (rejection !== undefined) {
            res.statusCode = rejection;
            res.end();
            return;
          }
          if (req.method !== "GET" && req.method !== "HEAD") {
            res.statusCode = 405;
            res.setHeader("allow", "GET");
            res.end();
            return;
          }
          try {
            sendJson(res, 200, await collect());
          } catch (error) {
            sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
          }
        }
      }),
    `linux-hud: GET ${STATS_PATH}`
  );
}

export { apply, inject, name };
