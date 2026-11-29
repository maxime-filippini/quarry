import { Schema } from "effect";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const IsoDate = Schema.String.check(
  Schema.isPattern(ISO_DATE_PATTERN),
  Schema.makeFilter(
    (s) => {
      const [y, m, d] = s.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d)); // JS dates are 0-indexed.

      // This check is done because entering a well-formatted but invalid date,
      // e.g. 2026-02-30, usually leads to a rollover (in this case, 2026-03-02).
      return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
    },
    { message: "Must be a valid calendar date (YYYY-MM-DD)" },
  ),
).pipe(Schema.brand("IsoDate"));
export type IsoDate = typeof IsoDate.Type;

// Helper for date-unique observation series
export const areDatesUnique = <A extends { readonly date: IsoDate }>(items: ReadonlyArray<A>) =>
  new Set(items.map((i) => i.date)).size === items.length;
