import { FxPair, IsoDate } from "@quarry/domain";
import { Schema } from "effect";

const EODHD_SYMBOL_PATTERN = /^[A-Z0-9][A-Z0-9_-]*\.[A-Z0-9]+$/;

export const EodhdSymbol = Schema.String.pipe(
  Schema.check(Schema.isPattern(EODHD_SYMBOL_PATTERN)),
  Schema.brand("EodhdSymbol"),
);
export type EodhdSymbol = typeof EodhdSymbol.Type;

export const fxPairToEodhdSymbol = (pair: FxPair): EodhdSymbol =>
  Schema.decodeUnknownSync(EodhdSymbol)(`${pair.baseCurrency.iso}${pair.quoteCurrency.iso}.FOREX`);

/* Everything but date could theoretically be null coming from the API. 
Record validation takes place in domain code.*/

export const EodhdEodPriceBar = Schema.Struct({
  date: IsoDate,
  open: Schema.NullOr(Schema.Number),
  high: Schema.NullOr(Schema.Number),
  low: Schema.NullOr(Schema.Number),
  close: Schema.NullOr(Schema.Number),
  adjusted_close: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
});
export type EodhdEodPriceBar = typeof EodhdEodPriceBar.Type;

export const EodhdEodPriceResponse = Schema.Array(EodhdEodPriceBar);
export type EodhdEodPriceResponse = typeof EodhdEodPriceResponse.Type;
