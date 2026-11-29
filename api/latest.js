// Hornet Alert UK — most recent monitor result.
//
// Read-only: this endpoint never writes to Redis. It reads the
// same keys that check-new-records.js maintains, so the app can
// show the most recent check and the newest records it found.
//
// Year handling (finding #5): reads the current year's keys,
// falling back to the previous year's keys when the current
// year has no check recorded yet (early January, before the
// new folder exists or its first baseline run).

import { createRedisClient } from "../lib/redis.js";

export default async function handler(req, res) {
  const checkedAt = new Date().toISOString();
  const targetYear = new Date().getUTCFullYear();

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
    let dataYear = targetYear;
    let lastCheckedAt = null;
    let initializedAt = null;
    let storedNewRecords = null;

    // Most recent year that has a recorded check wins.
    for (const year of [targetYear, targetYear - 1]) {
      const keyPrefix = `hornet-alert:map:${year}`;
      const checked = await redisCommand(
        "GET",
        `${keyPrefix}:last-checked-at`
      );

      if (checked) {
        dataYear = year;
        lastCheckedAt = checked;
        initializedAt = await redisCommand(
          "GET",
          `${keyPrefix}:initialized-at`
        );
        storedNewRecords = await redisCommand(
          "GET",
          `${keyPrefix}:last-new-records`
        );
        break;
      }
    }

    let newRecords = [];

    if (storedNewRecords) {
      try {
        const parsed = JSON.parse(storedNewRecords);

        if (Array.isArray(parsed)) {
          newRecords = parsed;
        }
      } catch {
        newRecords = [];
      }
    }

    return res.status(200).json({
      ok: true,
      service: "Hornet Alert UK",
      checkedAt,
      year: dataYear,
      lastCheckedAt: lastCheckedAt || null,
      initializedAt: initializedAt || null,
      newRecords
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
