import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TokensGuard } from '../credits/tokens.guard';
import { CvTemplateService } from './cv-template.service';

const jobIdOf = (id: string) => {
  if (!/^[0-9a-f]{24}$/.test(id)) throw new BadRequestException('Invalid job');
  return id;
};

// The CV engine from the manager's template. Not wired into applying: the current engine stays as it is.
@Controller('cv-template')
@UseGuards(JwtAuthGuard)
export class CvTemplateController {
  constructor(private readonly cvs: CvTemplateService) {}

  // The model steps are metered (cv_template.*), so the seeker pays for them in tokens like any service.
  @Post('jobs/:jobId')
  @UseGuards(TokensGuard)
  generate(@Req() req: AuthenticatedRequest, @Param('jobId') jobId: string) {
    return this.cvs.generate(req.userId, jobIdOf(jobId));
  }

  @Get('jobs/:jobId/pdf')
  async pdf(
    @Req() req: AuthenticatedRequest,
    @Param('jobId') jobId: string,
    @Res() res: Response,
  ) {
    const { bytes, name } = await this.cvs.pdf(req.userId, jobIdOf(jobId));
    res
      .setHeader('Content-Type', 'application/pdf')
      .setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      )
      .setHeader('Cache-Control', 'private, no-store')
      .send(bytes);
  }
}
