import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { IngestAdminController } from './ingest-admin.controller';
import { IngestService } from './ingest.service';

// The job-ingestion engine (Fantastic Jobs → our `jobs` table). Prisma and Semantic are global.
@Module({
  imports: [AdminModule],
  controllers: [IngestAdminController],
  providers: [IngestService],
})
export class IngestModule {}
