import { RecipeBackupService } from './recipe-backup.service';
import { createTransport } from 'nodemailer';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

describe('backup delivery retries', () => {
  const setup = () => {
    const run = {
      status: 'failed',
      email: 'backup@example.com',
      partCount: 2,
      save: jest.fn().mockResolvedValue(undefined),
    };
    const part = {
      index: 2,
      filename: 'backup.xlsx',
      content: Buffer.from('file'),
      sent: false,
      save: jest.fn().mockResolvedValue(undefined),
    };
    const parts = {
      find: jest.fn().mockReturnValue({
        sort: () => ({
          cursor: async function* () {
            yield await Promise.resolve(part);
          },
        }),
      }),
      deleteMany: jest.fn().mockResolvedValue(undefined),
    };
    const service = new RecipeBackupService(
      {
        findOne: () => ({ lean: () => Promise.resolve({ enabled: true }) }),
      } as never,
      { findOne: () => Promise.resolve(run) } as never,
      parts as never,
      {} as never,
      {} as never,
      {},
      {
        get: (key: string) =>
          ['BACKUP_SMTP_HOST', 'BACKUP_SMTP_FROM'].includes(key)
            ? 'smtp.example.com'
            : undefined,
        getOrThrow: () => 'smtp.example.com',
      } as never,
    );
    const sendMail = jest.fn();
    jest.mocked(createTransport).mockReturnValue({ sendMail } as never);
    return { service, sendMail, part, parts, run };
  };

  it('sends only pending parts and records success', async () => {
    const { service, sendMail, part, parts, run } = setup();
    sendMail.mockResolvedValue({});
    await service.deliver('2026-12-22');
    expect(parts.find).toHaveBeenCalledWith({
      date: '2026-12-22',
      sent: false,
    });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(part.sent).toBe(true);
    expect(run.status).toBe('sent');
    expect(parts.deleteMany).toHaveBeenCalledWith({ date: '2026-12-22' });
  });

  it('keeps failed parts available for the next attempt', async () => {
    const { service, sendMail, part, parts, run } = setup();
    sendMail.mockRejectedValue(new Error('SMTP unavailable'));
    await expect(service.deliver('2026-12-22')).rejects.toThrow(
      'SMTP unavailable',
    );
    expect(part.sent).toBe(false);
    expect(parts.deleteMany).not.toHaveBeenCalled();
    expect(run.status).toBe('failed');
  });

  it('delivers manual runs even when daily settings are disabled', async () => {
    const { service, sendMail, run } = setup();
    Object.defineProperty(service, 'settings', {
      value: {
        findOne: jest.fn(() => {
          throw new Error('Daily settings should not be read');
        }),
      },
    });
    sendMail.mockResolvedValue({});
    await service.deliver('2026-12-22-manual-example', {
      email: 'backup@example.com',
      siteMode: 'all',
      sites: [],
    });
    expect(run.status).toBe('sent');
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'SPICES Recipe Backup 2026-12-22 (2/2)',
      }),
    );
  });

  it('queues separate manual runs with a snapshot of the chosen email and sites', async () => {
    const { service } = setup();
    const add = jest.fn().mockResolvedValue({});
    const create = jest.fn().mockResolvedValue({ save: jest.fn() });
    Object.defineProperty(service, 'queue', { value: { add } });
    Object.defineProperty(service, 'runs', { value: { create } });
    Object.defineProperty(service, 'sites', {
      value: { countDocuments: jest.fn().mockResolvedValue(1) },
    });
    const target = {
      email: 'custom@example.com',
      siteMode: 'selected' as const,
      sites: ['SITE-A'],
    };
    const first = await service.sendNow(target);
    const second = await service.sendNow(target);
    expect(first.runId).not.toBe(second.runId);
    expect(add).toHaveBeenCalledWith(
      'manual',
      { date: first.runId, target },
      expect.objectContaining({ attempts: 4 }),
    );
    expect(create).toHaveBeenCalledWith({
      date: first.runId,
      email: target.email,
      status: 'queued',
    });
  });

  it('rejects manual delivery without a valid recipient', async () => {
    const { service } = setup();
    await expect(
      service.sendNow({ email: '', siteMode: 'all', sites: [] }),
    ).rejects.toThrow('Enter a valid backup email.');
  });
});
