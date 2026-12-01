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

// Admin panel, Platforms page: anyone with the page sees it; only the super admin ("admin" page)
// switches a platform or changes a price. Every write lands in the admin audit log (interceptor),
// and in the platform's own history with before/after.
@Controller('admin/platforms')
@UseGuards(AdminGuard)
@AdminPage('platforms')
export class PlatformsAdminController {
  constructor(private readonly platforms: PlatformsService) {}

  @Get()
  list() {
    return this.platforms.list();
  }

  @Patch(':key/switch')
  @AdminPage('admin')
  setSwitch(
    @Req() req: AdminRequest,
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.platforms.setSwitch(key, body, req.admin.email);
  }

  @Patch(':key/price')
  @AdminPage('admin')
  setPrice(
    @Req() req: AdminRequest,
    @Param('key') key: string,
    @Body() body: unknown,
  ) {
    return this.platforms.setPrice(key, body, req.admin.email);
  }
}
