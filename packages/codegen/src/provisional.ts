/**
 * Provisional contracts used to prove the codegen pipeline (task T0.3).
 *
 * These schemas move to `@quarry/domain` in task T1.7, where the owner defines
 * the real VaR contract. Until then they live here so the spike does not touch
 * domain code. Delete this file once T1.7 lands and point the registry at the
 * domain schemas instead.
 */
import { Schema } from "effect";

// Shared ------------------------------------------------------------------------

/** A number in the open interval (0, 1). */
const OpenUnitInterval = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThan(1));

const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

// Returns job -------------------------------------------------------------------

/** Job spec sent by the Worker to the container to compute portfolio returns. */
export const ReturnsJob = Schema.Struct({
  runId: Schema.String,
  portfolioIds: Schema.NonEmptyArray(Schema.String),
  inputKeys: Schema.Array(Schema.String),
  outputPrefix: Schema.String,
});
export type ReturnsJob = typeof ReturnsJob.Type;

// VaR scope ---------------------------------------------------------------------

export const TrailingWindow = Schema.Struct({
  type: Schema.Literal("trailing"),
  length: PositiveInt,
}).annotate({ identifier: "TrailingWindow" });
export type TrailingWindow = typeof TrailingWindow.Type;

export const EwmaVol = Schema.Struct({
  type: Schema.Literal("ewma"),
  decay: OpenUnitInterval,
}).annotate({ identifier: "EwmaVol" });
export type EwmaVol = typeof EwmaVol.Type;

export const HistoricalVarModel = Schema.Struct({
  type: Schema.Literal("historical"),
  cf: OpenUnitInterval,
  window: TrailingWindow,
}).annotate({ identifier: "HistoricalVarModel" });
export type HistoricalVarModel = typeof HistoricalVarModel.Type;

export const GaussianVarModel = Schema.Struct({
  type: Schema.Literal("gaussian"),
  cf: OpenUnitInterval,
  vol: EwmaVol,
}).annotate({ identifier: "GaussianVarModel" });
export type GaussianVarModel = typeof GaussianVarModel.Type;

/** A VaR model, tagged on `type`. */
export const VarModel = Schema.Union([HistoricalVarModel, GaussianVarModel])
  .pipe(Schema.toTaggedUnion("type"))
  .annotate({ identifier: "VarModel" });
export type VarModel = typeof VarModel.Type;

/** The VaR models a run computes, keyed by a user-chosen name. */
export const VarScope = Schema.Struct({
  models: Schema.Record(Schema.String, VarModel),
});
export type VarScope = typeof VarScope.Type;
