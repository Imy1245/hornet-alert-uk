// Hornet Alert UK — find records new to the map since the
// stored baseline.
//
// Called by the monitor workflow every 10 minutes. Compares the
// map against the record IDs stored in Upstash Redis / Vercel KV
// and returns the records that have appeared since the last
// check. The workflow turns them into an email (GitHub issue)
// and a push notification.
//
// SECURITY (finding #2): this endpoint advances the shared
// baseline on every call, so an unauthenticated call can swallow
// alerts — a caller that hits it directly marks records as seen
// and the real monitor then finds nothing new. It is therefore
// locked behind MONITOR_SECRET: the caller must send the secret
// as the x-monitor-secret header. If the secret is not set in
// Vercel, the endpoint fails closed (500) instead of accepting
// unauthenticated calls. The monitor workflow sends the matching
// GitHub repo secret MONITOR_SECRET.
//
// A record counts as seen if EITHER its current ID or its
// old-format ID (which included the description) is stored, so
// the fingerprint change in finding #7 does not make every
// existing record alert as new on the first run after deploy.
//
// Year handling (finding #5): each monitored year has its own
// baseline. The current year is always monitored; the previous
// year is also monitored through January, so records added late
// to last year's folder are still caught. When the current
// year's folder does not exist yet, the most recent folder is
// monitored instead of erroring.

import { createRedisClient } from "../lib/redis.js";
import {
  fetchKml,
  getActiveYears,
  parseFolderRecords
} from "../lib/map.js";

export default async function handler(req, res) {
  const checkedAt = new Date().toISOString();
  const targetYear = new Date().getUTCFullYear();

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
    const { kml } = await fetchKml(redisCommand);
    const active = getActiveYears(kml);

    if (active.monitorYears.length === 0) {
      throw new Error("No year folder found on the map");
    }

    const years = [];
    let allNewRecords = [];
    let totalChecked = 0;
    let anyBaseline = false;

    for (const year of active.monitorYears) {
      const records = parseFolderRecords(
        active.folders.get(year),
        year
      );

      const keyPrefix = `hornet-alert:map:${year}`;
      const seenKey = `${keyPrefix}:seen-records`;
      const initializedKey = `${keyPrefix}:initialized-at`;
      const lastCheckedKey = `${keyPrefix}:last-checked-at`;
      const lastNewRecordsKey = `${keyPrefix}:last-new-records`;

      const initializedAt = await redisCommand(
        "GET",
        initializedKey
      );

      const currentIds = records.map(record => record.id);

      let newRecords = [];
      let mode = "monitoring";
      let previouslySeen = 0;

      if (!initializedAt) {
        // FIRST RUN for this year: save everything already on
        // the map as the starting baseline, so existing records
        // are not announced as new.
        mode = "baseline";
        anyBaseline = true;

        if (currentIds.length > 0) {
          await redisCommand("SADD", seenKey, ...currentIds);
        }

        await redisCommand("SET", initializedKey, checkedAt);
      } else {
        const storedIds =
          (await redisCommand("SMEMBERS", seenKey)) || [];
        const seen = new Set(storedIds);
        previouslySeen = storedIds.length;

        newRecords = records.filter(
          record =>
            !seen.has(record.id) &&
            !seen.has(record.legacyId)
        );

        if (newRecords.length > 0) {
          await redisCommand(
            "SADD",
            seenKey,
            ...newRecords.map(record => record.id)
          );
        }
      }

      await redisCommand("SET", lastCheckedKey, checkedAt);

      await redisCommand(
        "SET",
        lastNewRecordsKey,
        JSON.stringify(newRecords)
      );

      years.push({
        year,
        mode,
        recordsChecked: records.length,
        previouslySeen,
        newRecordsFound: newRecords.length
      });

      totalChecked += records.length;
      allNewRecords = allNewRecords.concat(newRecords);
    }

    return res.status(200).json({
      ok: true,
      service: "Hornet Alert UK",
      checkedAt,
      mode: anyBaseline ? "baseline" : "monitoring",
      baselineCreated: anyBaseline,
      year: targetYear,
      years,
      fallbackYear: active.fallbackYear,
      recordsChecked: totalChecked,
      newRecordsFound: allNewRecords.length,
      newRecords: allNewRecords,
      notice:
        "New means newly added to the monitored map since the stored baseline. It does not automatically mean officially confirmed."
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
