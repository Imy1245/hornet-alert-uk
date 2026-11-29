export default async function handler(req, res) {
  const checkedAt = new Date().toISOString();
  const targetYear = new Date().getUTCFullYear();

  const redisUrl =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;

  const redisToken =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!redisUrl || !redisToken) {
    return res.status(500).json({
      ok: false,
      service: "Hornet Alert UK",
      checkedAt,
      error:
        "Redis environment variables were not found."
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

  try {
    /*
     * Read-only: this endpoint never writes to Redis.
     *
     * It reads the same keys that check-new-records.js
     * maintains, so the app can show the most recent
     * check and the newest records it found.
     */
    const keyPrefix =
      `hornet-alert:map:${targetYear}`;

    const lastCheckedAt = await redisCommand(
      "GET",
      `${keyPrefix}:last-checked-at`
    );

    const initializedAt = await redisCommand(
      "GET",
      `${keyPrefix}:initialized-at`
    );

    const storedNewRecords = await redisCommand(
      "GET",
      `${keyPrefix}:last-new-records`
    );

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
      year: targetYear,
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
