// Hornet Alert UK — shared map reading.
//
// The KML parsing, classification, date extraction and record
// fingerprinting used by /api/check-map and
// /api/check-new-records live here so the two endpoints can never
// drift apart: a record must get the same ID and the same date
// whichever endpoint reads it.

export const SHERBORNE = { lat: 50.9466, lon: -2.5180 };

export const MAP_ID = "1BGAdYHaIszxPKWrjX8dASHpU8mN-_2HV";

export const KML_URL =
  `https://www.google.com/maps/d/kml?mid=${MAP_ID}&forcekml=true`;

// KML cache (finding #21): the map KML is about 231 KB and every
// page load re-fetched it from Google. It is now cached in Redis
// for 5 minutes. The cache is best-effort — any cache error falls
// back to a live fetch and never fails a request.
export const KML_CACHE_KEY = "hornet-alert:kml:cache";
export const KML_CACHE_SECONDS = 300;

export function decode(text = "") {
  return text
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyRecord(description) {
  const text = description.toLowerCase();

  if (
    text.includes("confirmed primary nest") ||
    text.includes("confirmed secondary nest") ||
    text.includes("confirmed nest")
  ) {
    return { type: "nest", status: "confirmed" };
  }

  if (
    text.includes("embryo nest") ||
    text.includes("primary nest") ||
    text.includes("secondary nest") ||
    /^nest\b/i.test(description.trim())
  ) {
    return { type: "nest", status: "reported" };
  }

  if (text.includes("confirmed sighting")) {
    return { type: "sighting", status: "confirmed" };
  }

  if (text.includes("credible sighting")) {
    return { type: "sighting", status: "credible" };
  }

  if (text.includes("sighting") || text.includes("sightings")) {
    return { type: "sighting", status: "reported" };
  }

  if (text.includes("hornet") || text.includes("hornets")) {
    return { type: "hornet-record", status: "unclassified" };
  }

  return { type: "other", status: "unclassified" };
}

const MONTHS = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12
};

const MONTH_NAMES =
  "January|February|March|April|May|June|July|August|September|October|November|December";

function isoDate(year, month, day) {
  if (
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  return (
    `${year}-${String(month).padStart(2, "0")}-` +
    `${String(day).padStart(2, "0")}`
  );
}

// Extract an event date from a record's wording.
//
// folderYear is the year of the map folder the record came from.
// Written dates with no year ("15 September") use the folder
// year, not the current year — a December record added in
// January belongs to December of its folder year, not the
// following year (finding #12).
export function extractDate(description, folderYear) {
  // ISO date: 2026-09-15 (finding #12 — previously missed).
  const iso = description.match(
    /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/
  );

  if (iso) {
    const parsed = isoDate(
      Number(iso[1]),
      Number(iso[2]),
      Number(iso[3])
    );

    if (parsed) return parsed;
  }

  // Numeric date, UK order: 15/09/2026.
  const numeric = description.match(
    /\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/
  );

  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    let year = Number(numeric[3]);

    if (year < 100) year += 2000;

    const parsed = isoDate(year, month, day);

    if (parsed) return parsed;
  }

  // Written date with a year: 15 September 2026.
  const writtenWithYear = description.match(
    new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAMES})\\s+(\\d{4})\\b`,
      "i"
    )
  );

  if (writtenWithYear) {
    const parsed = isoDate(
      Number(writtenWithYear[3]),
      MONTHS[writtenWithYear[2].toLowerCase()],
      Number(writtenWithYear[1])
    );

    if (parsed) return parsed;
  }

  // Written date with no year: 15 September. Uses the folder
  // year (finding #12).
  const written = description.match(
    new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAMES})\\b`,
      "i"
    )
  );

  if (written) {
    const parsed = isoDate(
      folderYear,
      MONTHS[written[2].toLowerCase()],
      Number(written[1])
    );

    if (parsed) return parsed;
  }

  // Month and year only: September 2026. No day is given, so
  // the 1st of the month is used for sorting and display.
  const monthYear = description.match(
    new RegExp(`\\b(${MONTH_NAMES})\\s+(\\d{4})\\b`, "i")
  );

  if (monthYear) {
    const parsed = isoDate(
      Number(monthYear[2]),
      MONTHS[monthYear[1].toLowerCase()],
      1
    );

    if (parsed) return parsed;
  }

  return null;
}

// Stable record fingerprint (finding #7).
//
// Keyed on stable fields only — year, location and coordinates.
// The description is deliberately NOT part of it: if the map
// maintainer edits a description (fixes a typo, adds
// "confirmed"), the same nest or sighting must not alert again
// as a new record. A status change is an update to an existing
// record, not a new alert.
export function fingerprint(year, location, latitude, longitude) {
  return [
    String(year),
    location.toLowerCase(),
    latitude.toFixed(5),
    longitude.toFixed(5)
  ].join("|");
}

// The fingerprint format used before this change, which included
// the description. Kept only so the monitor and the app can
// recognise records that were already in the stored baselines
// (Redis) and seen lists (localStorage) under the old format:
// a record counts as seen if EITHER its new ID or its old ID is
// stored. Without this, changing the fingerprint would make
// every existing record alert as new on the first run.
export function legacyFingerprint(
  year,
  location,
  description,
  latitude,
  longitude
) {
  return [
    String(year),
    location.toLowerCase(),
    description.toLowerCase(),
    latitude.toFixed(5),
    longitude.toFixed(5)
  ].join("|");
}

export function haversineMiles(lat1, lon1, lat2, lon2) {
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

export function distanceFromSherborne(record) {
  if (
    typeof record.latitude !== "number" ||
    typeof record.longitude !== "number"
  ) {
    return null;
  }

  return haversineMiles(
    SHERBORNE.lat,
    SHERBORNE.lon,
    record.latitude,
    record.longitude
  );
}

// All folders whose name is a four-digit year, newest first.
export function parseYearFolders(kml) {
  const folders =
    kml.match(/<Folder[\s\S]*?<\/Folder>/gi) || [];

  const byYear = new Map();

  for (const folder of folders) {
    const name =
      folder.match(/<name>([\s\S]*?)<\/name>/i)?.[1] || "";
    const clean = decode(name);

    if (/^\d{4}$/.test(clean)) {
      byYear.set(Number(clean), folder);
    }
  }

  return [...byYear.entries()].sort((a, b) => b[0] - a[0]);
}

// Which map years to show, and which to monitor (finding #5).
//
// - Display: the current year's folder plus the previous year's
//   folder when both exist, so last year's nests stay visible
//   into the new year instead of vanishing on 1 January.
// - Monitor: the current year, plus the previous year through
//   January, so records added late to last year's folder are
//   still caught for a few weeks into the new year.
// - Fallback: when the current year's folder does not exist yet
//   (early January, before the map owner creates it), keep
//   showing and monitoring the most recent folder instead of
//   erroring with "<year> map layer not found".
export function getActiveYears(kml, now = new Date()) {
  const sorted = parseYearFolders(kml);
  const currentYear = now.getUTCFullYear();

  if (sorted.length === 0) {
    return {
      currentYear,
      displayYears: [],
      monitorYears: [],
      fallbackYear: null,
      folders: new Map()
    };
  }

  const folders = new Map(sorted);
  const years = sorted.map(([year]) => year);

  if (folders.has(currentYear)) {
    const displayYears = [currentYear];

    if (folders.has(currentYear - 1)) {
      displayYears.push(currentYear - 1);
    }

    const monitorYears = [currentYear];

    // Through January, keep last year's baseline alive for
    // late additions to that folder.
    if (
      now.getUTCMonth() === 0 &&
      folders.has(currentYear - 1)
    ) {
      monitorYears.push(currentYear - 1);
    }

    return {
      currentYear,
      displayYears,
      monitorYears,
      fallbackYear: null,
      folders
    };
  }

  // No folder for the current year yet: fall back to the most
  // recent folder that exists.
  const fallbackYear = years[0];

  return {
    currentYear,
    displayYears: [fallbackYear],
    monitorYears: [fallbackYear],
    fallbackYear,
    folders
  };
}

export function parseFolderRecords(folderXml, year) {
  const placemarks =
    folderXml.match(/<Placemark[\s\S]*?<\/Placemark>/gi) || [];

  return placemarks
    .map(placemark => {
      const name =
        placemark.match(/<name>([\s\S]*?)<\/name>/i)?.[1] || "";

      const description =
        placemark.match(
          /<description>([\s\S]*?)<\/description>/i
        )?.[1] || "";

      const coordinates =
        placemark.match(
          /<coordinates>\s*([-\d.]+),([-\d.]+)(?:,[-\d.]+)?\s*<\/coordinates>/i
        );

      if (!coordinates) return null;

      const cleanLocation = decode(name);
      const cleanDescription = decode(description);
      const latitude = Number(coordinates[2]);
      const longitude = Number(coordinates[1]);
      const classification = classifyRecord(cleanDescription);

      return {
        id: fingerprint(
          year,
          cleanLocation,
          latitude,
          longitude
        ),
        // Old-format ID, for recognising records already in a
        // stored baseline or seen list (see legacyFingerprint).
        legacyId: legacyFingerprint(
          year,
          cleanLocation,
          cleanDescription,
          latitude,
          longitude
        ),
        year,
        eventDate: extractDate(cleanDescription, year),
        location: cleanLocation,
        description: cleanDescription,
        type: classification.type,
        status: classification.status,
        latitude,
        longitude
      };
    })
    .filter(Boolean);
}

// Fetch the map KML, using the 5-minute Redis cache when a Redis
// client is available. redisCommand may be null (no Redis
// configured) — then it always fetches live. Cache failures never
// fail the request: they fall back to a live fetch.
export async function fetchKml(redisCommand) {
  if (redisCommand) {
    try {
      const cached = await redisCommand("GET", KML_CACHE_KEY);

      if (typeof cached === "string" && cached.length > 0) {
        return { kml: cached, fromCache: true };
      }
    } catch {
      // Cache read failed; fetch live below.
    }
  }

  const response = await fetch(KML_URL, {
    headers: { "User-Agent": "Hornet Alert UK/1.0" }
  });

  if (!response.ok) {
    throw new Error(`Map returned HTTP ${response.status}`);
  }

  const kml = await response.text();

  if (redisCommand) {
    try {
      await redisCommand(
        "SET",
        KML_CACHE_KEY,
        kml,
        "EX",
        String(KML_CACHE_SECONDS)
      );
    } catch {
      // Cache write failed; the live KML is still returned.
    }
  }

  return { kml, fromCache: false };
}
