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

1. A **session cookie** (`atbot_session`, HttpOnly) is issued by
   `POST /api/auth/telegram`, which validates Telegram Mini App `initData`
   (HMAC-signed with the bot token). The hook in `hooks.server.ts` resolves it
   into `locals.volunteer`, so server loads and SSR are authenticated.
2. Since Telegram injects `initData` client-side only, the **first** page load
   is unauthenticated: the layout shows a login prompt, exchanges `initData`
   for a session, then `invalidateAll()` re-renders authenticated.

In a plain browser during development, `x-dev-user-id` stands in for
`initData` (enabled only in dev). Set `VITE_DEV_USER_ID` to impersonate a
specific volunteer (e.g. an admin/owner). Browser login for production
(Telegram Login Widget, Google, email + password) is planned; all providers
will mint the same session cookie.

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
`/accept_sarcina <id>`, `/sarcina_gata <id>`, `/voluntari`,
`/sarcina_noua <titlu>` (admin), `/promoveaza <id>` (admin),
`/degradeaza <id>` (admin), `/mod` (WIP).

### Roles & users

Volunteers are provisioned automatically the first time they interact (bot
message or Mini App request) — Telegram names/usernames are refreshed on every
interaction. Roles:

- **owner** — full control; bootstrapped at startup from `OWNER_TELEGRAM_ID`
  in `.env` (find your id by messaging @userinfobot). The owner account is
  tied to the NGO's contact: contact@atbbrasov.ro
- **admin** — can create tasks, cancel any task, and promote/demote
  volunteers (bot commands or the /voluntari page)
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

### Webhook mode (future option)

The bot currently uses long polling (no inbound access needed). For webhooks,
expose the server publicly and hand grammY a webhook callback instead of
`bot.start()` — see grammY's webhook guide.
