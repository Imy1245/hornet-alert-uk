// Hornet Alert UK — find new high-priority APHA articles.
//
// Called by the monitor workflow alongside the map check
// (finding #28). Compares the APHA bee-health feed against the
// article IDs stored in Redis and returns high-priority
// articles (a nest found/destroyed, or a confirmed sighting)
// that have appeared since the last check. The workflow adds
// them to the alert issue and the push notification, so an
// official announcement does not wait for someone to open the
// Updates tab.
//
// Same security as /api/check-new-records (finding #2): locked
// behind MONITOR_SECRET. Fails closed (500) when the secret is
// not set in Vercel, and 403 without the x-monitor-secret
// header. The workflow sends the matching GitHub repo secret.

import { createRedisClient } from "../lib/redis.js";
import { fetchArticles } from "../lib/articles.js";

const SEEN_KEY = "hornet-alert:articles:seen-ids";
const INITIALIZED_KEY = "hornet-alert:articles:initialized-at";
const LAST_CHECKED_KEY = "hornet-alert:articles:last-checked-at";
const LAST_NEW_KEY = "hornet-alert:articles:last-new";

export default async function handler(req, res) {
  const checkedAt = new Date().toISOString();

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      error: "Use GET."
    });
  }

  const monitorSecret = process.env.MONITOR_SECRET;

  if (!monitorSecret) {
    return res.status(500).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      error:
        "MONITOR_SECRET is not set. Add MONITOR_SECRET to the " +
        "Vercel environment variables and the matching GitHub " +
        "repo secret; the endpoint refuses unauthenticated calls."
    });
  }

  if (req.headers["x-monitor-secret"] !== monitorSecret) {
    return res.status(403).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      error: "Forbidden."
    });
  }

  const redisCommand = createRedisClient();

  if (!redisCommand) {
    return res.status(500).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      error: "Redis environment variables were not found."
    });
  }

  try {
    const result = await fetchArticles();
    const articles = result.articles;
    const highPriority = result.highPriority;

    const initializedAt = await redisCommand(
      "GET",
      INITIALIZED_KEY
    );

    // FIRST RUN: save everything already in the feed as the
    // starting baseline, so existing articles are not
    // announced as new.
    if (!initializedAt) {
      const ids = articles.map(article => article.id);

      if (ids.length > 0) {
        await redisCommand("SADD", SEEN_KEY, ...ids);
      }

      await redisCommand("SET", INITIALIZED_KEY, checkedAt);
      await redisCommand("SET", LAST_CHECKED_KEY, checkedAt);
      await redisCommand("SET", LAST_NEW_KEY, JSON.stringify([]));

      return res.status(200).json({
        ok: true,
        service: "Hornet Alert UK",
        checkedAt,
        mode: "baseline",
        baselineCreated: true,
        articlesChecked: result.articlesChecked,
        highPriorityTotal: highPriority.length,
        newArticlesFound: 0,
        newArticles: [],
        notice:
          "Initial article baseline created. Existing feed articles were saved without generating alerts."
      });
    }

    const storedIds =
      (await redisCommand("SMEMBERS", SEEN_KEY)) || [];
    const seen = new Set(storedIds);

    const newArticles = highPriority.filter(
      article => !seen.has(article.id)
    );

    // Mark every article in the feed as seen, so an article
    // that later becomes high-priority is not announced as new
    // when it was already visible in the feed.
    const unseenIds = articles
      .filter(article => !seen.has(article.id))
      .map(article => article.id);

    if (unseenIds.length > 0) {
      await redisCommand("SADD", SEEN_KEY, ...unseenIds);
    }

    await redisCommand("SET", LAST_CHECKED_KEY, checkedAt);
    await redisCommand(
      "SET",
      LAST_NEW_KEY,
      JSON.stringify(newArticles)
    );

    return res.status(200).json({
      ok: true,
      service: "Hornet Alert UK",
      checkedAt,
      mode: "monitoring",
      baselineCreated: false,
      articlesChecked: result.articlesChecked,
      highPriorityTotal: highPriority.length,
      newArticlesFound: newArticles.length,
      newArticles,
      notice:
        "New means a high-priority APHA article (nest found or confirmed sighting) that appeared since the stored baseline."
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      error: error.message
    });
  }
}
