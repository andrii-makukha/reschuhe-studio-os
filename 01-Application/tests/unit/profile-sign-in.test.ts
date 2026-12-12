import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { createStaffAccess, type AccessPolicy } from '../../src/server/staff-access/staff-access-service';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { changeSetting } from '../../src/server/settings/settings-store';
import { shiftAction } from '../../src/server/shifts/service';
import { readDaySummary } from '../../src/server/day-summary/read-summary';
import { discardDrafts, parkDrafts, parsedDrafts, takeDrafts, PARKED_DRAFTS_TTL_MS } from '../../src/server/staff-access/parked-drafts';

// F78 (owner approval 10.12.2026): profile tiles, the screen-wide limit, the 5-minute lock and parked drafts.
// Synthetic TEST employees in an isolated root only.
type Fixture = ReturnType<typeof createAccessTestRoot>;
let fixture: Fixture, time: number;
const secret = () => `${randomBytes(18).toString('base64url')} Äя`;
const passwords = new Map<string, string>();
function access(policy: Partial<AccessPolicy> = {}, runtimeInstanceId = 'tiles-runtime') {
  return createStaffAccess(fixture.settings, { now: () => time, runtimeInstanceId, policy });
}
function db<T>(action: (sqlite: ReturnType<typeof openAccessDatabase>['sqlite']) => T): T {
  const connection = openAccessDatabase(fixture.settings);
  try { return action(connection.sqlite); } finally { connection.close(); }
}
async function team(service: ReturnType<typeof access>) {
  const ownerPassword = secret(); passwords.set('owner', ownerPassword);
  const owner = await service.bootstrapAdministrator({ login: 'owner', displayName: 'TEST Owner', locale: 'de', roles: ['Admin', 'Management'], password: ownerPassword });
  const admin = await service.login({ login: 'owner', password: ownerPassword });
  const people: Record<string, string> = { owner: owner.id };
  for (const [login, name] of [['lena', 'TEST Lena'], ['peter', 'TEST Peter'], ['ivan', 'TEST Ivan']] as const) {
    const temporary = secret(), final = secret();
    const employee = await service.createEmployee(admin.token, { login, displayName: name, locale: 'de', roles: ['Reception'], password: temporary, commandId: randomUUID() });
    const first = await service.login({ login, password: temporary });
    await service.changeOwnPassword(first.token, { currentPassword: temporary, newPassword: final, commandId: randomUUID() });
    passwords.set(login, final); people[login] = employee.id;
  }
  return { people, adminToken: admin.token };
}
const tileOf = (service: ReturnType<typeof access>, name: string) => service.signInScreen().profiles.find(profile => profile.name === name)!.tileId;

beforeEach(() => { fixture = createAccessTestRoot(); time = Date.parse('2026-12-10T09:00:00Z'); passwords.clear(); });
afterEach(() => fixture.cleanup());

describe('sign-in screen before anyone signs in', () => {
  it('shows only names and "on shift", in the leadership order, without hidden or inactive people', async () => {
    const service = access();
    const { people } = await team(service);
    const lena = await service.login({ login: 'lena', password: passwords.get('lena')! });
    shiftAction(fixture.settings, 'tiles-runtime', lena.token, { action: 'start', expectedVersion: 0, commandId: randomUUID() }, time);
    let screen = service.signInScreen();
    expect(screen.mode).toBe('tiles');
    expect(screen.idleMinutes).toBe(5);
    expect(screen.profiles.map(profile => [profile.name, profile.onShift])).toEqual([['TEST Ivan', false], ['TEST Lena', true], ['TEST Owner', false], ['TEST Peter', false]]);
    for (const profile of screen.profiles) {
      // F74 §3.3 point 3 (owner 11.12.2026): "shift ending" is the only addition before sign-in, a flag without a time.
      expect(Object.keys(profile).sort()).toEqual(['ending', 'name', 'onShift', 'remembered', 'tileId']);
      expect(profile.ending).toBe(false);
      expect(profile.tileId).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(Object.values(people)).not.toContain(profile.tileId);
      expect(profile.remembered).toBeNull();
    }
    db(sqlite => changeSetting(sqlite, people.owner!, { key: 'access.profile-tiles', value: { order: [people.peter, people.owner], hidden: [people.ivan] }, expectedVersion: 0, commandId: randomUUID() }));
    screen = service.signInScreen([people.owner!]);
    expect(screen.profiles.map(profile => profile.name)).toEqual(['TEST Peter', 'TEST Owner', 'TEST Lena']);
    expect(screen.profiles.find(profile => profile.name === 'TEST Owner')!.remembered).toBe(people.owner);
    db(sqlite => sqlite.prepare("UPDATE employee_accounts SET active=0 WHERE id=?").run(people.peter));
    expect(service.signInScreen().profiles.map(profile => profile.name)).toEqual(['TEST Owner', 'TEST Lena']);
    db(sqlite => changeSetting(sqlite, people.owner!, { key: 'access.sign-in', value: 'login', expectedVersion: 0, commandId: randomUUID() }));
    expect(service.signInScreen()).toEqual({ mode: 'login', idleMinutes: 5, profiles: [] });
  });

  it('gives tile ids that hold for this server run only', async () => {
    const service = access();
    await team(service);
    const first = tileOf(service, 'TEST Lena');
    expect(tileOf(service, 'TEST Lena')).toBe(first);
    // The HTTP layer builds a service per request: the same run must give the same id.
    expect(tileOf(access(), 'TEST Lena')).toBe(first);
    const restarted = access({}, 'tiles-runtime-2');
    expect(tileOf(restarted, 'TEST Lena')).not.toBe(first);
    await expect(restarted.login({ tileId: first, password: passwords.get('lena')! })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('refuses unknown, malformed and inactive ids in the tile order', async () => {
    const service = access();
    const { people } = await team(service);
    const change = (value: unknown) => db(sqlite => changeSetting(sqlite, people.owner!, { key: 'access.profile-tiles', value, expectedVersion: 0, commandId: randomUUID() }));
    expect(() => change({ order: [randomUUID()], hidden: [] })).toThrow('INVALID_INPUT');
    expect(() => change({ order: [people.lena, people.lena], hidden: [] })).toThrow('INVALID_INPUT');
    expect(() => change({ order: ['not-an-id'], hidden: [] })).toThrow('INVALID_INPUT');
    expect(() => change({ order: [], hidden: [], extra: true })).toThrow('INVALID_INPUT');
    expect(() => change({ order: [], hidden: Array.from({ length: 51 }, () => randomUUID()) })).toThrow('INVALID_INPUT');
    db(sqlite => sqlite.prepare("UPDATE employee_accounts SET active=0 WHERE id=?").run(people.ivan));
    expect(() => change({ order: [people.ivan], hidden: [] })).toThrow('INVALID_INPUT');
  });
});

describe('sign-in by tile', () => {
  it('signs in the chosen person; a wrong password, an unknown tile and an inactive person get the same answer', async () => {
    const service = access();
    const { people } = await team(service);
    const signedIn = await service.login({ tileId: tileOf(service, 'TEST Lena'), password: passwords.get('lena')! });
    expect(signedIn.session.employee.id).toBe(people.lena);
    await expect(service.login({ tileId: tileOf(service, 'TEST Lena'), password: passwords.get('peter')! })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(service.login({ tileId: 'A'.repeat(22), password: passwords.get('lena')! })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const ivan = tileOf(service, 'TEST Ivan');
    db(sqlite => sqlite.prepare("UPDATE employee_accounts SET active=0 WHERE id=?").run(people.ivan));
    await expect(service.login({ tileId: ivan, password: passwords.get('ivan')! })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(service.login({ tileId: 'short', password: 'x' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(service.login({ login: 'lena', tileId: tileOf(service, 'TEST Lena'), password: 'x' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('shares one per-account limit between the tile and the login form', async () => {
    const service = access({ accountAttempts: 3, screenFailures: 100 });
    await team(service);
    for (let i = 0; i < 3; i++) await expect(service.login({ tileId: tileOf(service, 'TEST Lena'), password: 'wrong password' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(service.login({ login: 'lena', password: passwords.get('lena')! })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(service.login({ tileId: tileOf(service, 'TEST Lena'), password: passwords.get('lena')! })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(service.login({ tileId: tileOf(service, 'TEST Peter'), password: passwords.get('peter')! })).resolves.toBeTruthy();
  });

  it('pauses every password sign-in after too many wrong passwords across tiles and tells the leadership', async () => {
    const service = access({ screenFailures: 6, screenWindowMs: 10 * 60_000, screenPauseMs: 10 * 60_000 });
    const { people } = await team(service);
    const tiles = ['TEST Lena', 'TEST Peter', 'TEST Ivan'].map(name => tileOf(service, name));
    // Two tries per profile stay under the per-account limit; together they reach the screen limit.
    for (const tile of tiles) for (let i = 0; i < 2; i++) await expect(service.login({ tileId: tile, password: 'guess ' + i })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(service.login({ tileId: tiles[0]!, password: passwords.get('lena')! })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(service.login({ login: 'owner', password: passwords.get('owner')! })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    const events = db(sqlite => sqlite.prepare("SELECT reason FROM access_security_events WHERE event='SignInPaused'").all() as { reason: string }[]);
    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0]!.reason)).toEqual({ attempts: 6, profiles: [people.ivan, people.lena, people.peter].sort(), unknown: 0 });
    const summary = db(sqlite => readDaySummary(sqlite, time));
    expect(summary.signInPauses).toEqual([{ at: time, attempts: 6, profiles: expect.arrayContaining(['TEST Lena', 'TEST Peter', 'TEST Ivan']), unknown: 0, active: true, until: time + 10 * 60_000, cleared: null }]);
    time += 10 * 60_000;
    await expect(service.login({ tileId: tiles[0]!, password: passwords.get('lena')! })).resolves.toBeTruthy();
  });

  it('counts unknown login names without naming them', async () => {
    const service = access({ screenFailures: 3 });
    await team(service);
    for (const login of ['nobody', 'nobody', 'someone']) await expect(service.login({ login, password: 'guess' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const reason = db(sqlite => (sqlite.prepare("SELECT reason FROM access_security_events WHERE event='SignInPaused'").get() as { reason: string }).reason);
    expect(JSON.parse(reason)).toEqual({ attempts: 3, profiles: [], unknown: 3 });
  });
});

describe('ending a sign-in pause early (owner 11.12.2026)', () => {
  it('lets Management end a running pause with a reason, logs it and keeps the thresholds', async () => {
    const service = access({ screenFailures: 3 });
    const { people, adminToken } = await team(service);
    const lena = await service.login({ login: 'lena', password: passwords.get('lena')! });
    for (let i = 0; i < 3; i++) await expect(service.login({ login: 'peter', password: 'guess ' + i })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(service.signInPause()).toEqual({ since: time, until: time + 10 * 60_000 });
    await expect(service.login({ login: 'ivan', password: passwords.get('ivan')! })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    // The pause stops passwords only: Touch ID still brings the leadership back to end it.
    const remembered = await service.rememberSignIn(adminToken);
    await expect(service.resumeRememberedSignIn(remembered.deviceToken)).resolves.toBeTruthy();
    // Reception cannot, and a reason is required.
    await expect(service.clearSignInPause(lena.token, { reason: 'TEST' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(service.clearSignInPause(adminToken, { reason: '   ' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    time += 60_000;
    await expect(service.clearSignInPause(adminToken, { reason: 'TEST Peter hat sich vertippt' })).resolves.toEqual({ cleared: true });
    expect(service.signInPause()).toBeNull();
    await expect(service.login({ login: 'ivan', password: passwords.get('ivan')! })).resolves.toBeTruthy();
    const logged = db(sqlite => sqlite.prepare("SELECT actor_id actor,reason FROM access_security_events WHERE event='SignInPauseCleared'").all() as { actor: string; reason: string }[]);
    expect(logged).toHaveLength(1);
    expect(logged[0]!.actor).toBe(people.owner);
    expect(JSON.parse(logged[0]!.reason)).toEqual({ pausedAt: time - 60_000, reason: 'TEST Peter hat sich vertippt' });
    const [pause] = db(sqlite => readDaySummary(sqlite, time)).signInPauses;
    expect(pause).toMatchObject({ active: false, cleared: { by: 'TEST Owner', at: time, reason: 'TEST Peter hat sich vertippt' } });
    // Nothing to end any more; the same limit pauses the screen again.
    await expect(service.clearSignInPause(adminToken, { reason: 'TEST' })).resolves.toEqual({ cleared: false });
    for (let i = 0; i < 3; i++) await expect(service.login({ login: 'peter', password: 'again ' + i })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(service.login({ login: 'ivan', password: passwords.get('ivan')! })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('Touch ID after a lock and after a sign-out', () => {
  it('keeps the remembered sign-in when the person is switched and ends it on an explicit sign-out', async () => {
    const service = access();
    await team(service);
    const first = await service.login({ login: 'owner', password: passwords.get('owner')! });
    const remembered = await service.rememberSignIn(first.token);
    await service.logout(first.token, { keepRemembered: true });
    const resumed = await service.resumeRememberedSignIn(remembered.deviceToken);
    expect(resumed.session.employee.displayName).toBe('TEST Owner');
    await service.logout(resumed.token);
    await expect(service.resumeRememberedSignIn(resumed.deviceToken)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });
});

describe('automatic lock', () => {
  it('ends an inactive session after the default five minutes and keeps the shift open', async () => {
    const service = access();
    await team(service);
    const lena = await service.login({ login: 'lena', password: passwords.get('lena')! });
    expect(lena.session.idleExpiresAt).toBe(time + 5 * 60_000);
    shiftAction(fixture.settings, 'tiles-runtime', lena.token, { action: 'start', expectedVersion: 0, commandId: randomUUID() }, time);
    time += 5 * 60_000;
    expect(service.getSession(lena.token)).toBeNull();
    expect(service.signInScreen().profiles.find(profile => profile.name === 'TEST Lena')!.onShift).toBe(true);
  });
});

describe('parked drafts', () => {
  it('returns drafts once and only to their own employee', () => {
    const lena = randomUUID(), peter = randomUUID();
    const parked = parsedDrafts('/orders/abc?tab=x', { orders: { 'item:1': { values: { description: 'TEST Halbschuh' } } } })!;
    expect(parkDrafts(lena, parked, 1000)).toBe(true);
    expect(takeDrafts(peter, 1000)).toBeNull();
    expect(takeDrafts(lena, 1000)).toEqual(parked);
    expect(takeDrafts(lena, 1000)).toBeNull();
    parkDrafts(lena, parked, 1000);
    expect(takeDrafts(lena, 1000 + PARKED_DRAFTS_TTL_MS)).toBeNull();
    parkDrafts(lena, parked, 1000); discardDrafts(lena);
    expect(takeDrafts(lena, 1000)).toBeNull();
  });

  it('merges what two tabs of one person park; the later tab chooses the page', () => {
    const lena = randomUUID();
    parkDrafts(lena, parsedDrafts('/customers', { customers: { drafts: { a: { key: 'a' } }, active: 'a' }, pickup: { input: 'R1' } })!, 1000);
    parkDrafts(lena, parsedDrafts('/orders/x', { customers: { drafts: { b: { key: 'b' } }, active: null }, orders: { f: { key: 'f' } } })!, 1001);
    expect(takeDrafts(lena, 1002)).toEqual({ path: '/orders/x', drafts: { customers: { drafts: { a: { key: 'a' }, b: { key: 'b' } }, active: 'a' }, pickup: { input: 'R1' }, orders: { f: { key: 'f' } } } });
  });

  it('accepts only an app path, known form ids and a bounded size', () => {
    const ok = { customers: { drafts: {} } };
    expect(parsedDrafts('https://example.invalid/', ok)).toBeNull();
    expect(parsedDrafts('//evil', ok)).toBeNull();
    expect(parsedDrafts('/a b', ok)).toBeNull();
    expect(parsedDrafts('/orders', {})).toBeNull();
    expect(parsedDrafts('/orders', { 'Bad Id': 1 })).toBeNull();
    expect(parsedDrafts('/orders', { orders: 'x'.repeat(300 * 1024) })).toBeNull();
    expect(parsedDrafts('/orders', ok)).toEqual({ path: '/orders', drafts: ok });
  });
});
