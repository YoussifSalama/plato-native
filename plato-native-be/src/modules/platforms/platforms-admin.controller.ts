import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AdminGuard,
  AdminPage,
  type AdminRequest,
} from '../admin/admin-auth.guard';
import { PlatformsService } from './platforms.service';

// Search platform switches. The panel has no page for them any more (Fantastic Jobs replaced it, and
// outside sources are off), so this is super admin only. Every write lands in the admin audit log (interceptor),
// and in the platform's own history with before/after.
@Controller('admin/platforms')
@UseGuards(AdminGuard)
@AdminPage('admin')
export class PlatformsAdminController {
  constructor(private readonly platforms: PlatformsService) {}

  @Get()
  list() {
    return this.platforms.list();
  }

  @Patch(':key/switch')
  setSwitch(
    @Req() req: AdminRequest,
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.platforms.setSwitch(key, body, req.admin.email);
  }
}
