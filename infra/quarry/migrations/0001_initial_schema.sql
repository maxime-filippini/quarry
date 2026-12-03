CREATE TABLE providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) > 0)
);

CREATE TABLE assets (
  id TEXT PRIMARY KEY CHECK (length(id) > 0),
  name TEXT NOT NULL CHECK (length(name) > 0),
  kind TEXT NOT NULL CHECK (kind IN ('equity', 'etf', 'cash')),
  quote_currency TEXT NOT NULL CHECK (length(quote_currency) = 3),
  status TEXT CHECK (status IN ('active', 'inactive', 'delisted')),
  CHECK (
    (kind = 'cash' AND status IS NULL)
    OR (kind IN ('equity', 'etf') AND status IS NOT NULL)
  )
);

CREATE TABLE provider_symbols (
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  symbol TEXT NOT NULL CHECK (length(symbol) > 0),
  PRIMARY KEY (asset_id, provider_id),
  UNIQUE (provider_id, symbol)
);

CREATE TABLE dataset_default_routes (
  dataset_id TEXT PRIMARY KEY CHECK (dataset_id IN ('eod_prices', 'fx_rate')),
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE RESTRICT
);

CREATE TABLE dataset_route_overrides (
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  dataset_id TEXT NOT NULL CHECK (dataset_id IN ('eod_prices', 'fx_rate')),
  provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE RESTRICT,
  PRIMARY KEY (asset_id, dataset_id)
);
