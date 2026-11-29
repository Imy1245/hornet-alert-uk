// Hornet Alert UK — shared Redis client.
//
// Vercel's Upstash integration provides KV_REST_API_URL /
// KV_REST_API_TOKEN; Upstash's standard names are supported too.
// Returns null when no Redis variables are set, so callers that
// can work without Redis (check-map's KML cache) can fall back
// to a direct fetch instead of failing.

export function createRedisClient() {
  const redisUrl =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;

  const redisToken =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!redisUrl || !redisToken) return null;

  return async (...command) => {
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
}

// True when the Redis variables are present.
export function redisConfigured() {
  return Boolean(
    (process.env.KV_REST_API_URL ||
      process.env.UPSTASH_REDIS_REST_URL) &&
    (process.env.KV_REST_API_TOKEN ||
      process.env.UPSTASH_REDIS_REST_TOKEN)
  );
}
