"""ReplayJob entity: a thin, behavior-free audit record of a manual replay.

Links the original delivery to the new one a replay produced, plus who triggered
it. Written once by the ReplayDelivery use case and never mutated — the audit
trail the phase requires (who replayed what, when).
"""

from dataclasses import dataclass, field
from datetime import datetime, UTC
from uuid import UUID, uuid4


@dataclass
class ReplayJob:
    workspace_id: UUID
    actor_user_id: UUID
    original_delivery_id: UUID
    new_delivery_id: UUID
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
