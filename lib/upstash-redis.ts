// Shared Upstash Redis client (edge-compatible: talks plain HTTPS/fetch, not
// a TCP socket), used by two independent features that both need a cheap
// edge-readable store:
//   - lib/rate-limit.ts wraps this in a Ratelimit instance.
//   - lib/mcp/kill-switch.ts reads/writes the MCP on/off flag directly.
// Both reuse this ONE client/env read instead of each calling
// Redis.fromEnv() (and re-reading UPSTASH_REDIS_REST_URL/TOKEN) separately.

import { Redis } from "@upstash/redis";

// Built once per server instance (module-level singleton), not per request.
// `undefined` means "not built yet"; `null` means "tried and the required
// env vars are missing, stay disabled for the rest of this instance's
// lifetime" (expected in local dev before an Upstash DB is configured).
let redis: Redis | null | undefined;

export function getRedis(): Redis | null {
  if (redis !== undefined) return redis;

  // Read + validate the env vars ourselves instead of Redis.fromEnv(): fromEnv()
  // only throws when a var is entirely ABSENT, so a present-but-empty or
  // scheme-less URL (a common misconfig) slips through and builds a client that
  // later throws "Invalid URL: '/pipeline'" at request time. We require a
  // non-empty token and an absolute http(s) URL; anything else → null (feature
  // stays disabled: MCP always on, rate limiting fails open). Works fine with
  // no Redis configured at all.
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (!url || !token || !/^https?:\/\//.test(url)) {
    redis = null;
    return redis;
  }

  try {
    redis = new Redis({ url, token });
  } catch {
    redis = null;
  }

  return redis;
}
