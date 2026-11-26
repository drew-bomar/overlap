from fastapi.testclient import TestClient

from app.main import app

NEW_USER = {
    "email": "Drew@Example.com",
    "display_name": "Drew",
    "password": "longenough1",
}


def test_register_logs_you_in(client):
    r = client.post("/api/auth/register", json=NEW_USER)
    assert r.status_code == 201
    assert r.json()["email"] == "drew@example.com"
    assert "password_hash" not in r.json()
    assert "HttpOnly" in r.headers["set-cookie"]
    assert client.get("/api/auth/me").status_code == 200


def test_me_requires_login(client):
    assert client.get("/api/auth/me").status_code == 401


def test_duplicate_email_rejected(client):
    client.post("/api/auth/register", json=NEW_USER)
    r = client.post("/api/auth/register", json=NEW_USER)
    assert r.status_code == 409


def test_short_password_rejected(client):
    r = client.post("/api/auth/register", json={**NEW_USER, "password": "short"})
    assert r.status_code == 422


def test_login_checks_password(client):
    client.post("/api/auth/register", json=NEW_USER)
    client.post("/api/auth/logout")
    bad = client.post(
        "/api/auth/login", json={"email": NEW_USER["email"], "password": "wrong-one"}
    )
    assert bad.status_code == 401
    good = client.post(
        "/api/auth/login",
        json={"email": "drew@example.com", "password": NEW_USER["password"]},
    )
    assert good.status_code == 200


def test_logout_kills_old_cookie(client):
    client.post("/api/auth/register", json=NEW_USER)
    old_token = client.cookies["overlap_session"]
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401
    replay = TestClient(app, cookies={"overlap_session": old_token})
    assert replay.get("/api/auth/me").status_code == 401
