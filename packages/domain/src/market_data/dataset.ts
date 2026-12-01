import { Schema } from "effect";
import type { Portfolio } from "#/portfolio.ts";
import { IsoDate } from "../date.ts";

export const DateRangeParams = Schema.Struct({
  from: IsoDate,
  to: IsoDate,
});

export type MarketDatasetDefinition<
  Id extends string,
  SubjectSchema extends Schema.Top,
  DatasetSchema extends Schema.Top,
  ParamsSchema extends Schema.Top,
> = {
  readonly id: Id;
  readonly subject: SubjectSchema;
  readonly dataset: DatasetSchema;
  readonly params: ParamsSchema;
  readonly key: (subject: SubjectSchema["Type"]) => string;
  readonly extractFromPortfolio: (portfolio: Portfolio) => ReadonlyArray<SubjectSchema["Type"]>;
};

/** What defines a dataset type.
 * - Which subjects it can refer to (SubjectSchema)
 * - The shape of the dataset object (DatasetSchema)
 * - The shape of the parameters related to the dataset (ParamsSchema)
 */
export const defineMarketDataset = <
  const Id extends string,
  SubjectSchema extends Schema.Top,
  DatasetSchema extends Schema.Top,
  ParamsSchema extends Schema.Top,
>(
  definition: MarketDatasetDefinition<Id, SubjectSchema, DatasetSchema, ParamsSchema>,
) => definition;
