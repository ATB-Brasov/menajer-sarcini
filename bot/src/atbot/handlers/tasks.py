import html

from aiogram import F, Router
from aiogram.filters import Command, CommandObject
from aiogram.types import Message

from atbot.db import Database
from atbot.models import Note, Task

router = Router(name="tasks")

USAGE_NEW = """utilizare: /sarcina_noua «titlu»

eroare: lipsește parametrul «titlu»"""
USAGE_ID = """utilizare: /sarcina «id_sarcină»

eroare: parametrul «id_sarcină» lipsește"""
USAGE_ID_NUM = """utilizare: /sarcina «id_sarcină»

eroare: parametrul «id_sarcină» trebuie să fie de tip numeric"""


def _parse_id(arg: str | None) -> int | None:
    if not arg:
        return None
    try:
        return int(arg.strip())
    except ValueError:
        return None


def _format_task(task: Task, notes: list[Note] | None = None) -> str:
    notes_text = ""
    if notes:
        entries = "\n".join(f"  • {html.escape(n.text)}" for n in notes)
        notes_text = f"\nComentarii:\n\n{entries}"
    return f"""Sarcina #{task.id}:

{html.escape(task.title)}

statut: {task.status.value}
responsabil: {task.assignee_id}

puncte: {task.points}
termen: {task.deadline}

data început: {task.started_at}
data sfîrșit: {task.finished_at}{notes_text}"""


@router.message(Command("sarcina_noua"))
async def new_task(msg: Message, command: CommandObject, db: Database) -> None:
    if not command.args:
        await msg.answer(USAGE_NEW)
        return

    task = await db.create_task(command.args)
    await msg.answer(f"Am adăugat sarcină cu titlul: «{html.escape(task.title)}» (#{task.id})")


@router.message(Command("sarcini"))
async def list_tasks(msg: Message, db: Database) -> None:
    tasks = await db.list_tasks()
    if not tasks:
        await msg.answer("Nu există sarcini. Adaugă una cu /sarcina_noua «titlu»")
        return

    lines = "\n".join(f"/sarcina_{t.id}: {html.escape(t.title)}" for t in tasks)
    await msg.answer("Lista de sarcini:\n\n" + lines)


@router.message(Command("sarcina"))
async def show_task(msg: Message, command: CommandObject, db: Database) -> None:
    task_id = _parse_id(command.args)
    if task_id is None:
        await msg.answer(USAGE_ID if not command.args else USAGE_ID_NUM)
        return

    task = await db.get_task(task_id)
    if task is None:
        await msg.answer(f"eroare: nu am găsit sarcina cu id-ul {task_id}")
        return

    notes = await db.get_notes(task_id)
    await msg.answer(_format_task(task, notes))


@router.message(Command("accept_sarcina"))
async def accept_task(msg: Message, command: CommandObject, db: Database) -> None:
    if msg.from_user is None:
        return

    task_id = _parse_id(command.args)
    if task_id is None:
        await msg.answer(USAGE_ID if not command.args else USAGE_ID_NUM)
        return

    task = await db.accept_task(task_id, msg.from_user.id)
    if task is None:
        await msg.answer(f"eroare: nu am găsit sarcina liberă cu id-ul {task_id}")
        return

    await msg.answer(_format_task(task))


@router.message(Command("sarcina_gata"))
async def finish_task(msg: Message, command: CommandObject, db: Database) -> None:
    if msg.from_user is None:
        return

    task_id = _parse_id(command.args)
    if task_id is None:
        await msg.answer(USAGE_ID if not command.args else USAGE_ID_NUM)
        return

    task = await db.finish_task(task_id, msg.from_user.id)
    if task is None:
        await msg.answer(f"eroare: nu am găsit sarcina «în lucru» cu id-ul {task_id} asignată tie")
        return

    points = await db.get_points(msg.from_user.id)
    await msg.answer(f"Bravo! Sarcina #{task.id} e terminată.\nAi acum {points} puncte.")


@router.message(Command("sarcina_modifica", "mod"))
async def update_task(msg: Message, command: CommandObject) -> None:
    args = html.escape(command.args) if command.args else ""
    await msg.answer(f"Comanda /mod este în dezvoltare. Parametri: «{args}»")


@router.message(F.text.regexp(r"^/sarcina_\d+(@\S+)?"))
async def show_task_by_command(msg: Message, db: Database) -> None:
    assert msg.text is not None
    raw = msg.text.split("@", 1)[0].removeprefix("/sarcina_")
    task_id = _parse_id(raw)
    if task_id is None:
        return

    task = await db.get_task(task_id)
    if task is None:
        await msg.answer(f"eroare: nu am găsit sarcina cu id-ul {task_id}")
        return

    notes = await db.get_notes(task_id)
    await msg.answer(_format_task(task, notes))
