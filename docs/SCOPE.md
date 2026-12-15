# Quarry v1 scope

Target: running end to end on prod by **Friday 2026-12-18**, with Sat–Mon
(2026-12-19 to 2026-12-21) as buffer.

## Purpose

Quarry keeps my market data current and turns it into analysis-ready datasets.
On a schedule it fetches daily data for a registered universe of assets, stores
it in three layers (raw, canonical, derived), runs Python processing to build
derived datasets, records every run, and serves the results over a JSON API.

## First consumer: the VaR benchmark

A separate VaR app (its own domain and dashboard) gets VaR results from
Quarry's API. The models are computed by
[tail-lib](https://github.com/maxime-filippini/tail-lib), a standalone library
that others can use too. Quarry calls it from the Python container, through an
adapter, so every contract stays Quarry's own (D7).

```text
assets + portfolios (D1)
   │
   ▼
eod_prices, fx_rate          raw/        provider JSON                     (TS)
   │
   ▼
canonical datasets           canonical/  validated rows, JSON              (TS, the parse boundary)
   │
   ▼
returns                      derived/    cleaned returns, Parquet          (Python)
   │
   ▼
var_forecasts, var_backtests derived/    Quarry row schemas, Parquet       (Python adapter → tail-lib)
   │                                     + latest.json manifest
   ▼
GET /var/:portfolio/...  ──►  the VaR app (JSON or Parquet)
```

## Definition of done

v1 is released when all of these hold **on prod**:

- [ ] About 200 assets and about 50 portfolios are registered.
- [ ] A cron-triggered run completed without me touching anything. It downloaded every asset in full, wrote canonical datasets, and built `returns`, `var_forecasts` and `var_backtests` for every portfolio.
- [ ] Assets and portfolios that failed are listed in the run's result, and they don't fail the whole run.
- [ ] The VaR app fetches a portfolio's VaR forecasts and backtests through the API with the service token. The API reads them from R2.
- [ ] `POST /runs` triggers a run, and `GET /runs/:id` shows its status step by step.
- [ ] Shared TS/Python types are generated, and the check fails if the generated files are out of date.

## How I see what's going on (without a UI)

- `GET /runs/:id` returns each step's result: counts, keys written, failures by asset or portfolio.
- The Cloudflare dashboard shows each Workflow instance step by step, with its retries and errors.
- The container also writes tail-lib's HTML report for each portfolio, as a debug output with no contract attached. Through the API, it is the visual check of the output.
- A notebook with the Python client (T3.3) can look at any dataset.

## Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Why                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Orchestration uses Cloudflare Workflows** through Alchemy (`Cloudflare.Workflow`, `task` steps that run Effects, native cron `schedules`). This replaces the earlier plan of a Queue plus a consumer.                                                                                                                                                                                                                                                                                                                                                                    | The pipeline has dependent stages. A Workflow gives stage ordering, per-step retries and run status without extra code.                                                 |
| D2  | **The pipeline and its steps live in `@quarry/pipeline`**, with no Cloudflare imports. Steps are plain Effects with plain-data outputs. The pipeline (`dailyRun(trigger)`) orders them through a `StepRunner` service (`step(name, effect)`). `infra/` provides the Cloudflare `StepRunner` (`Cloudflare.Workflows.task`), the event adapter (Workflow event → `RunTrigger`) and the service layers. Every side effect (IO, clock, random ids) goes inside a `step`, so the body can be replayed.                                                                          | The step order is business logic too. In tests, a `StepRunner` that just runs each effect, plus the in-memory repositories, runs the whole pipeline without Cloudflare. |
| D3  | **Step outputs are small metadata** (keys, counts, failures). Data stays in R2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Workflows cap each step's output, and data belongs in R2.                                                                                                               |
| D4  | **Data in R2 has three layers:** raw (provider JSON), canonical (validated domain rows, JSON, written by TS), derived (Parquet or JSON, written by Python).                                                                                                                                                                                                                                                                                                                                                                                                                | Parsing happens once, at the TS boundary. Python only ever reads clean data.                                                                                            |
| D5  | **The Python container reads and writes R2 itself** through the S3 API, using an R2 token as a secret. The Worker only sends a small job spec.                                                                                                                                                                                                                                                                                                                                                                                                                             | About 200 assets × full history is roughly 1M rows. That's too much to pass through a Worker, which has 128 MB of memory.                                               |
| D6  | **Python stays pure inside.** FastAPI handlers do the IO (read inputs, call pure functions, write outputs).                                                                                                                                                                                                                                                                                                                                                                                                                                                                | This applies the parse-at-the-boundary principle to Python too.                                                                                                         |
| D7  | **Quarry owns every contract for the processes it runs**, as Effect Schema in `@quarry/domain`, with codegen to pydantic and polars schemas through `Schema.toJsonSchemaDocument`. That includes the VaR input (`VarScope`: the models, confidence levels, windows and backtests Quarry supports) and output (`VarForecast` and `VarBacktestResult` rows). tail-lib stays a separate library. Only an adapter module in the container knows it: Quarry types → `RunSpec`, and `Results` → Quarry rows. A container test runs every `VarScope` model kind through tail-lib. | No contract outside Quarry for a process Quarry owns. tail-lib stays usable by others, and a tail-lib change only touches the adapter.                                  |
| D8  | **In v1 the VaR scope is a typed constant** (`var_scope.ts`, checked at compile time) sent to the container with the job. In v1.1 it moves to D1 behind an API, with the same schema, so models can be changed without a deploy.                                                                                                                                                                                                                                                                                                                                           | Fastest for v1. Owning the schema in Effect makes the v1.1 move straightforward.                                                                                        |
| D9  | **Portfolios run in batches.** A step in the container groups portfolios that can share one tail-lib run (for example by the first date with returns) and runs each group as one `(n_dates, n)` run. A portfolio runs on its own only when it can't be batched.                                                                                                                                                                                                                                                                                                            | tail-lib computes many series at once. It starts a run at the first date where _every_ series has a return, so the grouping avoids cutting histories short.             |
| D10 | **tail-lib is installed from git, pinned to a commit SHA** (it has no releases yet).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Reproducible container builds.                                                                                                                                          |
| D11 | **Each run refetches every asset's full history.** No incremental fetch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | EODHD allows 100k series a day, and 200 assets plus FX is far below that.                                                                                               |
| D12 | **Consumers use the JSON API** behind Access with a service token. Derived Parquet and HTML can also be downloaded through the API.                                                                                                                                                                                                                                                                                                                                                                                                                                        | A single access path, already protected.                                                                                                                                |
| D13 | **The web UI (EffectUI) waits for v1.1.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `effect/ui` is a public preview, ships from effect 4.2.0 (Quarry is on 4.1.7), and the API covers v1's feedback needs.                                                  |
| D14 | **The VaR contract is the API's response schemas** (for example `GET /var/:portfolio/forecasts` and `GET /var/:portfolio/backtests`, JSON or `?format=parquet`). R2 holds the files behind them. A `latest.json` manifest, written last, tells the API which run is complete and current.                                                                                                                                                                                                                                                                                  | Consumers never depend on the R2 layout, and never read a run that is half written.                                                                                     |

## Dataset vocabulary (to be written into the domain)

- **Dataset kind**: the definition of a kind of dataset: an id, a subject schema, a row schema and params. It is either a _source_ kind (fetched from a provider, such as `eod_prices` or `fx_rate`) or a _derived_ kind (built from other datasets by a transform, such as `returns` or `var_forecasts`).
- **Dataset**: a kind plus a subject, such as `eod_prices` for AAPL or `var_forecasts` for one portfolio. Its identity is its key.
- **Layer**: `raw`, `canonical` or `derived`. A dataset's storage path is its layer plus its key.
- **Run**: one execution of the daily pipeline. It is a Workflow instance, with a matching row in D1.

## Tasks

Owner: **You** means you write the code. **Delegate** means an agent writes it, opens a PR with a short "how it works" section, and you review it.
Each task ends in a PR to `develop`. Tasks on the same line of "Can run alongside" don't depend on each other.

### M0: Check the risky parts first (Mon 14 – Tue 15)

Can run alongside: T0.1, T0.2 and T0.3.

| ID   | Task                                                                                                                                                                                                                 | Owner                                                   | Done when                                                                          |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| T0.1 | Spike: an Alchemy Workflow on staging with a cron `schedules` entry and one `task` step that runs an Effect. Start it manually as well.                                                                              | You                                                     | You can see the instance in the Cloudflare dashboard, and the step's log shows up. |
| T0.2 | Spike: a FastAPI + polars + tail-lib (pinned SHA) container deployed with Alchemy `Container` (Dockerfile context). The Worker proxies `/py/health` to it, and the container reads one R2 object through the S3 API. | Delegate (container + Dockerfile), You (Alchemy wiring) | `GET /py/health` on staging returns the object's size and the tail-lib version.    |
| T0.3 | Spike: codegen. `EodPrice`, one job spec and a provisional `VarScope` go from `Schema.toJsonSchemaDocument` to pydantic and a polars schema. Run with `vp run codegen`, and add a drift check.                       | Delegate                                                | The generated Python imports and validates a sample.                               |

### M1: Domain and data in (Tue 15 – Wed 16)

Can run alongside: T1.1, T1.2, T1.3 and T1.7. After T1.1: T1.4, T1.5 and T1.6.

| ID   | Task                                                                                                                                                                                                                                      | Owner    | Done when                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------- |
| T1.1 | Dataset vocabulary in `@quarry/domain`: source and derived kinds, layers, a key function per layer.                                                                                                                                       | You      | `rawDatasetKey` and its siblings come from the domain, and the tests pass. |
| T1.2 | Persist portfolios: D1 migration (portfolios, snapshots, holdings), `PortfolioRepository` (SQL and in-memory), `POST` and `GET /portfolios`.                                                                                              | Delegate | Round-trip tests pass, and the endpoints work on staging.                  |
| T1.3 | Seed script: a JSON file of assets with their EODHD symbols, plus portfolios, sent to `POST /assets` and `POST /portfolios` with the service token. Running it twice must be safe.                                                        | Delegate | About 200 assets and 50 portfolios on staging.                             |
| T1.4 | Create `@quarry/pipeline` with the `StepRunner` service (and an in-memory one that just runs the effect), then the `resolveUniverse` step: active assets, plus the FX pairs the portfolios need (through `portfoliosSubjectsForDataset`). | You      | Unit test with in-memory repositories.                                     |
| T1.5 | `downloadBatch` step: runs `downloadDataset` over a list of assets with bounded concurrency, and collects failures per asset instead of failing the whole batch.                                                                          | You      | Test: one failing asset still lets the others write.                       |
| T1.6 | `canonicalize` step: `DatasetReader.read`, then encode the rows to `canonical/...`. Count rejected observations.                                                                                                                          | You      | Test against the in-memory object store.                                   |
| T1.7 | VaR contract in `@quarry/domain`: `VarScope` (the supported subset of tail-lib's models and backtests), the `VarForecast` and `VarBacktestResult` row schemas, and the v1 `var_scope.ts` constant.                                        | You      | Schema tests pass, and codegen produces the Python versions.               |

### M2: Python and the pipeline (Wed 16 – Thu 17)

Can run alongside: T2.1, T2.2 and T2.3. T2.4 comes last.

| ID   | Task                                                                                                                                                                                                                                                                                                                                                          | Owner                                                          | Done when                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| T2.1 | `ProcessingClient` Effect service: typed calls to the container using the generated job specs.                                                                                                                                                                                                                                                                | You                                                            | Tested with a fake HTTP layer.                                                           |
| T2.2 | Python `returns`: reads canonical `eod_prices` and `fx_rate`, cleans them (adjusted close, gaps, outliers, calendar alignment), builds portfolio returns in base currency, and writes `derived/returns/{portfolio}.parquet`.                                                                                                                                  | Delegate (plumbing), You (cleaning and portfolio-return rules) | pytest on fixture data; staging writes the Parquet file.                                 |
| T2.3 | Python `var`: groups portfolios into batches (D9), maps `VarScope` → tail-lib `RunSpec` through the adapter (D7), runs each batch, maps `Results` → `VarForecast` and `VarBacktestResult` rows, and writes Parquet to `derived/var_forecasts/...` and `derived/var_backtests/...`, then `latest.json`. The tail-lib HTML report is written as a debug output. | Delegate (plumbing), You (batching rule, adapter review)       | pytest on fixture data, including every `VarScope` model kind through tail-lib.          |
| T2.4 | `dailyRun(trigger)` in `@quarry/pipeline`: universe → download batches → canonicalize → returns → var → finish the run row, each through `StepRunner.step`. In `infra/`, the Workflow provides the Cloudflare `StepRunner` and the service layers, then calls it.                                                                                             | You                                                            | An in-memory test runs the whole pipeline, and a full run on staging writes every layer. |

### M3: Serve and operate (Thu 17)

Can run alongside: T3.1, T3.2 and T3.3.

| ID   | Task                                                                                                                                                                                                                                                                                              | Owner    | Done when                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------- |
| T3.1 | `GET /datasets/:kind/:subject` returns JSON from the canonical or derived layer; `?format=parquet` or `?format=html` passes derived files through. `GET /var/:portfolio/forecasts` and `GET /var/:portfolio/backtests` read the run named by `latest.json` and return Quarry's VaR schemas (D14). | You      | Route tests pass.                                             |
| T3.2 | `runs` table, plus `POST /runs` (start a Workflow), `GET /runs` and `GET /runs/:id` (D1 row plus each step's result).                                                                                                                                                                             | You      | You can trigger a run and read each step's result on staging. |
| T3.3 | Python client for notebooks: httpx with Access service token headers, returning polars DataFrames.                                                                                                                                                                                                | Delegate | A notebook loads a portfolio's VaR forecasts from staging.    |

### M4: Release (Fri 18)

| ID   | Task                                                                             | Owner | Done when                  |
| ---- | -------------------------------------------------------------------------------- | ----- | -------------------------- |
| T4.1 | Prod secrets (EODHD key, R2 S3 token), prod deploy, migrations and seed on prod. | You   | Prod is up.                |
| T4.2 | Wait for one cron run on prod and check every item in the definition of done.    | You   | Every box above is ticked. |

## Out of scope for v1

- The web UI (EffectUI): see D13.
- A general dependency graph (DAG) engine. v1 has one fixed pipeline.
- The VaR app itself (a separate app with its own domain and dashboard).
- `VarScope` stored in D1 or editable through the API (v1.1, see D8).
- Incremental fetches, a second provider, intraday data.
- Parquet written from the Worker.
- Alerts, and CI deploys to prod.

## Open questions

1. **Portfolio returns rule** (needed for T2.2): is a portfolio's return on day t the change in value of the holdings it held at t−1, in its base currency? Is the holdings snapshot in force on a date the latest one on or before that date?
2. **Calendar alignment** (needed for T2.2 and T2.3): when assets trade on different holiday calendars, does a batch keep every date (with gaps) or only the dates all its portfolios share?
3. **The VaR scope** (needed for T1.7): which models and backtests the cron runs.
