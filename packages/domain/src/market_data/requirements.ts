import type { Portfolio } from "#/portfolio.ts";
import {
  MARKET_DATASETS,
  marketDatasetKey,
  type MarketDatasetId,
  type MarketDatasetSubject,
} from "#/market_data/index.ts";

const dedupeSubjects = <K extends MarketDatasetId>(
  dataset: K,
  subjects: Iterable<MarketDatasetSubject<K>>,
): ReadonlyArray<MarketDatasetSubject<K>> => {
  const map = new Map<string, MarketDatasetSubject<K>>();
  for (const subject of subjects) {
    map.set(marketDatasetKey(dataset, subject), subject);
  }
  return Array.from(map.values());
};

const extractFromPortfolio = <K extends MarketDatasetId>(
  portfolio: Portfolio,
  dataset: K,
): ReadonlyArray<MarketDatasetSubject<K>> => {
  const entry = MARKET_DATASETS[dataset] as {
    readonly extractFromPortfolio: (portfolio: Portfolio) => ReadonlyArray<MarketDatasetSubject<K>>;
  };
  return entry.extractFromPortfolio(portfolio);
};

export const portfolioSubjectsForDataset = <K extends MarketDatasetId>(
  portfolio: Portfolio,
  dataset: K,
): ReadonlyArray<MarketDatasetSubject<K>> =>
  dedupeSubjects(dataset, extractFromPortfolio(portfolio, dataset));

export const portfoliosSubjectsForDataset = <K extends MarketDatasetId>(
  portfolios: ReadonlyArray<Portfolio>,
  dataset: K,
): ReadonlyArray<MarketDatasetSubject<K>> =>
  dedupeSubjects(
    dataset,
    portfolios.flatMap((portfolio) => extractFromPortfolio(portfolio, dataset)),
  );
