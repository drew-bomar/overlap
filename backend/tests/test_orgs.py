from fastapi.testclient import TestClient

from app.main import app


def register(client, name):
    r = client.post(
        "/api/auth/register",
        json={
            "email": f"{name}@example.com",
            "display_name": name,
            "password": "longenough1",
        },
    )
    assert r.status_code == 201


def make_org(client):
    r = client.post("/api/orgs", json={"name": "Acme"})
    assert r.status_code == 201
    return r.json()["id"]


def second_user(client):
    # separate client = separate cookie jar = a different logged-in person
    other = TestClient(app)
    register(other, "bob")
    return other


def test_creator_is_admin(client):
    register(client, "alice")
    make_org(client)
    assert client.get("/api/orgs").json() == [
        {"id": 1, "name": "Acme", "role": "admin"}
    ]


def test_invite_link_flow(client):
    register(client, "alice")
    org_id = make_org(client)
    code = client.post(f"/api/orgs/{org_id}/invites").json()["code"]

    bob = second_user(client)
    assert bob.get(f"/api/invites/{code}").json()["org_name"] == "Acme"
    assert bob.post(f"/api/invites/{code}/accept").status_code == 200
    assert bob.post(f"/api/invites/{code}/accept").status_code == 200  # reusable
    assert bob.get("/api/orgs").json()[0]["role"] == "member"
    # members can't make invites
    assert bob.post(f"/api/orgs/{org_id}/invites").status_code == 403


def test_outsiders_get_404(client):
    register(client, "alice")
    org_id = make_org(client)
    bob = second_user(client)
    assert bob.get(f"/api/orgs/{org_id}/repos").status_code == 404
    assert bob.post(f"/api/orgs/{org_id}/tokens").status_code == 404


def test_bad_invite_code(client):
    register(client, "alice")
    assert client.post("/api/invites/nope/accept").status_code == 404


def test_token_shown_once_and_revocable(client):
    register(client, "alice")
    org_id = make_org(client)
    r = client.post(f"/api/orgs/{org_id}/tokens")
    assert r.status_code == 201
    token = r.json()["token"]
    assert token.startswith("ovl_") and r.json()["prefix"] == token[:8]

    listed = client.get(f"/api/orgs/{org_id}/tokens").json()
    assert len(listed) == 1 and "token" not in listed[0]

    token_id = listed[0]["id"]
    assert client.delete(f"/api/orgs/{org_id}/tokens/{token_id}").status_code == 204
    assert client.get(f"/api/orgs/{org_id}/tokens").json()[0]["revoked_at"]


def test_connect_repo_normalizes(client):
    register(client, "alice")
    org_id = make_org(client)
    url = f"/api/orgs/{org_id}/repos"
    r = client.post(url, json={"remote": "git@github.com:drewbomar/overlap-demo.git"})
    assert r.json()["remote"] == "github.com/drewbomar/overlap-demo"
    # same repo in a different URL form is a duplicate
    dup = client.post(url, json={"remote": "https://github.com/drewbomar/overlap-demo"})
    assert dup.status_code == 409
    assert client.post(url, json={"remote": "nonsense"}).status_code == 422
