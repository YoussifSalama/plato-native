import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { TokensGuard } from '../../credits/tokens.guard';
import { coverLetter } from './write';

// POST /resume-v2/cover-letter: Facts JSON + JD Analysis JSON (+ name, contact) -> a 3-paragraph letter
// signed in code, or 422 with the
// QA reasons (no letter). Called by the orchestrator on need; not by Career Chat.

const str = (n: number) => z.string().max(n);
const requirement = z.object({
  any_of: z.array(str(80)).max(12),
  line: str(2000),
});
const body = z.object({
  facts: z
    .array(
      z.object({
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
        value: str(1500),
        proof_line: str(1500),
        company: str(200).nullable(),
        date: str(100).nullable(),
      }),
    )
    .min(1)
    .max(400),
  jd: z.object({
    title: str(300).min(1),
    company: str(200).min(1),
    role: str(200).nullable(),
    must_have: z.array(requirement).max(60),
    nice_to_have: z.array(requirement).max(60),
    top_keywords: z.array(str(80)).max(20),
    or_groups: z.array(z.array(str(80)).max(12)).max(20),
    company_specific: str(2000).nullable(),
  }),
  // The signature, from Engine 1 (GET /resume-v2/facts: name, contact). No name -> 422, no letter.
  name: str(100).nullable().optional(),
  contact: z
    .object({
      email: str(200).nullable().optional(),
      phone: str(60).nullable().optional(),
      linkedin: str(300).nullable().optional(),
      city: str(120).nullable().optional(),
    })
    .nullable()
    .optional(),
});

@Controller('resume-v2/cover-letter')
@UseGuards(JwtAuthGuard)
export class CoverLetterController {
  @Post()
  @HttpCode(200)
  @UseGuards(TokensGuard)
  async create(@Body() raw: unknown) {
    const r = body.safeParse(raw);
    if (!r.success) throw new BadRequestException(r.error.issues[0]?.message);
    const out = await coverLetter(
      r.data.facts,
      r.data.jd,
      r.data.name,
      r.data.contact,
    );
    if (out.status === 'blocked') throw new UnprocessableEntityException(out);
    return out;
  }
}
