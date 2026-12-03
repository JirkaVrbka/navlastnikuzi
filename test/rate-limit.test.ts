import { describe, it, expect, beforeEach, vi } from "vitest";

// checkRateLimit's whole job is to fail OPEN: a limiter bug or outage must
// never turn into a blocked/broken request. Both branches below are mocked —
// no real network call to Upstash — and each test gets a fresh module copy
// (via vi.resetModules + dynamic import) because lib/rate-limit.ts builds its
// Ratelimit instance (on top of the shared Upstash client) as a lazy
// module-level singleton.
//
// getRedis() now validates the env vars itself (non-empty token + absolute
// http(s) URL) instead of trusting Redis.fromEnv(), so these tests drive it
// through real process.env values with vi.stubEnv.
const VALID_URL = "https://fake-db.upstash.io";
const VALID_TOKEN = "fake-token";

function stubUpstashEnv(url: string | undefined, token: string | undefined) {
  if (url !== undefined) vi.stubEnv("UPSTASH_REDIS_REST_URL", url);
  if (token !== undefined) vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", token);
}

// A Redis mock that is safe to `new` (getRedis builds `new Redis({url,token})`).
function mockRedisClient() {
  vi.doMock("@upstash/redis", () => ({
    Redis: class {
      constructor(opts: unknown) {
        void opts;
      }
    },
  }));
}

describe("checkRateLimit fail-open behaviour", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it("returns true when the Upstash env vars are missing (disabled)", async () => {
    // No env vars set — exactly what happens in local dev before an Upstash DB
    // is configured. getRedis() returns null, so the limiter is disabled.
    mockRedisClient();

    const { checkRateLimit } = await import("@/lib/rate-limit");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(checkRateLimit("test", "1.2.3.4")).resolves.toBe(true);
    expect(warn).toHaveBeenCalled();
  });

  it("returns true when the URL is present but invalid (misconfig)", async () => {
    // Regression guard: a present-but-empty / scheme-less URL must NOT build a
    // broken client (which would later throw "Invalid URL: '/pipeline'"). It
    // must be treated as "not configured" → limiter disabled → fail open.
    stubUpstashEnv("", VALID_TOKEN);
    mockRedisClient();

    const { checkRateLimit } = await import("@/lib/rate-limit");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(checkRateLimit("mcp", "1.1.1.1")).resolves.toBe(true);
    expect(warn).toHaveBeenCalled();
  });

  it("returns true when the Upstash Redis call throws (outage)", async () => {
    stubUpstashEnv(VALID_URL, VALID_TOKEN);
    mockRedisClient();
    vi.doMock("@upstash/ratelimit", () => ({
      Ratelimit: class {
        static slidingWindow() {
          return {};
        }
        limit() {
          return Promise.reject(new Error("Upstash is unreachable"));
        }
      },
    }));

    const { checkRateLimit } = await import("@/lib/rate-limit");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(checkRateLimit("mcp", "5.6.7.8")).resolves.toBe(true);
    expect(warn).toHaveBeenCalled();
  });

  it("returns the limiter's verdict when Upstash responds normally", async () => {
    stubUpstashEnv(VALID_URL, VALID_TOKEN);
    mockRedisClient();
    vi.doMock("@upstash/ratelimit", () => ({
      Ratelimit: class {
        static slidingWindow() {
          return {};
        }
        limit() {
          return Promise.resolve({ success: false });
        }
      },
    }));

    const { checkRateLimit } = await import("@/lib/rate-limit");

    await expect(checkRateLimit("login", "9.9.9.9")).resolves.toBe(false);
  });
});
