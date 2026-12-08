import { IsUUID, Matches } from 'class-validator';

export class OtpChallengeDto {
  @IsUUID()
  challengeId: string;
}

export class VerifyOtpDto extends OtpChallengeDto {
  @Matches(/^[0-9]{6}$/)
  code: string;
}
