// Admin kill-switch for the MCP endpoint (/api/mcp). Lets an admin turn MCP
// off instantly (e.g. to stop abuse or during maintenance) with NO redeploy.
//
// Where the flag lives: a single row in the Postgres table `mcp_settings`
// (see lib/db/schema.ts). Postgres is always available, so — unlike the old
// Redis-backed version — the toggle works even when no Upstash store is
// configured. Enforcement happens inside the Node MCP route
// (app/api/mcp/route.ts), which returns a bare 404 when MCP is off.
//
// Why a cache: the route reads this flag on EVERY request, but the value
// changes very rarely. So instead of a DB round-trip per request we keep a
// tiny per-instance in-memory cache and only re-read the DB once its short TTL
// (CACHE_TTL_MS) has passed. The trade-off: after an admin toggles on ONE
// serverless instance, OTHER instances keep their cached value until their own
// TTL expires — so a change propagates everywhere within ~CACHE_TTL_MS. That
// delay is accepted (see the assignment). The instance that handled the toggle
// updates its own cache immediately (see setMcpEnabled), so its next read is
// correct right away.
//
// Truth table for isMcpEnabled():
//
//   mcp_settings state                       | isMcpEnabled() | why
//   ---------------------------------------- | -------------- | ---------------------------
//   no row (never toggled, fresh deploy)     | false          | default OFF (secure default)
//   row with enabled = true                  | true           | admin turned it on
//   row with enabled = false                 | false          | admin turned it off
//   DB read throws, no fresh cache           | false          | FAIL CLOSED (see below)
//
// Fail-mode is the OPPOSITE of the rate limiter's (which fails open): if we
// can't read the DB and have no fresh cached value, we can't confirm MCP is
// meant to be on, so we treat it as off (404) rather than risk leaving the
// endpoint open during a DB outage. This function must NEVER throw into the
// request path — every failure is caught here and turned into `false`.

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { mcpSettings, MCP_SETTINGS_ID } from "@/lib/db/schema";

// How long a cached value is trusted before we re-read the DB. One tunable
// constant; bump it to hit the DB less often (at the cost of slower cross-
// instance propagation), lower it for faster propagation.
export const CACHE_TTL_MS = 10_000;

// Per-instance (module-level) cache of the last value we read, with the
// timestamp we read it. `null` means "nothing cached yet". This lives for the
// lifetime of the server instance — it is NOT shared across instances.
type CacheEntry = { value: boolean; fetchedAt: number };
let cache: CacheEntry | null = null;

// Reads whether MCP is currently enabled. Serves the cached value while it is
// still fresh (within CACHE_TTL_MS); otherwise reads the single mcp_settings
// row from Postgres and refreshes the cache. Never throws — see the header.
export async function isMcpEnabled(): Promise<boolean> {
  const now = Date.now();

  // Fast path: a fresh cached value, no DB round-trip.
  if (cache && now - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.value;
  }

  // Slow path: cache missing or expired — read the one row from Postgres.
  try {
    const rows = await db
      .select({ enabled: mcpSettings.enabled })
      .from(mcpSettings)
      .where(eq(mcpSettings.id, MCP_SETTINGS_ID))
      .limit(1);

    // No row at all ⇒ never toggled ⇒ OFF (secure default).
    const value = rows[0]?.enabled ?? false;
    cache = { value, fetchedAt: now };
    return value;
  } catch (error) {
    // DB unreachable AND no fresh cache (we only reach here when the cache was
    // missing or expired) ⇒ fail CLOSED: report disabled so the route 404s.
    console.warn(
      "[kill-switch] Postgres read failed for mcp_settings, failing CLOSED (MCP disabled):",
      error,
    );
    return false;
  }
}

// Turns MCP on or off. Only called from the admin-gated server action on
// /mcp-tokeny (app/mcp-tokeny/actions.ts) — never from the request path.
//
// Upserts the single mcp_settings row (insert, or update if it already exists)
// AND immediately refreshes THIS instance's cache, so the next isMcpEnabled()
// on this instance reflects the change right away without waiting for the TTL.
export async function setMcpEnabled(enabled: boolean): Promise<void> {
  const now = new Date();

  await db
    .insert(mcpSettings)
    // updatedAt is omitted on insert — the column defaults to now(). On the
    // update branch defaults don't apply, so we set it explicitly there.
    .values({ id: MCP_SETTINGS_ID, enabled })
    .onConflictDoUpdate({
      target: mcpSettings.id,
      set: { enabled, updatedAt: now },
    });

  // Reflect the new value locally at once (don't wait for the TTL to expire).
  cache = { value: enabled, fetchedAt: Date.now() };
}
