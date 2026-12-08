import { randomUUID } from 'crypto';
import { createConnection, type Connection, type Model } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { User, UserSchema } from '../users/schemas/user.schema';
import { AppRole } from './roles.constants';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';

const integration = process.env.AUTH_TEST_MONGO_URI ? describe : describe.skip;
integration('Atomic authentication sessions with MongoDB', () => {
  let connection: Connection;
  let model: Model<User>;
  let users: UsersService;
  const ids: string[] = [];
  const jwt = new JwtService({ secret: 'session-test-secret' });
  const token = (id: string, sid: string) =>
    jwt.sign(
      { sub: id, jti: randomUUID(), sid, sessionVersion: 0 },
      { expiresIn: '8h' },
    );
  const fixture = async () => {
    const user = await model.create({
      name: 'Session fixture',
      email: `${randomUUID()}@example.test`,
      passwordHash: 'fixture',
      roles: [AppRole.Chef],
      isActive: true,
    });
    ids.push(user.id);
    return user;
  };
  beforeAll(async () => {
    connection = await createConnection(process.env.AUTH_TEST_MONGO_URI!, {
      dbName: 'spices_auth_tests',
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
    }).asPromise();
    model = connection.model<User>(
      'SessionFixture',
      UserSchema,
      'session_fixtures',
    );
    users = new UsersService(model as never, {} as never);
  });
  afterAll(async () => {
    if (connection) {
      if (ids.length) await model.deleteMany({ _id: { $in: ids } });
      await connection.close();
    }
  });

  it('matches the entire JWT and allows exactly one concurrent rotation', async () => {
    const user = await fixture();
    const sid = randomUUID();
    const original = token(user.id, sid);
    const replacement = token(user.id, sid);
    expect(original.slice(0, 72)).toBe(replacement.slice(0, 72));
    expect(
      await users.startSession(user.id, user.email, 0, sid, original),
    ).toBe(true);
    const results = await Promise.all([
      users.rotateSession(user.id, sid, 0, original, replacement, 28800000),
      users.rotateSession(
        user.id,
        sid,
        0,
        original,
        token(user.id, sid),
        28800000,
      ),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(
      await users.rotateSession(
        user.id,
        sid,
        0,
        original,
        token(user.id, sid),
        28800000,
      ),
    ).toBe(false);
  });

  it('keeps logged-out access tokens revoked after a new login and ignores stale logout', async () => {
    const user = await fixture();
    const oldSid = randomUUID();
    await users.startSession(
      user.id,
      user.email,
      0,
      oldSid,
      token(user.id, oldSid),
    );
    await users.revokeSession(user.id, oldSid);
    const newSid = randomUUID();
    await users.startSession(
      user.id,
      user.email,
      0,
      newSid,
      token(user.id, newSid),
    );
    await users.revokeSession(user.id, oldSid);
    const strategy = new JwtStrategy(
      { get: () => '480', getOrThrow: () => 'session-test-secret' } as never,
      users,
      {} as never,
    );
    const payload = {
      sub: user.id,
      name: user.name,
      email: user.email,
      roles: [AppRole.Chef],
      site: 'TEST',
      sessionVersion: 0,
    };
    await expect(
      strategy.validate({ ...payload, sid: oldSid }),
    ).rejects.toThrow('SESSION_REVOKED');
    await expect(strategy.validate(payload)).rejects.toThrow('SESSION_REVOKED');
    await expect(
      strategy.validate({ ...payload, sid: newSid }),
    ).resolves.toBeDefined();
  });

  it('cannot resurrect a session when logout finishes before or after rotation', async () => {
    const user = await fixture();
    for (const logoutFirst of [true, false]) {
      const sid = randomUUID();
      const original = token(user.id, sid);
      await users.startSession(user.id, user.email, 0, sid, original);
      if (logoutFirst) await users.revokeSession(user.id, sid);
      expect(
        await users.rotateSession(
          user.id,
          sid,
          0,
          original,
          token(user.id, sid),
          28800000,
        ),
      ).toBe(!logoutFirst);
      if (!logoutFirst) await users.revokeSession(user.id, sid);
      const state = await users.findByIdWithSessionState(user.id);
      expect(state?.sid).toBeUndefined();
      expect(state?.refreshTokenDigest).toBeUndefined();
    }
  });

  it('rejects idle sessions and login finishing after a password-version change', async () => {
    const user = await fixture();
    const sid = randomUUID();
    const original = token(user.id, sid);
    await users.startSession(user.id, user.email, 0, sid, original);
    await model.updateOne(
      { _id: user.id },
      { $set: { lastActivityAt: new Date(0) } },
    );
    expect(
      await users.rotateSession(
        user.id,
        sid,
        0,
        original,
        token(user.id, sid),
        28800000,
      ),
    ).toBe(false);
    await model.updateOne({ _id: user.id }, { $inc: { sessionVersion: 1 } });
    expect(
      await users.startSession(
        user.id,
        user.email,
        0,
        randomUUID(),
        token(user.id, sid),
      ),
    ).toBe(false);
  });
  it('rejects an expired signed refresh JWT and a legacy token without sid', async () => {
    const user = await fixture();
    const sid = randomUUID();
    const expired = jwt.sign(
      { sub: user.id, sid, jti: randomUUID(), sessionVersion: 0 },
      { expiresIn: -1 },
    );
    await users.startSession(user.id, user.email, 0, sid, expired);
    const service = new AuthService(
      users,
      {} as never,
      jwt,
      {
        get: () => undefined,
        getOrThrow: () => 'session-test-secret',
      } as never,
      {} as never,
    );
    await expect(service.refresh(expired)).rejects.toThrow(
      'Invalid refresh token',
    );
    await expect(
      service.refresh(jwt.sign({ sub: user.id, jti: randomUUID() })),
    ).rejects.toThrow('Invalid refresh token');
  });
});
