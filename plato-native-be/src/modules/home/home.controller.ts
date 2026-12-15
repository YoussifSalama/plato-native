import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MAX_WEEKLY_GOAL } from './home.rules';
import { HomeService } from './home.service';

const goalSchema = z
  .object({ target: z.number().int().min(1).max(MAX_WEEKLY_GOAL) })
  .strict();

// The signed-in Home (design board 2a). Always the caller's own data: the seeker comes from the session.
@Controller('job-seeker/home')
@UseGuards(JwtAuthGuard)
export class HomeController {
  constructor(private readonly home: HomeService) {}

  @Get()
  overview(@Req() req: AuthenticatedRequest) {
    return this.home.overview(req.userId);
  }

  /** "This week's goal": how many applications the seeker wants sent per week. */
  @Patch('goal')
  setGoal(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = goalSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    return this.home.setGoal(req.userId, parsed.data.target);
  }
}
