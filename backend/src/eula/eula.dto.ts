import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

export class AcceptEulaDto {
  @IsInt()
  @Min(1)
  version: number;
}

export class PublishEulaDto {
  @IsInt()
  @Min(0)
  expectedVersion: number;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 160)
  @Matches(/^[^\r\n]+$/)
  title: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : value,
  )
  @IsString()
  @Length(1, 50000)
  body: string;

  @IsOptional()
  @IsObject()
  content?: Record<string, unknown>;
}

export class EulaAcceptancesQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page = 1;

  @IsOptional()
  @IsString()
  @Length(0, 160)
  search?: string;
}
