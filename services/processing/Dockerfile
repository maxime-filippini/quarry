# syntax=docker/dockerfile:1

# Quarry processing container. Cloudflare Containers run linux/amd64, so build
# with `docker build --platform linux/amd64 .` (see README.md).

ARG PYTHON_IMAGE=python:3.12-slim

FROM ghcr.io/astral-sh/uv:0.9.21 AS uv

# --- Build: resolve the locked dependencies into /app/.venv ------------------
FROM ${PYTHON_IMAGE} AS builder

# git: tail-lib is a git dependency, and its build reads its version from git.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

COPY --from=uv /uv /bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv

WORKDIR /app

# Dependencies first, in their own layer: code changes don't reinstall them.
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

# Then the project itself, installed as a regular (non-editable) package.
COPY src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-editable

# --- Runtime: the venv on a clean base, without uv, git or the sources -------
FROM ${PYTHON_IMAGE}

RUN useradd --system --uid 10001 --no-create-home app

# Same path as in the builder: the venv's interpreter links are absolute.
COPY --from=builder /app/.venv /app/.venv

ENV PATH=/app/.venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

USER app
EXPOSE 8080

CMD ["uvicorn", "quarry_processing.app:app", "--host", "0.0.0.0", "--port", "8080"]
