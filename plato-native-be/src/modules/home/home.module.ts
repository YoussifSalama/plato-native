import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { JobListModule } from '../job-list/job-list.module';
import { HomeController } from './home.controller';
import { ApplicationsBoardService } from '../apply/applications-board.service';
import { HomeService } from './home.service';

// The signed-in Home (design board 2a): one aggregate read and the weekly goal.
@Module({
  imports: [AuthModule, DiscoveryModule, JobListModule],
  controllers: [HomeController],
  providers: [HomeService, ApplicationsBoardService],
})
export class HomeModule {}
