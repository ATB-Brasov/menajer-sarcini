from aiogram import Router

from atbot.handlers.tasks import router as tasks_router

router = Router()
router.include_router(tasks_router)
