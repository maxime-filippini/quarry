import { AssetHolding, type Portfolio } from "#/portfolio.ts";
import { DailyEodTarget } from "#/market_data/datasets/daily_eod.ts";
import { FxPair, FxRateTarget } from "#/market_data/datasets/fx_rate.ts";
import {
  marketDatasetKey,
  type MarketDatasetKind,
  type MarketDatasetTarget,
} from "#/market_data/index.ts";

type TargetByKind = {
  readonly [K in MarketDatasetKind]: Extract<MarketDatasetTarget, { readonly _tag: K }>;
};

const dedupeTargets = <T extends MarketDatasetTarget>(targets: Iterable<T>): ReadonlyArray<T> => {
  const map = new Map<string, T>();
  for (const target of targets) {
    map.set(marketDatasetKey(target), target);
  }
  return Array.from(map.values());
};

const extractors: {
  readonly [K in MarketDatasetKind]: (portfolio: Portfolio) => ReadonlyArray<TargetByKind[K]>;
} = {
  DailyEod: (portfolio) => {
    const out: Array<typeof DailyEodTarget.Type> = [];
    for (const snapshot of portfolio.snapshots) {
      for (const holding of snapshot.holdings) {
        if (AssetHolding.guards.SecurityHolding(holding)) {
          out.push(DailyEodTarget.make({ asset: holding.asset }));
        }
      }
    }
    return dedupeTargets(out);
  },

  FxRate: (portfolio) => {
    const out: Array<typeof FxRateTarget.Type> = [];
    for (const snapshot of portfolio.snapshots) {
      for (const holding of snapshot.holdings) {
        if (holding.asset.quoteCurrency.iso !== portfolio.baseCurrency.iso) {
          const pair = FxPair.make({
            baseCurrency: holding.asset.quoteCurrency,
            quoteCurrency: portfolio.baseCurrency,
          });
          out.push(FxRateTarget.make({ pair }));
        }
      }
    }
    return dedupeTargets(out);
  },
};

export const portfolioTargetsForDataset = <K extends MarketDatasetKind>(
  portfolio: Portfolio,
  kind: K,
): ReadonlyArray<TargetByKind[K]> => extractors[kind](portfolio);

export const portfoliosTargetsForDataset = <K extends MarketDatasetKind>(
  portfolios: ReadonlyArray<Portfolio>,
  kind: K,
): ReadonlyArray<TargetByKind[K]> =>
  dedupeTargets(portfolios.flatMap((portfolio) => extractors[kind](portfolio)));
