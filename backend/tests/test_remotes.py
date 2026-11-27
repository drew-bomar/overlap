import pytest

from app.remotes import normalize_remote


@pytest.mark.parametrize(
    "remote",
    [
        "git@github.com:drewbomar/overlap-demo.git",
        "https://github.com/drewbomar/overlap-demo",
        "https://github.com/drewbomar/overlap-demo.git",
        "https://github.com/drewbomar/overlap-demo/",
        "https://drew:secret@github.com/drewbomar/overlap-demo.git",
        "ssh://git@github.com:22/drewbomar/overlap-demo.git",
        "  HTTPS://GitHub.com/DrewBomar/Overlap-Demo.git  ",
    ],
)
def test_every_form_matches(remote):
    assert normalize_remote(remote) == "github.com/drewbomar/overlap-demo"


@pytest.mark.parametrize(
    "remote", ["", "not a url", "https://github.com/", "https://github.com/only-owner"]
)
def test_rejects_non_remotes(remote):
    with pytest.raises(ValueError):
        normalize_remote(remote)
