from datetime import date, datetime, time, timedelta, timezone
from uuid import UUID

from sqlalchemy import func, select

from app.api.v1 import documents as document_api
from app.api.v1 import properties as property_api
from app.core.database import get_db
from app.models.document import DocumentDeletionAudit, OccupantDocument
from app.models.occupancy import Booking
from app.services.document_retention import recalculate_document_retention
from app.services.document_storage import LocalDocumentStorage


def register_owner(client, email="documents-owner@example.com"):
    client.post(
        "/api/v1/auth/register",
        json={"full_name": "Document Owner", "email": email, "password": "password123"},
    )
    login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def create_hotel_and_guest(client, headers):
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Documents Hotel",
            "property_type": "hotel",
            "address": "1 Guest Road",
            "city": "City",
            "state": "State",
            "country": "India",
            "postal_code": "123456",
            "contact_number": "9999999999",
        },
    )
    property_id = property_response.json()["id"]
    guest_response = client.post(
        f"/api/v1/properties/{property_id}/guests",
        headers=headers,
        json={"full_name": "Hotel Guest", "phone_number": "8888888888"},
    )
    return property_id, guest_response.json()["id"]


def upload_pdf(client, headers, property_id, guest_id):
    return client.post(
        f"/api/v1/properties/{property_id}/occupant-documents/guests/{guest_id}",
        headers=headers,
        files=[("files", ("identity.pdf", b"%PDF-1.7 private document", "application/pdf"))],
    )


def test_guest_documents_are_private_validated_and_deletable(client, monkeypatch, tmp_path):
    storage = LocalDocumentStorage(str(tmp_path))
    monkeypatch.setattr(document_api, "_storage", lambda: storage)
    headers = register_owner(client)
    property_id, guest_id = create_hotel_and_guest(client, headers)

    uploaded = upload_pdf(client, headers, property_id, guest_id)
    assert uploaded.status_code == 201
    result = uploaded.json()
    assert len(result["uploaded"]) == 1
    document = result["uploaded"][0]
    assert document["status"] == "active"
    assert "storage_key" not in document

    listed = client.get(
        f"/api/v1/properties/{property_id}/occupant-documents/guests/{guest_id}",
        headers=headers,
    )
    assert listed.status_code == 200
    assert listed.json()[0]["id"] == document["id"]

    content = client.get(
        f"/api/v1/properties/{property_id}/occupant-documents/documents/{document['id']}/content",
        headers=headers,
    )
    assert content.status_code == 200
    assert content.content == b"%PDF-1.7 private document"
    assert content.headers["cache-control"] == "private, no-store"

    other_headers = register_owner(client, "other-documents-owner@example.com")
    denied = client.get(
        f"/api/v1/properties/{property_id}/occupant-documents/documents/{document['id']}/content",
        headers=other_headers,
    )
    assert denied.status_code == 404

    held = client.patch(
        f"/api/v1/properties/{property_id}/occupant-documents/{document['id']}/retention",
        headers=headers,
        json={"legal_hold": True},
    )
    assert held.status_code == 200
    blocked_delete = client.delete(
        f"/api/v1/properties/{property_id}/occupant-documents/{document['id']}",
        headers=headers,
    )
    assert blocked_delete.status_code == 409

    invalid = client.post(
        f"/api/v1/properties/{property_id}/occupant-documents/guests/{guest_id}",
        headers=headers,
        files=[("files", ("identity.pdf", b"not a pdf", "application/pdf"))],
    )
    assert invalid.status_code == 415

    released = client.patch(
        f"/api/v1/properties/{property_id}/occupant-documents/{document['id']}/retention",
        headers=headers,
        json={"legal_hold": False},
    )
    assert released.status_code == 200
    deleted = client.delete(
        f"/api/v1/properties/{property_id}/occupant-documents/{document['id']}",
        headers=headers,
    )
    assert deleted.status_code == 204
    assert client.get(
        f"/api/v1/properties/{property_id}/occupant-documents/guests/{guest_id}",
        headers=headers,
    ).json() == []


def test_resident_documents_can_be_uploaded_for_apartments(client, monkeypatch, tmp_path):
    storage = LocalDocumentStorage(str(tmp_path))
    monkeypatch.setattr(document_api, "_storage", lambda: storage)
    headers = register_owner(client, "apartment-documents-owner@example.com")
    property_response = client.post(
        "/api/v1/properties",
        headers=headers,
        json={
            "name": "Documents Apartment",
            "property_type": "apartment",
            "address": "2 Resident Road",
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
            "phone_number": "8888888888",
            "occupancy_start": date.today().isoformat(),
        },
    )
    resident_id = resident_response.json()["id"]

    uploaded = client.post(
        f"/api/v1/properties/{property_id}/occupant-documents/residents/{resident_id}",
        headers=headers,
        files=[("files", ("resident.png", b"\x89PNG\r\n\x1a\nimage data", "image/png"))],
    )
    assert uploaded.status_code == 201
    document = uploaded.json()["uploaded"][0]
    assert document["resident_id"] == resident_id
    assert document["guest_id"] is None


def test_document_retention_notices_then_deletes_after_grace(client, monkeypatch, tmp_path):
    storage = LocalDocumentStorage(str(tmp_path))
    monkeypatch.setattr(document_api, "_storage", lambda: storage)
    monkeypatch.setattr(property_api, "create_document_storage", lambda: storage)
    headers = register_owner(client, "retention-owner@example.com")
    property_id, guest_id = create_hotel_and_guest(client, headers)

    rooms = client.post(
        f"/api/v1/properties/{property_id}/room-types",
        headers=headers,
        json={"name": "Standard", "max_occupancy": 2, "default_price": "100.00"},
    )
    room = client.post(
        f"/api/v1/properties/{property_id}/rooms",
        headers=headers,
        json={"identifier": "101", "room_type_id": rooms.json()["id"], "capacity": 2},
    )
    checkout = date.today() + timedelta(days=400)
    booking = client.post(
        f"/api/v1/properties/{property_id}/bookings",
        headers=headers,
        json={
            "guest_id": guest_id,
            "room_id": room.json()["id"],
            "check_in": (checkout - timedelta(days=2)).isoformat(),
            "check_out": checkout.isoformat(),
            "number_of_guests": 1,
            "total_amount": 200,
        },
    )
    assert booking.status_code == 201
    uploaded = upload_pdf(client, headers, property_id, guest_id).json()["uploaded"][0]

    db_generator = client.app.dependency_overrides[get_db]()
    db = next(db_generator)
    try:
        db_booking = db.get(Booking, UUID(booking.json()["id"]))
        db_booking.status = "checked_out"
        db.commit()

        try:
            retention_deadline = checkout.replace(year=checkout.year + 1)
        except ValueError:
            retention_deadline = checkout.replace(year=checkout.year + 1, day=28)
        deadline_time = datetime.combine(retention_deadline, time.min, tzinfo=timezone.utc)
        recalculate_document_retention(db, deadline_time + timedelta(days=1))
        current = db.get(OccupantDocument, UUID(uploaded["id"]))
        assert current is not None
        assert current.retention_notice_sent_at is not None
        assert current.scheduled_deletion_at.replace(tzinfo=timezone.utc) == deadline_time + timedelta(days=30)

        notices = client.get(
            f"/api/v1/properties/{property_id}/occupant-documents/retention-notices",
            headers=headers,
        )
        assert notices.status_code == 200
        assert notices.json()[0]["document_id"] == uploaded["id"]

        extension = deadline_time + timedelta(days=100)
        extended = client.patch(
            f"/api/v1/properties/{property_id}/occupant-documents/{uploaded['id']}/retention",
            headers=headers,
            json={"retention_extension_until": extension.isoformat()},
        )
        assert extended.status_code == 200
        db.refresh(current)
        recalculate_document_retention(db, deadline_time + timedelta(days=31))
        assert db.get(OccupantDocument, UUID(uploaded["id"])) is not None
        recalculate_document_retention(db, extension + timedelta(days=31))
        assert db.get(OccupantDocument, UUID(uploaded["id"])) is None
        audit_count = db.scalar(
            select(func.count()).select_from(DocumentDeletionAudit).where(
                DocumentDeletionAudit.document_id == UUID(uploaded["id"])
            )
        )
        assert audit_count == 1
    finally:
        db_generator.close()


def test_failed_upload_and_delete_can_be_retried(client, monkeypatch, tmp_path):
    class TemporarilyFailingStorage(LocalDocumentStorage):
        fail_put = True
        fail_delete = True

        def put(self, key, content, content_type):
            if self.fail_put:
                self.fail_put = False
                raise OSError("temporary write failure")
            super().put(key, content, content_type)

        def delete(self, key):
            if self.fail_delete:
                self.fail_delete = False
                raise OSError("temporary delete failure")
            super().delete(key)

    storage = TemporarilyFailingStorage(str(tmp_path))
    monkeypatch.setattr(document_api, "_storage", lambda: storage)
    headers = register_owner(client, "retry-documents-owner@example.com")
    property_id, guest_id = create_hotel_and_guest(client, headers)

    failed_upload = upload_pdf(client, headers, property_id, guest_id)
    failed_document = failed_upload.json()["failed"][0]
    listing_url = f"/api/v1/properties/{property_id}/occupant-documents/guests/{guest_id}"
    pending = client.get(listing_url, headers=headers).json()[0]
    assert pending["status"] == "pending_upload"

    retried = client.put(
        f"/api/v1/properties/{property_id}/occupant-documents/{failed_document['document_id']}/retry-upload",
        headers=headers,
        files={"file": ("identity.pdf", b"%PDF-1.7 private document", "application/pdf")},
    )
    assert retried.status_code == 200
    assert retried.json()["status"] == "active"

    failed_delete = client.delete(
        f"/api/v1/properties/{property_id}/occupant-documents/{failed_document['document_id']}",
        headers=headers,
    )
    assert failed_delete.status_code == 503
    queued = client.get(listing_url, headers=headers).json()[0]
    assert queued["status"] == "pending_delete"
    assert queued["pending_delete_reason"] == "owner_request"

    retried_delete = client.delete(
        f"/api/v1/properties/{property_id}/occupant-documents/{failed_document['document_id']}",
        headers=headers,
    )
    assert retried_delete.status_code == 204


def test_property_deletion_removes_document_storage_before_records(client, monkeypatch, tmp_path):
    storage = LocalDocumentStorage(str(tmp_path))
    monkeypatch.setattr(document_api, "_storage", lambda: storage)
    monkeypatch.setattr(property_api, "create_document_storage", lambda: storage)
    headers = register_owner(client, "delete-documents-owner@example.com")
    property_id, guest_id = create_hotel_and_guest(client, headers)
    upload_pdf(client, headers, property_id, guest_id)
    assert any(path.is_file() for path in tmp_path.rglob("*"))

    removed = client.delete(f"/api/v1/properties/{property_id}", headers=headers)
    assert removed.status_code == 204
    assert client.get(f"/api/v1/properties/{property_id}", headers=headers).status_code == 404
    assert client.get(
        f"/api/v1/properties/{property_id}/occupant-documents/guests/{guest_id}",
        headers=headers,
    ).status_code == 404
    assert not any(path.is_file() for path in tmp_path.rglob("*"))
