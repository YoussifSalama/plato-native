import {
  Body,
  Controller,
  Post,
  Req,
  UnprocessableEntityException,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthenticatedRequest, JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { TokensGuard } from '../../credits/tokens.guard';
import { PrismaService } from '../../prisma/prisma.service';
import { Fact } from '../truth-extractor';
import { ContactMissingError, CvBlockedError, tailorCv } from './cv.tailor';

// POST /resume-v2/cv: Facts JSON + JD Analysis JSON -> tailored CV Markdown, keyword table, gaps, score, tokens.
const str = (max: number) => z.string().max(max);
const fact = z.object({
  fact_id: str(40),
  type: z.enum([
    'skill',
    'experience',
    'number',
    'education',
    'contact',
    'language',
    'project',
  ]),
  value: str(1200),
  proof_line: str(2000),
  company: str(200).nullable(),
  date: str(80).nullable(),
});
const job = z.object({ title: str(200), company: str(200), date: str(80) });
const requirement = z.object({
  any_of: z.array(str(80)).max(10),
  line: str(2000),
});
const jd = z.object({
  title: str(300),
  company: str(200),
  role: str(120).nullable(),
  must_have: z.array(requirement).max(60),
  nice_to_have: z.array(requirement).max(120),
  top_keywords: z.array(str(80)).max(15),
  or_groups: z.array(z.array(str(80)).max(10)).max(20),
  company_specific: str(2000).nullable(),
});
const body = z.object({
  name: str(120).optional(),
  facts: z.array(fact).min(1).max(400),
  jobs: z.array(job).max(30),
  jd,
  contact: z
    .object({
      email: str(200).nullable(),
      phone: str(60).nullable(),
      linkedin: str(300).nullable(),
      city: str(120).nullable(),
    })
    .nullable()
    .optional(),
  projects: z
    .array(z.object({ title: str(200), link: str(300).nullable() }))
    .max(20)
    .optional(),
  education: z
    .array(
      z.object({
        school: str(200),
        note: str(200).nullable(),
        lines: z.array(str(500)).max(10),
      }),
    )
    .max(10)
    .optional(),
  languages: z.array(str(120)).max(15).optional(),
});

@Controller('resume-v2')
@UseGuards(JwtAuthGuard)
export class ResumeV2CvController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('cv')
  @UseGuards(TokensGuard)
  async cv(@Req() req: AuthenticatedRequest, @Body() raw: unknown) {
    const parsed = body.safeParse(raw ?? {});
    if (!parsed.success)
      throw new BadRequestException(
        parsed.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join('.')}: ${i.message}`),
      );
    // The name is not a fact: from the request, else the account (read only).
    const name =
      parsed.data.name?.trim() ||
      (
        await this.prisma.user.findUnique({
          where: { id: req.userId },
          select: { full_name: true },
        })
      )?.full_name ||
      'Candidate';
    try {
      // Engine 1's new fact types (contact, language, project) pass through: the engine reads only
      // skill / experience / number / education facts and the typed fields above.
      const facts = parsed.data.facts as unknown as Fact[];
      return await tailorCv({ ...parsed.data, facts, name });
    } catch (e) {
      if (e instanceof ContactMissingError)
        throw new UnprocessableEntityException({
          error: 'contact_missing',
          message: 'contact missing',
          missing: e.missing,
        });
      if (e instanceof CvBlockedError)
        throw new UnprocessableEntityException({
          error: 'cv_blocked_by_qa',
          reasons: e.reasons,
        });
      throw e;
    }
  }
}
