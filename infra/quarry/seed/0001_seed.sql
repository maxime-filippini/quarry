-- Canonical data providers
INSERT OR IGNORE INTO providers (id, name) VALUES
  ('eodhd', 'EODHD');

-- Starter assets (equities, ETFs across USD & EUR, all 11 Select Sector SPDR ETFs, and cash balances)
INSERT OR IGNORE INTO assets (id, name, kind, quote_currency, status) VALUES
  ('AAPL', 'Apple Inc.', 'equity', 'USD', 'active'),
  ('MSFT', 'Microsoft Corporation', 'equity', 'USD', 'active'),
  ('GOOGL', 'Alphabet Inc.', 'equity', 'USD', 'active'),
  ('SPY', 'SPDR S&P 500 ETF Trust', 'etf', 'USD', 'active'),
  ('VWCE', 'Vanguard FTSE All-World UCITS ETF', 'etf', 'EUR', 'active'),
  ('XLB', 'Materials Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLC', 'Communication Services Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLE', 'Energy Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLF', 'Financial Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLI', 'Industrial Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLK', 'Technology Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLP', 'Consumer Staples Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLRE', 'Real Estate Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLU', 'Utilities Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLV', 'Health Care Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('XLY', 'Consumer Discretionary Select Sector SPDR Fund', 'etf', 'USD', 'active'),
  ('CASH:USD', 'US Dollar Cash', 'cash', 'USD', NULL),
  ('CASH:EUR', 'Euro Cash', 'cash', 'EUR', NULL);

-- Provider symbol mappings (securities only; FX pairs are derived deterministically)
INSERT OR IGNORE INTO provider_symbols (asset_id, provider_id, symbol) VALUES
  ('AAPL', 'eodhd', 'AAPL.US'),
  ('MSFT', 'eodhd', 'MSFT.US'),
  ('GOOGL', 'eodhd', 'GOOGL.US'),
  ('SPY', 'eodhd', 'SPY.US'),
  ('VWCE', 'eodhd', 'VWCE.XETRA'),
  ('XLB', 'eodhd', 'XLB.US'),
  ('XLC', 'eodhd', 'XLC.US'),
  ('XLE', 'eodhd', 'XLE.US'),
  ('XLF', 'eodhd', 'XLF.US'),
  ('XLI', 'eodhd', 'XLI.US'),
  ('XLK', 'eodhd', 'XLK.US'),
  ('XLP', 'eodhd', 'XLP.US'),
  ('XLRE', 'eodhd', 'XLRE.US'),
  ('XLU', 'eodhd', 'XLU.US'),
  ('XLV', 'eodhd', 'XLV.US'),
  ('XLY', 'eodhd', 'XLY.US');

-- Default dataset routing
INSERT OR IGNORE INTO dataset_default_routes (dataset_id, provider_id) VALUES
  ('eod_prices', 'eodhd'),
  ('fx_rate', 'eodhd');
