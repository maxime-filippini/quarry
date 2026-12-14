"""Runtime settings, parsed once from environment variables at startup."""

from __future__ import annotations

import os
from typing import TYPE_CHECKING, Annotated

from pydantic import BaseModel, ConfigDict, Field, SecretStr, StringConstraints

if TYPE_CHECKING:
    from collections.abc import Mapping

NonEmpty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class Settings(BaseModel):
    """Connection details for the R2 bucket, read from `R2_*` env vars.

    Field aliases are the env var names, so a validation error names the
    variable that is missing or empty.
    """

    # hide_input_in_errors: a validation error must never echo the environment
    # (it holds the secret key) into the logs.
    model_config = ConfigDict(frozen=True, extra="ignore", hide_input_in_errors=True)

    r2_account_id: NonEmpty = Field(validation_alias="R2_ACCOUNT_ID")
    r2_access_key_id: NonEmpty = Field(validation_alias="R2_ACCESS_KEY_ID")
    r2_secret_access_key: SecretStr = Field(
        validation_alias="R2_SECRET_ACCESS_KEY", min_length=1
    )
    r2_bucket: NonEmpty = Field(validation_alias="R2_BUCKET")
    # Lets tests and local runs point at a fake S3 (MinIO, moto, ...).
    r2_endpoint_url: NonEmpty | None = Field(
        default=None, validation_alias="R2_ENDPOINT_URL"
    )

    @property
    def endpoint_url(self) -> str:
        """The S3 endpoint: the override if set, else the account's R2 URL."""
        if self.r2_endpoint_url is not None:
            return self.r2_endpoint_url
        return f"https://{self.r2_account_id}.r2.cloudflarestorage.com"

    @classmethod
    def from_env(cls, environ: Mapping[str, str] | None = None) -> Settings:
        """Parse settings from `environ` (default: `os.environ`).

        Raises `pydantic.ValidationError` when a required variable is missing.
        """
        env = os.environ if environ is None else environ
        return cls.model_validate(
            {name: value for name, value in env.items() if name.startswith("R2_")}
        )
