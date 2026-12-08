import {
  IsBoolean,
  ValidateIf,
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class CreateUserDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  otpRequired?: boolean;

  @IsString()
  name: string;

  @IsEmail()
  email: string;

  @IsString()
  @MinLength(6)
  password: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  roles?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sites?: string[];

  @IsOptional()
  @IsString()
  siteId?: string;
}
