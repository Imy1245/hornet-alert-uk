// Hornet Alert UK — send push notifications for new records.
//
// POST { records: [ { location, type, status, eventDate,
//                     latitude, longitude, description }, ... ] }
//
// Sends one Web Push message to every stored push subscription
// (see api/subscribe.js). Subscriptions that the push service
// reports as gone (HTTP 404 / 410) are deleted from Redis so
// they are not tried again.
//
// Needs Vercel environment variables:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
//   (VAPID_SUBJECT defaults to mailto:imysshop@gmail.com)
//   plus the usual Redis variables.
//
// NOTIFY_SECRET is mandatory (finding #11): if it is not set
// in Vercel, the endpoint fails closed with a 500 instead of
// accepting unauthenticated calls. The caller must send it as
// the x-notify-secret header. The monitor workflow sends the
// matching GitHub repo secret NOTIFY_SECRET, and fails loudly
// if that secret is empty.
//
// Only the monitor workflow should call this endpoint. It is
// called with at most 25 records at a time.
//
// POST { records: [...], articles: [...], checkedAt: "..." }
//   records — new map records (see below).
//   articles — new high-priority APHA articles, included in
//     the message text when present.
//   checkedAt — the monitor's check time; used for the
//     notification tag so each batch gets its own tag
//     (finding #25) and multiple alerts stack instead of
//     replacing each other in the notification shade.

import webPush from "web-push";

const APP_URL = "https://hornet-alert-uk.vercel.app/";

const SHERBORNE = { lat: 50.9466, lon: -2.5180 };

const SUBSCRIPTIONS_KEY =
  "hornet-alert:push:subscriptions";

function haversineMiles(lat1, lon1, lat2, lon2) {
  const earthRadiusMiles = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return earthRadiusMiles * 2 * Math.asin(Math.sqrt(a));
}

function distanceText(record) {
  if (
    typeof record.latitude !== "number" ||
    typeof record.longitude !== "number"
  ) {
    return "distance unknown";
  }
  const miles = haversineMiles(
    SHERBORNE.lat,
    SHERBORNE.lon,
    record.latitude,
    record.longitude
  );
  return `${Math.round(miles)} miles from Sherborne`;
}

function typeLabel(record) {
  if (record.type === "nest") {
    return record.status === "confirmed"
      ? "confirmed nest"
      : "reported nest";
  }
  if (record.type === "sighting") {
    if (record.status === "confirmed") return "confirmed sighting";
    if (record.status === "credible") return "credible sighting";
    return "sighting";
  }
  if (record.type === "hornet-record") return "hornet record";
  return "record";
}

function shortDescription(record) {
  const location = record.location || "Location not given";
  return `${location} — ${typeLabel(record)} · ${distanceText(record)}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      ok: false,
      error: "Use POST."
    });
  }

  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject =
    process.env.VAPID_SUBJECT || "mailto:imysshop@gmail.com";

  if (!vapidPublicKey || !vapidPrivateKey) {
    return res.status(500).json({
      ok: false,
      error:
        "VAPID keys are not set. Add VAPID_PUBLIC_KEY and " +
        "VAPID_PRIVATE_KEY to the Vercel environment variables."
    });
  }

  const notifySecret = process.env.NOTIFY_SECRET;

  // Mandatory (finding #11): fail closed when the secret is
  // not set, rather than accepting unauthenticated calls.
  if (!notifySecret) {
    return res.status(500).json({
      ok: false,
      error:
        "NOTIFY_SECRET is not set. Add NOTIFY_SECRET to the " +
        "Vercel environment variables and the matching GitHub " +
        "repo secret; the endpoint refuses unauthenticated calls."
    });
  }

  if (req.headers["x-notify-secret"] !== notifySecret) {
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

  let body = req.body;

  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const records = Array.isArray(body && body.records)
    ? body.records.slice(0, 25)
    : [];

  const articles = Array.isArray(body && body.articles)
    ? body.articles.slice(0, 5)
    : [];

  if (records.length === 0 && articles.length === 0) {
    return res.status(200).json({
      ok: true,
      sent: 0,
      failed: 0,
      removed: 0,
      authFailed: 0,
      vapidInvalid: false,
      note: "No records or articles to announce."
    });
  }

  let title;
  let text;

  if (records.length === 1) {
    title = "New Asian hornet record near Sherborne";
    text = shortDescription(records[0]);
  } else if (records.length > 1) {
    title = `${records.length} new Asian hornet records near Sherborne`;
    text = records
      .slice(0, 2)
      .map(shortDescription)
      .join("; ");
    if (records.length > 2) {
      text += `, and ${records.length - 2} more.`;
    }
  } else {
    title =
      articles.length === 1
        ? "New APHA article on Asian hornets"
        : `${articles.length} new APHA articles on Asian hornets`;
    text = articles
      .map(article => article.title || "Untitled article")
      .join("; ");
  }

  if (records.length > 0 && articles.length > 0) {
    const firstArticle = articles[0].title || "Untitled article";
    text +=
      articles.length === 1
        ? ` Also new from APHA: ${firstArticle}.`
        : ` Also new from APHA: ${firstArticle}, and ${
            articles.length - 1
          } more.`;
  }

  // One tag per batch (finding #25): every push used to share
  // the tag "hornet-alert-new-record", so a second alert
  // replaced the first in the notification shade. The tag now
  // carries the monitor's check time, so separate batches stack.
  const tagTime = String(
    (body && body.checkedAt) || new Date().toISOString()
  ).replace(/[^A-Za-z0-9-_]/g, "-");

  const payload = JSON.stringify({
    title,
    body: text,
    url: APP_URL,
    tag: `hornet-alert-new-record-${tagTime}`
  });

  try {
    webPush.setVapidDetails(
      vapidSubject,
      vapidPublicKey,
      vapidPrivateKey
    );

    const stored =
      (await redisCommand("HGETALL", SUBSCRIPTIONS_KEY)) || {};

    const endpoints = Object.keys(stored);

    let sent = 0;
    let failed = 0;
    let removed = 0;

    // 401/403 from the push service means the VAPID keys are
    // wrong — usually because they were rotated (finding #26).
    // Rotating the keys invalidates every stored subscription,
    // so the subscriptions are NOT deleted here: deleting them
    // would silently drop push for the owner. Instead the
    // count is surfaced in the response, and the workflow
    // warns about it. Fix: rotate the keys, then the owner
    // toggles push off and on again in the app to re-subscribe
    // (see the README runbook).
    let authFailed = 0;

    for (const endpoint of endpoints) {
      let subscription;

      try {
        subscription = JSON.parse(stored[endpoint]);
      } catch {
        await redisCommand(
          "HDEL",
          SUBSCRIPTIONS_KEY,
          endpoint
        );
        removed++;
        continue;
      }

      try {
        await webPush.sendNotification(subscription, payload);
        sent++;
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          // The browser or push service no longer knows this
          // subscription (app removed, permission revoked).
          // Stop trying it.
          await redisCommand(
            "HDEL",
            SUBSCRIPTIONS_KEY,
            endpoint
          );
          removed++;
        } else if (
          error.statusCode === 401 ||
          error.statusCode === 403
        ) {
          authFailed++;
        } else {
          failed++;
        }
      }
    }

    return res.status(200).json({
      ok: true,
      sent,
      failed,
      removed,
      authFailed,
      vapidInvalid: authFailed > 0,
      subscriptions: endpoints.length
    });

  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error.message
    });
  }
}
