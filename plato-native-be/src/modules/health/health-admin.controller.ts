import { Controller, Get, UseGuards } from '@nestjs/common';
import { AdminGuard, AdminPage } from '../admin/admin-auth.guard';
import { HealthService } from './health.service';

// Admin panel, System health page.
@Controller('admin/health')
@UseGuards(AdminGuard)
@AdminPage('health')
export class HealthAdminController {
  constructor(private readonly health: HealthService) {}

  @Get()
  report() {
    return this.health.report();
  }
}
