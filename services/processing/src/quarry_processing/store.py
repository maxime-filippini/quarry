"""Object storage behind a tiny interface: R2 (via S3) in prod, memory in tests."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Protocol

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

if TYPE_CHECKING:
    from quarry_processing.settings import Settings


# Errors -----------------------------------------------------------------------


class ObjectNotFoundError(LookupError):
    """No object exists at `key`."""

    def __init__(self, key: str) -> None:
        super().__init__(f"object not found: {key}")
        self.key = key


# Interface --------------------------------------------------------------------


@dataclass(frozen=True)
class ObjectInfo:
    """Metadata about a stored object."""

    key: str
    size: int


class ObjectStore(Protocol):
    """Read and write whole objects by key.

    `head` and `get_bytes` raise `ObjectNotFoundError` for a missing key.
    """

    def head(self, key: str) -> ObjectInfo: ...

    def get_bytes(self, key: str) -> bytes: ...

    def put_bytes(
        self, key: str, data: bytes, *, content_type: str | None = None
    ) -> ObjectInfo: ...


# S3 implementation ------------------------------------------------------------

# S3 error codes meaning "no such object". HEAD responses have no body, so a
# missing key surfaces as the bare status code there.
_NOT_FOUND_CODES = frozenset({"404", "NoSuchKey", "NotFound"})


def _is_not_found(error: ClientError) -> bool:
    return error.response.get("Error", {}).get("Code") in _NOT_FOUND_CODES


def make_r2_client(settings: Settings) -> Any:  # boto3 clients are untyped
    """A boto3 S3 client pointed at R2 (or at `R2_ENDPOINT_URL`)."""
    return boto3.client(
        "s3",
        endpoint_url=settings.endpoint_url,
        aws_access_key_id=settings.r2_access_key_id,
        aws_secret_access_key=settings.r2_secret_access_key.get_secret_value(),
        # R2 ignores the region, but botocore requires one; "auto" is R2's.
        region_name="auto",
        config=Config(
            # Only send/verify checksums when an operation requires them:
            # newer botocore defaults add checksum headers R2 may reject.
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
            retries={"mode": "standard"},
        ),
    )


class S3ObjectStore:
    """An `ObjectStore` over one bucket of any S3-compatible API (here, R2)."""

    def __init__(self, client: Any, bucket: str) -> None:  # boto3 is untyped
        self._client = client
        self._bucket = bucket

    @classmethod
    def from_settings(cls, settings: Settings) -> S3ObjectStore:
        return cls(make_r2_client(settings), settings.r2_bucket)

    def head(self, key: str) -> ObjectInfo:
        try:
            response = self._client.head_object(Bucket=self._bucket, Key=key)
        except ClientError as error:
            if _is_not_found(error):
                raise ObjectNotFoundError(key) from error
            raise
        return ObjectInfo(key=key, size=int(response["ContentLength"]))

    def get_bytes(self, key: str) -> bytes:
        try:
            response = self._client.get_object(Bucket=self._bucket, Key=key)
        except ClientError as error:
            if _is_not_found(error):
                raise ObjectNotFoundError(key) from error
            raise
        body = response["Body"]
        try:
            return body.read()
        finally:
            body.close()

    def put_bytes(
        self, key: str, data: bytes, *, content_type: str | None = None
    ) -> ObjectInfo:
        extra = {"ContentType": content_type} if content_type is not None else {}
        self._client.put_object(Bucket=self._bucket, Key=key, Body=data, **extra)
        return ObjectInfo(key=key, size=len(data))


# In-memory implementation -----------------------------------------------------


@dataclass
class InMemoryObjectStore:
    """An `ObjectStore` held in a dict, for tests and local experiments."""

    objects: dict[str, bytes] = field(default_factory=dict)

    def head(self, key: str) -> ObjectInfo:
        return ObjectInfo(key=key, size=len(self.get_bytes(key)))

    def get_bytes(self, key: str) -> bytes:
        try:
            return self.objects[key]
        except KeyError:
            raise ObjectNotFoundError(key) from None

    def put_bytes(
        self,
        key: str,
        data: bytes,
        *,
        content_type: str | None = None,
    ) -> ObjectInfo:
        self.objects[key] = bytes(data)
        return ObjectInfo(key=key, size=len(data))
