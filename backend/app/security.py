"""Password hashing and session token helpers (spec Part 13)."""

from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError, InvalidHashError

from .config import settings
from .models import UserSession, utcnow

# Argon2id — memory-hard, resistant to GPU cracking. Single, tuned instance.
_hasher = PasswordHasher(time_cost=2, memory_cost=64 * 1024, parallelism=2)


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    try:
        return _hasher.check_needs_rehash(password_hash)
    except InvalidHashError:
        return True


def create_session(db, user: User) -> str:
    """Create a server-side session; returns the raw token (stored hashed)."""
    token = secrets.token_urlsafe(32)
    db.add(
        UserSession(
            token_hash=hash_token(token),
            user_id=user.id,
            expires_at=utcnow() + timedelta(hours=settings.session_ttl_hours),
        )
    )
    db.commit()
    return token


def hash_token(token: str) -> str:
    """Session tokens are stored as SHA-256 — a DB leak cannot be replayed."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def get_session_user(db, token: str | None) -> User | None:
    """Resolve a session token to an active, unexpired user."""
    if not token:
        return None
    row = db.get(UserSession, hash_token(token))
    if row is None or row.revoked_at is not None:
        return None
    expires = row.expires_at
    if expires.tzinfo is None:
        from datetime import timezone
        expires = expires.replace(tzinfo=timezone.utc)
    if expires < utcnow():
        return None
    if not row.user.is_active:
        return None
    return row.user


def revoke_session(db, token: str | None) -> None:
    if not token:
        return
    row = db.get(UserSession, hash_token(token))
    if row is not None and row.revoked_at is None:
        row.revoked_at = utcnow()
        db.commit()


def revoke_all_sessions(db, user_id: int) -> None:
    from sqlalchemy import update

    db.execute(
        update(UserSession)
        .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=utcnow())
    )
    db.commit()
