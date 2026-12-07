"""Authentication routes (spec Part 13)."""

from __future__ import annotations

from fastapi import APIRouter, Cookie, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import AuditLog, Student, User
from ..schemas import CurrentUser, LoginRequest
from ..security import create_session, get_session_user, revoke_session, verify_password

router = APIRouter(prefix="/api/auth")

COOKIE_NAME = "dotset_session"


def _cookie_kwargs() -> dict:
    return {
        "key": COOKIE_NAME,
        "httponly": True,
        "samesite": "lax",
        "secure": settings.secure_cookies,
        "max_age": settings.session_ttl_hours * 3600,
        "path": "/",
    }


def current_user(
    db: Session = Depends(get_db),
    dotset_session: str | None = Cookie(default=None),
) -> User:
    """Dependency: requires a valid session."""
    user = get_session_user(db, dotset_session)
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return user


def optional_user(
    db: Session = Depends(get_db),
    dotset_session: str | None = Cookie(default=None),
) -> User | None:
    return get_session_user(db, dotset_session)


def _to_current_user(user: User) -> CurrentUser:
    roll_no = None
    if user.student is not None:
        roll_no = user.student.roll_no
    return CurrentUser(
        id=user.id,
        email=user.email,
        role=user.role.value,
        display_name=user.display_name,
        student_roll_no=roll_no,
    )


@router.post("/login", response_model=CurrentUser)
def login(payload: LoginRequest, response: Response, db: Session = Depends(get_db)) -> CurrentUser:
    user = db.execute(select(User).where(User.email == payload.email.strip().lower())).scalar_one_or_none()
    # Constant-ish behaviour on unknown email to avoid user enumeration.
    if user is None or not user.is_active or not verify_password(user.password_hash, payload.password):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    # Audited atomically with the session row (create_session commits both).
    db.add(
        AuditLog(
            actor_id=user.id,
            actor_email=user.email,
            action="login",
            entity="users",
            entity_id=str(user.id),
        )
    )
    token = create_session(db, user)
    response.set_cookie(value=token, **_cookie_kwargs())
    return _to_current_user(user)


@router.post("/logout")
def logout(
    response: Response,
    db: Session = Depends(get_db),
    dotset_session: str | None = Cookie(default=None),
) -> dict:
    actor = get_session_user(db, dotset_session)
    if actor is not None:
        # Audited atomically with the revocation (revoke_session commits both).
        db.add(
            AuditLog(
                actor_id=actor.id,
                actor_email=actor.email,
                action="logout",
                entity="users",
                entity_id=str(actor.id),
            )
        )
    revoke_session(db, dotset_session)
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me", response_model=CurrentUser)
def me(user: User = Depends(current_user)) -> CurrentUser:
    return _to_current_user(user)


@router.get("/me/dashboard")
def my_dashboard(db: Session = Depends(get_db), user: User = Depends(current_user)) -> dict:
    """Student dashboard payload — own data only (spec Part 9.8)."""
    if user.student is None:
        raise HTTPException(status_code=404, detail="No student profile linked to this account")

    from ..routers.public import get_student

    profile = get_student(user.student.roll_no, db)
    return {
        "profile": profile.model_dump(mode="json"),
        "role": user.role.value,
    }
