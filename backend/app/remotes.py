import re

# scp-style SSH remotes: git@github.com:owner/repo.git
SCP_REMOTE = re.compile(r"^[\w.-]+@([\w.-]+):(.+)$")
# URL remotes: https://github.com/owner/repo, ssh://git@github.com:22/owner/repo
URL_REMOTE = re.compile(r"^[a-z+]+://(?:[^@/]+@)?([\w.-]+)(?::\d+)?/(.+)$")


def normalize_remote(remote: str) -> str:
    """Turn any git remote URL into "host/owner/repo" so every clone matches.

    The hook script does the same thing on the developer's machine.
    """
    remote = remote.strip()
    match = SCP_REMOTE.match(remote) or URL_REMOTE.match(remote.lower())
    if not match:
        raise ValueError(f"Not a git remote URL: {remote!r}")
    host, path = match.groups()
    path = path.strip("/").removesuffix(".git").strip("/")
    if "/" not in path:
        raise ValueError(f"Remote is missing the owner/repo path: {remote!r}")
    return f"{host}/{path}".lower()
