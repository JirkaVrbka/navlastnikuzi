import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import postgres from "postgres";

// The e2e MCP test authenticates with this known plaintext token; the DB stores
// only its SHA-256 hash (same as lib/mcp/tokens.ts hashToken). Inlined here to
// keep global-setup free of app-alias imports.
const E2E_MCP_TOKEN = "test-mcp-token";
const E2E_MCP_TOKEN_HASH = createHash("sha256")
  .update(E2E_MCP_TOKEN)
  .digest("hex");

// Before e2e: verify the separate test Supabase stack is up, then ensure its
// schema (migrations) and seeded admin are current. This keeps all test data on
// the test stack (ports 553xx) — the dev database is never touched.
const TEST_DATABASE_URL =
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const TEST_SUPABASE_URL = "http://127.0.0.1:55321";

export default async function globalSetup() {
  // 1. Is the test stack reachable?
  const sql = postgres(TEST_DATABASE_URL, {
    prepare: false,
    connect_timeout: 3,
  });
  try {
    await sql`select 1`;
  } catch {
    throw new Error(
      "Test Supabase stack is not reachable on 127.0.0.1:55322.\n" +
        "Start it first:  npm run supabase:test:start",
    );
  } finally {
    await sql.end({ timeout: 1 });
  }

  // 2. Ensure schema + admin on the test stack (both idempotent). The shell env
  //    overrides .env.local (dotenv does not override already-set vars).
  const env = {
    ...process.env,
    DATABASE_URL: TEST_DATABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: TEST_SUPABASE_URL,
  };
  execSync("npm run db:migrate", { env, stdio: "ignore" });
  execSync("npm run seed:admin", { env, stdio: "ignore" });

  // 3. Seed MCP test data on one connection (both steps idempotent):
  //    (a) a known, non-revoked token so the MCP e2e test can send
  //        `Authorization: Bearer test-mcp-token` (only its hash is stored); and
  //    (b) the kill-switch row. MCP is OFF by default (a missing mcp_settings
  //        row reads as disabled), so without (b) every /api/mcp request would
  //        404 before the bearer check. Upsert the single pinned row (id = 1) to
  //        enabled = true. See lib/mcp/kill-switch.ts.
  const seedSql = postgres(TEST_DATABASE_URL, {
    prepare: false,
    connect_timeout: 3,
  });
  try {
    await seedSql`
      insert into mcp_tokens (label, token_hash)
      select ${"e2e test token"}, ${E2E_MCP_TOKEN_HASH}
      where not exists (
        select 1 from mcp_tokens where token_hash = ${E2E_MCP_TOKEN_HASH}
      )
    `;
    await seedSql`
      insert into mcp_settings (id, enabled)
      values (1, true)
      on conflict (id) do update set enabled = true, updated_at = now()
    `;
  } finally {
    await seedSql.end({ timeout: 1 });
  }
}
