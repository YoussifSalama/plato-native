import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TokensGuard } from '../credits/tokens.guard';
import { ResumeV2Service } from './resume-v2.service';

// The shared layer the two engines read: ENGINE 1 (facts, no AI) and ENGINE 2 (JD analysis + match).
@Controller('resume-v2')
@UseGuards(JwtAuthGuard)
export class ResumeV2Controller {
  constructor(private readonly v2: ResumeV2Service) {}

  @Get('facts')
  facts(@Req() req: AuthenticatedRequest) {
    return this.v2.facts(req.userId);
  }

  @Post('jd/:jobId')
  @UseGuards(TokensGuard)
  jd(@Req() req: AuthenticatedRequest, @Param('jobId') jobId: string) {
    if (!/^[0-9a-f]{24}$/.test(jobId))
      throw new BadRequestException('Invalid job');
    return this.v2.jd(req.userId, jobId);
  }
}
