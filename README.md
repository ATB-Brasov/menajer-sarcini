# ATBot

Telegram bot for managing volunteer tasks («sarcini»), with a planned SvelteKit web UI
(also usable as a Telegram Mini App).

## Structure (monorepo)

```
├── bot/          # Python backend — aiogram 3 bot + libsql (SQLite/Turso) database
│   └── src/atbot/
├── web/          # SvelteKit frontend (future: Telegram Mini App)
├── flake.nix     # Nix dev shell (uv, node, pnpm, ruff, ty)
└── .env          # secrets (never committed — see .env.example)
```

The Python side is a [uv workspace](https://docs.astral.sh/uv/concepts/workspaces/);
the database layer uses the `libsql` SDK, so the same code talks to a local SQLite
file in development and to [Turso](https://turso.tech) in production — just change
`DATABASE_URL` and set `TURSO_AUTH_TOKEN`.

## Development

Requires [Nix](https://nixos.org) with flakes (or install uv / node / pnpm yourself):

```bash
direnv allow          # or: nix develop
```

Copy the example env and put your real bot token in it:

```bash
cp .env.example .env  # then edit .env
```

### Bot

```bash
uv sync                              # install Python deps (creates .venv)
uv run --package atbot atbot         # start the bot (long polling)
```

Bot commands: `/sarcina_noua <titlu>`, `/sarcini`, `/sarcina <id>`,
`/accept_sarcina <id>`, `/sarcina_gata <id>`.

### Web UI

```bash
cd web
pnpm install
pnpm dev
```

### Lint & typecheck

```bash
uv run --package atbot ruff check bot
uv run --package atbot ruff format bot
uv run --package atbot ty check bot
cd web && pnpm check
```

`ruff` and `ty` also work as LSP servers for your editor (both are available in the
dev shell).

## Production deployment

Python is managed with [uv](https://docs.astral.sh/uv/):

```bash
uv sync --locked
uv run --package atbot atbot
```

### Turso

1. Create a database: `turso db create atbot`
2. Get the URL and token: `turso db show atbot --url` / `turso db tokens create atbot`
3. Set in `.env`:

```
DATABASE_URL="libsql://<db-name>-<org>.turso.io"
TURSO_AUTH_TOKEN="..."
```

The schema is created automatically on first start (`CREATE TABLE IF NOT EXISTS`).
