import { describe, expect, it } from "vitest";
import { isPublicPath } from "./public-paths";

describe("isPublicPath", () => {
  it("keeps internal pages private and opens login, invites and public tracking", () => {
    for (const p of ["/login", "/setup", "/auth/accept", "/track/ABC123", "/t/token", "/api/webhooks/ekart"]) expect(isPublicPath(p), p).toBe(true);
    for (const p of ["/", "/dashboard", "/track", "/shipments", "/settings", "/login-x", "/tracker"]) expect(isPublicPath(p), p).toBe(false);
  });
});
