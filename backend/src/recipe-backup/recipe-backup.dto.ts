import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsString,
  MaxLength,
  IsInt,
  Matches,
  Min,
  Max,
} from 'class-validator';

export class BackupTargetDto {
  @IsString() @MaxLength(254) email: string;
  @IsIn(['all', 'selected']) siteMode: 'all' | 'selected';
  @IsArray() @ArrayUnique() @IsString({ each: true }) sites: string[];
}

export class UpdateBackupDto extends BackupTargetDto {
  @IsBoolean() enabled: boolean;
  @IsIn(['daily', 'weekly', 'monthly']) frequency:
    | 'daily'
    | 'weekly'
    | 'monthly' = 'daily';
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) time = '00:00';
  @IsInt() @Min(0) @Max(6) dayOfWeek = 1;
  @IsInt() @Min(1) @Max(31) dayOfMonth = 1;
}
