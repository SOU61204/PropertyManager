from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.occupancy import Booking, Resident
from app.models.property import Property
from app.models.room import Room
from app.models.room_type import RoomType
from app.models.user import User
from app.schemas.rooms import (
    BulkRoomCreate,
    RoomCreate,
    RoomResponse,
    RoomTypeCreate,
    RoomTypeResponse,
    RoomTypeUpdate,
    RoomUpdate,
)

router = APIRouter(prefix="/properties/{property_id}", tags=["rooms"])


def get_owned_property(property_id: UUID, db: Session, user: User) -> Property:
    property_record = db.get(Property, property_id)
    if property_record is None or property_record.owner_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Property not found")
    return property_record


def get_room_type(property_id: UUID, room_type_id: UUID, db: Session) -> RoomType:
    room_type = db.get(RoomType, room_type_id)
    if room_type is None or room_type.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room type not found")
    return room_type


def ensure_room_management_enabled(property_record: Property) -> None:
    if property_record.property_type == "apartment":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Room creation and deletion are disabled for apartment properties",
        )


def ensure_property_active(property_record: Property) -> None:
    if not property_record.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This property is archived")


def ensure_active_room_type(room_type: RoomType) -> None:
    if not room_type.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Archived room types cannot be assigned to new rooms")


def validate_room_type_capacity(room_type: RoomType, capacity: int) -> None:
    if capacity > room_type.max_occupancy:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Room capacity cannot exceed this room type's maximum of {room_type.max_occupancy}",
        )


@router.get("/room-types", response_model=list[RoomTypeResponse])
def list_room_types(
    property_id: UUID,
    include_archived: bool = True,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_owned_property(property_id, db, current_user)
    statement = select(RoomType).where(RoomType.property_id == property_id)
    if not include_archived:
        statement = statement.where(RoomType.is_active.is_(True))
    return list(db.scalars(statement.order_by(RoomType.name)))


@router.post("/room-types", response_model=RoomTypeResponse, status_code=status.HTTP_201_CREATED)
def create_room_type(
    property_id: UUID,
    payload: RoomTypeCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_property_active(property_record)
    name = payload.name.strip()
    existing = db.scalar(
        select(RoomType).where(
            RoomType.property_id == property_id,
            func.lower(RoomType.name) == name.lower(),
        )
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Room type name already exists")
    room_type = RoomType(property_id=property_id, name=name, **payload.model_dump(exclude={"name"}))
    db.add(room_type)
    db.commit()
    db.refresh(room_type)
    return room_type


@router.patch("/room-types/{room_type_id}", response_model=RoomTypeResponse)
def update_room_type(
    property_id: UUID,
    room_type_id: UUID,
    payload: RoomTypeUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_property_active(property_record)
    room_type = get_room_type(property_id, room_type_id, db)
    values = payload.model_dump(exclude_unset=True)
    if "name" in values:
        if values["name"] is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Room type name cannot be null")
        name = values["name"].strip()
        existing = db.scalar(
            select(RoomType).where(
                RoomType.property_id == property_id,
                RoomType.id != room_type_id,
                func.lower(RoomType.name) == name.lower(),
            )
        )
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Room type name already exists")
        values["name"] = name
    max_occupancy = values.get("max_occupancy")
    if "max_occupancy" in values and max_occupancy is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Maximum occupancy cannot be null")
    if "is_active" in values and values["is_active"] is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Room type active state cannot be null")
    if max_occupancy is not None:
        oversized_room = db.scalar(
            select(Room).where(
                Room.room_type_id == room_type_id,
                Room.capacity > max_occupancy,
            ).limit(1)
        )
        if oversized_room:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Room type maximum occupancy cannot be lower than an assigned room's capacity",
            )
    for field, value in values.items():
        setattr(room_type, field, value)
    db.commit()
    db.refresh(room_type)
    return room_type


@router.delete("/room-types/{room_type_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_room_type(
    property_id: UUID,
    room_type_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_property_active(property_record)
    room_type = get_room_type(property_id, room_type_id, db)
    assigned_room = db.scalar(select(Room).where(Room.room_type_id == room_type_id).limit(1))
    if assigned_room:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Room type is assigned to rooms and cannot be permanently deleted",
        )
    db.delete(room_type)
    db.commit()


@router.post("/room-types/{room_type_id}/archive", response_model=RoomTypeResponse)
def archive_room_type(
    property_id: UUID,
    room_type_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_owned_property(property_id, db, current_user)
    room_type = get_room_type(property_id, room_type_id, db)
    room_type.is_active = False
    db.commit()
    db.refresh(room_type)
    return room_type


@router.get("/rooms", response_model=list[RoomResponse])
def list_rooms(
    property_id: UUID,
    search: str | None = Query(default=None),
    room_type_id: UUID | None = Query(default=None),
    include_archived: bool = True,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    get_owned_property(property_id, db, current_user)
    statement = select(Room).where(Room.property_id == property_id)
    if search:
        statement = statement.where(Room.identifier.ilike(f"%{search}%"))
    if room_type_id:
        if db.get(RoomType, room_type_id) is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room type not found")
        statement = statement.where(Room.room_type_id == room_type_id)
    if not include_archived:
        statement = statement.where(Room.is_active.is_(True))
    return list(db.scalars(statement.order_by(Room.identifier)))


@router.post("/rooms", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
def create_room(
    property_id: UUID,
    payload: RoomCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_property_active(property_record)
    ensure_room_management_enabled(property_record)
    room_type = get_room_type(property_id, payload.room_type_id, db)
    ensure_active_room_type(room_type)
    validate_room_type_capacity(room_type, payload.capacity)
    existing = db.scalar(
        select(Room).where(
            Room.property_id == property_id,
            Room.identifier == payload.identifier.strip(),
        )
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Room identifier already exists")
    room = Room(property_id=property_id, identifier=payload.identifier.strip(), **payload.model_dump(exclude={"identifier"}))
    db.add(room)
    db.commit()
    db.refresh(room)
    return room


@router.post("/rooms/bulk", response_model=list[RoomResponse], status_code=status.HTTP_201_CREATED)
def create_rooms_bulk(
    property_id: UUID,
    payload: BulkRoomCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_property_active(property_record)
    ensure_room_management_enabled(property_record)
    room_type = get_room_type(property_id, payload.room_type_id, db)
    ensure_active_room_type(room_type)
    validate_room_type_capacity(room_type, payload.capacity)
    identifiers = []
    seen = set()
    for raw_identifier in payload.identifiers:
        identifier = raw_identifier.strip()
        if not identifier:
            continue
        key = identifier.lower()
        if key in seen:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Duplicate identifier: {identifier}")
        seen.add(key)
        identifiers.append(identifier)
    if not identifiers:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="At least one room identifier is required")

    existing = db.scalars(
        select(Room).where(
            Room.property_id == property_id,
            Room.identifier.in_(identifiers),
        )
    ).all()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="One or more room identifiers already exist")

    rooms = [
        Room(
            property_id=property_id,
            identifier=identifier,
            room_type_id=payload.room_type_id,
            capacity=payload.capacity,
            floor_or_building=payload.floor_or_building,
            description=payload.description,
            custom_price=payload.custom_price,
        )
        for identifier in identifiers
    ]
    db.add_all(rooms)
    db.commit()
    for room in rooms:
        db.refresh(room)
    return rooms


@router.patch("/rooms/{room_id}", response_model=RoomResponse)
def update_room(
    property_id: UUID,
    room_id: UUID,
    payload: RoomUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_property_active(property_record)
    room = db.get(Room, room_id)
    if room is None or room.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    values = payload.model_dump(exclude_unset=True)
    target_room_type_id = values.get("room_type_id", room.room_type_id)
    if target_room_type_id is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="A room type is required")
    room_type = get_room_type(property_id, target_room_type_id, db)
    if target_room_type_id != room.room_type_id:
        ensure_active_room_type(room_type)
    target_capacity = values.get("capacity", room.capacity)
    if target_capacity is None:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Room capacity cannot be null")
    validate_room_type_capacity(room_type, target_capacity)
    if "identifier" in values:
        if values["identifier"] is None:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Room identifier cannot be null")
        identifier = values["identifier"].strip()
        existing = db.scalar(
            select(Room).where(
                Room.property_id == property_id,
                Room.id != room_id,
                Room.identifier == identifier,
            )
        )
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Room identifier already exists")
        values["identifier"] = identifier
    for field, value in values.items():
        setattr(room, field, value)
    db.commit()
    db.refresh(room)
    return room


@router.post("/rooms/{room_id}/archive", response_model=RoomResponse)
def archive_room(
    property_id: UUID,
    room_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_room_management_enabled(property_record)
    room = db.get(Room, room_id)
    if room is None or room.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")
    today = date.today()
    active_booking = db.scalar(
        select(Booking.id).where(
            Booking.room_id == room_id,
            Booking.status.in_(("pending", "confirmed", "checked_in")),
            Booking.check_in <= today,
            Booking.check_out > today,
        ).limit(1)
    )
    active_resident = db.scalar(
        select(Resident.id).where(
            Resident.room_id == room_id,
            Resident.is_active.is_(True),
            Resident.agreement_status.in_(("draft", "confirmed", "moved_in")),
            Resident.occupancy_start <= today,
            or_(Resident.occupancy_end.is_(None), Resident.occupancy_end > today),
        ).limit(1)
    )
    if active_booking or active_resident:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot archive a room while a guest or resident currently occupies it",
        )
    room.is_active = False
    db.commit()
    db.refresh(room)
    return room


@router.delete("/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_room(
    property_id: UUID,
    room_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    property_record = get_owned_property(property_id, db, current_user)
    ensure_room_management_enabled(property_record)
    room = db.get(Room, room_id)
    if room is None or room.property_id != property_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Room not found")

    from app.models.occupancy import Booking, Resident

    booking_record = db.scalar(
        select(Booking).where(Booking.room_id == room_id).limit(1)
    )
    if booking_record:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot delete a room with booking history",
        )

    resident_record = db.scalar(
        select(Resident).where(Resident.room_id == room_id).limit(1)
    )
    if resident_record:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot delete a room with resident history",
        )

    db.delete(room)
    db.commit()
