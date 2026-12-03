# NaVlastníKůži

A web app that helps the **organizers** of a _Traitors_-style LARP (live-action role-play) game run
their event. It replaces the usual mix of spreadsheets, paper notes, and group chats with one shared
screen that everyone on the organizing team can see and update during the night.

The app is in **Czech** and is used **only by organizers** — players don't have accounts or access to it.

## What it does

- **Itinerary** — the plan for the event, broken into days and timed events (start/end time, place,
  who's running it, a checklist, and notes). When something runs late, an organizer applies a **delay**
  and every later event that day shifts automatically, so the schedule always shows realistic times.

- **Players overview** — a roster of everyone playing: photo, name, nickname, notes, and current status.
  When a player is out of the game, the app records why (murdered by the traitors or voted out) and keeps
  track of the order in which people dropped out.

- **Voting tracker** — run the group's votes in real time. Add or remove a vote for each player with a
  tap, sort the list, and when the round ends pick who's eliminated. Finished votes are archived so the
  team always has the full history of the night.

## Who it's for

A small, trusted group of event organizers who are all running the same game at the same time. One admin
can add the other organizers; there is no public sign-up and nothing is player-facing.

## Status

Prototype / MVP — an in-progress tool built for real game nights.

## Running locally

**Prerequisites:** Node 22 (LTS), Docker (for the Supabase CLI stack), and the
[Supabase CLI](https://supabase.com/docs/guides/cli).

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Start the local Supabase stack** (Postgres, Auth, etc. in Docker)

   ```bash
   npm run supabase:start
   ```

   This prints the local API URL and the keys you need in the next step.

3. **Create your env file** and fill in the values from the `supabase:start` output

   ```bash
   cp .env.example .env.local
   ```

   Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the
   `sb_publishable_…` key), and `SUPABASE_SERVICE_ROLE_KEY` (the `sb_secret_…`
   key) from that output. The default local `DATABASE_URL` already works. Also
   set `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` for the next step.

4. **Apply the database migrations**

   ```bash
   npm run db:migrate
   ```

5. **Seed the first admin** (reads `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`)

   ```bash
   npm run seed:admin
   ```

6. **Run the dev server**

   ```bash
   npm run dev
   ```

   The app is at [http://localhost:3000](http://localhost:3000). Log in with the
   admin credentials you seeded.

When you're done, stop the Supabase stack with `npm run supabase:stop`.

### Other useful commands

```bash
npm run build       # production build
npm test            # unit tests (Vitest)
npm run test:e2e    # end-to-end tests (Playwright)
npm run lint        # ESLint
npm run typecheck   # TypeScript
npm run format      # Prettier
```
