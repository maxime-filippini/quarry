import { Schema } from "effect";

export const PositiveFinite = Schema.Finite.check(Schema.isGreaterThan(0));
export const NonNegativeFinite = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
