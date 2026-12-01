import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { UsageModule } from '../usage/usage.module';
import { AiBillService } from './ai-bill.service';
import { CostsAdminController } from './costs-admin.controller';
import { SystemCostService } from './system-cost.service';

@Module({
  imports: [AdminModule, UsageModule],
  controllers: [CostsAdminController],
  providers: [SystemCostService, AiBillService],
})
export class CostsModule {}
