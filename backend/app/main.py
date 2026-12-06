from contextlib import asynccontextmanager

from apscheduler.schedulers.background import BackgroundScheduler
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.auth import router as auth_router
from app.api.v1.documents import router as documents_router
from app.api.v1.properties import router as properties_router
from app.api.v1.rooms import router as rooms_router
from app.api.v1.occupancy import router as occupancy_router
from app.api.v1.rental_agreement import router as rental_agreement_router
from app.api.v1.revenue import router as revenue_router
from app.core.config import get_settings
from app.core.database import Base, engine
from app.models import document, occupancy, property, room, room_type, user
from app.services.booking_lifecycle import update_due_booking_statuses_job
from app.services.document_retention import recalculate_document_retention_job
from app.services.resident_lifecycle import move_in_due_residents_job

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.database_url.startswith("sqlite"):
        Base.metadata.create_all(bind=engine)
    scheduler = BackgroundScheduler()
    scheduler.add_job(
        update_due_booking_statuses_job,
        "interval",
        minutes=1,
        id="automatic_booking_lifecycle",
        replace_existing=True,
        max_instances=1,
    )
    scheduler.add_job(
        move_in_due_residents_job,
        "interval",
        minutes=1,
        id="automatic_resident_move_in",
        replace_existing=True,
        max_instances=1,
    )
    scheduler.add_job(
        recalculate_document_retention_job,
        "interval",
        hours=settings.document_retention_job_interval_hours,
        id="occupant_document_retention",
        replace_existing=True,
        max_instances=1,
    )
    update_due_booking_statuses_job()
    move_in_due_residents_job()
    recalculate_document_retention_job()
    scheduler.start()
    try:
        yield
    finally:
        scheduler.shutdown(wait=False)


app = FastAPI(title="Unified Property Management API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router, prefix="/api/v1")
app.include_router(documents_router, prefix="/api/v1")
app.include_router(properties_router, prefix="/api/v1")
app.include_router(rooms_router, prefix="/api/v1")
app.include_router(occupancy_router, prefix="/api/v1")
app.include_router(rental_agreement_router, prefix="/api/v1")
app.include_router(revenue_router, prefix="/api/v1")


@app.get("/health")
def health():
    return {"status": "ok"}
