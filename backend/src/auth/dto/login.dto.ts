import { IsEmail, IsString } from 'class-validator';

export class LoginDto {
  @IsString()
  captchaToken: string;

  @IsEmail()
  email: string;

  @IsString()
  password: string;
}
