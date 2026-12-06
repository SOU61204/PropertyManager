from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import func, select

from app.core.database import get_db
from app.models.occupancy import Booking, Guest, RentPayment, Resident
from app.models.room import Room
from app.models.room_type import RoomType


def register_and_login(client):
    registration = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Test Owner", "email": "owner@example.com", "password": "password123"},
    )
    assert registration.status_code == 201
    login = client.post(
        "/api/v1/auth/login",
        json={"email": "owner@example.com", "password": "password123"},
    )
    assert login.status_code == 200
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def test_registration_login_and_current_user(client):
    headers = register_and_login(client)
    me = client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["email"] == "owner@example.com"


def test_duplicate_registration_is_rejected(client):
    register_and_login(client)
    duplicate = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Other Owner", "email": "owner@example.com", "password": "password123"},
    )
    assert duplicate.status_code == 409


def test_property_is_owned_by_authenticated_user(client):
    headers = register_and_login(client)
    payload = {
        "name": "Ocean Hotel",
        "property_type": "hotel",
        "address": "1 Beach Road",
        "city": "Goa",
        "state": "Goa",
        "country": "India",
        "postal_code": "403001",
        "contact_number": "+91 9999999999",
    }
    created = client.post("/api/v1/properties", headers=headers, json=payload)
    assert created.status_code == 201

    listing = client.get("/api/v1/properties", headers=headers)
    assert listing.status_code == 200
    assert listing.json()[0]["name"] == "Ocean Hotel"


def test_property_archive_preserves_history_and_can_be_restored(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-02-01",
            "check_out": "2027-02-03",
            "number_of_guests": 1,
            "total_amount": 4000,
        },
    )
    assert booking.status_code == 201

    archived = client.post(f"/api/v1/properties/{property_id}/archive", headers=headers)
    assert archived.status_code == 200
    assert archived.json()["is_active"] is False
    assert client.get(f"/api/v1/properties/{property_id}", headers=headers).status_code == 200
    assert client.get("/api/v1/properties", headers=headers).json() == []
    archived_list = client.get("/api/v1/properties?include_archived=true", headers=headers)
    assert archived_list.status_code == 200
    assert archived_list.json()[0]["id"] == property_id
    assert client.get(f"/api/v1/properties/{property_id}/bookings", headers=headers).status_code == 200

    blocked_booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-03-01",
            "check_out": "2027-03-03",
            "number_of_guests": 1,
            "total_amount": 4000,
        },
    )
    assert blocked_booking.status_code == 409

    restored = client.post(f"/api/v1/properties/{property_id}/restore", headers=headers)
    assert restored.status_code == 200
    assert restored.json()["is_active"] is True
    assert client.get("/api/v1/properties", headers=headers).json()[0]["id"] == property_id


def test_property_delete_is_owner_scoped_and_removes_associated_records(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-02-01",
            "check_out": "2027-02-03",
            "number_of_guests": 1,
            "total_amount": 4000,
        },
    )
    assert booking.status_code == 201
    other_registration = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Other Owner", "email": "other-owner@example.com", "password": "password123"},
    )
    assert other_registration.status_code == 201
    other_login = client.post(
        "/api/v1/auth/login",
        json={"email": "other-owner@example.com", "password": "password123"},
    )
    other_headers = {"Authorization": f"Bearer {other_login.json()['access_token']}"}

    response = client.delete(f"/api/v1/properties/{property_id}", headers=other_headers)
    assert response.status_code == 404
    assert client.get(f"/api/v1/properties/{property_id}", headers=headers).status_code == 200
    deleted = client.delete(f"/api/v1/properties/{property_id}", headers=headers)
    assert deleted.status_code == 204
    assert client.get(f"/api/v1/properties/{property_id}", headers=headers).status_code == 404

    db_override = client.app.dependency_overrides[get_db]()
    db = next(db_override)
    try:
        property_uuid = UUID(property_id)
        for model in (Booking, RentPayment, Resident, Guest, Room, RoomType):
            assert db.scalar(
                select(func.count()).select_from(model).where(model.property_id == property_uuid)
            ) == 0
    finally:
        db_override.close()


def test_property_delete_removes_pg_residents_and_rent_payments(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG to Delete",
            "property_type": "pg",
            "address": "4 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Single", "max_occupancy": 1, "monthly_rent": "900.00"},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "401", "room_type_id": room_type.json()["id"], "capacity": 1},
    )
    resident = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Resident to Delete",
            "phone_number": "7777777777",
            "room_id": room.json()["id"],
            "occupancy_start": date.today().isoformat(),
        },
    )
    assert resident.status_code == 201
    payments = client.get(
        f"/api/v1/properties/{property_id}/residents/{resident.json()['id']}/rent-payments",
        headers=headers,
    )
    assert payments.status_code == 200
    assert payments.json()

    deleted = client.delete(f"/api/v1/properties/{property_id}", headers=headers)
    assert deleted.status_code == 204

    db_override = client.app.dependency_overrides[get_db]()
    db = next(db_override)
    try:
        property_uuid = UUID(property_id)
        for model in (Resident, RentPayment, Room, RoomType):
            assert db.scalar(
                select(func.count()).select_from(model).where(model.property_id == property_uuid)
            ) == 0
    finally:
        db_override.close()


def test_property_requires_authentication(client):
    response = client.get("/api/v1/properties")
    assert response.status_code == 401


def test_room_type_and_room_creation(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Test Hotel",
            "property_type": "hotel",
            "address": "1 Main Road",
            "city": "Test City",
            "state": "Test State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]

    type_response = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Deluxe", "max_occupancy": 2, "default_price": 2500},
    )
    assert type_response.status_code == 201
    room_type_id = type_response.json()["id"]

    room_response = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "101", "room_type_id": room_type_id, "capacity": 2},
    )
    assert room_response.status_code == 201

    duplicate = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "101", "room_type_id": room_type_id, "capacity": 2},
    )
    assert duplicate.status_code == 409

    too_large = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "102", "room_type_id": room_type_id, "capacity": 3},
    )
    assert too_large.status_code == 422

    reduced_type = client.patch(
        f"/api/v1/properties/{property_id}/room-types/{room_type_id}",
        headers=headers,
        json={"max_occupancy": 1},
    )
    assert reduced_type.status_code == 409


def test_room_duplicate_name_and_bulk_creation(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG House",
            "property_type": "pg",
            "address": "2 Main Road",
            "city": "Test City",
            "state": "Test State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    first = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "AC Double Sharing", "max_occupancy": 2},
    )
    duplicate = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "ac double sharing", "max_occupancy": 2},
    )
    assert first.status_code == 201
    assert duplicate.status_code == 409

    bulk = client.post(
        f"/api/v1/properties/{property_id}/rooms/bulk",
        headers=headers,
        json={
            "identifiers": ["201", "202", "203"],
            "room_type_id": first.json()["id"],
            "capacity": 2,
        },
    )
    assert bulk.status_code == 201
    assert len(bulk.json()) == 3


def test_cross_property_room_type_is_rejected(client):
    headers = register_and_login(client)
    property_ids = []
    for name in ("First Hotel", "Second Hotel"):
        response = client.post(
            "/api/v1/properties",
            headers=headers,
            json={
                "name": name,
                "property_type": "hotel",
                "address": "1 Road",
                "city": "City",
                "state": "State",
                "country": "India",
                "postal_code": "123456",
                "contact_number": "9999999999",
            },
        )
        property_ids.append(response.json()["id"])

    first_type = client.post(
        f"/api/v1/properties/{property_ids[0]}/room-types",
        headers=headers,
        json={"name": "Deluxe", "max_occupancy": 2},
    )
    cross_property_room = client.post(
        f"/api/v1/properties/{property_ids[1]}/rooms",
        headers=headers,
        json={"identifier": "301", "room_type_id": first_type.json()["id"], "capacity": 2},
    )
    assert cross_property_room.status_code == 404


def create_hotel_fixture(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Booking Hotel",
            "property_type": "hotel",
            "address": "1 Booking Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Deluxe", "max_occupancy": 2},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "101", "room_type_id": room_type.json()["id"], "capacity": 2},
    )
    guest = client.post(
        f"/api/v1/properties/{property_id}/guests",
        headers=headers,
        json={"full_name": "Hotel Guest", "phone_number": "8888888888"},
    )
    return headers, property_id, room.json()["id"], guest.json()["id"]


def test_booking_overlap_rejection_and_consecutive_dates(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    first = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2026-12-10",
            "check_out": "2026-12-12",
            "number_of_guests": 1,
            "total_amount": 5000,
        },
    )
    assert first.status_code == 201

    overlap = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2026-12-11",
            "check_out": "2026-12-13",
            "number_of_guests": 1,
            "total_amount": 5000,
        },
    )
    assert overlap.status_code == 409

    consecutive = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2026-12-12",
            "check_out": "2026-12-14",
            "number_of_guests": 1,
            "total_amount": 5000,
        },
    )
    assert consecutive.status_code == 201


def test_booking_validation_rejects_invalid_dates_and_excess_guests(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    invalid_dates = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-01-10",
            "check_out": "2027-01-10",
            "number_of_guests": 1,
            "total_amount": "1200.00",
        },
    )
    excess_guests = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-01-10",
            "check_out": "2027-01-12",
            "number_of_guests": 3,
            "total_amount": "1200.00",
        },
    )
    assert invalid_dates.status_code == 422
    assert excess_guests.status_code == 422


def test_cancelled_booking_does_not_block_availability(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2026-12-20",
            "check_out": "2026-12-22",
            "number_of_guests": 1,
            "total_amount": 5000,
        },
    )
    cancelled = client.post(
        f"/api/v1/properties/{property_id}/bookings/{booking.json()['id']}/cancel",
        headers=headers,
    )
    assert cancelled.status_code == 200
    availability = client.get(
        f"/api/v1/properties/{property_id}/availability",
        headers=headers,
        params={"check_in": "2026-12-20", "check_out": "2026-12-22"},
    )
    assert availability.status_code == 200
    assert availability.json()["available"][0]["id"] == room_id


def test_booking_creates_guest_from_name_and_contact(client):
    headers, property_id, room_id, _guest_id = create_hotel_fixture(client)
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_name": "Walk-in Guest",
            "guest_phone_number": "5551234567",
            "room_id": room_id,
            "check_in": "2027-01-20",
            "check_out": "2027-01-22",
            "number_of_guests": 1,
            "total_amount": 3200,
        },
    )
    assert booking.status_code == 201

    guests = client.get(f"/api/v1/properties/{property_id}/guests", headers=headers)
    assert guests.status_code == 200
    assert any(
        guest["id"] == booking.json()["guest_id"]
        and guest["full_name"] == "Walk-in Guest"
        and guest["phone_number"] == "5551234567"
        for guest in guests.json()
    )


def test_booking_requires_guest_name_and_contact_without_guest_id(client):
    headers, property_id, room_id, _guest_id = create_hotel_fixture(client)
    response = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "room_id": room_id,
            "check_in": "2027-01-20",
            "check_out": "2027-01-22",
            "number_of_guests": 1,
            "total_amount": 3200,
        },
    )
    assert response.status_code == 422


def test_booking_is_checked_out_automatically_on_checkout_date(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    created = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2020-01-01",
            "check_out": "2020-01-02",
            "number_of_guests": 1,
            "total_amount": 2000,
        },
    )
    assert created.status_code == 201
    assert created.json()["status"] == "confirmed"

    booking_list = client.get(f"/api/v1/properties/{property_id}/bookings", headers=headers)
    assert booking_list.status_code == 200
    assert booking_list.json()[0]["status"] == "checked_out"

    availability = client.get(
        f"/api/v1/properties/{property_id}/availability",
        headers=headers,
        params={"check_in": "2020-01-02", "check_out": "2020-01-03"},
    )
    assert availability.status_code == 200
    assert availability.json()["available"][0]["id"] == room_id


def test_booking_automatically_checks_in_and_out_on_scheduled_dates(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    today = date.today()
    check_in = today + timedelta(days=1)
    check_out = today + timedelta(days=2)
    created = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": check_in.isoformat(),
            "check_out": check_out.isoformat(),
            "number_of_guests": 1,
            "total_amount": 2000,
        },
    )
    assert created.status_code == 201
    booking_id = created.json()["id"]
    assert created.json()["status"] == "confirmed"

    before_checkin = client.get(f"/api/v1/properties/{property_id}/bookings", headers=headers)
    assert before_checkin.json()[0]["status"] == "confirmed"
    early_checkin = client.post(
        f"/api/v1/properties/{property_id}/bookings/{booking_id}/check-in",
        headers=headers,
    )
    assert early_checkin.status_code == 409

    updated = client.patch(
        f"/api/v1/properties/{property_id}/bookings/{booking_id}",
        headers=headers,
        json={"check_in": today.isoformat()},
    )
    assert updated.status_code == 200
    on_checkin_date = client.get(f"/api/v1/properties/{property_id}/bookings", headers=headers)
    assert on_checkin_date.json()[0]["status"] == "checked_in"

    updated = client.patch(
        f"/api/v1/properties/{property_id}/bookings/{booking_id}",
        headers=headers,
        json={
            "check_in": (today - timedelta(days=1)).isoformat(),
            "check_out": today.isoformat(),
        },
    )
    assert updated.status_code == 200
    on_checkout_date = client.get(f"/api/v1/properties/{property_id}/bookings", headers=headers)
    assert on_checkout_date.json()[0]["status"] == "checked_out"


def test_resident_capacity_and_move_out(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG House",
            "property_type": "pg",
            "address": "1 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Double Sharing", "max_occupancy": 2},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "201", "room_type_id": room_type.json()["id"], "capacity": 1},
    )
    first = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Resident One",
            "phone_number": "7777777777",
            "room_id": room.json()["id"],
            "occupancy_start": "2026-12-01",
        },
    )
    assert first.status_code == 201
    second = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Resident Two",
            "phone_number": "6666666666",
            "room_id": room.json()["id"],
            "occupancy_start": "2026-12-01",
        },
    )
    assert second.status_code == 409


def test_pg_resident_lifecycle_actions_preserve_status_history(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG Lifecycle",
            "property_type": "pg",
            "address": "2 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Shared", "max_occupancy": 2},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "301", "room_type_id": room_type.json()["id"], "capacity": 2},
    )
    residents = []
    for name in ("Resident One", "Resident Two"):
        response = client.post(
            f"/api/v1/properties/{property_id}/residents",
            headers=headers,
            json={
                "full_name": name,
                "phone_number": "7777777777",
                "room_id": room.json()["id"],
                "occupancy_start": "2020-12-01",
            },
        )
        assert response.status_code == 201
        assert response.json()["agreement_status"] == "confirmed"
        residents.append(response.json())

    moved_in = client.post(
        f"/api/v1/properties/{property_id}/residents/{residents[0]['id']}/move-in",
        headers=headers,
    )
    assert moved_in.status_code == 200
    assert moved_in.json()["agreement_status"] == "moved_in"

    moved_out = client.post(
        f"/api/v1/properties/{property_id}/residents/{residents[0]['id']}/move-out",
        headers=headers,
    )
    assert moved_out.status_code == 200
    assert moved_out.json()["agreement_status"] == "moved_out"
    assert moved_out.json()["is_active"] is False

    cancelled = client.post(
        f"/api/v1/properties/{property_id}/residents/{residents[1]['id']}/cancel",
        headers=headers,
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["agreement_status"] == "cancelled"
    assert cancelled.json()["is_active"] is False

    listed = client.get(f"/api/v1/properties/{property_id}/residents", headers=headers)
    assert {resident["agreement_status"] for resident in listed.json()} == {"moved_out", "cancelled"}


def test_pg_resident_moves_in_automatically_on_occupancy_start(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG Scheduled Move-in",
            "property_type": "pg",
            "address": "3 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Single", "max_occupancy": 1},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "401", "room_type_id": room_type.json()["id"], "capacity": 1},
    )
    resident = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Scheduled Resident",
            "phone_number": "7777777777",
            "room_id": room.json()["id"],
            "occupancy_start": (date.today() + timedelta(days=1)).isoformat(),
        },
    )
    assert resident.status_code == 201
    assert resident.json()["agreement_status"] == "confirmed"

    before_move_in = client.get(f"/api/v1/properties/{property_id}/residents", headers=headers)
    assert before_move_in.json()[0]["agreement_status"] == "confirmed"

    updated = client.patch(
        f"/api/v1/properties/{property_id}/residents/{resident.json()['id']}",
        headers=headers,
        json={"occupancy_start": date.today().isoformat()},
    )
    assert updated.status_code == 200
    on_move_in_date = client.get(f"/api/v1/properties/{property_id}/residents", headers=headers)
    assert on_move_in_date.json()[0]["agreement_status"] == "moved_in"
    assert on_move_in_date.json()[0]["is_active"] is True


def test_apartment_resident_can_be_managed_without_a_room(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "City Apartment",
            "property_type": "apartment",
            "address": "10 Apartment Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    resident_response = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Apartment Resident",
            "phone_number": "5555555555",
            "occupancy_start": "2026-12-01",
        },
    )
    assert resident_response.status_code == 201
    assert resident_response.json()["room_id"] is None

    move_out = client.post(
        f"/api/v1/properties/{property_id}/residents/{resident_response.json()['id']}/move-out",
        headers=headers,
        params={"move_out_date": "2026-12-04"},
    )
    assert move_out.status_code == 200
    assert move_out.json()["is_active"] is False


def test_apartment_room_creation_is_disabled(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Apartment No Rooms",
            "property_type": "apartment",
            "address": "20 Apartment Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Unit", "max_occupancy": 1},
    )
    response = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "A1", "room_type_id": room_type.json()["id"], "capacity": 1},
    )
    assert response.status_code == 409


def test_room_delete_is_allowed_only_without_booking_or_resident_history(client):
    headers, property_id, room_id, _guest_id = create_hotel_fixture(client)
    deleted = client.delete(
        f"/api/v1/properties/{property_id}/rooms/{room_id}",
        headers=headers,
    )
    assert deleted.status_code == 204


def test_room_with_history_cannot_be_deleted(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-01-10",
            "check_out": "2027-01-12",
            "number_of_guests": 1,
            "total_amount": 5000,
        },
    )
    deleted = client.delete(
        f"/api/v1/properties/{property_id}/rooms/{room_id}",
        headers=headers,
    )
    assert deleted.status_code == 409


def test_archived_room_type_cannot_be_assigned_to_new_rooms(client):
    headers, property_id, _room_id, _guest_id = create_hotel_fixture(client)
    room_types = client.get(
        f"/api/v1/properties/{property_id}/room-types?include_archived=true",
        headers=headers,
    )
    room_type_id = room_types.json()[0]["id"]
    archived = client.post(
        f"/api/v1/properties/{property_id}/room-types/{room_type_id}/archive",
        headers=headers,
    )
    assert archived.status_code == 200
    rejected = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "102", "room_type_id": room_type_id, "capacity": 2},
    )
    assert rejected.status_code == 409


def test_room_with_current_booking_cannot_be_archived(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    today = date.today()
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": today.isoformat(),
            "check_out": (today + timedelta(days=1)).isoformat(),
            "number_of_guests": 1,
            "total_amount": "1200.50",
        },
    )
    assert booking.status_code == 201
    assert str(booking.json()["total_amount"]) == "1200.50"
    assert "advance_payment" not in booking.json()

    archived = client.post(
        f"/api/v1/properties/{property_id}/rooms/{room_id}/archive",
        headers=headers,
    )
    assert archived.status_code == 409


def test_resident_allocations_use_exclusive_end_dates(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG Capacity",
            "property_type": "pg",
            "address": "4 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Single", "max_occupancy": 1},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "501", "room_type_id": room_type.json()["id"], "capacity": 1},
    )
    room_id = room.json()["id"]
    today = date.today()
    first = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "First Resident",
            "phone_number": "7777777777",
            "room_id": room_id,
            "occupancy_start": today.isoformat(),
            "occupancy_end": (today + timedelta(days=3)).isoformat(),
        },
    )
    consecutive = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Next Resident",
            "phone_number": "6666666666",
            "room_id": room_id,
            "occupancy_start": (today + timedelta(days=3)).isoformat(),
            "occupancy_end": (today + timedelta(days=5)).isoformat(),
        },
    )
    overlap = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Overlapping Resident",
            "phone_number": "5555555555",
            "room_id": room_id,
            "occupancy_start": (today + timedelta(days=2)).isoformat(),
            "occupancy_end": (today + timedelta(days=4)).isoformat(),
        },
    )
    assert first.status_code == 201
    assert consecutive.status_code == 201
    assert overlap.status_code == 409


def test_archived_property_allows_existing_booking_checkout(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    today = date.today()
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": today.isoformat(),
            "check_out": (today + timedelta(days=1)).isoformat(),
            "number_of_guests": 1,
            "total_amount": "100.00",
        },
    )
    assert booking.status_code == 201
    assert "advance_payment" not in booking.json()
    archived = client.post(f"/api/v1/properties/{property_id}/archive", headers=headers)
    assert archived.status_code == 200

    checked_in = client.post(
        f"/api/v1/properties/{property_id}/bookings/{booking.json()['id']}/check-in",
        headers=headers,
    )
    assert checked_in.status_code == 200
    assert checked_in.json()["status"] == "checked_in"
    checked_out = client.post(
        f"/api/v1/properties/{property_id}/bookings/{booking.json()['id']}/check-out",
        headers=headers,
    )
    assert checked_out.status_code == 200
    assert checked_out.json()["status"] == "checked_out"
    assert checked_out.json()["total_amount"] == booking.json()["total_amount"]
    assert "advance_payment" not in checked_out.json()


def test_pg_rent_payments_use_room_type_rent_and_persist_actions(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG Rent Payments",
            "property_type": "pg",
            "address": "5 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    rental_settings = client.patch(
        f"/api/v1/properties/{property_id}/rental-agreement",
        headers=headers,
        json={"rent_due_day": 15},
    )
    assert rental_settings.status_code == 200

    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Shared", "max_occupancy": 2},
    )
    assert room_type.status_code == 201
    room_type_update = client.patch(
        f"/api/v1/properties/{property_id}/room-types/{room_type.json()['id']}",
        headers=headers,
        json={"monthly_rent": "1250.00"},
    )
    assert room_type_update.status_code == 200
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={
            "identifier": "601",
            "room_type_id": room_type.json()["id"],
            "capacity": 2,
        },
    )
    assert room.status_code == 201

    today = date.today()
    previous_month = date(today.year, today.month, 1) - timedelta(days=1)
    occupancy_start = previous_month.replace(day=1)
    resident = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Rent Resident",
            "phone_number": "7777777777",
            "room_id": room.json()["id"],
            "occupancy_start": occupancy_start.isoformat(),
        },
    )
    assert resident.status_code == 201
    resident_id = resident.json()["id"]

    payments_response = client.get(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments",
        headers=headers,
    )
    assert payments_response.status_code == 200
    payments = payments_response.json()
    assert [(payment["year"], payment["month"]) for payment in payments] == [
        (previous_month.year, previous_month.month),
        (today.year, today.month),
    ]
    assert all(payment["rent_amount"] == "1250.00" for payment in payments)
    assert all(payment["room_type_id"] == room_type.json()["id"] for payment in payments)
    assert all(payment["room_type_name"] == "Shared" for payment in payments)
    previous_payment = payments[0]
    current_payment = payments[1]
    assert previous_payment["status"] == "overdue"
    expected_current_status = (
        "overdue"
        if today > date(today.year, today.month, 15)
        else "due"
    )
    assert current_payment["status"] == expected_current_status

    paid = client.patch(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments/{previous_payment['id']}",
        headers=headers,
        json={"status": "paid"},
    )
    waived = client.patch(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments/{current_payment['id']}",
        headers=headers,
        json={"status": "waived"},
    )
    assert paid.status_code == 200
    assert paid.json()["status"] == "paid"
    assert waived.status_code == 200
    assert waived.json()["status"] == "waived"

    repeated_update = client.patch(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments/{previous_payment['id']}",
        headers=headers,
        json={"status": "waived"},
    )
    assert repeated_update.status_code == 409
    persisted = client.get(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments",
        headers=headers,
    )
    assert [payment["status"] for payment in persisted.json()] == ["paid", "waived"]


def test_apartment_rent_payments_require_configured_rent(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Apartment Rent Payments",
            "property_type": "apartment",
            "address": "6 Apartment Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    today = date.today()
    resident = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "Apartment Resident",
            "phone_number": "6666666666",
            "occupancy_start": date(today.year, today.month, 1).isoformat(),
        },
    )
    assert resident.status_code == 201
    resident_id = resident.json()["id"]

    payments_response = client.get(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments",
        headers=headers,
    )
    assert payments_response.status_code == 200
    payment = payments_response.json()[0]
    assert payment["rent_amount"] is None
    assert payment["status"] == "due"

    unconfigured_update = client.patch(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments/{payment['id']}",
        headers=headers,
        json={"status": "paid"},
    )
    assert unconfigured_update.status_code == 409

    rental_settings = client.patch(
        f"/api/v1/properties/{property_id}/rental-agreement",
        headers=headers,
        json={"rent_due_day": 15, "apartment_monthly_rent": "850.00"},
    )
    assert rental_settings.status_code == 200
    configured_payments = client.get(
        f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments",
        headers=headers,
    )
    assert configured_payments.status_code == 200
    configured_payment = configured_payments.json()[0]
    assert configured_payment["rent_amount"] is None
    expected_status = (
        "overdue"
        if today > date(today.year, today.month, 15)
        else "due"
    )
    assert configured_payment["status"] == expected_status

    new_resident = client.post(
        f"/api/v1/properties/{property_id}/residents",
        headers=headers,
        json={
            "full_name": "New Apartment Resident",
            "phone_number": "5555555555",
            "occupancy_start": date(today.year, today.month, 1).isoformat(),
        },
    )
    assert new_resident.status_code == 201
    new_resident_payments = client.get(
        f"/api/v1/properties/{property_id}/residents/{new_resident.json()['id']}/rent-payments",
        headers=headers,
    )
    assert new_resident_payments.status_code == 200
    assert new_resident_payments.json()[0]["rent_amount"] == "850.00"


def test_hotel_revenue_uses_checked_out_bookings_and_calendar_month_length(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    room_types = client.get(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
    )
    assert room_types.status_code == 200
    room_type_id = room_types.json()[0]["id"]
    updated_type = client.patch(
        f"/api/v1/properties/{property_id}/room-types/{room_type_id}",
        headers=headers,
        json={"default_price": "10.00"},
    )
    assert updated_type.status_code == 200
    updated_room = client.patch(
        f"/api/v1/properties/{property_id}/rooms/{room_id}",
        headers=headers,
        json={"custom_price": "12.50"},
    )
    assert updated_room.status_code == 200

    for year, month, days in (
        (2025, 1, 31),
        (2025, 2, 28),
        (2024, 2, 29),
        (2025, 4, 30),
    ):
        response = client.get(
            f"/api/v1/properties/{property_id}/revenue",
            headers=headers,
            params={"year": year, "month": month},
        )
        assert response.status_code == 200
        assert response.json()["ideal_revenue"] == f"{12.50 * days:.2f}"
        assert response.json()["generated_revenue"] == "0.00"
        assert response.json()["achievement_percentage"] == "0.00"

    booking_ids = []
    today = date.today()
    for offset, amount in (
        (0, "123.45"),
        (1, "50.00"),
        (2, "999.00"),
    ):
        check_in = today + timedelta(days=offset)
        check_out = today + timedelta(days=offset + 1)
        booking = client.post(
            f"/api/v1/properties/{property_id}/bookings",
            headers=headers,
            json={
                "guest_id": guest_id,
                "room_id": room_id,
                "check_in": check_in.isoformat(),
                "check_out": check_out.isoformat(),
                "number_of_guests": 1,
                "total_amount": amount,
            },
        )
        assert booking.status_code == 201
        booking_ids.append(booking.json()["id"])

    for booking_id in booking_ids[:2]:
        checked_in = client.patch(
            f"/api/v1/properties/{property_id}/bookings/{booking_id}",
            headers=headers,
            json={"status": "checked_in"},
        )
        assert checked_in.status_code == 200
        checked_out = client.post(
            f"/api/v1/properties/{property_id}/bookings/{booking_id}/check-out",
            headers=headers,
        )
        assert checked_out.status_code == 200
        assert checked_out.json()["status"] == "checked_out"

    report = client.get(
        f"/api/v1/properties/{property_id}/revenue",
        headers=headers,
        params={"year": today.year, "month": today.month},
    )
    assert report.status_code == 200
    assert report.json()["generated_revenue"] == "173.45"
    assert report.json()["breakdown"][0]["generated_revenue"] == "173.45"
    assert "payment confirmation is not recorded separately" in report.json()["generated_revenue_basis"]


def test_pg_revenue_uses_paid_occupants_and_active_room_capacity(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "PG Revenue",
            "property_type": "pg",
            "address": "7 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    today = date.today()
    start = date(today.year, today.month, 1).isoformat()
    resident_ids = []
    room_type_ids = {}
    for name, rent, identifier, capacity in (
        ("Single", "100.00", "701", 2),
        ("Suite", "200.00", "702", 1),
    ):
        room_type = client.post(
            f"/api/v1/properties/{property_id}/room-types",
            headers=headers,
            json={"name": name, "max_occupancy": capacity},
        )
        assert room_type.status_code == 201
        room_type_id = room_type.json()["id"]
        room_type_ids[name] = room_type_id
        updated_type = client.patch(
            f"/api/v1/properties/{property_id}/room-types/{room_type_id}",
            headers=headers,
            json={"monthly_rent": rent},
        )
        assert updated_type.status_code == 200
        room = client.post(
            f"/api/v1/properties/{property_id}/rooms",
            headers=headers,
            json={"identifier": identifier, "room_type_id": room_type_id, "capacity": capacity},
        )
        assert room.status_code == 201
        number_to_add = 2 if name == "Single" else 1
        for index in range(number_to_add):
            resident = client.post(
                f"/api/v1/properties/{property_id}/residents",
                headers=headers,
                json={
                    "full_name": f"{name} Resident {index + 1}",
                    "phone_number": "7777777777",
                    "room_id": room.json()["id"],
                    "occupancy_start": start,
                },
            )
            assert resident.status_code == 201
            resident_ids.append(resident.json()["id"])

    payment_ids = []
    for resident_id in resident_ids:
        payments = client.get(
            f"/api/v1/properties/{property_id}/residents/{resident_id}/rent-payments",
            headers=headers,
        )
        assert payments.status_code == 200
        payment_ids.append((resident_id, payments.json()[0]))

    paid_response = client.patch(
        f"/api/v1/properties/{property_id}/residents/{payment_ids[0][0]}/rent-payments/{payment_ids[0][1]['id']}",
        headers=headers,
        json={"status": "paid"},
    )
    waived_response = client.patch(
        f"/api/v1/properties/{property_id}/residents/{payment_ids[2][0]}/rent-payments/{payment_ids[2][1]['id']}",
        headers=headers,
        json={"status": "waived"},
    )
    assert paid_response.status_code == 200
    assert waived_response.status_code == 200

    changed_rate = client.patch(
        f"/api/v1/properties/{property_id}/room-types/{room_type_ids['Single']}",
        headers=headers,
        json={"monthly_rent": "125.00"},
    )
    assert changed_rate.status_code == 200

    response = client.get(
        f"/api/v1/properties/{property_id}/revenue",
        headers=headers,
        params={"year": today.year, "month": today.month},
    )
    assert response.status_code == 200
    result = response.json()
    assert result["generated_revenue"] == "125.00"
    assert result["ideal_revenue"] == "450.00"
    assert result["achievement_percentage"] == "27.78"
    by_name = {item["category"]: item for item in result["breakdown"]}
    assert by_name["Single"]["generated_revenue"] == "125.00"
    assert by_name["Single"]["ideal_revenue"] == "250.00"
    assert by_name["Single"]["active_capacity"] == 2
    assert by_name["Suite"]["generated_revenue"] == "0.00"
    assert by_name["Suite"]["ideal_revenue"] == "200.00"
    assert result["trend"][today.month - 1]["generated_revenue"] == "125.00"
    assert result["trend"][today.month - 1]["ideal_revenue"] == "450.00"
    unchanged_payment = client.get(
        f"/api/v1/properties/{property_id}/residents/{payment_ids[0][0]}/rent-payments",
        headers=headers,
    )
    assert unchanged_payment.status_code == 200
    assert unchanged_payment.json()[0]["rent_amount"] == "100.00"


def test_revenue_reports_missing_ideal_prices_and_is_owner_scoped(client):
    headers, hotel_id, _, _ = create_hotel_fixture(client)
    other_registration = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Revenue Other", "email": "revenue-other@example.com", "password": "password123"},
    )
    assert other_registration.status_code == 201
    other_login = client.post(
        "/api/v1/auth/login",
        json={"email": "revenue-other@example.com", "password": "password123"},
    )
    other_headers = {"Authorization": f"Bearer {other_login.json()['access_token']}"}
    forbidden = client.get(f"/api/v1/properties/{hotel_id}/revenue", headers=other_headers)
    assert forbidden.status_code == 404

    pg = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Unpriced PG",
            "property_type": "pg",
            "address": "8 PG Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = pg.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Unpriced type", "max_occupancy": 2},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "801", "room_type_id": room_type.json()["id"], "capacity": 2},
    )
    assert room.status_code == 201
    response = client.get(
        f"/api/v1/properties/{property_id}/revenue",
        headers=headers,
        params={"year": date.today().year, "month": date.today().month},
    )
    assert response.status_code == 200
    assert response.json()["generated_revenue"] == "0.00"
    assert response.json()["ideal_revenue"] is None
    assert response.json()["achievement_percentage"] is None
    assert response.json()["missing_price_items"] == ["Unpriced type"]


def test_apartment_annual_revenue_sums_only_paid_rent_records(client):
    headers = register_and_login(client)
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Apartment Revenue",
            "property_type": "apartment",
            "address": "9 Apartment Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    today = date.today()
    rent_settings = client.patch(
        f"/api/v1/properties/{property_id}/rental-agreement",
        headers=headers,
        json={"rent_due_day": 1, "apartment_monthly_rent": "500.00"},
    )
    assert rent_settings.status_code == 200
    resident_ids = []
    for name in ("Annual Resident One", "Annual Resident Two"):
        resident = client.post(
            f"/api/v1/properties/{property_id}/residents",
            headers=headers,
            json={
                "full_name": name,
                "phone_number": "5555555555",
                "occupancy_start": date(today.year, 1, 1).isoformat(),
            },
        )
        assert resident.status_code == 201
        resident_ids.append(resident.json()["id"])

    first_payments = client.get(
        f"/api/v1/properties/{property_id}/residents/{resident_ids[0]}/rent-payments",
        headers=headers,
    )
    second_payments = client.get(
        f"/api/v1/properties/{property_id}/residents/{resident_ids[1]}/rent-payments",
        headers=headers,
    )
    assert first_payments.status_code == second_payments.status_code == 200
    first_rows = first_payments.json()
    current_period_payment = next(
        payment for payment in second_payments.json()
        if payment["year"] == today.year and payment["month"] == today.month
    )
    january = next(
        payment for payment in first_rows
        if payment["year"] == today.year and payment["month"] == 1
    )
    paid = client.patch(
        f"/api/v1/properties/{property_id}/residents/{resident_ids[0]}/rent-payments/{january['id']}",
        headers=headers,
        json={"status": "paid"},
    )
    current_paid = client.patch(
        f"/api/v1/properties/{property_id}/residents/{resident_ids[1]}/rent-payments/{current_period_payment['id']}",
        headers=headers,
        json={"status": "paid"},
    )
    assert paid.status_code == current_paid.status_code == 200

    response = client.get(
        f"/api/v1/properties/{property_id}/revenue",
        headers=headers,
        params={"year": today.year},
    )
    assert response.status_code == 200
    result = response.json()
    assert result["generated_revenue"] == "1000.00"
    assert result["ideal_revenue"] == "6000.00"
    assert result["breakdown"][0]["generated_revenue"] == "1000.00"
    assert len(result["trend"]) == 5
    assert result["trend"][-1]["year"] == today.year


def test_booking_rejects_removed_advance_payment_field(client):
    headers, property_id, room_id, guest_id = create_hotel_fixture(client)
    response = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-03-10",
            "check_out": "2027-03-12",
            "number_of_guests": 1,
            "total_amount": "1250.00",
            "advance_payment": "200.00",
        },
    )
    assert response.status_code == 422
