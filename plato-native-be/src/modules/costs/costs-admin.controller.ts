import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AdminGuard, AdminPage } from '../admin/admin-auth.guard';
import { parseRange } from '../usage/usage-stats';
import { SystemCostService } from './system-cost.service';
import { AiBillService } from './ai-bill.service';
import { AI_PROVIDERS, type AiProvider } from './ai-bills';

// Admin panel, System cost page. Reading needs the page; the monthly services table is the
// super admin's ("admin" page). Writes land in the admin audit log (interceptor).
@Controller('admin/costs')
@UseGuards(AdminGuard)
@AdminPage('costs')
export class CostsAdminController {
  constructor(
    private readonly costs: SystemCostService,
    private readonly bills: AiBillService,
  ) {}

  // AI bills: our recorded OpenAI / Claude cost against their bills (docs/pricing/05-ai-bill-check.md)
  @Get('bills')
  billsReport(
    @Query('provider') provider = 'openai',
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    if (!AI_PROVIDERS.includes(provider as AiProvider))
      throw new BadRequestException(
        `provider is one of ${AI_PROVIDERS.join(', ')}`,
      );
    return this.bills.compare(provider as AiProvider, parseRange(from, to));
  }

  @Post('bills/pull')
  @AdminPage('admin')
  pullBills() {
    return this.bills.run();
  }

  // { provider, fileName, text, save }: save false = preview only
  @Post('bills/upload')
  @AdminPage('admin')
  uploadBill(@Body() body: unknown) {
    return this.bills.upload(body);
  }

  @Get()
  report(@Query('from') from?: string, @Query('to') to?: string) {
    return this.costs.report(parseRange(from, to));
  }

  // Fantastic subscription USD and the payment fee (% + fixed): numbers no bill gives
  @Get('settings')
  settings() {
    return this.costs.settings();
  }

  @Patch('settings')
  @AdminPage('admin')
  saveSettings(@Body() body: unknown) {
    return this.costs.saveSettings(body);
  }

  @Post('monthly')
  @AdminPage('admin')
  add(@Body() body: unknown) {
    return this.costs.addMonthly(body);
  }

  @Patch('monthly/:id')
  @AdminPage('admin')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.costs.updateMonthly(id, body);
  }

  @Delete('monthly/:id')
  @AdminPage('admin')
  remove(@Param('id') id: string) {
    return this.costs.removeMonthly(id);
  }
}
