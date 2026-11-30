"""Integration tests for document deletion (EO-010).

Verifies that DELETE /documents/:id:
  - marks all versions DELETED
  - removes all DocumentChunks
  - cancels non-terminal ProcessingJobs
  - makes the document unreachable via all other endpoints
  - removes every version's file from storage (best effort)
"""

import uuid
from unittest.mock import patch

import pytest
from sqlalchemy import select, update

from app.models.base import (
    Document,
    DocumentChunk,
    DocumentVersion,
    ProcessingJob,
)
from tests.fixtures.auth import TEST_PROJECT_ID
from tests.helpers.files import docx_upload


@pytest.fixture(autouse=True)
def storage_delete():
    """Stands in for storage deletes, so no test here touches a real bucket."""
    with patch("app.services.storage.delete_object") as delete_object:
        yield delete_object


def _docx_file(name: str = "test.docx") -> dict:
    return docx_upload(name, "Hello ExtendOut Portal")


async def _upload(client, title: str = "Doc", project_id: str = TEST_PROJECT_ID) -> str:
    """Upload a document and return its id."""
    with (
        patch("app.services.storage.upload_bytes"),
        patch("app.services.storage.delete_object"),
    ):
        r = await client.post(
            "/documents",
            files=_docx_file(),
            data={"title": title, "project_id": project_id},
        )
    assert r.status_code == 202
    return r.json()["id"]


# ── Cascade effects ────────────────────────────────────────────────────────────


async def test_delete_removes_document(auth_client, db):
    doc_id = await _upload(auth_client)

    r = await auth_client.delete(f"/documents/{doc_id}")
    assert r.status_code == 204

    db.expire_all()
    result = await db.execute(select(Document).where(Document.id == uuid.UUID(doc_id)))
    assert result.scalar_one_or_none() is None


async def test_delete_removes_all_versions(auth_client, db):
    doc_id = await _upload(auth_client)

    r = await auth_client.delete(f"/documents/{doc_id}")
    assert r.status_code == 204

    db.expire_all()
    result = await db.execute(
        select(DocumentVersion).where(DocumentVersion.document_id == uuid.UUID(doc_id))
    )
    assert result.scalars().all() == []


async def test_delete_removes_all_chunks(auth_client, db):
    doc_id = await _upload(auth_client)

    result = await db.execute(
        select(DocumentVersion.id).where(
            DocumentVersion.document_id == uuid.UUID(doc_id)
        )
    )
    version_id = result.scalar_one()

    # Insert a chunk so there is something to delete.
    db.add(
        DocumentChunk(
            document_version_id=version_id,
            chunk_index=0,
            content="Test chunk",
            embedding=[0.0] * 1536,
            token_count=3,
        )
    )
    await db.commit()

    r = await auth_client.delete(f"/documents/{doc_id}")
    assert r.status_code == 204

    db.expire_all()
    result = await db.execute(
        select(DocumentChunk).where(DocumentChunk.document_version_id == version_id)
    )
    assert result.scalars().all() == []


async def test_delete_removes_processing_jobs(auth_client, db):
    doc_id = await _upload(auth_client)

    result = await db.execute(
        select(DocumentVersion.id).where(
            DocumentVersion.document_id == uuid.UUID(doc_id)
        )
    )
    version_id = result.scalar_one()

    r = await auth_client.delete(f"/documents/{doc_id}")
    assert r.status_code == 204

    db.expire_all()
    result = await db.execute(
        select(ProcessingJob).where(ProcessingJob.document_version_id == version_id)
    )
    assert result.scalar_one_or_none() is None


async def test_delete_removes_completed_job(auth_client, db):
    doc_id = await _upload(auth_client)

    result = await db.execute(
        select(ProcessingJob.id)
        .join(DocumentVersion)
        .where(DocumentVersion.document_id == uuid.UUID(doc_id))
    )
    job_id = result.scalar_one()

    # Mark the job COMPLETE before deleting.
    await db.execute(
        update(ProcessingJob)
        .where(ProcessingJob.id == job_id)
        .values(status="COMPLETE")
    )
    await db.commit()

    await auth_client.delete(f"/documents/{doc_id}")

    db.expire_all()
    result = await db.execute(select(ProcessingJob).where(ProcessingJob.id == job_id))
    assert result.scalar_one_or_none() is None


# ── Endpoint visibility after deletion ────────────────────────────────────────


async def test_deleted_doc_not_in_list(auth_client):
    doc_id = await _upload(auth_client, title="ToHide")

    await auth_client.delete(f"/documents/{doc_id}")

    r = await auth_client.get("/documents")
    assert r.status_code == 200
    assert doc_id not in [d["id"] for d in r.json()["items"]]


async def test_deleted_doc_get_returns_404(auth_client):
    doc_id = await _upload(auth_client)
    await auth_client.delete(f"/documents/{doc_id}")

    r = await auth_client.get(f"/documents/{doc_id}")
    assert r.status_code == 404


async def test_deleted_doc_patch_returns_404(auth_client):
    doc_id = await _upload(auth_client)
    await auth_client.delete(f"/documents/{doc_id}")

    r = await auth_client.patch(f"/documents/{doc_id}", json={"title": "New"})
    assert r.status_code == 404


async def test_deleted_doc_second_delete_returns_404(auth_client):
    doc_id = await _upload(auth_client)
    await auth_client.delete(f"/documents/{doc_id}")

    r = await auth_client.delete(f"/documents/{doc_id}")
    assert r.status_code == 404


async def test_delete_unknown_doc_returns_404(auth_client):
    r = await auth_client.delete(f"/documents/{uuid.uuid4()}")
    assert r.status_code == 404


async def test_delete_requires_auth(client):
    r = await client.delete(f"/documents/{uuid.uuid4()}")
    assert r.status_code == 401


# ── Permission checks ──────────────────────────────────────────────────────────


async def test_non_member_cannot_delete_doc(auth_client, admin_client, make_project):
    outsider_project = await make_project(member=None)
    doc_id = await _upload(admin_client, project_id=outsider_project)

    # Not a member of the project: the document is invisible (and undeletable).
    r = await auth_client.delete(f"/documents/{doc_id}")
    assert r.status_code == 404


async def test_admin_can_delete_doc_in_any_project(admin_client, make_project):
    outsider_project = await make_project(member=None)
    doc_id = await _upload(admin_client, project_id=outsider_project)

    r = await admin_client.delete(f"/documents/{doc_id}")
    assert r.status_code == 204


# ── Multi-version document ─────────────────────────────────────────────────────


async def test_delete_removes_all_versions_and_chunks(auth_client, db):
    """Multiple versions: all marked DELETED, all chunks removed."""
    with (
        patch("app.services.storage.upload_bytes"),
        patch("app.services.storage.delete_object"),
    ):
        r = await auth_client.post(
            "/documents",
            files=_docx_file(),
            data={"title": "MultiVer", "project_id": TEST_PROJECT_ID},
        )
        doc_id = r.json()["id"]

        # Upload a second version.
        r2 = await auth_client.post(
            f"/documents/{doc_id}/versions",
            files=docx_upload("v2.docx", "Hello ExtendOut Portal, version two"),
        )
    assert r2.status_code == 202

    result = await db.execute(
        select(DocumentVersion.id).where(
            DocumentVersion.document_id == uuid.UUID(doc_id)
        )
    )
    version_ids = result.scalars().all()
    assert len(version_ids) == 2

    # Insert a chunk for each version.
    for vid in version_ids:
        db.add(
            DocumentChunk(
                document_version_id=vid,
                chunk_index=0,
                content="chunk",
                embedding=[0.0] * 1536,
                token_count=1,
            )
        )
    await db.commit()

    await auth_client.delete(f"/documents/{doc_id}")

    db.expire_all()
    result = await db.execute(
        select(DocumentVersion).where(DocumentVersion.document_id == uuid.UUID(doc_id))
    )
    assert result.scalars().all() == []

    for vid in version_ids:
        result = await db.execute(
            select(DocumentChunk).where(DocumentChunk.document_version_id == vid)
        )
        assert result.scalars().all() == []


# ── Files in storage ──────────────────────────────────────────────────────────


async def _version_keys(db, doc_id: str) -> set[str]:
    result = await db.execute(
        select(DocumentVersion.storage_key).where(
            DocumentVersion.document_id == uuid.UUID(doc_id)
        )
    )
    return set(result.scalars().all())


async def test_delete_removes_every_versions_file(auth_client, db, storage_delete):
    doc_id = await _upload(auth_client)
    with patch("app.services.storage.upload_bytes"):
        r = await auth_client.post(
            f"/documents/{doc_id}/versions",
            files=docx_upload("v2.docx", "Hello ExtendOut Portal, version two"),
        )
    assert r.status_code == 202
    keys = await _version_keys(db, doc_id)
    assert len(keys) == 2

    r = await auth_client.delete(f"/documents/{doc_id}")

    assert r.status_code == 204
    assert {c.args[0] for c in storage_delete.call_args_list} == keys


async def test_delete_leaves_other_documents_files(auth_client, db, storage_delete):
    kept = await _upload(auth_client, title="Kept")
    with patch("app.services.storage.upload_bytes"):
        r = await auth_client.post(
            "/documents",
            files=docx_upload("doomed.docx", "Different content, not a duplicate"),
            data={"title": "Doomed", "project_id": TEST_PROJECT_ID},
        )
    assert r.status_code == 202
    doomed = r.json()["id"]
    kept_keys = await _version_keys(db, kept)

    await auth_client.delete(f"/documents/{doomed}")

    deleted = {c.args[0] for c in storage_delete.call_args_list}
    assert deleted and not deleted & kept_keys


async def test_delete_succeeds_when_storage_is_down(auth_client, db, storage_delete):
    """The document is gone even if its file can't be removed right now."""
    doc_id = await _upload(auth_client)
    storage_delete.side_effect = RuntimeError("storage down")

    r = await auth_client.delete(f"/documents/{doc_id}")

    assert r.status_code == 204
    db.expire_all()
    assert await db.get(Document, uuid.UUID(doc_id)) is None
