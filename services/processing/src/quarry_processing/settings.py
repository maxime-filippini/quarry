"""Runtime settings, parsed once from environment variables at startup."""

from typing import Annotated

from pydantic import SecretStr, StringConstraints
from pydantic_settings import BaseSettings, SettingsConfigDict

NonEmpty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class Settings(BaseSettings):
    """Connection details for the R2 bucket, read from `R2_*` env vars.

    Each field reads the env var named `R2_` + the field name in upper case,
    e.g. `account_id` reads `R2_ACCOUNT_ID`.
    """

    # hide_input_in_errors: a validation error must never echo a value (the
    # secret key among them) into the logs.
    model_config = SettingsConfigDict(
        env_prefix="R2_",
        frozen=True,
        extra="ignore",
        hide_input_in_errors=True,
    )

    account_id: NonEmpty
    access_key_id: NonEmpty
    secret_access_key: Annotated[SecretStr, StringConstraints(min_length=1)]
    bucket: NonEmpty
    # Lets tests and local runs point at a fake S3 (MinIO, moto, ...).
    endpoint_url: NonEmpty | None = None

    @property
    def s3_endpoint_url(self) -> str:
        """The S3 endpoint: the override if set, else the account's R2 URL."""
        if self.endpoint_url is not None:
            return self.endpoint_url
        return f"https://{self.account_id}.r2.cloudflarestorage.com"
