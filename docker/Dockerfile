FROM python:3.15-slim@sha256:b70a7fb3e60ceaf202ec9643be7d05cfddd334840ec58c54cda64242d743e41d

WORKDIR /app

# Install uv
COPY --from=ghcr.io/astral-sh/uv:0.13.7@sha256:96f40d3904aad8d0bd010539001d36c8e2188b981e1334471a90c4a1d93bb490 /uv /usr/local/bin/uv

# Copy dependency files
COPY pyproject.toml uv.lock ./

# Install dependencies
RUN uv sync --no-dev --frozen

# Copy source code
COPY src/ ./src/

# Copy Alembic so a Kubernetes migration Job / initContainer can run
# `alembic upgrade head` from the image itself (compose bind-mounts these into the
# one-shot `migrate` service; a cluster Job has no bind mount — faza6 §F / Decision #15).
COPY alembic/ ./alembic/
COPY alembic.ini ./alembic.ini

ENV UV_NO_SYNC=1 UV_CACHE_DIR=/tmp/uv PYTHONDONTWRITEBYTECODE=1
USER 10001:10001

# Expose port
EXPOSE 8000

# Run FastAPI. `--app-dir src` puts src on sys.path so the codebase's bare
# imports (`from application...`, `from infrastructure...`) resolve.
CMD ["/app/.venv/bin/uvicorn", "presentation.api.main:app", "--app-dir", "src", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
