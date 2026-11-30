import { describe, expect, it } from "vitest";
import { appUrl } from "./app-url";

describe("appUrl", () => {
  it("prefers NEXT_PUBLIC_APP_URL, then Vercel's production domain, then localhost", () => {
    expect(appUrl({ NEXT_PUBLIC_APP_URL: "https://track.acme.in/" } as unknown as NodeJS.ProcessEnv)).toBe("https://track.acme.in");
    expect(appUrl({ VERCEL_PROJECT_PRODUCTION_URL: "ordertracking-phi.vercel.app" } as unknown as NodeJS.ProcessEnv)).toBe("https://ordertracking-phi.vercel.app");
    expect(appUrl({} as NodeJS.ProcessEnv)).toBe("http://localhost:3000");
  });
});
