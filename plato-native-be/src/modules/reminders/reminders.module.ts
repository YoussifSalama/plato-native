import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NewsService } from './news.service';
import { RemindersService } from './reminders.service';

@Module({
  imports: [AuthModule],
  providers: [RemindersService, NewsService],
})
export class RemindersModule {}
