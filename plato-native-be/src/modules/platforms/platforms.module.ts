import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { PlatformsAdminController } from './platforms-admin.controller';
import { PlatformsService } from './platforms.service';

@Module({
  imports: [AdminModule],
  controllers: [PlatformsAdminController],
  providers: [PlatformsService],
  exports: [PlatformsService],
})
export class PlatformsModule {}
