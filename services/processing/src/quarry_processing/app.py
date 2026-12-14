"""FastAPI app: the HTTP boundary of the processing container.

Handlers do the IO (parse the request, read and write objects); computation
belongs in pure functions that take and return data.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from importlib.metadata import version
from typing import TYPE_CHECKING, Annotated

import polars as pl

# Imported for its side effect: the app fails to start, rather than on the first
# job, if tail-lib or its native dependencies (numpy, scipy) can't load.
import tail_lib  # noqa: F401
from fastapi import Depends, FastAPI, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from quarry_processing.settings import Settings
from quarry_processing.store import ObjectNotFoundError, ObjectStore, S3ObjectStore

if TYPE_CHECKING:
    from collections.abc import AsyncIterator


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # Fail fast: a missing R2_* variable stops startup with a ValidationError
    # naming it, instead of surfacing on the first request.
    settings = Settings.from_env()
    app.state.store = S3ObjectStore.from_settings(settings)
    yield


app = FastAPI(title="quarry-processing", lifespan=lifespan)


# Dependencies -----------------------------------------------------------------


def get_store(request: Request) -> ObjectStore:
    """The object store built at startup. Tests override this dependency."""
    return request.app.state.store


Store = Annotated[ObjectStore, Depends(get_store)]


# Errors -----------------------------------------------------------------------


@app.exception_handler(ObjectNotFoundError)
def object_not_found(_request: Request, error: ObjectNotFoundError) -> JSONResponse:
    return JSONResponse(
        status_code=404,
        content={"error": "object_not_found", "key": error.key},
    )


# Routes -----------------------------------------------------------------------


class ObjectSummary(BaseModel):
    key: str
    size: int


class Health(BaseModel):
    status: str
    tail_lib_version: str
    polars_version: str
    object: ObjectSummary | None = None


# A sync `def` handler: FastAPI runs it in a thread pool, so blocking boto3
# calls don't stall the event loop.
@app.get("/health", response_model_exclude_none=True)
def health(
    store: Store,
    key: Annotated[str | None, Query(min_length=1)] = None,
) -> Health:
    """Report library versions, and the size of `key` when one is given."""
    summary = None
    if key is not None:
        info = store.head(key)
        summary = ObjectSummary(key=info.key, size=info.size)
    return Health(
        status="ok",
        tail_lib_version=version("tail-lib"),
        polars_version=pl.__version__,
        object=summary,
    )
