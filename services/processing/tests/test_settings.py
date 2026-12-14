import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quarry_processing.app import app
from quarry_processing.settings import Settings

ENV = {
    "R2_ACCOUNT_ID": "acct123",
    "R2_ACCESS_KEY_ID": "key-id",
    "R2_SECRET_ACCESS_KEY": "not-a-real-secret",
    "R2_BUCKET": "quarry-staging",
}


def test_endpoint_defaults_to_the_account_r2_url() -> None:
    settings = Settings.from_env(ENV)

    assert settings.endpoint_url == "https://acct123.r2.cloudflarestorage.com"
    assert settings.r2_bucket == "quarry-staging"


def test_endpoint_override() -> None:
    settings = Settings.from_env({**ENV, "R2_ENDPOINT_URL": "http://localhost:9000"})

    assert settings.endpoint_url == "http://localhost:9000"


def test_secret_is_not_shown_in_repr() -> None:
    assert "not-a-real-secret" not in repr(Settings.from_env(ENV))


@pytest.mark.parametrize("name", sorted(ENV))
def test_missing_variable_names_it(name: str) -> None:
    env = {k: v for k, v in ENV.items() if k != name}

    with pytest.raises(ValidationError, match=name):
        Settings.from_env(env)


def test_validation_error_does_not_echo_values() -> None:
    env = {**ENV, "R2_BUCKET": "", "OTHER_SECRET": "hunter2"}

    with pytest.raises(ValidationError) as excinfo:
        Settings.from_env(env)

    message = str(excinfo.value)
    assert "not-a-real-secret" not in message
    assert "hunter2" not in message


def test_empty_variable_is_rejected() -> None:
    with pytest.raises(ValidationError, match="R2_BUCKET"):
        Settings.from_env({**ENV, "R2_BUCKET": "  "})


def test_app_startup_fails_without_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ENV:
        monkeypatch.delenv(name, raising=False)

    # Entering the client runs the lifespan, which parses the settings.
    with pytest.raises(ValidationError, match="R2_ACCOUNT_ID"), TestClient(app):
        pass
