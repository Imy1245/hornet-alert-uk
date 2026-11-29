// Hornet Alert UK — read the current map records.
//
// Read-only: fetches the Asian Hornet Map UK KML and returns the
// records, with a summary. The KML is cached in Redis for 5
// minutes when Redis is configured (finding #21).
//
// Year handling (finding #5): shows the current year's folder
// plus the previous year's folder when both exist, so last
// year's nests stay visible into the new year. When the current
// year's folder does not exist yet, falls back to the most
// recent folder instead of erroring.

import { createRedisClient } from "../lib/redis.js";
import {
  MAP_ID,
  fetchKml,
  getActiveYears,
  parseFolderRecords
} from "../lib/map.js";

export default async function handler(req, res) {
  const checkedAt = new Date().toISOString();
  const currentYear = new Date().getUTCFullYear();

  try {
    const redisCommand = createRedisClient();
    const { kml, fromCache } = await fetchKml(redisCommand);
    const active = getActiveYears(kml);

    if (active.displayYears.length === 0) {
      throw new Error("No year folder found on the map");
    }

    let records = [];

    for (const year of active.displayYears) {
      records = records.concat(
        parseFolderRecords(active.folders.get(year), year)
      );
    }

    // Newest first; records with no date go last.
    records.sort((a, b) => {
      if (!a.eventDate && !b.eventDate) return 0;
      if (!a.eventDate) return 1;
      if (!b.eventDate) return -1;
      if (a.eventDate < b.eventDate) return 1;
      if (a.eventDate > b.eventDate) return -1;
      return 0;
    });

    const currentYearRecords = records.filter(
      record => record.year === currentYear
    );

    const summary = {
      total: records.length,

      sightings: records.filter(
        record => record.type === "sighting"
      ).length,

      nests: records.filter(
        record => record.type === "nest"
      ).length,

      hornetRecords: records.filter(
        record => record.type === "hornet-record"
      ).length,

      unclassified: records.filter(
        record => record.status === "unclassified"
      ).length,

      datesExtracted: records.filter(
        record => record.eventDate
      ).length,

      datesMissing: records.filter(
        record => !record.eventDate
      ).length
    };

    return res.status(200).json({
      ok: true,
      service: "Hornet Alert UK",
      checkedAt,
      year: currentYear,
      years: active.displayYears,
      fallbackYear: active.fallbackYear,
      fromCache,

      source: {
        name: "Asian Hornet Map UK",
        mapId: MAP_ID,
        reachable: true
      },

      notice:
        "Classification and event dates are derived from the map wording. Original wording is preserved.",

      summary,
      records,
      // Current-year records only. (Was `records2026`; renamed
      // so the key stays correct after the year rolls over.)
      recordsCurrentYear: currentYearRecords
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
