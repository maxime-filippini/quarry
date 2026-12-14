import os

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


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    """A clean `R2_*` environment holding `ENV`, whatever the host has set."""
    for name in os.environ:
        if name.startswith("R2_"):
            monkeypatch.delenv(name)
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    return monkeypatch


@pytest.mark.usefixtures("env")
def test_endpoint_defaults_to_the_account_r2_url() -> None:
    settings = Settings()

    assert settings.s3_endpoint_url == "https://acct123.r2.cloudflarestorage.com"
    assert settings.bucket == "quarry-staging"


def test_endpoint_override(env: pytest.MonkeyPatch) -> None:
    env.setenv("R2_ENDPOINT_URL", "http://localhost:9000")

    assert Settings().s3_endpoint_url == "http://localhost:9000"


@pytest.mark.usefixtures("env")
def test_secret_is_not_shown_in_repr() -> None:
    assert "not-a-real-secret" not in repr(Settings())


@pytest.mark.parametrize("name", sorted(ENV))
def test_missing_variable_names_its_field(env: pytest.MonkeyPatch, name: str) -> None:
    env.delenv(name)
    field = name.removeprefix("R2_").lower()

    with pytest.raises(ValidationError, match=field):
        Settings()


def test_validation_error_does_not_echo_values(env: pytest.MonkeyPatch) -> None:
    env.setenv("R2_BUCKET", "")
    env.setenv("OTHER_SECRET", "hunter2")

    with pytest.raises(ValidationError) as excinfo:
        Settings()

    message = str(excinfo.value)
    assert "not-a-real-secret" not in message
    assert "hunter2" not in message


def test_empty_variable_is_rejected(env: pytest.MonkeyPatch) -> None:
    env.setenv("R2_BUCKET", "  ")

    with pytest.raises(ValidationError, match="bucket"):
        Settings()


def test_app_startup_fails_without_env(env: pytest.MonkeyPatch) -> None:
    for name in ENV:
        env.delenv(name)

    # Entering the client starts the app, which builds the lifespan
    # dependencies, so it parses the settings.
    with pytest.raises(ValidationError, match="account_id"), TestClient(app):
        pass
