from datetime import date, datetime

from app.schemas.document import OccupantDocumentCreate
from app.api.v1.documents import add_months, add_year


def register_and_login(client, email="documents-owner@example.com"):
    registered = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Document Owner", "email": email, "password": "password123"},
    )
    assert registered.status_code == 201
    logged_in = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    assert logged_in.status_code == 200
    return {"Authorization": f"Bearer {logged_in.json()['access_token']}"}


def create_hotel(client, headers):
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Local Documents Hotel",
            "property_type": "hotel",
            "address": "1 Main Road",
            "city": "Test City",
            "state": "Test State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    assert property_response.status_code == 201
    property_id = property_response.json()["id"]
    room_type = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Standard", "max_occupancy": 2, "default_price": 1000},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "101", "room_type_id": room_type.json()["id"], "capacity": 2},
    )
    guest = client.post(
        f"/api/v1/properties/{property_id}/guests",
        headers=headers,
        json={"full_name": "Test Guest", "phone_number": "9999999999"},
    )
    assert room.status_code == 201 and guest.status_code == 201
    return property_id, room.json()["id"], guest.json()["id"]


def test_local_document_metadata_is_owner_scoped(client):
    headers = register_and_login(client)
    property_id, _, guest_id = create_hotel(client, headers)
    relative_path = f"Local-Documents-Hotel-{property_id.replace('-', '')}/Customers/Test-Guest-{guest_id.replace('-', '')}/id.pdf"
    created = client.post(
        f"/api/v1/properties/{property_id}/documents",
        headers=headers,
        json={
            "guest_id": guest_id,
            "original_filename": "identity.pdf",
            "content_type": "application/pdf",
            "file_size": 1200,
            "relative_path": relative_path,
        },
    )
    assert created.status_code == 201
    assert created.json()["status"] == "active"
    assert created.json()["relative_path"] == relative_path

    listed = client.get("/api/v1/documents", headers=headers)
    assert listed.status_code == 200
    assert len(listed.json()) == 1

    other_headers = register_and_login(client, "another-owner@example.com")
    assert client.get("/api/v1/documents", headers=other_headers).json() == []
    assert client.patch(
        f"/api/v1/documents/{created.json()['id']}/deleted", headers=other_headers
    ).status_code == 404


def test_document_metadata_rejects_invalid_extension_and_traversal():
    base = {
        "guest_id": "a7b65a43-65d0-4f4c-a6ab-7bb8fdc5eaa1",
        "original_filename": "identity.pdf",
        "content_type": "application/pdf",
        "file_size": 1200,
        "relative_path": "property-123/Customers/guest-123/id.pdf",
    }
    OccupantDocumentCreate.model_validate(base)
    try:
        OccupantDocumentCreate.model_validate({**base, "relative_path": "../outside/id.pdf"})
        assert False, "Path traversal should be rejected"
    except ValueError:
        pass
    try:
        OccupantDocumentCreate.model_validate({**base, "original_filename": "identity.png"})
        assert False, "Mismatched extension should be rejected"
    except ValueError:
        pass


def test_cancelled_booking_sets_one_month_document_retention(client):
    headers = register_and_login(client)
    property_id, room_id, guest_id = create_hotel(client, headers)
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room_id,
            "check_in": "2027-01-10",
            "check_out": "2027-01-12",
            "number_of_guests": 1,
            "total_amount": 2000,
        },
    )
    assert booking.status_code == 201
    relative_path = f"Local-Documents-Hotel-{property_id.replace('-', '')}/Customers/Test-Guest-{guest_id.replace('-', '')}/id.png"
    document = client.post(
        f"/api/v1/properties/{property_id}/documents",
        headers=headers,
        json={
            "guest_id": guest_id,
            "original_filename": "identity.png",
            "content_type": "image/png",
            "file_size": 1200,
            "relative_path": relative_path,
        },
    )
    assert document.status_code == 201
    assert client.get("/api/v1/documents", headers=headers).json()[0]["retention_deadline"] is None

    cancelled = client.post(
        f"/api/v1/properties/{property_id}/bookings/{booking.json()['id']}/cancel",
        headers=headers,
    )
    assert cancelled.status_code == 200
    cancelled_date = datetime.fromisoformat(cancelled.json()["cancelled_at"].replace("Z", "+00:00")).date()
    expected = add_months(cancelled_date, 1).isoformat()
    assert client.get("/api/v1/documents", headers=headers).json()[0]["retention_deadline"] == expected


def test_retention_calendar_calculations():
    assert add_months(date(2026, 1, 31), 1) == date(2026, 2, 28)
    assert add_year(date(2024, 2, 29)) == date(2025, 2, 28)


def test_flat_customer_named_document_path_is_accepted(client):
    headers = register_and_login(client, "flat-path-owner@example.com")
    property_id, _, guest_id = create_hotel(client, headers)
    relative_path = f"Local-Documents-Hotel-{property_id.replace('-', '')}/Customers/Test-Guest-identity.pdf"
    created = client.post(
        f"/api/v1/properties/{property_id}/documents",
        headers=headers,
        json={
            "guest_id": guest_id,
            "original_filename": "identity.pdf",
            "content_type": "application/pdf",
            "file_size": 1200,
            "relative_path": relative_path,
        },
    )
    assert created.status_code == 201
    assert created.json()["relative_path"] == relative_path
