import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { UserModule } from '../user/user.module';
import { JobListController } from './job-list.controller';
import { JobListService } from './job-list.service';

// The Jobs page list (design board 2b): multi-value filters and the Following tab, read through discovery.
@Module({
  imports: [AuthModule, UserModule, DiscoveryModule],
  controllers: [JobListController],
  providers: [JobListService],
  exports: [JobListService],
})
export class JobListModule {}
