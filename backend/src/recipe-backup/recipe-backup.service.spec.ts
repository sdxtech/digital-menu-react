import { RecipeBackupService } from './recipe-backup.service';
import { createTransport } from 'nodemailer';
import { Workbook } from 'exceljs';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

describe('backup delivery retries', () => {
  const setup = () => {
    const run = {
      status: 'failed',
      email: 'backup@example.com',
      partCount: 2,
      recipeCount: 3000,
      summary: 'Michelin (SITE-A): 3000 recipes',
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
    expect(part.save).not.toHaveBeenCalled();
    expect(run.status).toBe('sent');
    expect(parts.deleteMany).toHaveBeenCalledWith({ date: '2026-12-22' });
  });

  it('sends all pending attachments in one email with the total recipe count', async () => {
    const { service, sendMail, part, parts } = setup();
    const secondPart = { ...part, index: 3, filename: 'second-site.xlsx' };
    parts.find.mockReturnValue({
      sort: () => ({
        cursor: async function* () {
          yield await Promise.resolve(part);
          yield await Promise.resolve(secondPart);
        },
      }),
    });
    sendMail.mockResolvedValue({});
    await service.deliver('2026-12-22');
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: 'SPICES Recipe Backup 2026-12-22',
        messageId: '<recipe-backup-2026-12-22@spices.local>',
        attachments: [
          { filename: part.filename, content: part.content },
          { filename: secondPart.filename, content: secondPart.content },
        ],
      }),
    );
    const message = sendMail.mock.calls[0][0] as { text: string };
    expect(message.text).toContain('backup recipe dari SPICES');
    expect(message.text).toContain('Total recipe yang dibackup: 3000');
    expect(message.text).not.toContain('Michelin');
    expect(message.text).not.toContain('SITE-A');
    await service.deliver('2026-12-22');
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('sends a zero recipe summary when the backup is empty', async () => {
    const { service, sendMail, part, run } = setup();
    run.recipeCount = 0;
    part.filename = '';
    sendMail.mockResolvedValue({});
    await service.deliver('2026-12-22');
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [],
        text: expect.stringContaining('Total recipe yang dibackup: 0'),
      }),
    );
  });

  it.each([false, true])(
    'attaches the template workbook for manual=%s',
    async (manual) => {
      const { service, sendMail, run, part, parts } = setup();
      Object.assign(run, { partCount: 0 });
      const create = jest.fn().mockImplementation((data: object) => {
        Object.assign(part, data);
        return Promise.resolve(part);
      });
      Object.assign(parts, { create });
      Object.defineProperty(service, 'sites', {
        value: {
          find: () => ({
            sort: () => ({
              lean: () =>
                Promise.resolve([{ code: 'SITE-A', name: 'Michelin' }]),
            }),
          }),
        },
      });
      Object.defineProperty(service, 'recipes', {
        value: {
          find: () => ({
            sort: () => ({
              lean: () =>
                Promise.resolve([
                  {
                    name: 'Soup',
                    ingredients: [],
                    cookingMethod: ['Boil water'],
                  },
                ]),
            }),
          }),
        },
      });
      sendMail.mockResolvedValue({});
      await service.deliver(
        '2026-12-22',
        manual
          ? {
              email: run.email,
              siteMode: 'all',
              sites: [],
            }
          : undefined,
      );
      const message = sendMail.mock.calls[0][0] as {
        attachments: { filename: string; content: Buffer }[];
      };
      expect(message.attachments[0].filename).toContain('SITE-A');
      const workbook = new Workbook();
      await workbook.xlsx.load(
        Uint8Array.from(message.attachments[0].content).buffer,
      );
      expect(workbook.worksheets[0].getCell('B2').value).toBe('Michelin');
      expect(workbook.worksheets[0].getCell('J3').value).toBe('Boil water');
    },
  );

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
        subject: 'SPICES Recipe Backup 2026-12-22',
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
