from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum


class Status(StrEnum):
    Idle = "În așteptare"
    Working = "În lucru"
    Canceled = "Anulat"
    Finished = "Terminat"


@dataclass(frozen=True)
class Note:
    id: int
    task_id: int
    author_id: int | None
    text: str
    created_at: datetime


@dataclass(frozen=True)
class Task:
    id: int
    title: str
    points: int = 1
    status: Status = Status.Idle
    assignee_id: int | None = None
    deadline: datetime | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    created_at: datetime | None = None
    notes: list[Note] = field(default_factory=list)
