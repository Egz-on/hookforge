"""Database session dependency — one session per request (commit at the boundary)."""

from __future__ import annotations

from collections.abc import AsyncGenerator

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from infrastructure.database.connection import Database


async def get_db_session(request: Request) -> AsyncGenerator[AsyncSession]:
    """Yield a request-scoped session from the app-state Database.

    `Database.get_session` commits on success and rolls back on error, so the
    whole request is one transaction (this is what makes register atomic).
    """
    db: Database = request.app.state.db
    async for session in db.get_session():
        yield session
