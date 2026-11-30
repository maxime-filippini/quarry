import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { areDatesUnique, IsoDate } from "#/date.ts";

const decodeDate = Schema.decodeUnknownSync(IsoDate);

describe("IsoDate", () => {
  it.each(["2026-01-01", "2024-02-29", "2000-02-29", "1999-12-31"])(
    "accepts valid calendar date %s",
    (input) => {
      expect(decodeDate(input)).toBe(input);
    },
  );

  it.each([
    "",
    "2026-1-01",
    "2026/01/01",
    "2026-02-29", // non-leap year
    "1900-02-29", // century non-leap year
    "2026-02-30",
    "2026-04-31",
    "2026-13-01",
    "2026-00-10",
    "2026-01-00",
  ])("rejects invalid date %j", (input) => {
    expect(() => decodeDate(input)).toThrow();
  });
});

describe("areDatesUnique", () => {
  it("returns true for empty and distinct date series", () => {
    expect(areDatesUnique([])).toBe(true);
    expect(
      areDatesUnique([{ date: decodeDate("2026-01-02") }, { date: decodeDate("2026-01-03") }]),
    ).toBe(true);
  });

  it("returns false when duplicate dates exist", () => {
    expect(
      areDatesUnique([
        { date: decodeDate("2026-01-02") },
        { date: decodeDate("2026-01-03") },
        { date: decodeDate("2026-01-02") },
      ]),
    ).toBe(false);
  });
});
