"""Declarative base — the single `metadata` every ORM model registers on.

Alembic's `target_metadata` points at `Base.metadata`, so every model module
must be imported before autogenerate runs (see `alembic/env.py`).
"""

from __future__ import annotations

from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Shared declarative base for all SQLAlchemy models."""
