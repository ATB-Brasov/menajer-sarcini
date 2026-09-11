import asyncio
from datetime import datetime
from pathlib import Path
from typing import Any

import libsql

from atbot.models import Note, Status, Task


def _connect(path: str, auth_token: str | None) -> Any:
    # libsql is a Rust extension without type stubs
    if auth_token is None:
        return libsql.connect(path)  # ty: ignore[unresolved-attribute]
    return libsql.connect(path, auth_token=auth_token)  # ty: ignore[unresolved-attribute]


SCHEMA = """
CREATE TABLE IF NOT EXISTS volunteers (
    telegram_id INTEGER PRIMARY KEY,
    points      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT    NOT NULL,
    status      TEXT    NOT NULL DEFAULT 'idle',
    points      INTEGER NOT NULL DEFAULT 1,
    assignee_id INTEGER REFERENCES volunteers (telegram_id),
    deadline    TEXT,
    started_at  TEXT,
    finished_at TEXT,
    created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id    INTEGER NOT NULL REFERENCES tasks (id),
    author_id  INTEGER,
    text       TEXT    NOT NULL,
    created_at TEXT    NOT NULL
);
"""

_STATUS_TO_DB = {
    Status.Idle: "idle",
    Status.Working: "working",
    Status.Canceled: "canceled",
    Status.Finished: "finished",
}
_DB_TO_STATUS = {v: k for k, v in _STATUS_TO_DB.items()}


def _normalize_url(url: str) -> str:
    """Map `file:` URLs to plain paths; pass remote URLs (libsql:/wss:/https:) through."""
    if url.startswith("file://"):
        return url[len("file://") :]
    if url.startswith("file:"):
        return url[len("file:") :]
    return url


def _parse_dt(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _row_to_task(row: tuple) -> Task:
    return Task(
        id=row[0],
        title=row[1],
        status=_DB_TO_STATUS.get(row[2], Status.Idle),
        points=row[3],
        assignee_id=row[4],
        deadline=_parse_dt(row[5]),
        started_at=_parse_dt(row[6]),
        finished_at=_parse_dt(row[7]),
        created_at=_parse_dt(row[8]),
    )


class Database:
    def __init__(self, url: str, auth_token: str | None = None) -> None:
        path = _normalize_url(url)
        if not path.startswith(("libsql:", "wss:", "ws:", "https:", "http:")):
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = _connect(path, auth_token)

    def init_sync(self) -> None:
        self._conn.executescript(SCHEMA)
        self._conn.commit()

    async def init(self) -> None:
        await asyncio.to_thread(self.init_sync)

    def _create_task(self, title: str, points: int) -> Task:
        now = datetime.now().isoformat()
        cur = self._conn.execute(
            "INSERT INTO tasks (title, points, created_at) VALUES (?, ?, ?)",
            (title, points, now),
        )
        self._conn.commit()
        return Task(
            id=int(cur.lastrowid),
            title=title,
            points=points,
            status=Status.Idle,
            created_at=datetime.fromisoformat(now),
        )

    async def create_task(self, title: str, points: int = 1) -> Task:
        return await asyncio.to_thread(self._create_task, title, points)

    def _get_task(self, task_id: int) -> Task | None:
        cur = self._conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,))
        row = cur.fetchone()
        return _row_to_task(row) if row else None

    async def get_task(self, task_id: int) -> Task | None:
        return await asyncio.to_thread(self._get_task, task_id)

    def _list_tasks(self) -> list[Task]:
        cur = self._conn.execute("SELECT * FROM tasks ORDER BY id")
        return [_row_to_task(row) for row in cur.fetchall()]

    async def list_tasks(self) -> list[Task]:
        return await asyncio.to_thread(self._list_tasks)

    def _accept_task(self, task_id: int, telegram_id: int) -> bool:
        self._conn.execute(
            "INSERT OR IGNORE INTO volunteers (telegram_id) VALUES (?)", (telegram_id,)
        )
        cur = self._conn.execute(
            """UPDATE tasks
               SET status = ?, assignee_id = ?, started_at = ?
               WHERE id = ? AND status = ?""",
            (
                _STATUS_TO_DB[Status.Working],
                telegram_id,
                datetime.now().isoformat(),
                task_id,
                _STATUS_TO_DB[Status.Idle],
            ),
        )
        self._conn.commit()
        return cur.rowcount > 0

    async def accept_task(self, task_id: int, telegram_id: int) -> Task | None:
        ok = await asyncio.to_thread(self._accept_task, task_id, telegram_id)
        return await self.get_task(task_id) if ok else None

    def _finish_task(self, task_id: int, telegram_id: int) -> Task | None:
        now = datetime.now().isoformat()
        cur = self._conn.execute(
            """UPDATE tasks
               SET status = ?, finished_at = ?
               WHERE id = ? AND status = ? AND assignee_id = ?""",
            (
                _STATUS_TO_DB[Status.Finished],
                now,
                task_id,
                _STATUS_TO_DB[Status.Working],
                telegram_id,
            ),
        )
        if cur.rowcount > 0:
            self._conn.execute(
                """INSERT INTO volunteers (telegram_id, points) VALUES (?, 0)
                   ON CONFLICT (telegram_id) DO UPDATE SET points = points + (
                       SELECT points FROM tasks WHERE id = ?
                   )""",
                (telegram_id, task_id),
            )
        self._conn.commit()
        return self._get_task(task_id) if cur.rowcount > 0 else None

    async def finish_task(self, task_id: int, telegram_id: int) -> Task | None:
        return await asyncio.to_thread(self._finish_task, task_id, telegram_id)

    def _get_points(self, telegram_id: int) -> int:
        cur = self._conn.execute(
            "SELECT points FROM volunteers WHERE telegram_id = ?", (telegram_id,)
        )
        row = cur.fetchone()
        return row[0] if row else 0

    async def get_points(self, telegram_id: int) -> int:
        return await asyncio.to_thread(self._get_points, telegram_id)

    def _add_note(self, task_id: int, author_id: int | None, text: str) -> Note:
        now = datetime.now().isoformat()
        cur = self._conn.execute(
            "INSERT INTO notes (task_id, author_id, text, created_at) VALUES (?, ?, ?, ?)",
            (task_id, author_id, text, now),
        )
        self._conn.commit()
        return Note(int(cur.lastrowid), task_id, author_id, text, datetime.fromisoformat(now))

    async def add_note(self, task_id: int, author_id: int | None, text: str) -> Note:
        return await asyncio.to_thread(self._add_note, task_id, author_id, text)

    def _get_notes(self, task_id: int) -> list[Note]:
        cur = self._conn.execute("SELECT * FROM notes WHERE task_id = ? ORDER BY id", (task_id,))
        return [
            Note(row[0], row[1], row[2], row[3], datetime.fromisoformat(row[4]))
            for row in cur.fetchall()
        ]

    async def get_notes(self, task_id: int) -> list[Note]:
        return await asyncio.to_thread(self._get_notes, task_id)
