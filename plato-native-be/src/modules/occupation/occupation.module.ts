import { Global, Module } from '@nestjs/common';
import { OccupationService } from './occupation.service';

// Global: search, alerts and matching read the same occupation of a title.
@Global()
@Module({ providers: [OccupationService], exports: [OccupationService] })
export class OccupationModule {}
