import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { EulaController, SuperadminEulaController } from './eula.controller';
import { EulaPdfService } from './eula-pdf.service';

@Module({
  imports: [AuthModule],
  controllers: [EulaController, SuperadminEulaController],
  providers: [EulaPdfService],
})
export class EulaModule {}
