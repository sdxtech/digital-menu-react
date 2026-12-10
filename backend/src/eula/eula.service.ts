import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type QueryFilter } from 'mongoose';
import { UsersService } from '../users/users.service';
import type { EulaAcceptancesQuery, PublishEulaDto } from './eula.dto';
import { EulaAcceptance, EulaVersion } from './eula.schemas';
import { validateEulaContent } from './eula-content';

const acceptanceId = (userId: string, version: number) =>
  `${userId}:${version}`;
const hasDuplicateKey = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 11000;

const versionDetails = ({
  _id,
  title,
  publishedAt,
  publishedBy,
}: EulaVersion) => ({ version: _id, title, publishedAt, publishedBy });

@Injectable()
export class EulaService {
  constructor(
    @InjectModel(EulaVersion.name)
    private readonly versions: Model<EulaVersion>,
    @InjectModel(EulaAcceptance.name)
    private readonly acceptances: Model<EulaAcceptance>,
    private readonly users: UsersService,
  ) {}

  activeVersionNumber() {
    return this.versions
      .findOne()
      .sort({ _id: -1 })
      .select('_id')
      .lean()
      .exec()
      .then((version) => version?._id ?? 0);
  }

  async requireAcceptance(userId: string) {
    const version = await this.activeVersionNumber();
    if (version && !(await this.hasAccepted(userId, version))) {
      throw new ForbiddenException({
        code: 'EULA_REQUIRED',
        message: 'Accept the current EULA to continue.',
      });
    }
    return version;
  }

  private hasAccepted(userId: string, version: number) {
    return this.acceptances
      .exists({ _id: acceptanceId(userId, version) })
      .exec();
  }

  async canReceiveEvents(userId: string) {
    const version = await this.activeVersionNumber();
    return !version || Boolean(await this.hasAccepted(userId, version));
  }

  async status(userId: string) {
    const active = await this.versions
      .findOne()
      .sort({ _id: -1 })
      .lean()
      .exec();
    if (!active) return { required: false, version: null };
    if (await this.hasAccepted(userId, active._id)) {
      return { required: false, version: active._id };
    }
    const { version, title, publishedAt } = versionDetails(active);
    return {
      required: true,
      version,
      title,
      publishedAt,
      body: active.body,
      content: active.content,
    };
  }

  async accept(userId: string, version: number) {
    if (version !== (await this.activeVersionNumber())) this.versionChanged();

    const id = acceptanceId(userId, version);
    if (!(await this.hasAccepted(userId, version))) {
      const user = await this.users.findById(userId);
      if (!user?.isActive)
        throw new UnauthorizedException('User account unavailable.');
      try {
        await this.acceptances
          .updateOne(
            { _id: id },
            {
              $setOnInsert: {
                userId,
                name: user.name,
                email: user.email,
                version,
                acceptedAt: new Date(),
              },
            },
            { upsert: true, runValidators: true },
          )
          .exec();
      } catch (error) {
        if (
          !hasDuplicateKey(error) ||
          !(await this.hasAccepted(userId, version))
        )
          throw error;
      }
    }

    if (version !== (await this.activeVersionNumber())) this.versionChanged();
    return { required: false, version };
  }

  async listVersions() {
    const active = await this.versions
      .findOne()
      .sort({ _id: -1 })
      .lean()
      .exec();
    const history = active
      ? await this.versions
          .find({ _id: { $lte: active._id } })
          .select('-body')
          .sort({ _id: -1 })
          .lean()
          .exec()
      : [];
    return {
      active: active && {
        ...versionDetails(active),
        body: active.body,
        content: active.content,
      },
      history: history.map(versionDetails),
    };
  }

  async publish(userId: string, input: PublishEulaDto) {
    const content = input.content
      ? validateEulaContent(input.content)
      : undefined;
    const active = await this.versions
      .findOne()
      .sort({ _id: -1 })
      .lean()
      .exec();
    if (input.expectedVersion !== (active?._id ?? 0)) this.versionChanged();
    if (
      active?.title === input.title &&
      active.body === input.body &&
      JSON.stringify(active.content ?? null) === JSON.stringify(content ?? null)
    ) {
      throw new BadRequestException(
        'Change the EULA before publishing a new version.',
      );
    }
    try {
      const published = await this.versions.create({
        _id: input.expectedVersion + 1,
        title: input.title,
        body: input.body,
        content,
        publishedAt: new Date(),
        publishedBy: userId,
      });
      return versionDetails(published);
    } catch (error) {
      if (hasDuplicateKey(error)) this.versionChanged();
      throw error;
    }
  }

  async listAcceptances({ version, page, search }: EulaAcceptancesQuery) {
    const filter: QueryFilter<EulaAcceptance> = {};
    if (version) filter.version = version;
    const term = search?.trim();
    if (term) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escaped, 'i');
      filter.$or = [{ name: pattern }, { email: pattern }];
    }
    const pageSize = 25;
    const [rows, total] = await Promise.all([
      this.acceptances
        .find(filter)
        .sort({ acceptedAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean()
        .exec(),
      this.acceptances.countDocuments(filter).exec(),
    ]);
    return {
      items: rows.map(({ _id, ...row }) => ({ id: _id, ...row })),
      page,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async acceptanceWithVersion(id: string) {
    const acceptance = await this.acceptances.findById(id).lean().exec();
    if (!acceptance)
      throw new NotFoundException('EULA acceptance was not found.');
    const version = await this.versions
      .findById(acceptance.version)
      .lean()
      .exec();
    if (!version)
      throw new NotFoundException('Accepted EULA version was not found.');
    return { acceptance, version };
  }

  private versionChanged(): never {
    throw new ConflictException({
      code: 'EULA_VERSION_CHANGED',
      message: 'The active EULA has changed. Review the latest version.',
    });
  }
}
