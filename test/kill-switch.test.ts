import { describe, it, expect, beforeEach, vi } from "vitest";

// The MCP kill-switch now lives in Postgres (the single `mcp_settings` row),
// read/written via Drizzle through a short-lived per-instance in-memory cache
// (lib/mcp/kill-switch.ts). These tests mock the DB layer (@/lib/db) directly —
// NO network — and get a fresh module copy per test (vi.resetModules + dynamic
// import) so the module's cache starts empty each time.
//
// Unlike the rate limiter (fails open), this one fails CLOSED: if it can't read
// the flag it reports disabled so the route 404s.

type Row = { enabled: boolean };

// Builds a mock `db`:
//   - the select chain (select → from → where → limit) resolves to `rows()`,
//     and counts how many times the DB was actually queried (to prove caching);
//   - the upsert path (insert → values → onConflictDoUpdate) is spied.
function mockDb(rows: () => Promise<Row[]>) {
  const selectCalls = { count: 0 };
  const onConflictDoUpdate = vi.fn(() => Promise.resolve());
  const values = vi.fn(() => ({ onConflictDoUpdate }));

  const db = {
    select: () => {
      const chain = {
        from: () => chain,
        where: () => chain,
        limit: () => {
          selectCalls.count += 1;
          return rows();
        },
      };
      return chain;
    },
    insert: () => ({ values }),
  };

  vi.doMock("@/lib/db", () => ({ db }));
  return { selectCalls, values, onConflictDoUpdate };
}

describe("isMcpEnabled truth table", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("returns false (default OFF) when there is no row", async () => {
    mockDb(() => Promise.resolve([]));

    const { isMcpEnabled } = await import("@/lib/mcp/kill-switch");

    await expect(isMcpEnabled()).resolves.toBe(false);
  });

  it("returns true when the row has enabled = true", async () => {
    mockDb(() => Promise.resolve([{ enabled: true }]));

    const { isMcpEnabled } = await import("@/lib/mcp/kill-switch");

    await expect(isMcpEnabled()).resolves.toBe(true);
  });

  it("returns false when the row has enabled = false", async () => {
    mockDb(() => Promise.resolve([{ enabled: false }]));

    const { isMcpEnabled } = await import("@/lib/mcp/kill-switch");

    await expect(isMcpEnabled()).resolves.toBe(false);
  });

  it("returns false (fail-closed) when the DB read throws and nothing is cached", async () => {
    mockDb(() => Promise.reject(new Error("Postgres is unreachable")));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const { isMcpEnabled } = await import("@/lib/mcp/kill-switch");

    await expect(isMcpEnabled()).resolves.toBe(false);
    expect(warn).toHaveBeenCalled();
  });
});

describe("isMcpEnabled caching", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("reads the DB only once for many reads within one TTL window", async () => {
    const { selectCalls } = mockDb(() => Promise.resolve([{ enabled: true }]));

    const { isMcpEnabled } = await import("@/lib/mcp/kill-switch");

    // Five reads in quick succession (well within CACHE_TTL_MS). The first
    // populates the cache; the rest are served from it.
    const results: boolean[] = [];
    for (let i = 0; i < 5; i++) {
      results.push(await isMcpEnabled());
    }

    expect(results).toEqual([true, true, true, true, true]);
    expect(selectCalls.count).toBe(1);
  });
});

describe("setMcpEnabled", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("upserts the single row with the new enabled value", async () => {
    const { values } = mockDb(() => Promise.resolve([]));

    const { setMcpEnabled } = await import("@/lib/mcp/kill-switch");
    await setMcpEnabled(true);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, enabled: true }),
    );
  });

  it("makes the next read reflect the change immediately (no DB read needed)", async () => {
    // The DB would report OFF (no row), but toggling ON must update this
    // instance's cache at once — the follow-up read returns true without
    // hitting the DB select path again.
    const { selectCalls } = mockDb(() => Promise.resolve([]));

    const { isMcpEnabled, setMcpEnabled } =
      await import("@/lib/mcp/kill-switch");

    await setMcpEnabled(true);
    await expect(isMcpEnabled()).resolves.toBe(true);
    expect(selectCalls.count).toBe(0);
  });
});
