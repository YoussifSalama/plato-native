import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard, AdminPage } from '../admin/admin-auth.guard';
import { parse } from '../admin/admin.schema';
import { PULLS } from './ingest-scope';
import { IngestService, ingestMode } from './ingest.service';

const backfillSchema = z.object({
  pull: z
    .string()
    .refine((k) => PULLS.some((p) => p.key === k), {
      message: 'not a pull',
    })
    .optional(),
  feed: z.enum(['ATS', 'JB']).optional(),
  maxJobs: z.number().int().positive().optional(),
  force: z.boolean().optional(),
});

// Admin panel: the job-ingestion engine (super admin only). The POSTs start the
// work in the background and answer at once; GET status shows how it went.
@Controller('admin/ingest')
@UseGuards(AdminGuard)
@AdminPage('admin')
export class IngestAdminController {
  constructor(private readonly ingest: IngestService) {}

  @Get('status')
  status() {
    return this.ingest.status();
  }

  // Free of job credits, but it does call Fantastic (two requests a pull).
  @Get('preview')
  preview() {
    this.refuseWhenOff();
    return this.ingest.preview();
  }

  @Post('backfill')
  @HttpCode(202)
  async backfill(@Body() body: unknown) {
    const opts = parse(backfillSchema, body);
    await this.refuse();
    void this.ingest.runBackfill(opts);
    return { started: true };
  }

  @Post('nightly')
  @HttpCode(202)
  async nightly() {
    await this.refuse();
    void this.ingest.runNightly();
    return { started: true };
  }

  // Puts the jobs of the backup files (INGEST_BACKUP_DIR) back into the database. No
  // request to Fantastic, so it works with the engine off.
  @Post('restore')
  @HttpCode(202)
  async restore() {
    if (await this.ingest.busy())
      throw new ConflictException('An ingest run is already going.');
    void this.ingest.restoreFromBackup().catch(() => undefined);
    return { started: true };
  }

  private refuseWhenOff() {
    if (ingestMode() === 'off')
      throw new ConflictException(
        'The ingest engine is off. Set FANTASTIC_INGEST=manual (or on) to use it.',
      );
  }

  private async refuse() {
    this.refuseWhenOff();
    if (await this.ingest.busy())
      throw new ConflictException('An ingest run is already going.');
  }
}
