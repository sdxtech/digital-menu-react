import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '../users/users.module';
import {
  EulaAcceptance,
  EulaAcceptanceSchema,
  EulaVersion,
  EulaVersionSchema,
} from './eula.schemas';
import { EulaService } from './eula.service';

@Global()
@Module({
  imports: [
    UsersModule,
    MongooseModule.forFeature([
      { name: EulaVersion.name, schema: EulaVersionSchema },
      { name: EulaAcceptance.name, schema: EulaAcceptanceSchema },
    ]),
  ],
  providers: [EulaService],
  exports: [EulaService],
})
export class EulaStorageModule {}
