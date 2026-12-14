"""Checks that the generated Python contracts accept and reject what the
Effect schemas accept and reject."""

import datetime
import math
from pathlib import Path

import polars as pl
import pytest
from pydantic import ValidationError

from quarry_processing.generated import (
    EOD_PRICE_NOT_NULL,
    EOD_PRICE_SCHEMA,
    EodPrice,
    ReturnsJob,
    VarScope,
)
from quarry_processing.generated.models import GaussianVarModel, HistoricalVarModel

EOD_PRICE_ROW = {
    "date": "2026-12-11",
    "open": 101.5,
    "high": 103.0,
    "low": 100.25,
    "close": 102.0,
    "adjustedClose": None,
    "volume": 1_250_000,
}

VAR_SCOPE = {
    "models": {
        "hs_99_250d": {
            "type": "historical",
            "cf": 0.99,
            "window": {"type": "trailing", "length": 250},
        },
        "gaussian_975_ewma": {
            "type": "gaussian",
            "cf": 0.975,
            "vol": {"type": "ewma", "decay": 0.94},
        },
    }
}


# EodPrice (pydantic) ------------------------------------------------------------


def test_eod_price_accepts_a_valid_row() -> None:
    price = EodPrice.model_validate(EOD_PRICE_ROW)
    assert price.date == datetime.date(2026, 12, 11)
    assert price.adjustedClose is None


def test_eod_price_round_trips_through_json() -> None:
    price = EodPrice.model_validate(EOD_PRICE_ROW)
    assert EodPrice.model_validate_json(price.model_dump_json()) == price


@pytest.mark.parametrize(
    "date",
    ["2026-02-30", "2026-13-01", "2026-1-02", "12/11/2026", "not a date"],
)
def test_eod_price_rejects_a_bad_date(date: str) -> None:
    with pytest.raises(ValidationError):
        EodPrice.model_validate({**EOD_PRICE_ROW, "date": date})


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("close", 0),  # PositiveFinite: > 0
        ("open", -1.0),  # NullOr(PositiveFinite): the constraint applies when not null
        ("volume", -1),  # NonNegativeFinite: >= 0
        ("close", math.inf),  # Finite
        ("high", math.nan),  # Finite
        ("close", None),  # not nullable
    ],
)
def test_eod_price_rejects_out_of_range_numbers(field: str, value: object) -> None:
    with pytest.raises(ValidationError):
        EodPrice.model_validate({**EOD_PRICE_ROW, field: value})


def test_eod_price_rejects_unknown_fields() -> None:
    with pytest.raises(ValidationError, match="extra"):
        EodPrice.model_validate({**EOD_PRICE_ROW, "dividend": 0.5})


def test_eod_price_rejects_missing_fields() -> None:
    row = {key: value for key, value in EOD_PRICE_ROW.items() if key != "open"}
    with pytest.raises(ValidationError):
        EodPrice.model_validate(row)


def test_models_are_frozen() -> None:
    price = EodPrice.model_validate(EOD_PRICE_ROW)
    with pytest.raises(ValidationError):
        price.close = 1.0  # type: ignore[misc]


# EodPrice (polars) --------------------------------------------------------------


def test_eod_price_polars_schema_round_trips_parquet(tmp_path: Path) -> None:
    rows = [
        EodPrice.model_validate(EOD_PRICE_ROW).model_dump(),
        EodPrice.model_validate(
            {**EOD_PRICE_ROW, "date": "2026-12-14", "open": None, "volume": None}
        ).model_dump(),
    ]
    frame = pl.DataFrame(rows, schema=EOD_PRICE_SCHEMA)
    path = tmp_path / "eod_prices.parquet"
    frame.write_parquet(path)

    read = pl.read_parquet(path)
    assert read.schema == EOD_PRICE_SCHEMA
    assert read["date"].to_list() == [datetime.date(2026, 12, 11), datetime.date(2026, 12, 14)]


def test_eod_price_not_null_columns() -> None:
    assert frozenset({"date", "close"}) == EOD_PRICE_NOT_NULL
    assert EOD_PRICE_NOT_NULL <= set(EOD_PRICE_SCHEMA.names())


# VarScope -----------------------------------------------------------------------


def test_var_scope_accepts_every_model_kind() -> None:
    scope = VarScope.model_validate(VAR_SCOPE)
    assert isinstance(scope.models["hs_99_250d"], HistoricalVarModel)
    assert isinstance(scope.models["gaussian_975_ewma"], GaussianVarModel)


@pytest.mark.parametrize("cf", [1.5, 1.0, 0.0, -0.1])
def test_var_scope_rejects_cf_outside_the_open_unit_interval(cf: float) -> None:
    scope = {"models": {"m": {**VAR_SCOPE["models"]["hs_99_250d"], "cf": cf}}}
    with pytest.raises(ValidationError):
        VarScope.model_validate(scope)


def test_var_scope_rejects_unknown_fields() -> None:
    model = {**VAR_SCOPE["models"]["gaussian_975_ewma"], "lambda": 0.94}
    with pytest.raises(ValidationError, match="extra"):
        VarScope.model_validate({"models": {"m": model}})


def test_var_scope_rejects_an_unknown_model_type() -> None:
    model = {**VAR_SCOPE["models"]["hs_99_250d"], "type": "filtered_historical"}
    with pytest.raises(ValidationError):
        VarScope.model_validate({"models": {"m": model}})


def test_var_scope_rejects_a_mismatched_variant() -> None:
    # A historical model with the gaussian `vol` field instead of `window`.
    model = {"type": "historical", "cf": 0.99, "vol": {"type": "ewma", "decay": 0.94}}
    with pytest.raises(ValidationError):
        VarScope.model_validate({"models": {"m": model}})


@pytest.mark.parametrize("length", [0, -5, 2.5])
def test_var_scope_rejects_a_non_positive_int_window(length: float) -> None:
    model = {**VAR_SCOPE["models"]["hs_99_250d"], "window": {"type": "trailing", "length": length}}
    with pytest.raises(ValidationError):
        VarScope.model_validate({"models": {"m": model}})


# ReturnsJob ---------------------------------------------------------------------


def test_returns_job_accepts_a_valid_spec() -> None:
    job = ReturnsJob.model_validate(
        {
            "runId": "run-2026-12-14",
            "portfolioIds": ["p1", "p2"],
            "inputKeys": ["canonical/eod_prices/AAPL.json"],
            "outputPrefix": "derived/returns/run-2026-12-14/",
        }
    )
    assert job.portfolioIds == ["p1", "p2"]


def test_returns_job_rejects_empty_portfolio_ids() -> None:
    with pytest.raises(ValidationError):
        ReturnsJob.model_validate(
            {"runId": "r", "portfolioIds": [], "inputKeys": [], "outputPrefix": "o/"}
        )
