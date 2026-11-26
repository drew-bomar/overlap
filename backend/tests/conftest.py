import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.db import Base, get_db
from app.main import app

# tests use their own database so they never touch your dev data
TEST_URL = make_url(settings.database_url).set(database="overlap_test")


@pytest.fixture(scope="session")
def engine():
    admin = create_engine(
        TEST_URL.set(database="postgres"), isolation_level="AUTOCOMMIT"
    )
    with admin.connect() as conn:
        exists = conn.scalar(
            text("SELECT 1 FROM pg_database WHERE datname = 'overlap_test'")
        )
        if not exists:
            conn.execute(text("CREATE DATABASE overlap_test"))
    admin.dispose()
    engine = create_engine(TEST_URL)
    yield engine
    engine.dispose()


@pytest.fixture
def client(engine):
    # fresh tables for every test
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    TestSession = sessionmaker(bind=engine)

    def override_get_db():
        with TestSession() as db:
            yield db

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()
