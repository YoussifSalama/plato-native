import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AdminGuard, AdminPage } from '../admin/admin-auth.guard';
import { parse } from '../admin/admin.schema';
import { DiscoveryService } from './discovery.service';

const refitSchema = z.object({ all: z.boolean().optional() });

// Admin panel (super admin): re-score the match % of stored matches. Only the fit fields change, nothing is
// deleted. Default: rows never scored; { all: true } re-scores every row (after a weight change). Runs in the
// background and answers at once; the server log says how many rows.
@Controller('admin/matching')
@UseGuards(AdminGuard)
@AdminPage('admin')
export class MatchingAdminController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Post('refit')
  @HttpCode(202)
  refit(@Body() body: unknown) {
    const { all } = parse(refitSchema, body ?? {});
    void this.discovery.refitAll(!all).catch(() => undefined);
    return { started: true, onlyMissing: !all };
  }
}
