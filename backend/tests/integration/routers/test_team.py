"""Integration tests for the team router and project membership endpoints."""

import uuid

import pytest
from sqlalchemy import delete, select

from app.models.base import Document, ProjectMember, User
from app.services.email import outbox_key
from tests.fixtures.auth import TEST_PROJECT_ID, UNKNOWN_PROJECT_ID


@pytest.fixture
async def make_user(db):
    """Factory: make_user(role, projects=[...]) -> User. Cleaned up afterwards."""
    created: list[uuid.UUID] = []

    async def _make(
        role: str = "client",
        projects: tuple[int, ...] = (),
        name: str | None = "",
        email: str | None = None,
    ) -> User:
        user = User(
            email=email or f"team+{uuid.uuid4().hex[:8]}@example.com",
            name=f"Team {role}" if name == "" else name,
            role=role,
        )
        db.add(user)
        await db.flush()
        for project_id in projects:
            db.add(ProjectMember(project_id=project_id, user_id=user.id))
        await db.commit()
        await db.refresh(user)
        created.append(user.id)
        return user

    yield _make

    if created:
        await db.execute(delete(User).where(User.id.in_(created)))
        await db.commit()


# ── GET /team ─────────────────────────────────────────────────────────────────


async def test_team_requires_auth(client):
    assert (await client.get("/team")).status_code == 401


async def test_non_admin_cannot_list_team(auth_client):
    assert (await auth_client.get("/team")).status_code == 403


async def test_admin_sees_everyone_with_projects(admin_client, make_user, make_project):
    other_project = await make_project(member=None)
    loner = await make_user("client")
    member = await make_user("builder", projects=(TEST_PROJECT_ID, other_project))

    by_id = {m["id"]: m for m in (await admin_client.get("/team")).json()["members"]}
    assert by_id[str(loner.id)]["project_ids"] == []
    assert by_id[str(member.id)]["project_ids"] == sorted(
        [TEST_PROJECT_ID, other_project]
    )


async def test_team_search_role_and_sorting(admin_client, make_user):
    # A word no other user in the shared test database has.
    tag = f"zq{uuid.uuid4().hex[:8]}"
    await make_user("client", name=f"bea {tag}")
    await make_user("builder", name=f"Adam {tag}")
    await make_user("client", name=None, email=f"carl.{tag}@example.com")
    await make_user("admin", name="Someone Else")

    resp = await admin_client.get("/team", params={"search": tag.upper()})
    assert resp.status_code == 200
    body = resp.json()
    # A–Z ignoring case; no name sorts by email.
    assert [m["name"] or m["email"] for m in body["members"]] == [
        f"Adam {tag}",
        f"bea {tag}",
        f"carl.{tag}@example.com",
    ]
    # Counts follow the search but not the role filter.
    assert body["counts"] == {"all": 3, "admin": 0, "builder": 1, "client": 2}

    clients = (
        await admin_client.get("/team", params={"search": tag, "role": "client"})
    ).json()
    assert [m["role"] for m in clients["members"]] == ["client", "client"]
    assert clients["counts"]["all"] == 3

    # Every word must match, in the name or the email.
    both = (await admin_client.get("/team", params={"search": f"bea {tag}"})).json()
    assert [m["name"] for m in both["members"]] == [f"bea {tag}"]
    email = (await admin_client.get("/team", params={"search": f"carl.{tag}@"})).json()
    assert len(email["members"]) == 1


async def test_team_search_treats_wildcards_as_text(admin_client, make_user):
    tag = f"zq{uuid.uuid4().hex[:8]}"
    await make_user("client", name=f"{tag} 100%")
    await make_user("client", name=f"{tag} 1000")

    body = (await admin_client.get("/team", params={"search": f"{tag} 100%"})).json()
    assert [m["name"] for m in body["members"]] == [f"{tag} 100%"]
    assert (await admin_client.get("/team", params={"search": f"{tag} _"})).json()[
        "members"
    ] == []


async def test_team_rejects_unknown_role_and_long_search(admin_client):
    assert (await admin_client.get("/team", params={"role": "boss"})).status_code == 422
    resp = await admin_client.get("/team", params={"search": "a" * 321})
    assert resp.status_code == 422


# ── PATCH /team/{user_id} ─────────────────────────────────────────────────────


async def test_admin_changes_role(admin_client, make_user):
    user = await make_user("client")
    response = await admin_client.patch(f"/team/{user.id}", json={"role": "builder"})
    assert response.status_code == 200
    assert response.json()["role"] == "builder"


async def test_admin_cannot_change_own_role(admin_client, admin_user):
    response = await admin_client.patch(
        f"/team/{admin_user.id}", json={"role": "client"}
    )
    assert response.status_code == 400


async def test_invalid_role_rejected(admin_client, make_user):
    user = await make_user("client")
    response = await admin_client.patch(f"/team/{user.id}", json={"role": "owner"})
    assert response.status_code == 422


async def test_non_admin_cannot_change_role(auth_client, make_user):
    user = await make_user("client")
    response = await auth_client.patch(f"/team/{user.id}", json={"role": "admin"})
    assert response.status_code == 403


async def test_change_role_unknown_user(admin_client):
    response = await admin_client.patch(
        f"/team/{uuid.uuid4()}", json={"role": "client"}
    )
    assert response.status_code == 404


# ── Project members ───────────────────────────────────────────────────────────


async def test_non_admin_cannot_list_project_members(auth_client):
    response = await auth_client.get(f"/projects/{TEST_PROJECT_ID}/members")
    assert response.status_code == 403


async def test_admin_lists_project_members(admin_client, test_user):
    response = await admin_client.get(f"/projects/{TEST_PROJECT_ID}/members")
    assert response.status_code == 200
    assert str(test_user.id) in [m["id"] for m in response.json()]


async def test_list_members_unknown_project(admin_client):
    response = await admin_client.get(f"/projects/{UNKNOWN_PROJECT_ID}/members")
    assert response.status_code == 404


async def test_admin_adds_and_removes_member(admin_client, make_user, make_project):
    project = await make_project(member=None)
    user = await make_user("builder")

    added = await admin_client.post(
        f"/projects/{project}/members", json={"user_id": str(user.id)}
    )
    assert added.status_code == 201
    assert added.json()["id"] == str(user.id)

    duplicate = await admin_client.post(
        f"/projects/{project}/members", json={"user_id": str(user.id)}
    )
    assert duplicate.status_code == 409

    members = (await admin_client.get(f"/projects/{project}/members")).json()
    assert [m["id"] for m in members] == [str(user.id)]

    removed = await admin_client.delete(f"/projects/{project}/members/{user.id}")
    assert removed.status_code == 204
    assert (await admin_client.get(f"/projects/{project}/members")).json() == []

    again = await admin_client.delete(f"/projects/{project}/members/{user.id}")
    assert again.status_code == 404


async def test_add_member_unknown_user_or_project(admin_client, make_project):
    project = await make_project(member=None)
    unknown_user = await admin_client.post(
        f"/projects/{project}/members", json={"user_id": str(uuid.uuid4())}
    )
    assert unknown_user.status_code == 404

    unknown_project = await admin_client.post(
        f"/projects/{UNKNOWN_PROJECT_ID}/members", json={"user_id": str(uuid.uuid4())}
    )
    assert unknown_project.status_code == 404


async def test_non_admin_cannot_manage_members(auth_client, make_user):
    user = await make_user("client")
    add = await auth_client.post(
        f"/projects/{TEST_PROJECT_ID}/members", json={"user_id": str(user.id)}
    )
    assert add.status_code == 403
    remove = await auth_client.delete(f"/projects/{TEST_PROJECT_ID}/members/{user.id}")
    assert remove.status_code == 403


# ── No public sign-up ─────────────────────────────────────────────────────────


async def test_public_registration_removed(client):
    response = await client.post(
        "/auth/register",
        json={"email": "x@example.com", "role": "admin"},
    )
    assert response.status_code == 404


# ── POST /team (admin creates a user) ─────────────────────────────────────────


@pytest.fixture
async def created_emails(db):
    """Emails of users created via POST /team; deleted after the test."""
    emails: list[str] = []
    yield emails
    if emails:
        await db.execute(delete(User).where(User.email.in_(emails)))
        await db.commit()


async def test_admin_creates_user_who_can_log_in(
    admin_client, client, created_emails, redis
):
    email = f"new+{uuid.uuid4().hex[:8]}@example.com"
    created_emails.append(email)
    response = await admin_client.post(
        "/team",
        # No password: they log in with an emailed code. Email is stored lowercase.
        json={"email": f" {email.upper()} ", "role": "builder", "name": " Bob "},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["email"] == email
    assert body["name"] == "Bob"
    assert body["role"] == "builder"
    assert body["project_ids"] == []

    listed = [m["email"] for m in (await admin_client.get("/team")).json()["members"]]
    assert email in listed

    sent = await client.post("/auth/request-code", json={"email": email})
    assert sent.status_code == 202
    code = (await redis.get(outbox_key(email))).decode()
    login = await client.post("/auth/verify-code", json={"email": email, "code": code})
    assert login.status_code == 200


async def test_create_user_duplicate_email(admin_client, test_user):
    response = await admin_client.post(
        "/team",
        # Matched case-insensitively.
        json={"email": test_user.email.upper(), "role": "client"},
    )
    assert response.status_code == 409


async def test_create_user_validation(admin_client):
    email = f"bad+{uuid.uuid4().hex[:8]}@example.com"
    for bad in (
        {"email": email, "role": "owner"},
        {"email": "", "role": "client"},
        {"role": "client"},
    ):
        response = await admin_client.post("/team", json=bad)
        assert response.status_code == 422, bad


async def _membership_ids(db, email: str) -> list[int]:
    rows = await db.scalars(
        select(ProjectMember.project_id)
        .join(User, User.id == ProjectMember.user_id)
        .where(User.email == email)
    )
    return sorted(rows.all())


async def test_create_user_with_projects(
    admin_client, db, make_project, created_emails
):
    other = await make_project(member=None)
    email = f"new+{uuid.uuid4().hex[:8]}@example.com"
    created_emails.append(email)
    response = await admin_client.post(
        "/team",
        # Duplicates are ignored.
        json={
            "email": email,
            "role": "client",
            "project_ids": [TEST_PROJECT_ID, other, other],
        },
    )
    assert response.status_code == 201
    assert sorted(response.json()["project_ids"]) == sorted([TEST_PROJECT_ID, other])
    assert await _membership_ids(db, email) == sorted([TEST_PROJECT_ID, other])


async def test_create_user_with_unknown_project_creates_nothing(
    admin_client, db, created_emails
):
    email = f"new+{uuid.uuid4().hex[:8]}@example.com"
    created_emails.append(email)
    response = await admin_client.post(
        "/team",
        json={
            "email": email,
            "role": "builder",
            "project_ids": [TEST_PROJECT_ID, UNKNOWN_PROJECT_ID],
        },
    )
    assert response.status_code == 422
    assert "no longer exists" in response.json()["detail"]
    assert await db.scalar(select(User.id).where(User.email == email)) is None


async def test_create_admin_ignores_projects(admin_client, db, created_emails):
    email = f"new+{uuid.uuid4().hex[:8]}@example.com"
    created_emails.append(email)
    response = await admin_client.post(
        "/team",
        json={"email": email, "role": "admin", "project_ids": [TEST_PROJECT_ID]},
    )
    assert response.status_code == 201
    assert response.json()["project_ids"] == []
    assert await _membership_ids(db, email) == []


async def test_non_admin_cannot_create_user(auth_client):
    response = await auth_client.post(
        "/team",
        json={"email": "x@example.com", "role": "admin"},
    )
    assert response.status_code == 403


# ── PATCH /team/{user_id} (edit details) ──────────────────────────────────────


async def test_admin_edits_name_and_email(admin_client, make_user):
    user = await make_user("client")
    new_email = f"edited+{uuid.uuid4().hex[:8]}@example.com"
    response = await admin_client.patch(
        f"/team/{user.id}", json={"name": "  New Name ", "email": f" {new_email} "}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "New Name"
    assert body["email"] == new_email
    assert body["role"] == "client"


async def test_admin_clears_name(admin_client, make_user):
    user = await make_user("client")
    response = await admin_client.patch(f"/team/{user.id}", json={"name": ""})
    assert response.status_code == 200
    assert response.json()["name"] is None


async def test_edit_email_taken(admin_client, make_user, test_user):
    user = await make_user("client")
    response = await admin_client.patch(
        f"/team/{user.id}", json={"email": test_user.email}
    )
    assert response.status_code == 409


async def test_admin_can_edit_own_details_but_not_role(admin_client, admin_user):
    response = await admin_client.patch(
        f"/team/{admin_user.id}", json={"name": "Boss", "role": "admin"}
    )
    assert response.status_code == 200
    assert response.json()["name"] == "Boss"


async def test_edit_email_is_stored_lowercase_and_checked_case_insensitively(
    admin_client, make_user, test_user
):
    user = await make_user("client")
    taken = await admin_client.patch(
        f"/team/{user.id}", json={"email": test_user.email.upper()}
    )
    assert taken.status_code == 409

    new_email = f"Mixed+{uuid.uuid4().hex[:8]}@Example.com"
    response = await admin_client.patch(f"/team/{user.id}", json={"email": new_email})
    assert response.status_code == 200
    assert response.json()["email"] == new_email.lower()


async def test_password_field_is_ignored(admin_client, make_user):
    user = await make_user("client")
    response = await admin_client.patch(
        f"/team/{user.id}", json={"password": "NewPassword1"}
    )
    assert response.status_code == 200
    assert "password" not in response.json()


async def test_non_admin_cannot_edit(auth_client, make_user):
    user = await make_user("client")
    response = await auth_client.patch(f"/team/{user.id}", json={"name": "x"})
    assert response.status_code == 403


# ── DELETE /team/{user_id} ────────────────────────────────────────────────────


async def test_admin_deletes_user(admin_client, db, make_user, make_project):
    project_id = await make_project(member=None)
    user = await make_user("builder", projects=(project_id,))
    document = Document(
        title="Kept", owner_id=user.id, source_type="upload", project_id=project_id
    )
    db.add(document)
    await db.commit()
    document_id, user_id = document.id, user.id

    response = await admin_client.delete(f"/team/{user_id}")
    assert response.status_code == 204

    db.expire_all()
    assert await db.scalar(select(User.id).where(User.id == user_id)) is None
    assert (
        await db.scalar(
            select(ProjectMember.user_id).where(ProjectMember.user_id == user_id)
        )
        is None
    )
    # Their documents stay in the project, without an owner.
    kept = await db.get(Document, document_id)
    assert kept is not None and kept.owner_id is None
    listed = [m["id"] for m in (await admin_client.get("/team")).json()["members"]]
    assert str(user_id) not in listed

    await db.delete(kept)
    await db.commit()


async def test_admin_cannot_delete_self(admin_client, admin_user):
    assert (await admin_client.delete(f"/team/{admin_user.id}")).status_code == 400


async def test_delete_unknown_user(admin_client):
    assert (await admin_client.delete(f"/team/{uuid.uuid4()}")).status_code == 404


async def test_non_admin_cannot_delete(auth_client, make_user):
    user = await make_user("client")
    assert (await auth_client.delete(f"/team/{user.id}")).status_code == 403
