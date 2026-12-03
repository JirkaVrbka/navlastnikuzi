CREATE TABLE "mcp_settings" (
	"id" integer PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	-- Singleton: the whole table is one logical row. The id is pinned to 1 so a
	-- second row can never be inserted; every write upserts this one row.
	CONSTRAINT "mcp_settings_singleton" CHECK ("mcp_settings"."id" = 1)
);
--> statement-breakpoint
-- No seed row: MCP is OFF by default (a missing row reads as disabled). An admin
-- enables it from /mcp-tokeny, which upserts the row.
-- RLS baseline: this flag is only ever read/written server-side via Drizzle over
-- the direct DB connection (owner role, bypasses RLS) — the kill-switch reader
-- and the requireAdmin()-gated toggle action. Enable RLS with NO policy so no
-- client-side (PostgREST / Realtime) access is ever allowed, like mcp_tokens.
ALTER TABLE "mcp_settings" ENABLE ROW LEVEL SECURITY;
