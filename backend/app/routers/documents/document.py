import asyncio
import uuid

import structlog
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.dependencies import get_current_user, get_db
from app.models.base import (
    Document,
    DocumentChunk,
    DocumentVersion,
    ProcessingJob,
    User,
)
from app.schemas.documents import (
    DocumentDetailResponse,
    DocumentResponse,
    DocumentUpdateRequest,
)
from app.services import storage
from app.services.permissions import document_access_filters

router = APIRouter(tags=["documents"])
logger = structlog.get_logger(__name__)


@router.get("/{document_id}", response_model=DocumentDetailResponse)
async def get_document(
    document_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentDetailResponse:
    result = await db.execute(
        select(Document)
        .where(Document.id == document_id)
        .where(*document_access_filters(current_user))
        .options(selectinload(Document.versions))
    )
    doc = result.scalar_one_or_none()
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    return DocumentDetailResponse.model_validate(doc)


@router.patch("/{document_id}", response_model=DocumentResponse)
async def update_document(
    document_id: uuid.UUID,
    body: DocumentUpdateRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentResponse:
    result = await db.execute(
        select(Document)
        .where(Document.id == document_id)
        .where(*document_access_filters(current_user))
    )
    doc = result.scalar_one_or_none()
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    doc.title = body.title
    await db.commit()
    return DocumentResponse.model_validate(doc)


@router.delete("/{document_id}", status_code=204)
async def delete_document(
    document_id: uuid.UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    result = await db.execute(
        select(Document)
        .where(Document.id == document_id)
        .where(*document_access_filters(current_user))
    )
    doc = result.scalar_one_or_none()
    if doc is None:
        raise HTTPException(status_code=404, detail="Document not found")
    request.state.audit_project_id = doc.project_id
    request.state.audit_details = {"title": doc.title}

    # Subquery: all version IDs for this document.
    version_ids_stmt = select(DocumentVersion.id).where(
        DocumentVersion.document_id == document_id
    )
    # Every version's file, removed from storage once the rows are gone.
    storage_keys = (
        (
            await db.execute(
                select(DocumentVersion.storage_key).where(
                    DocumentVersion.document_id == document_id
                )
            )
        )
        .scalars()
        .all()
    )

    # Delete children in FK-dependency order before deleting parent rows.

    # 1. Chunks (FK → versions)
    await db.execute(
        delete(DocumentChunk).where(
            DocumentChunk.document_version_id.in_(version_ids_stmt)
        )
    )

    # 2. Processing jobs (FK → versions)
    await db.execute(
        delete(ProcessingJob).where(
            ProcessingJob.document_version_id.in_(version_ids_stmt)
        )
    )

    # 3. Versions (FK → document)
    await db.execute(
        delete(DocumentVersion).where(DocumentVersion.document_id == document_id)
    )

    # 4. Document.
    await db.execute(delete(Document).where(Document.id == document_id))

    await db.commit()

    # Best effort, after the commit: a file left behind is only wasted space
    # (nothing points to it any more); deleting first could leave rows
    # pointing at missing files if the commit failed. The hourly backup keeps
    # its copies for BACKUP_KEEP_DELETED_DAYS (app/backup_bucket.py).
    loop = asyncio.get_running_loop()
    for key in storage_keys:
        try:
            await loop.run_in_executor(None, storage.delete_object, key)
        except Exception:
            logger.warning(
                "document_file_delete_failed", storage_key=key, exc_info=True
            )
    logger.info(
        "document_deleted", document_id=str(document_id), files=len(storage_keys)
    )
    return Response(status_code=204)
