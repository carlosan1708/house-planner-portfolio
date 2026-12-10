import { describe, expect, it } from "vitest";
import { normalizeCrcAmountInput } from "@/lib/expense-input";

describe("expense payment amount input", () => {
  it.each([
    ["200000", "200000"],
    ["₡200.000", "200000"],
    ["CRC 200,000", "200000"],
    [" 1 900 000 ", "1900000"],
  ])("normalizes %s as whole colones", (input, expected) => {
    expect(normalizeCrcAmountInput(input)).toBe(expected);
  });

  it.each([
    ["3636987,85", "3636987.85"],
    ["3636987.85", "3636987.85"],
    ["₡3.636.987,85", "3636987.85"],
    ["CRC 3,636,987.85", "3636987.85"],
    ["₡3 636 987,85", "3636987.85"],
    ["600,", "600."],
    ["1.234.56", ""],
  ])("normalizes %s without converting decimal digits to colones", (input, expected) => {
    expect(normalizeCrcAmountInput(input)).toBe(expected);
  });
});
