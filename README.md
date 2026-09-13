# ATBot

Telegram bot for managing volunteer tasks («sarcini»), with a web UI that doubles as
a Telegram Mini App. Everything runs as **one Node process**: SvelteKit serves the
REST API, the Mini App, and the grammY bot (long polling) side by side.

```
┌─ one Node container ──────────────────────────┐
│ SvelteKit (web/)                              │
│  ├─ /              → web UI / Mini App        │
│  ├─ /api/*         → REST API                 │
│  └─ server bot     → grammY long polling      │
└───────────────┬───────────────────────────────┘
                ▼
     SQLite (volume) or Turso
```

## Stack

- **SvelteKit 2 + Svelte 5** (adapter-node) — UI, REST API, bot host
- **grammY** — Telegram bot framework
- **Drizzle ORM + @libsql/client** — SQLite locally, Turso in the cloud (env switch)
- **Vitest, ESLint, Prettier, svelte-check**

## Development

Requires [Nix](https://nixos.org) with flakes (or install node 24 + pnpm yourself):

```bash
direnv allow          # or: nix develop
```

Copy the example env and put your real bot token in it:

```bash
cp .env.example .env  # then edit .env
cd web && pnpm install
```

Run the app (bot + API + UI in one process):

```bash
pnpm dev
```

### Authentication

The app authenticates in two steps:

1. A **session cookie** (`atbot_session`, HttpOnly) is issued on login and
   resolved by the hook in `hooks.server.ts` into `locals.volunteer`, so server
   loads and SSR are authenticated.
2. Since Telegram injects `initData` client-side only, the **first** page load
   in a Mini App is unauthenticated: the layout exchanges `initData`
   (HMAC-signed with the bot token) for a session, then `invalidateAll()`
   re-renders authenticated.

Login providers:

- **Telegram Mini App** (`POST /api/auth/telegram`) — validates `initData`; the
  linked account is created/refreshed on first contact. Mini App sessions are
  issued from `requireVolunteer` whenever the authenticated user isn't already
  behind a cookie.
- **Password** (`POST /api/auth/login`) — the closed-app model: administrators
  create accounts (`POST /api/volunteers` or the /voluntari page), which mints a
  **temporary password** the admin relays to the member. The member must change
  it on first login (enforced by the layout). Login is rate-limited per
  identifier. Passwords are hashed with `node:crypto` scrypt, never stored
  plain.
- **Telegram Login Widget** (`POST /api/auth/widget`) — matches the signed
  widget callback against an existing account by `telegramId`. Members link
  their Telegram from /cont so they can log in without a password.

In a plain browser during development, `x-dev-user-id` stands in for `initData`
(enabled only in dev). Set `VITE_DEV_USER_ID` to impersonate a specific
volunteer (e.g. an admin/owner).

Accounts carry a stable internal `id` (independent of any provider), a nullable
`telegramId`, an `email`, and an `active` flag. Disabling an account revokes its
sessions immediately and blocks future logins; owners can never be disabled (or
modified by admins).

### Visual checks

The UI uses [Tailwind CSS v4](https://tailwindcss.com) (Vite plugin), with the
Telegram theme exposed as `--tg-*` variables and Tailwind colors like
`bg-tg-bg` / `text-tg-hint`. To eyeball the pages, start the dev server and take
screenshots (uses the Nix `chromium` via `playwright-core`):

```bash
CHROME_PATH=$(which chromium) VITE_DEV_USER_ID=<owner-id> \
  node scripts/screenshots.mjs   # writes PNGs to /tmp/opencode/shots
```

### Bot commands

`/ajutor`, `/app`, `/sarcini`, `/sarcina <id>`, `/sarcina_<id>`,
`/accept_sarcina <id>`, `/sarcina_gata <id>`, `/voluntari`, `/grupe`,
`/sarcina_noua <titlu>` (admin), `/promoveaza <id>` (admin),
`/degradeaza <id>` (admin), `/setgrup` (admin, in a group), `/sync` (admin, in
a group), `/mod` (WIP).

### Groups & the roster

Task groups (e.g. a neighborhood's volunteer chat) are registered with
`/setgrup` in the group itself, or from the /grupe web page. Each group can
carry per-group defaults (department, tags) for future per-group task features.

`/sync` (admin, in a registered group) pulls the chat's current administrators
and merges them into the group's roster — a cache of people tracked from
interactions (any message in a registered group is recorded). It then creates
volunteer accounts for roster members who don't have one yet. There is no
Telegram API to enumerate plain members, so the roster refills as people
interact; `/sync` can be re-run as needed.

> Note: `/sync`-created accounts have no password — those members log in via
> the Telegram Mini App or the Login Widget. Password access is granted by an
> admin creating an account with an email instead.

### Roles & users

Accounts are provisioned in two ways: automatically for interactive Telegram
users (group roster + `OWNER_TELEGRAM_ID`), and manually by admins via the
/voluntari page (email + temporary password). Telegram names/usernames are
refreshed on every interaction. Roles:

- **owner** — full control; bootstrapped at startup from `OWNER_TELEGRAM_ID`
  in `.env` (find your id by messaging @userinfobot). The owner account is
  tied to the NGO's contact: contact@atbbrasov.ro
- **admin** — can create tasks, cancel any task, manage accounts (create,
  promote/demote, enable/disable), and manage groups (`/setgrup`, `/sync`)
- **volunteer** — can accept, finish, and comment on tasks; can cancel a task
  they took on

Role changes are enforced server-side in `TaskService`; admins cannot modify
owners and the last owner can never be demoted.

### Checks

```bash
pnpm test    # vitest — service/domain tests
pnpm check   # svelte-check (types)
pnpm lint    # prettier + eslint
```

## Production

```bash
docker compose up --build -d
```

The SQLite database lives in the `atbot-data` volume. To use Turso instead, set
`DATABASE_URL=libsql://…` and `TURSO_AUTH_TOKEN` in `.env` (apply schema changes
with `pnpm drizzle-kit push` against the remote DB).

### Mini App

Telegram requires Mini Apps to be served over public HTTPS. Set `WEBAPP_URL` in
`.env` (e.g. via a reverse proxy such as Caddy on your VPS, or a cloudflared
tunnel while testing) — the bot then registers a menu button pointing at the app.

For **groups**, inline `web_app` buttons and menu buttons are rejected by
Telegram — Mini Apps are launched from a group via a *direct link* instead:

1. In @BotFather: Bot Settings → Configure Mini App → set a **short name**
   (e.g. `atbot`) and enable launching **in groups**
2. Set `MINIAPP_SHORT_NAME=atbot` in `.env`
3. `/app` in a group then posts a `t.me/<bot>/atbot` button that opens the Mini
   App with full authentication (the raw HTTPS link fallback opens it in a
   browser without `initData`)

If a Mini App button opens the bot chat instead of the app, the short name in
BotFather doesn't match `MINIAPP_SHORT_NAME` — the direct link then fails to
resolve as a Mini App and falls back to the bot profile. The short name must
match exactly (case included).

### Bot commands

The bot registers its commands for the private-chats, group-chats and default
scopes on every startup, which is what makes the «/» button appear in the
message input. Telegram clients cache the command list — after changing or
re-registering commands, close and reopen the chat (or restart the app) to see
the button.

### Webhook mode (future option)

The bot currently uses long polling (no inbound access needed). For webhooks,
expose the server publicly and hand grammY a webhook callback instead of
`bot.start()` — see grammY's webhook guide.
