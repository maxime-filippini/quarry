from collections.abc import Iterator

import pytest
from botocore.exceptions import ClientError
from botocore.stub import Stubber

from quarry_processing.settings import Settings
from quarry_processing.store import (
    InMemoryObjectStore,
    ObjectInfo,
    ObjectNotFoundError,
    S3ObjectStore,
    make_r2_client,
)


def test_in_memory_round_trip() -> None:
    store = InMemoryObjectStore()

    assert store.put_bytes("a/b.parquet", b"abc") == ObjectInfo("a/b.parquet", 3)
    assert store.head("a/b.parquet") == ObjectInfo("a/b.parquet", 3)
    assert store.get_bytes("a/b.parquet") == b"abc"


@pytest.mark.parametrize("method", ["head", "get_bytes"])
def test_in_memory_missing_key(method: str) -> None:
    store = InMemoryObjectStore()

    with pytest.raises(ObjectNotFoundError) as excinfo:
        getattr(store, method)("nope")

    assert excinfo.value.key == "nope"


# S3ObjectStore, against botocore's Stubber: no network, no fake server. ------


@pytest.fixture
def s3() -> Iterator[tuple[S3ObjectStore, Stubber]]:
    settings = Settings.from_env(
        {
            "R2_ACCOUNT_ID": "acct123",
            "R2_ACCESS_KEY_ID": "key-id",
            "R2_SECRET_ACCESS_KEY": "not-a-real-secret",
            "R2_BUCKET": "bucket",
        }
    )
    client = make_r2_client(settings)
    assert client.meta.endpoint_url == "https://acct123.r2.cloudflarestorage.com"
    with Stubber(client) as stubber:
        yield S3ObjectStore(client, settings.r2_bucket), stubber
        stubber.assert_no_pending_responses()


def test_s3_head(s3: tuple[S3ObjectStore, Stubber]) -> None:
    store, stubber = s3
    stubber.add_response(
        "head_object", {"ContentLength": 42}, {"Bucket": "bucket", "Key": "a.json"}
    )

    assert store.head("a.json") == ObjectInfo("a.json", 42)


def test_s3_head_missing_raises_not_found(s3: tuple[S3ObjectStore, Stubber]) -> None:
    store, stubber = s3
    # A HEAD 404 has no body, so botocore reports the bare status code.
    stubber.add_client_error(
        "head_object", service_error_code="404", http_status_code=404
    )

    with pytest.raises(ObjectNotFoundError):
        store.head("missing.json")


def test_s3_get_missing_raises_not_found(s3: tuple[S3ObjectStore, Stubber]) -> None:
    store, stubber = s3
    stubber.add_client_error(
        "get_object", service_error_code="NoSuchKey", http_status_code=404
    )

    with pytest.raises(ObjectNotFoundError):
        store.get_bytes("missing.json")


def test_s3_other_errors_propagate(s3: tuple[S3ObjectStore, Stubber]) -> None:
    store, stubber = s3
    stubber.add_client_error(
        "head_object", service_error_code="AccessDenied", http_status_code=403
    )

    with pytest.raises(ClientError):
        store.head("secret.json")
