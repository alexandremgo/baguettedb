import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetReturnPage, pageAfterSignIn, rememberReturnPage } from "./returnPage";

const link = "/bdbs/b1?view=f1&row=7";

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => void entries.set(key, value),
    removeItem: (key: string) => void entries.delete(key),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("goes to the bdbs when no page was asked for", () => {
  expect(pageAfterSignIn()).toBe("/bdbs");
});

it("goes back to the page asked for, query included, until it is forgotten", () => {
  rememberReturnPage(link);
  expect(pageAfterSignIn()).toBe(link);
  forgetReturnPage();
  expect(pageAfterSignIn()).toBe("/bdbs");
});

it("goes to an invite first", () => {
  rememberReturnPage(link);
  sessionStorage.setItem("invite_token", "t1");
  expect(pageAfterSignIn()).toBe("/invite/t1");
});
