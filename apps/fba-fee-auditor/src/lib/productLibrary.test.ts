import { describe, expect, it } from "vitest";
import { hazmatFlagsOf } from "./productLibrary";

describe("hazmatFlagsOf", () => {
  it("does not treat a battery as hazmat", () => {
    const lightUpToy = { sku: "LUMERM001", is_hazmat: false, contains_battery: true };
    expect(hazmatFlagsOf([lightUpToy])).toEqual({ lumerm001: false });
  });

  it("keeps products the Library marks hazmat", () => {
    expect(hazmatFlagsOf([{ sku: " ABC-1 ", is_hazmat: true }])).toEqual({ "abc-1": true });
  });

  it("treats an unset flag as not hazmat and skips rows without a SKU", () => {
    expect(
      hazmatFlagsOf([
        { sku: "ABC-2", is_hazmat: null },
        { sku: null, is_hazmat: true },
      ]),
    ).toEqual({ "abc-2": false });
  });
});
