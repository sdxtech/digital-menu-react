import { Types } from 'mongoose';
import { AppRole } from '../auth/roles.constants';
import { UsersService } from './users.service';

describe('UsersService email recipients', () => {
  it('filters active users by role, site, and assigned user ids', async () => {
    const userId = new Types.ObjectId().toString();
    const siteId = new Types.ObjectId().toString();
    const lean = jest
      .fn()
      .mockResolvedValue([
        { _id: userId, name: 'Manager', email: 'MANAGER@example.com' },
      ]);
    const select = jest.fn().mockReturnValue({ lean });
    const model = { find: jest.fn().mockReturnValue({ select }) };
    const sites = {
      findSummariesByCodes: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              'S001',
              { id: siteId, code: 'S001', name: 'Site 1', isActive: true },
            ],
          ]),
        ),
    };
    const service = new UsersService(model as never, sites as never);

    const result = await service.findActiveEmailRecipients({
      roles: [AppRole.UnitManager],
      site: 's001',
      userIds: [userId],
    });

    expect(model.find).toHaveBeenCalledWith({
      $and: [
        { roles: { $in: [AppRole.UnitManager] } },
        { isActive: { $ne: false } },
        { email: { $type: 'string', $ne: '' } },
        { _id: { $in: [expect.any(Types.ObjectId)] } },
        {
          $or: [{ sites: 'S001' }, { siteId: expect.any(Types.ObjectId) }],
        },
      ],
    });
    expect(result).toEqual([
      { id: userId, name: 'Manager', email: 'manager@example.com' },
    ]);
  });

  it('does not query Mongo when assigned ids are invalid', async () => {
    const model = { find: jest.fn() };
    const sites = { findSummariesByCodes: jest.fn() };
    const service = new UsersService(model as never, sites as never);

    const result = await service.findActiveEmailRecipients({
      roles: [AppRole.Chef],
      userIds: ['invalid-id'],
    });

    expect(result).toEqual([]);
    expect(model.find).not.toHaveBeenCalled();
  });
});

describe('UsersService password changes', () => {
  it('updates the password and revokes existing sessions together', async () => {
    const user = {
      id: 'user-1',
      email: 'chef@corp.test',
      name: 'Chef',
    };
    const select = jest.fn().mockResolvedValue(user);
    const model = {
      findById: jest.fn().mockReturnValue({ select }),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const service = new UsersService(model as never, {} as never);

    await expect(
      service.updatePassword('user-1', 'new-secret'),
    ).resolves.toEqual(user);
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'user-1' },
      {
        $set: { passwordHash: expect.any(String) },
        $inc: { sessionVersion: 1 },
        $unset: {
          refreshTokenHash: 1,
          refreshTokenDigest: 1,
          sid: 1,
          lastActivityAt: 1,
        },
      },
    );
  });
});

describe('UsersService account controls', () => {
  const setup = () => {
    const user = {
      id: 'user-1',
      isActive: true,
      idleTimeoutMinutes: 60 as number | undefined,
      save: jest.fn().mockResolvedValue(undefined),
      toObject() {
        return {
          id: this.id,
          isActive: this.isActive,
          idleTimeoutMinutes: this.idleTimeoutMinutes,
        };
      },
    };
    const model = {
      findById: jest.fn().mockResolvedValue(user),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    };
    const sites = {
      findSummariesByIds: jest.fn().mockResolvedValue(new Map()),
      findSummariesByCodes: jest.fn().mockResolvedValue(new Map()),
    };
    return {
      user,
      model,
      service: new UsersService(model as never, sites as never),
    };
  };

  it('deactivates and invalidates sessions and OTP versions atomically', async () => {
    const { service, model } = setup();
    await service.updateById('user-1', { isActive: false });
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'user-1' },
      {
        $set: { isActive: false },
        $inc: { sessionVersion: 1 },
        $unset: {
          sid: 1,
          refreshTokenDigest: 1,
          refreshTokenHash: 1,
          lastActivityAt: 1,
        },
      },
    );
  });

  it('clears the custom timeout without changing a running session', async () => {
    const { service, model, user } = setup();
    await service.updateById('user-1', { idleTimeoutMinutes: null });
    expect(user.idleTimeoutMinutes).toBeUndefined();
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it('reactivates without restoring tokens', async () => {
    const { service, model } = setup();
    await service.updateById('user-1', { isActive: true });
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'user-1' },
      { $set: { isActive: true } },
    );
  });
  it('updates OTP policy and revokes tokens and trusted-device versions together', async () => {
    const { service, model } = setup();
    await service.updateById('user-1', { otpRequired: false });
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'user-1' },
      {
        $set: { otpRequired: false },
        $inc: { sessionVersion: 1 },
        $unset: {
          sid: 1,
          refreshTokenDigest: 1,
          refreshTokenHash: 1,
          lastActivityAt: 1,
        },
      },
    );
  });

  it('keeps existing sessions when saving an unchanged default OTP policy', async () => {
    const { service, model } = setup();
    await service.updateById('user-1', { otpRequired: true });
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: 'user-1' },
      { $set: { otpRequired: true } },
    );
  });
});
