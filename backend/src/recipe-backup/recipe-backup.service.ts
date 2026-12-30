import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Queue, Worker } from 'bullmq';
import type { RedisOptions } from 'ioredis';
import { createTransport } from 'nodemailer';
import { isEmail } from 'class-validator';
import { REDIS_OPTIONS } from '../redis/redis.constants';
import { Recipe } from '../recipes/schemas/recipe.schema';
import { Site } from '../sites/schemas/site.schema';
import { BackupPart, BackupRun, BackupSettings } from './recipe-backup.schema';
import { UpdateBackupDto } from './recipe-backup.dto';
import { backupWorkbook } from './backup-workbook';
import { randomUUID } from 'node:crypto';
import { BackupTargetDto } from './recipe-backup.dto';
import { defaultBackupSchedule, isBackupDue } from './backup-schedule';

export function backupDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

@Injectable()
export class RecipeBackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecipeBackupService.name);
  private queue?: Queue;
  private worker?: Worker;
  constructor(
    @InjectModel(BackupSettings.name)
    private readonly settings: Model<BackupSettings>,
    @InjectModel(BackupRun.name) private readonly runs: Model<BackupRun>,
    @InjectModel(BackupPart.name) private readonly parts: Model<BackupPart>,
    @InjectModel(Recipe.name) private readonly recipes: Model<Recipe>,
    @InjectModel(Site.name) private readonly sites: Model<Site>,
    @Inject(REDIS_OPTIONS) private readonly redis: RedisOptions,
    private readonly config: ConfigService,
  ) {}

  async onModuleInit() {
    if (process.env.VERCEL === '1') return;
    this.queue = new Queue('recipe-backup', { connection: this.redis });
    this.worker = new Worker(
      'recipe-backup',
      async (job) => {
        const data = job.data as { date?: string; target?: BackupTargetDto };
        const scheduledAt = new Date(job.opts.prevMillis ?? Date.now());
        if (!data.date && !data.target) {
          const settings = await this.settings
            .findOne({ key: 'default' })
            .lean();
          if (!settings?.enabled || !isBackupDue(settings, scheduledAt)) return;
        }
        const date = data.date ?? backupDate(scheduledAt);
        await job.updateData({ ...data, date });
        await this.deliver(date, data.target);
      },
      { connection: this.redis, concurrency: 1 },
    );
    this.worker.on('error', (error) => this.logger.error(error.message));
    this.worker.on('failed', (_job, error) => this.logger.error(error.message));
    for (const repeat of await this.queue.getRepeatableJobs()) {
      if (repeat.name === 'daily')
        await this.queue.removeRepeatableByKey(repeat.key);
    }
    await this.queue.add(
      'schedule-check',
      {},
      {
        repeat: { pattern: '* * * * *', tz: 'Asia/Jakarta' },
        jobId: 'recipe-backup-schedule-check',
        attempts: 4,
        backoff: { type: 'exponential', delay: 60000 },
        removeOnComplete: 30,
        removeOnFail: 30,
      },
    );
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
  }

  private smtpReady() {
    return Boolean(
      this.config.get('BACKUP_SMTP_HOST') &&
      this.config.get('BACKUP_SMTP_FROM'),
    );
  }

  async getSettings() {
    const [settings, lastRun, sites] = await Promise.all([
      this.settings.findOne({ key: 'default' }).lean(),
      this.runs.findOne().sort({ createdAt: -1 }).select('-__v').lean(),
      this.sites.find().sort({ name: 1 }).select('code name').lean(),
    ]);
    return {
      settings: {
        ...defaultBackupSchedule,
        ...(settings ?? {
          enabled: false,
          email: '',
          siteMode: 'all',
          sites: [],
        }),
      },
      lastRun,
      sites,
      smtpReady: this.smtpReady(),
      schedulerReady: process.env.VERCEL !== '1',
    };
  }

  private async validateTarget(dto: BackupTargetDto, requireEmail: boolean) {
    const email = dto.email.trim();
    if ((email || requireEmail) && !isEmail(email))
      throw new BadRequestException('Enter a valid backup email.');
    if (requireEmail && (!this.smtpReady() || process.env.VERCEL === '1'))
      throw new BadRequestException(
        'Configure backup SMTP and a persistent backend worker before enabling backups.',
      );
    if (dto.siteMode === 'selected') {
      if (!dto.sites.length)
        throw new BadRequestException('Select at least one site.');
      if (
        (await this.sites.countDocuments({ code: { $in: dto.sites } })) !==
        dto.sites.length
      )
        throw new BadRequestException('Unknown site selected.');
    }
    return email;
  }

  async sendNow(dto: BackupTargetDto) {
    const email = await this.validateTarget(dto, true);
    if (!this.queue)
      throw new BadRequestException('Backup worker is unavailable.');
    const date = `${backupDate()}-manual-${randomUUID()}`;
    const target = { ...dto, email, sites: [...dto.sites] };
    const run = await this.runs.create({ date, email, status: 'queued' });
    try {
      await this.queue.add(
        'manual',
        { date, target },
        {
          jobId: date,
          attempts: 4,
          backoff: { type: 'exponential', delay: 60000 },
          removeOnComplete: 30,
          removeOnFail: 30,
        },
      );
    } catch (error) {
      run.status = 'failed';
      run.error = 'Unable to queue backup. Please try again.';
      await run.save();
      throw error;
    }
    return { message: 'Backup queued for delivery.', runId: date };
  }

  async saveSettings(dto: UpdateBackupDto) {
    const email = await this.validateTarget(dto, dto.enabled);
    await this.settings.findOneAndUpdate(
      { key: 'default' },
      {
        $set: { ...dto, email, sites: dto.siteMode === 'all' ? [] : dto.sites },
      },
      { upsert: true },
    );
    return this.getSettings();
  }

  async deliver(date: string, target?: BackupTargetDto) {
    const settings =
      target ?? (await this.settings.findOne({ key: 'default' }).lean());
    if (!settings || (!target && !(settings as BackupSettings).enabled)) return;
    const displayDate = date.slice(0, 10);
    let run = await this.runs.findOne({ date });
    if (run?.status === 'sent') return;
    try {
      if (!run) run = await this.runs.create({ date, email: settings.email });
      if (!run.partCount) {
        await this.parts.deleteMany({ date });
        const sites = await this.sites
          .find(
            settings.siteMode === 'selected'
              ? { code: { $in: settings.sites } }
              : {},
          )
          .sort({ code: 1 })
          .lean();
        const summary: string[] = [];
        let index = 0;
        let total = 0;
        for (const site of sites) {
          const recipes = await this.recipes
            .find({
              site: site.code,
              approvalStatus: 'approved',
              isDraft: { $ne: true },
              deletedAt: null,
            })
            .sort({ _id: 1 })
            .lean();
          summary.push(
            `${site.name} (${site.code}): ${recipes.length} recipes`,
          );
          total += recipes.length;
          const saveChunk = async (
            chunk: Recipe[],
            suffix: string,
          ): Promise<void> => {
            const content = await backupWorkbook(chunk, site.name);
            if (content.length > 3 * 1024 * 1024) {
              if (chunk.length === 1)
                throw new Error(
                  `Recipe ${chunk[0].name} exceeds attachment size limit.`,
                );
              const middle = Math.ceil(chunk.length / 2);
              await saveChunk(chunk.slice(0, middle), `${suffix}a`);
              await saveChunk(chunk.slice(middle), `${suffix}b`);
              return;
            }
            index += 1;
            await this.parts.create({
              date,
              index,
              filename: `SPICES-Recipes-${site.code.replace(/[^a-zA-Z0-9_-]/g, '_')}-${displayDate}-${suffix}.xlsx`,
              content,
            });
          };
          // Limit memory and worksheet size as well as the final compressed size.
          for (let offset = 0; offset < recipes.length; offset += 200)
            await saveChunk(
              recipes.slice(offset, offset + 200),
              String(offset / 200 + 1),
            );
        }
        // Send a summary even if every selected site is empty.
        if (!index) {
          index = 1;
          await this.parts.create({
            date,
            index,
            filename: '',
            content: Buffer.alloc(0),
          });
        }
        run.summary = summary.join('\n');
        run.recipeCount = total;
        run.partCount = index;
        await run.save();
      }
      run.status = 'sending';
      run.error = '';
      await run.save();
      const user = this.config.get<string>('BACKUP_SMTP_USER');
      const transport = createTransport({
        host: this.config.getOrThrow<string>('BACKUP_SMTP_HOST'),
        port: Number(this.config.get('BACKUP_SMTP_PORT') ?? 465),
        secure: this.config.get('BACKUP_SMTP_SECURE') !== 'false',
        auth: user
          ? {
              user,
              pass: this.config.getOrThrow<string>('BACKUP_SMTP_PASSWORD'),
            }
          : undefined,
        connectionTimeout: 30000,
        socketTimeout: 60000,
      });
      const attachments: { filename: string; content: Buffer }[] = [];
      for await (const part of this.parts
        .find({ date, sent: false })
        .sort({ index: 1 })
        .cursor()) {
        if (part.filename) {
          attachments.push({ filename: part.filename, content: part.content });
        }
      }
      await transport.sendMail({
        from: this.config.getOrThrow<string>('BACKUP_SMTP_FROM'),
        to: run.email,
        subject: `SPICES Recipe Backup ${displayDate}`,
        text: `Berikut merupakan backup recipe dari SPICES.\nTanggal backup: ${displayDate}\nTotal recipe yang dibackup: ${run.recipeCount ?? 0}\n\n${attachments.length ? 'File Excel backup terlampir pada email ini.' : 'Tidak ada recipe yang tersedia untuk dibackup.'}`,
        messageId: `<recipe-backup-${date}@spices.local>`,
        attachments,
      });
      run.status = 'sent';
      await run.save();
      await this.parts.deleteMany({ date });
    } catch (error) {
      if (run) {
        run.status = 'failed';
        run.error = error instanceof Error ? error.message : String(error);
        await run.save();
      }
      throw error;
    }
  }
}
