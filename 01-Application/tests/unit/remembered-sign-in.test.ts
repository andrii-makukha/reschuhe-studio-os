import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AccessEmployee, AccessRole } from "../../src/staff-access/access-contract";
import { createStaffAccess, DEVELOPMENT_ACCESS_POLICY } from "../../src/server/staff-access/staff-access-service";
import { openAccessDatabase } from "../../src/server/database/access-database";
import { createAccessTestRoot } from "../support/access-test-root";

// Owner decision 05.12.2026: remembered sign-in on this Mac for Admin and Management only, 30 days,
// ended by explicit sign-out, password/role change or deactivation.
type Fixture = ReturnType<typeof createAccessTestRoot>;
let fixture: Fixture;
let time: number;
let service: ReturnType<typeof createStaffAccess>;
const secret = () => `${randomBytes(24).toString("base64url")} Äя`;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
function rows() {
  const connection = openAccessDatabase(fixture.settings);
  try { return connection.sqlite.prepare("SELECT * FROM remembered_devices ORDER BY created_at,id").all() as Array<Record<string, unknown>>; }
  finally { connection.close(); }
}
async function owner() {
  const password = secret();
  await service.bootstrapAdministrator({ login: "owner", displayName: "Synthetic owner", locale: "de", password, roles: ["Admin", "Management"] });
  return { password, ...await service.login({ login: "owner", password }) };
}
async function employee(adminToken: string, login: string, roles: readonly AccessRole[]) {
  const initial = secret(), password = secret();
  await service.createEmployee(adminToken, { login, displayName: `Synthetic ${login}`, locale: "de", roles, password: initial, commandId: randomUUID() });
  const temporary = await service.login({ login, password: initial });
  await service.changeOwnPassword(temporary.token, { currentPassword: initial, newPassword: password, commandId: randomUUID() });
  return { password, ...await service.login({ login, password }) };
}
const update = (person: AccessEmployee, patch: Partial<{ roles: readonly AccessRole[]; active: boolean }>) =>
  ({ id: person.id, displayName: person.displayName, locale: person.locale, roles: person.roles, active: person.active, expectedVersion: person.version, commandId: randomUUID(), ...patch });

beforeEach(() => {
  fixture = createAccessTestRoot(); time = Date.now();
  service = createStaffAccess(fixture.settings, { now: () => time, runtimeInstanceId: "remembered-runtime-1", policy: { idleMs: 15 * 60_000 } });
});
afterEach(() => { fixture.cleanup(); });

describe("remembered sign-in on this Mac", () => {
  it("issues a device token after a password sign-in, stores only its digest and survives a server restart", async () => {
    const admin = await owner();
    const remembered = await service.rememberSignIn(admin.token);
    expect(remembered.deviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(remembered.expiresAt).toBe(time + DEVELOPMENT_ACCESS_POLICY.rememberedMs);
    const stored = rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).toBe(digest(remembered.deviceToken));
    expect(JSON.stringify(stored)).not.toContain(remembered.deviceToken);

    // Quitting the app stops the server: a new runtime no longer accepts the old session, but the remembered sign-in.
    const restarted = createStaffAccess(fixture.settings, { now: () => time, runtimeInstanceId: "remembered-runtime-2", policy: { idleMs: 15 * 60_000 } });
    expect(restarted.getSession(admin.token)).toBeNull();
    time += 60_000;
    const resumed = await restarted.resumeRememberedSignIn(remembered.deviceToken);
    expect(resumed.session.employee.login).toBe("owner");
    expect(resumed.session.permissions).toContain("staff:manage");
    expect(restarted.getSession(resumed.token)?.contextId).toBe(resumed.session.contextId);
    // The device token rotates on every use.
    expect(resumed.deviceToken).not.toBe(remembered.deviceToken);
    expect(rows()[0]!.token_hash).toBe(digest(resumed.deviceToken));
  });

  it("is refused for reception and processing staff", async () => {
    const admin = await owner();
    const reception = await employee(admin.token, "reception", ["Reception"]);
    const processing = await employee(admin.token, "processing", ["ProcessingEmployee"]);
    await expect(service.rememberSignIn(reception.token)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.rememberSignIn(processing.token)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const manager = await employee(admin.token, "manager", ["Management"]);
    await expect(service.rememberSignIn(manager.token)).resolves.toMatchObject({ deviceToken: expect.any(String) });
    expect(rows()).toHaveLength(1);
  });

  it("requires a recent password sign-in, and a resumed session still asks for the password for sensitive changes", async () => {
    const admin = await owner();
    time += DEVELOPMENT_ACCESS_POLICY.recentAuthenticationMs + 1;
    await expect(service.rememberSignIn(admin.token)).rejects.toMatchObject({ code: "REAUTHENTICATION_REQUIRED" });
    const fresh = await service.login({ login: "owner", password: admin.password });
    const remembered = await service.rememberSignIn(fresh.token);
    const resumed = await service.resumeRememberedSignIn(remembered.deviceToken);
    await expect(service.rememberSignIn(resumed.token)).rejects.toMatchObject({ code: "REAUTHENTICATION_REQUIRED" });
    await expect(service.createEmployee(resumed.token, { login: "later", displayName: "Synthetic later", locale: "de", roles: ["Reception"], password: secret(), commandId: randomUUID() }))
      .rejects.toMatchObject({ code: "REAUTHENTICATION_REQUIRED" });
  });

  it("ends with an explicit sign-out", async () => {
    const admin = await owner();
    const remembered = await service.rememberSignIn(admin.token);
    await service.logout(admin.token);
    await expect(service.resumeRememberedSignIn(remembered.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it("ends after 30 days, a password change, a role change to operator or deactivation", async () => {
    const admin = await owner();
    const expiring = await service.rememberSignIn(admin.token);
    time += DEVELOPMENT_ACCESS_POLICY.rememberedMs;
    await expect(service.resumeRememberedSignIn(expiring.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });

    const signedIn = await service.login({ login: "owner", password: admin.password });
    const manager = await employee(signedIn.token, "manager", ["Management"]);
    const byPassword = await service.rememberSignIn(manager.token);
    const newPassword = secret();
    await service.changeOwnPassword(manager.token, { currentPassword: manager.password, newPassword, commandId: randomUUID() });
    await expect(service.resumeRememberedSignIn(byPassword.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });

    const again = await service.login({ login: "manager", password: newPassword });
    const byRole = await service.rememberSignIn(again.token);
    const adminAgain = await service.login({ login: "owner", password: admin.password });
    const changed = await service.updateEmployee(adminAgain.token, update(again.session.employee, { roles: ["Reception"] }));
    await expect(service.resumeRememberedSignIn(byRole.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });

    await service.updateEmployee(adminAgain.token, update(changed, { roles: ["Management"] }));
    const third = await service.login({ login: "manager", password: newPassword });
    const byDeactivation = await service.rememberSignIn(third.token);
    const current = (await service.listEmployees(adminAgain.token)).find(person => person.login === "manager")!;
    await service.updateEmployee(adminAgain.token, update(current, { active: false }));
    await expect(service.resumeRememberedSignIn(byDeactivation.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it("treats a rotated-out token presented again as a copy and ends the remembered sign-in", async () => {
    const admin = await owner();
    const first = await service.rememberSignIn(admin.token);
    const resumed = await service.resumeRememberedSignIn(first.deviceToken);
    await expect(service.resumeRememberedSignIn(first.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    expect(rows()[0]!.revoked_at).toBe(time);
    await expect(service.resumeRememberedSignIn(resumed.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  });

  it("keeps one remembered sign-in per person and rejects malformed or unknown tokens", async () => {
    const admin = await owner();
    const first = await service.rememberSignIn(admin.token);
    const second = await service.rememberSignIn(admin.token);
    await expect(service.resumeRememberedSignIn(first.deviceToken)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(service.resumeRememberedSignIn(second.deviceToken)).resolves.toMatchObject({ session: expect.any(Object) });
    await expect(service.resumeRememberedSignIn("short")).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(service.resumeRememberedSignIn(randomBytes(32).toString("base64url"))).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
  });
});
