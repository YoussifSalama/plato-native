import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { DocumentsModule } from '../documents/documents.module';
import { HealthAdminController } from './health-admin.controller';
import { HealthService } from './health.service';

// Prisma and Semantic are global.
@Module({
  imports: [AdminModule, DocumentsModule],
  controllers: [HealthAdminController],
  providers: [HealthService],
  exports: [HealthService],
})
export class HealthModule {}
