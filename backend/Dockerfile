# Build context is the repo root, so the image can include agent-kit/ for the installer.
FROM python:3.13-slim
COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /bin/uv

WORKDIR /app/backend
# dependencies first: this layer is cached until pyproject/uv.lock change
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/ ./
COPY agent-kit/ /app/agent-kit/

ENV PATH="/app/backend/.venv/bin:$PATH"
EXPOSE 8000
# apply any new migrations, then serve
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips='*'"]
