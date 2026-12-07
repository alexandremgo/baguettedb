import { describe, expect, it } from "vitest";
import { nonceFromMeta } from "./cspNonce";

describe("nonceFromMeta", () => {
  it("returns the nonce the server wrote", () => {
    expect(nonceFromMeta("Q2ROUTONS7XIMDSWEEP3FHJ4KQ")).toBe("Q2ROUTONS7XIMDSWEEP3FHJ4KQ");
  });

  it("returns nothing for the placeholder the dev server leaves in place", () => {
    expect(nonceFromMeta("__CSP_NONCE__")).toBeUndefined();
  });

  it("returns nothing without a meta tag or with an empty one", () => {
    expect(nonceFromMeta(undefined)).toBeUndefined();
    expect(nonceFromMeta(null)).toBeUndefined();
    expect(nonceFromMeta("")).toBeUndefined();
  });
});
