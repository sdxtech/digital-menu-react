import { SetMetadata } from '@nestjs/common';

export const ALLOW_PENDING_EULA = 'allowPendingEula';
export const AllowPendingEula = () => SetMetadata(ALLOW_PENDING_EULA, true);
