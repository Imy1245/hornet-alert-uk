// Hornet Alert UK — dead-man's switch for the monitor.
//
// Read-only, no secrets needed. Reports whether the monitor
// has checked the map recently, based on the last check time
// /api/check-new-records stores in Redis (finding #8).
//
//   200 — the monitor checked within the last 2 hours.
//   500 — the last check is more than 2 hours old, or no check
//         has ever been recorded.
//
// A cron-job.org job hits this endpoint once an hour; when it
// returns 500, cron-job.org emails the owner. Without this, a
// stopped monitor looks exactly like "no hornets": failed runs
// only show in the GitHub Actions tab, which nobody watches.

import { createRedisClient } from "../lib/redis.js";

const STALE_AFTER_MINUTES = 120;

export default async function handler(req, res) {
  const checkedAt = new Date().toISOString();
  const targetYear = new Date().getUTCFullYear();

  const redisCommand = createRedisClient();

  if (!redisCommand) {
    return res.status(500).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      stale: true,
      error: "Redis environment variables were not found."
    });
  }

  try {
    let lastCheckedAt = null;
    let dataYear = null;

    for (const year of [targetYear, targetYear - 1]) {
      const checked = await redisCommand(
        "GET",
        `hornet-alert:map:${year}:last-checked-at`
      );

      if (checked) {
        lastCheckedAt = checked;
        dataYear = year;
        break;
      }
    }

    if (!lastCheckedAt) {
      return res.status(500).json({
        ok: false,
        service: "Hornet Alert UK",
        checkedAt,
        stale: true,
        error:
          "No monitor check has ever been recorded. The " +
          "monitor may never have run, or its baseline may " +
          "not have been created."
      });
    }

    const lastChecked = new Date(lastCheckedAt).getTime();
    const ageMinutes = Math.max(
      0,
      Math.round((Date.now() - lastChecked) / 60000)
    );

    if (ageMinutes > STALE_AFTER_MINUTES) {
      return res.status(500).json({
        ok: false,
        service: "Hornet Alert UK",
        checkedAt,
        stale: true,
        year: dataYear,
        lastCheckedAt,
        ageMinutes,
        error:
          `The monitor has not checked the map for ` +
          `${ageMinutes} minutes (limit ${STALE_AFTER_MINUTES}). ` +
          `Check the GitHub Actions runs and the cron-job.org jobs.`
      });
    }

    return res.status(200).json({
      ok: true,
      service: "Hornet Alert UK",
      checkedAt,
      stale: false,
      year: dataYear,
      lastCheckedAt,
      ageMinutes
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      stale: true,
      error: error.message
    });
  }
}
