#!/usr/bin/env python3
"""Simulator: fake developers whose "agents" report activity to Overlap like real hooks.

It sends Claude Code-shaped hook JSON through the real /api/ingest endpoint, so the
adapter and ingest code run exactly as they do for live sessions. Scenarios overlap on
purpose (several touch shop/billing.py) so the analyst has conflicts to find.

    uv run python scripts/simulate.py                 # run until Ctrl-C
    uv run python scripts/simulate.py --once --speed 20
    uv run python scripts/simulate.py --url http://<ec2-host>   # against the server

First run creates the "Sim Team" org with users sim-alice, sim-bob, ... (password
"simulate123") and prints an invite link so you can join it with your own account.
"""

import argparse
import hashlib
import json
import random
import threading
import time
import urllib.error
import urllib.request
import uuid
from http.cookiejar import CookieJar

REMOTE = "git@github.com:drew-bomar/overlap-demo.git"
ORG_NAME = "Sim Team"
PASSWORD = "simulate123"
DEVS = ["alice", "bob", "carol", "dave", "erin"]
PUSH_CHANCE = 0.4  # how often a session pushes at the end

# what `git ls-files` would print in the fake devs' clones, for the repository map
REPO_FILES = [
    ".github/workflows/ci.yml",
    ".gitignore",
    "README.md",
    "pyproject.toml",
    "api/__init__.py",
    "api/routes.py",
    "api/client.py",
    "api/webhooks.py",
    "docs/architecture.md",
    "docs/billing.md",
    "docs/refunds.md",
    "infra/Dockerfile",
    "infra/compose.yml",
    "infra/terraform/main.tf",
    "infra/terraform/variables.tf",
    "shop/__init__.py",
    "shop/billing.py",
    "shop/cart.py",
    "shop/catalog.py",
    "shop/refunds.py",
    "shop/users.py",
    "shop/payments/__init__.py",
    "shop/payments/gateway.py",
    "shop/payments/retry.py",
    "shop/payments/invoices.py",
    "tests/__init__.py",
    "tests/test_shop.py",
    "tests/test_refunds.py",
    "tests/test_payments.py",
    "tests/fixtures/orders.json",
]

# goal, branch, files read, files edited, test command; billing/cart overlap on purpose
SCENARIOS = [
    (
        "Add discount codes to checkout",
        "feat/discounts",
        ["shop/cart.py", "tests/test_shop.py"],
        ["shop/billing.py", "tests/test_shop.py"],
        "python3 -m unittest",
    ),
    (
        "Support refunds for past charges",
        "feat/refunds",
        ["shop/billing.py", "shop/users.py"],
        ["shop/billing.py", "shop/refunds.py", "tests/test_refunds.py"],
        "python3 -m unittest tests.test_refunds",
    ),
    (
        "Cap quantity per SKU in the cart",
        "feat/cart-limits",
        ["shop/catalog.py"],
        ["shop/cart.py", "tests/test_shop.py"],
        "python3 -m unittest",
    ),
    (
        "Change tax to depend on the customer's state",
        "feat/state-tax",
        ["shop/users.py", "shop/cart.py"],
        ["shop/billing.py", "shop/users.py"],
        "python3 -m unittest -v",
    ),
    (
        "Add product categories to the catalog",
        "feat/categories",
        ["shop/cart.py"],
        ["shop/catalog.py", "README.md"],
        "python3 -m unittest",
    ),
    (
        "Retry failed invoice payments",
        "feat/invoice-retries",
        ["shop/payments/gateway.py", "docs/billing.md"],
        [
            "shop/payments/retry.py",
            "shop/payments/invoices.py",
            "tests/test_payments.py",
        ],
        "python3 -m pytest tests/test_payments.py",
    ),
]


class Client:
    """Tiny JSON-over-HTTP client with its own cookie jar (one per fake user)."""

    def __init__(self, base_url):
        """Remember the server URL and start with no cookies."""
        self.base_url = base_url.rstrip("/")
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(CookieJar())
        )

    def call(self, method, path, body=None, token=None):
        """Send one request and return (status, parsed JSON or None); HTTP errors are returned, not raised."""
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        request = urllib.request.Request(
            self.base_url + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers=headers,
            method=method,
        )
        try:
            with self.opener.open(request, timeout=10) as response:
                text = response.read().decode()
                return response.status, json.loads(text) if text else None
        except urllib.error.HTTPError as err:
            return err.code, None


def sign_in(client, name):
    """Log in as sim-<name>, registering the account the first time."""
    creds = {"email": "sim-{}@example.com".format(name), "password": PASSWORD}
    status, _ = client.call("POST", "/api/auth/login", creds)
    if status != 200:
        status, _ = client.call(
            "POST",
            "/api/auth/register",
            dict(creds, display_name="sim-" + name),
        )
        if status != 201:
            raise SystemExit("Could not sign in sim-{} (HTTP {})".format(name, status))


def setup(base_url, devs):
    """Make sure the Sim Team org exists with every fake dev in it and the demo repo connected.

    Returns one fresh API token per dev, plus an invite link for a real person to join.
    """
    admin = Client(base_url)
    sign_in(admin, devs[0])
    _, orgs = admin.call("GET", "/api/orgs")
    org = next((o for o in orgs if o["name"] == ORG_NAME), None)
    if org is None:
        _, org = admin.call("POST", "/api/orgs", {"name": ORG_NAME})
    org_id = org["id"]
    admin.call("POST", "/api/orgs/{}/repos".format(org_id), {"remote": REMOTE})
    _, invite = admin.call("POST", "/api/orgs/{}/invites".format(org_id))

    tokens = {}
    for name in devs:
        client = admin if name == devs[0] else Client(base_url)
        if client is not admin:
            sign_in(client, name)
            client.call("POST", "/api/invites/{}/accept".format(invite["code"]))
        _, created = client.call("POST", "/api/orgs/{}/tokens".format(org_id))
        tokens[name] = created["token"]
    return tokens, invite["code"]


class FakeAgent:
    """One developer's coding agent: emits hook events for a session of a few turns."""

    def __init__(self, base_url, name, token, speed):
        """Set up identity, a fake clone path, and how fast to replay events."""
        self.client = Client(base_url)
        self.name = name
        self.token = token
        self.speed = speed
        self.root = "/Users/sim-{}/code/overlap-demo".format(name)
        self.session_id = None
        self.git = None

    def pause(self, low=0.5, high=3.0):
        """Sleep a random, speed-scaled amount so events trickle in like a real agent."""
        time.sleep(random.uniform(low, high) / self.speed)

    def send(self, hook, **fields):
        """POST one Claude Code-shaped hook event to /api/ingest."""
        payload = dict(
            session_id=self.session_id,
            hook_event_name=hook,
            cwd=self.root,
            **fields,
        )
        body = {"agent_kind": "claude_code", "git": self.git, "payload": payload}
        if hook == "SessionStart":
            body["repo_files"] = REPO_FILES  # the real hook runs `git ls-files`
        self.client.call("POST", "/api/ingest", body, token=self.token)

    def tool(self, prompt_id, name, tool_input, changed_files=None):
        """Send the PreToolUse / PostToolUse pair for one tool call."""
        fields = dict(
            prompt_id=prompt_id,
            tool_name=name,
            tool_input=tool_input,
            tool_use_id="toolu_sim_" + uuid.uuid4().hex[:16],
        )
        self.send("PreToolUse", **fields)
        self.pause(0.2, 1.0)
        if changed_files:
            self.git = dict(self.git, changed_files=changed_files)
        self.send("PostToolUse", **fields)
        self.git.pop("changed_files", None)

    def run_turn(self, scenario, step, last=False):
        """One prompt and the work it causes: reads, edits, a test run, then Stop.

        The session's last turn sometimes ends with a `git push`, which lands flags.
        """
        goal, branch, reads, edits, test_command = scenario
        prompt_id = str(uuid.uuid4())
        prompt = goal if step == 0 else "Keep going: " + goal.lower()
        self.send("UserPromptSubmit", prompt_id=prompt_id, prompt=prompt)
        for path in reads:
            self.pause()
            self.tool(prompt_id, "Read", {"file_path": self.root + "/" + path})
        for path in edits:
            self.pause()
            # mix exact Edit calls with shell edits, like real agents do
            if random.random() < 0.7:
                self.tool(prompt_id, "Edit", {"file_path": self.root + "/" + path})
            else:
                self.tool(
                    prompt_id,
                    "Bash",
                    {"command": "python3 - <<'EOF'"},
                    changed_files=[path],
                )
        self.pause()
        self.tool(prompt_id, "Bash", {"command": test_command})
        if last and random.random() < PUSH_CHANCE:
            self.pause()
            self.tool(prompt_id, "Bash", {"command": "git push -u origin " + branch})
        self.pause()
        self.send(
            "Stop",
            prompt_id=prompt_id,
            last_assistant_message="Done with step {}: {}.".format(step + 1, goal),
        )

    def run_session(self, scenario, turns):
        """A whole session on one scenario's branch: start, a few turns, end."""
        _, branch, _, _, _ = scenario
        self.session_id = str(uuid.uuid4())
        commit = hashlib.sha1(branch.encode()).hexdigest()
        self.git = {
            "remote": REMOTE,
            "branch": branch,
            "base_commit": commit,
            "root": self.root,
        }
        self.send("SessionStart", source="startup")
        try:
            for step in range(turns):
                self.run_turn(scenario, step, last=step == turns - 1)
                self.pause(1, 4)
        finally:
            self.send("SessionEnd", reason="prompt_input_exit")


def run_dev(agent, first, once, stop):
    """Thread body: keep running sessions for one dev until stopped (or once with --once).

    `first` is this dev's opening scenario, so devs start on different (overlapping) work.
    """
    scenario = first
    while not stop.is_set():
        agent.run_session(scenario, turns=random.randint(1, 3))
        if once:
            return
        agent.pause(2, 6)
        scenario = random.choice(SCENARIOS)


def main():
    """Parse flags, set up the Sim Team org, and run one thread per fake developer."""
    parser = argparse.ArgumentParser(description="Simulate developers using Overlap.")
    # the Next.js URL proxies /api to FastAPI, so the same URL works for the join link
    parser.add_argument("--url", default="http://localhost:3000")
    parser.add_argument("--devs", type=int, default=3, help="1-5 fake developers")
    parser.add_argument("--speed", type=float, default=1.0, help="2 = twice as fast")
    parser.add_argument("--once", action="store_true", help="one session per dev")
    args = parser.parse_args()

    devs = DEVS[: max(1, min(args.devs, len(DEVS)))]
    tokens, invite_code = setup(args.url, devs)
    print("Simulating {} in org '{}'.".format(", ".join(devs), ORG_NAME))
    print("Join it with your account: {}/join/{}".format(args.url, invite_code))
    print("(or log in as sim-{}@example.com / {})".format(devs[0], PASSWORD))

    stop = threading.Event()
    threads = []
    for i, name in enumerate(devs):
        agent = FakeAgent(args.url, name, tokens[name], args.speed)
        threads.append(
            threading.Thread(
                target=run_dev,
                args=(agent, SCENARIOS[i % len(SCENARIOS)], args.once, stop),
                daemon=True,
            )
        )
    for thread in threads:
        thread.start()
    try:
        while any(t.is_alive() for t in threads):
            time.sleep(0.2)
    except KeyboardInterrupt:
        print("\nStopping; open sessions will be ended by the sweeper or on next run.")
        stop.set()


if __name__ == "__main__":
    main()
