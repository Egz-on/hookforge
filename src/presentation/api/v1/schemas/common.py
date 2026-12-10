"""Shared response schemas."""

from __future__ import annotations

from pydantic import BaseModel


class ErrorResponse(BaseModel):
    """Uniform error body: human-readable `detail` + machine-readable `code`."""

    detail: str
    code: str
