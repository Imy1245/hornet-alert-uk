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
// Optional: if NOTIFY_SECRET is set, the caller must send it as
// the x-notify-secret header. The monitor workflow sends it when
// the GitHub secret exists; when it is not set, the endpoint
// accepts calls without it.
//
// Only the monitor workflow should call this endpoint. It is
// called with at most 25 records at a time.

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

  if (
    notifySecret &&
    req.headers["x-notify-secret"] !== notifySecret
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

  if (records.length === 0) {
    return res.status(200).json({
      ok: true,
      sent: 0,
      failed: 0,
      removed: 0,
      note: "No records to announce."
    });
  }

  let title;
  let text;

  if (records.length === 1) {
    title = "New Asian hornet record near Sherborne";
    text = shortDescription(records[0]);
  } else {
    title = `${records.length} new Asian hornet records near Sherborne`;
    text = records
      .slice(0, 2)
      .map(shortDescription)
      .join("; ");
    if (records.length > 2) {
      text += `, and ${records.length - 2} more.`;
    }
  }

  const payload = JSON.stringify({
    title,
    body: text,
    url: APP_URL,
    tag: "hornet-alert-new-record"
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
      subscriptions: endpoints.length
    });

  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error.message
    });
  }
}
