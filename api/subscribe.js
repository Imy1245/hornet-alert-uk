// Hornet Alert UK — push subscription store.
//
// POST { action: "subscribe", subscription: { endpoint, keys: { p256dh, auth } } }
//   Saves one browser's push subscription in Redis so /api/notify
//   can send it a notification when a new hornet record appears.
// POST { action: "unsubscribe", endpoint }
//   Removes that subscription.
//
// Subscriptions live in the Redis hash
// "hornet-alert:push:subscriptions", keyed by endpoint URL. The
// subscription itself is never logged.
//
// Only the browser's own subscription is ever stored here; nothing
// about other devices is exposed by this endpoint.

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      ok: false,
      error: "Use POST."
    });
  }

  // Speed bump against junk filling the 50-slot cap
  // (finding #16): a browser always sends Origin (and
  // Referer) with a POST fetch. If either header is present
  // but points somewhere other than this app, refuse. This
  // is not real security — headers can be faked — but it
  // stops casual abuse from other sites. Requests with no
  // Origin/Referer at all are still accepted.
  const APP_ORIGIN = "https://hornet-alert-uk.vercel.app";

  const origin = req.headers.origin || "";
  const referer = req.headers.referer || "";

  if (
    (origin && !origin.startsWith(APP_ORIGIN)) ||
    (referer && !referer.startsWith(APP_ORIGIN))
  ) {
    return res.status(403).json({
      ok: false,
      error: "Forbidden."
    });
  }

  const redisUrl =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;

  const redisToken =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!redisUrl || !redisToken) {
    return res.status(500).json({
      ok: false,
      error: "Redis environment variables were not found."
    });
  }

  const redisCommand = async (...command) => {
    const response = await fetch(redisUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${redisToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(command)
    });

    const data = await response.json();

    if (!response.ok || data.error) {
      throw new Error(
        data.error ||
        `Redis returned HTTP ${response.status}`
      );
    }

    return data.result;
  };

  const SUBSCRIPTIONS_KEY =
    "hornet-alert:push:subscriptions";

  // A small guard against the store filling up with junk.
  const MAX_SUBSCRIPTIONS = 50;

  let body = req.body;

  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  if (!body || typeof body !== "object") {
    body = {};
  }

  try {
    if (body.action === "subscribe") {
      const subscription = body.subscription;

      if (
        !subscription ||
        typeof subscription.endpoint !== "string" ||
        !subscription.endpoint.startsWith("https://")
      ) {
        return res.status(400).json({
          ok: false,
          error:
            "A valid push subscription with an https endpoint is required."
        });
      }

      const keys = subscription.keys || {};

      if (
        typeof keys.p256dh !== "string" ||
        !keys.p256dh ||
        typeof keys.auth !== "string" ||
        !keys.auth
      ) {
        return res.status(400).json({
          ok: false,
          error:
            "Subscription is missing its encryption keys (p256dh and auth)."
        });
      }

      const existing = await redisCommand(
        "HGET",
        SUBSCRIPTIONS_KEY,
        subscription.endpoint
      );

      if (!existing) {
        const count = await redisCommand(
          "HLEN",
          SUBSCRIPTIONS_KEY
        );

        if (Number(count) >= MAX_SUBSCRIPTIONS) {
          return res.status(429).json({
            ok: false,
            error: "Too many push subscriptions stored."
          });
        }
      }

      await redisCommand(
        "HSET",
        SUBSCRIPTIONS_KEY,
        subscription.endpoint,
        JSON.stringify(subscription)
      );

      return res.status(200).json({
        ok: true,
        subscribed: true
      });
    }

    if (body.action === "unsubscribe") {
      if (
        typeof body.endpoint !== "string" ||
        !body.endpoint
      ) {
        return res.status(400).json({
          ok: false,
          error: "An endpoint is required to unsubscribe."
        });
      }

      await redisCommand(
        "HDEL",
        SUBSCRIPTIONS_KEY,
        body.endpoint
      );

      return res.status(200).json({
        ok: true,
        subscribed: false
      });
    }

    return res.status(400).json({
      ok: false,
      error: "Unknown action. Use subscribe or unsubscribe."
    });

  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error.message
    });
  }
}
