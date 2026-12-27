import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Optional,
  HttpCode,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { run } from '@openai/agents';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { JobSeekerService } from '../user/job-seeker.service';
import { JobSeekerPreferenceService } from '../user/job-seeker-preference.service';
import { JobSeekerProfileService } from '../user/job-seeker-profile.service';
import { IEnvParams } from '../../types/config/env.types';
import { createPreferenceSuggestionAgent } from './preferences-suggestion.agent';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  preferenceEditSchema,
  preferenceEstimateSchema,
} from './preferences.schema';
import { PrismaService } from '../prisma/prisma.service';
import { listedFilter } from '../discovery/adapters/local-index.adapter';
import { OccupationService } from '../occupation/occupation.service';
import { resolveCountry } from '../discovery/countries';
import { checkSalary } from '../discovery/salary-sanity';
import { metered } from '../usage/usage';
import {
  ProfileAnswersError,
  canHaveNone,
  languageOf,
  missingRequired,
  profileAnswersSchema,
  profileDraftSchema,
  readAnswers,
  referenceStore,
  upgradeDraft,
  writeAnswers,
  yearsFromExperience,
} from './profile-answers';
import {
  AboutError,
  aboutSchema,
  placeLine,
  showLink,
  writeAbout,
} from './about';

// First-load suggestion runs in flight, by job seeker.
const suggesting = new Map<string, Promise<unknown>>();

@Controller('job-seeker/preferences')
@UseGuards(JwtAuthGuard)
export class PreferencesController {
  constructor(
    private readonly jobSeekerService: JobSeekerService,
    private readonly preferenceService: JobSeekerPreferenceService,
    private readonly profileService: JobSeekerProfileService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
    @Optional() private readonly occupations?: OccupationService,
  ) {}

  private async requireJobSeekerId(userId: string) {
    const jobSeeker = await this.jobSeekerService.getByUserId(userId);
    if (!jobSeeker) throw new NotFoundException('Job seeker profile not found');
    return jobSeeker.id;
  }

  @Get()
  async getPreferences(@Req() req: AuthenticatedRequest) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);

    const existing = await this.preferenceService.get(jobSeekerId);
    // An empty suggestion saved before the CV was read is not kept forever.
    const frozen =
      'id' in existing &&
      existing.source === 'AI_SUGGESTED' &&
      !existing.roles.length;
    if ('id' in existing && !frozen) return existing;

    // No preferences yet — generate a one-time suggestion from the
    // already-confirmed structured profile (not raw documents). Before Plato
    // has read a CV there is nothing to suggest from: the defaults, unsaved,
    // so the suggestion still runs once the CV is read.
    const profile = await this.profileService.getFullProfile(jobSeekerId);
    if (
      !profile?.experiences.length &&
      !profile?.educations.length &&
      !profile?.skills.length
    )
      return existing;

    // Pages ask in parallel on first load: one AI run, one saved row.
    const pending = suggesting.get(jobSeekerId);
    if (pending) return pending;
    const job = (async () => {
      const model =
        this.configService.get<IEnvParams>('env')!.profileExtractionModel;
      const agent = createPreferenceSuggestionAgent(model);
      const result = metered(
        'onboarding.preferences',
        model,
        await run(agent, JSON.stringify(profile)),
      );
      const suggestion = result.finalOutput;
      if (!suggestion)
        throw new BadRequestException(
          'Could not generate preference suggestions',
        );

      return this.preferenceService.upsert(jobSeekerId, {
        roles: suggestion.roles,
        preferred_job_types: suggestion.employment_types,
        preferred_industries: suggestion.industries,
        preferred_locations: suggestion.locations,
        work_setup: suggestion.work_setup,
        salary_min: suggestion.salary_min,
        salary_max: suggestion.salary_max,
        salary_currency: suggestion.salary_currency,
        seniority: suggestion.seniority,
        // Counted from the CV's dates, like step 1's "about N years"; the model's guess only without dates.
        years_experience:
          yearsFromExperience(profile.experiences) ??
          suggestion.years_experience,
        source: 'AI_SUGGESTED',
      });
    })().finally(() => suggesting.delete(jobSeekerId));
    suggesting.set(jobSeekerId, job);
    return job;
  }

  @Patch()
  async savePreferences(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);

    // `confirm: false` saves without confirming (Profile > Links): only the seeker's own Continue
    // (onboarding, a search saved as preferences) marks the preferences confirmed, which is what
    // "onboarding done" reads. Absent means confirm, as before.
    const { confirm, ...fields } =
      body && typeof body === 'object' ? (body as { confirm?: unknown }) : {};
    const parsed = preferenceEditSchema.safeParse(fields);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);

    // The source is never client-supplied.
    // The search reads the levels list first (onboarding picks several). A level saved here that the list
    // does not hold (New search's "Save as my search preferences") replaces it, or the old list keeps
    // winning; the same level sent back with the rest of the form (Profile > Links) leaves the list alone.
    const level = parsed.data.seniority;
    const levels = level
      ? ((
          (await this.preferenceService.get(jobSeekerId)) as {
            seniority_levels?: string[];
          }
        ).seniority_levels ?? [])
      : [];
    return this.preferenceService.upsert(jobSeekerId, {
      ...parsed.data,
      ...(level && !levels.includes(level) && { seniority_levels: [level] }),
      ...(confirm !== false && { source: 'USER_CONFIRMED' as const }),
    });
  }

  // Onboarding step 2, "Your Plato profile" (design board 1b): all 36 answer keys (1b shows 25) in the screen's own
  // labels. First load runs the same one-time suggestion from the CV as GET /job-seeker/preferences.
  @Get('answers')
  async getAnswers(@Req() req: AuthenticatedRequest) {
    const prefs = await this.getPreferences(req);
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    return this.answersOf(
      jobSeekerId,
      prefs as Parameters<typeof readAnswers>[0],
    );
  }

  // Step 2's autosave while the seeker types: kept apart, so nothing is confirmed (onboarding stays
  // open) and nothing reaches forms until Continue saves for real.
  @Put('answers/draft')
  async saveDraft(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    const parsed = profileDraftSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const saved_at = new Date().toISOString();
    await this.prisma.jobSeeker.update({
      where: { id: jobSeekerId },
      data: {
        onboarding_draft: { ...parsed.data, saved_at },
      },
    });
    return { saved_at };
  }

  @Put('answers')
  async saveAnswers(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    const parsed = profileAnswersSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    // The real Continue / Save needs every required answer. Profile's one-answer saves (confirm: false)
    // don't, so a seeker who finished onboarding before a question became required is never stuck.
    if (parsed.data.confirm !== false) {
      const { user, skipped_questions } =
        await this.prisma.jobSeeker.findUniqueOrThrow({
          where: { id: jobSeekerId },
          select: {
            skipped_questions: true,
            user: { select: { avatar_key: true } },
          },
        });
      const missing = missingRequired(parsed.data.answers, {
        skipped: parsed.data.skipped ?? skipped_questions,
        hasPhoto: !!user.avatar_key,
      });
      if (missing.length) throw new BadRequestException(missing);
    }
    const current = await this.preferenceService.get(jobSeekerId);
    let out: ReturnType<typeof writeAnswers>;
    try {
      out = writeAnswers(parsed.data, current);
    } catch (e) {
      if (e instanceof ProfileAnswersError)
        throw new BadRequestException(e.message);
      throw e;
    }

    const seeker = await this.prisma.jobSeeker.findUniqueOrThrow({
      where: { id: jobSeekerId },
      select: {
        apply_facts: true,
        reference_people: true,
        location: true,
        languages: { select: { id: true, language: true, proficiency: true } },
      },
    });
    // Languages come from the list; a CV's own wording already saved may stay.
    const key = (s: string) => s.trim().toLowerCase();
    const had = new Set(seeker.languages.map((l) => key(l.language)));
    const unknown = out.languages.find(
      (l) => !languageOf(l.name) && !had.has(key(l.name)),
    );
    if (unknown)
      throw new BadRequestException(
        `Languages: pick "${unknown.name}" from the list`,
      );
    const facts = {
      ...((seeker.apply_facts ?? {}) as Record<string, unknown>),
    };
    // References as cards: the free text saved before them is kept aside once, never lost.
    const store = referenceStore(seeker.reference_people);
    const oldRefs =
      typeof facts.references === 'string' ? facts.references.trim() : '';
    const reference_people =
      out.people === null
        ? undefined
        : {
            people: out.people,
            ...((store.legacy ??
              (!store.people.length &&
                oldRefs &&
                oldRefs !== 'Available on request' &&
                oldRefs !== out.facts.references)) && {
              legacy: store.legacy ?? oldRefs,
            }),
          };
    for (const [k, v] of Object.entries(out.facts)) {
      if (v === null) delete facts[k];
      else facts[k] = v;
    }
    const home = (seeker.location ?? {}) as Record<string, unknown>;
    // Only what a person may not have can be skipped; one answered since is no longer skipped.
    const skipped = parsed.data.skipped?.filter(canHaveNone).filter((k) => {
      const v = (parsed.data.answers as Record<string, unknown>)[k];
      return Array.isArray(v)
        ? !v.length
        : !(typeof v === 'string' && v.trim());
    });
    await this.prisma.jobSeeker.update({
      where: { id: jobSeekerId },
      data: {
        apply_facts: facts as Prisma.InputJsonValue,
        // The date itself (apply_facts keeps the same day as text for the form filler).
        birth_date: parsed.data.answers.dob
          ? new Date(`${parsed.data.answers.dob}T00:00:00Z`)
          : null,
        ...(skipped && { skipped_questions: [...new Set(skipped)] }),
        ...(reference_people && {
          reference_people,
        }),
        ...(out.location && {
          location: { ...home, ...out.location },
        }),
        // Saved for real: the autosaved draft is done with.
        onboarding_draft: null,
      },
    });

    // Languages: a level picked here replaces the CV's wording; one removed here goes.
    const kept = new Set(out.languages.map((l) => key(l.name)));
    const gone = seeker.languages.filter((l) => !kept.has(key(l.language)));
    if (gone.length)
      await this.prisma.jobSeekerLanguage.deleteMany({
        where: {
          id: { in: gone.map((l) => l.id) },
          job_seeker_id: jobSeekerId,
        },
      });
    for (const l of out.languages) {
      const row = seeker.languages.find((x) => key(x.language) === key(l.name));
      if (!row)
        await this.prisma.jobSeekerLanguage.create({
          data: {
            job_seeker_id: jobSeekerId,
            language: l.name,
            proficiency: l.level || null,
          },
        });
      else if (l.level && l.level !== row.proficiency)
        await this.prisma.jobSeekerLanguage.update({
          where: { id: row.id },
          data: { proficiency: l.level },
        });
    }

    const saved = await this.preferenceService.upsert(jobSeekerId, {
      ...out.prefs,
      ...(parsed.data.confirm !== false && {
        source: 'USER_CONFIRMED' as const,
      }),
    });
    return this.answersOf(jobSeekerId, saved);
  }

  // Profile → About you (design board 4c): everything but the name and phone (PATCH /auth/me).
  @Get('about')
  async getAbout(@Req() req: AuthenticatedRequest) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    const [seeker, prefs] = await Promise.all([
      this.prisma.jobSeeker.findUniqueOrThrow({
        where: { id: jobSeekerId },
        select: {
          headline: true,
          contact_email: true,
          location: true,
          bio: true,
          apply_facts: true,
          user: { select: { email: true } },
          experiences: {
            select: { title: true, end_date: true },
            orderBy: { start_date: 'desc' },
          },
        },
      }),
      this.preferenceService.get(jobSeekerId),
    ]);
    const current =
      seeker.experiences.find((e) => !e.end_date) ?? seeker.experiences[0];
    const facts = (seeker.apply_facts ?? {}) as Record<string, unknown>;
    return {
      // Until they write their own: the job they have now, from the CV.
      headline: seeker.headline ?? current?.title ?? '',
      city: placeLine(
        seeker.location as { city?: string; country?: string } | null,
      ),
      linkedin: showLink(prefs.linkedin_url),
      website: showLink(prefs.portfolio_url),
      contact_email: seeker.contact_email ?? seeker.user.email,
      whatsapp: typeof facts.whatsapp === 'string' ? facts.whatsapp : '',
      summary: seeker.bio ?? '',
      email_me: prefs.email_notifications,
    };
  }

  @Put('about')
  async saveAbout(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    const parsed = aboutSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const seeker = await this.prisma.jobSeeker.findUniqueOrThrow({
      where: { id: jobSeekerId },
      select: { location: true, apply_facts: true },
    });
    let out: ReturnType<typeof writeAbout>;
    try {
      out = writeAbout(
        parsed.data,
        seeker.location as { city?: string; country?: string } | null,
      );
    } catch (e) {
      if (e instanceof AboutError) throw new BadRequestException(e.message);
      throw e;
    }
    const facts = {
      ...((seeker.apply_facts ?? {}) as Record<string, unknown>),
    };
    if (out.whatsapp) facts.whatsapp = out.whatsapp;
    else delete facts.whatsapp;
    await this.prisma.jobSeeker.update({
      where: { id: jobSeekerId },
      data: {
        headline: out.seeker.headline,
        contact_email: out.seeker.contact_email,
        location: out.seeker.location,
        apply_facts: facts as Prisma.InputJsonValue,
      },
    });
    await this.preferenceService.upsert(jobSeekerId, out.prefs);
    return this.getAbout(req);
  }

  // Profile → Settings → Notifications: "Email me when something needs me".
  @Put('notifications')
  async saveNotifications(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const jobSeekerId = await this.requireJobSeekerId(req.userId);
    const parsed = z.object({ email_me: z.boolean() }).safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const saved = await this.preferenceService.upsert(jobSeekerId, {
      email_notifications: parsed.data.email_me,
    });
    return { email_me: saved.email_notifications };
  }

  private async answersOf(
    jobSeekerId: string,
    prefs: Parameters<typeof readAnswers>[0],
  ) {
    const [seeker, alerts] = await Promise.all([
      this.prisma.jobSeeker.findUniqueOrThrow({
        where: { id: jobSeekerId },
        select: {
          apply_facts: true,
          skipped_questions: true,
          languages: {
            select: { language: true, proficiency: true },
            orderBy: { created_at: 'asc' },
          },
          educations: { select: { degree: true, end_date: true } },
          birth_date: true,
          onboarding_draft: true,
          reference_people: true,
          location: true,
          user: { select: { avatar_key: true } },
        },
      }),
      this.prisma.jobAlert.findMany({
        where: { job_seeker_id: jobSeekerId, kind: 'COMPANY' },
        select: { company: true },
        orderBy: { created_at: 'asc' },
      }),
    ]);
    const read = readAnswers(
      prefs,
      (seeker.apply_facts ?? {}) as Record<string, unknown>,
      {
        languages: seeker.languages,
        degrees: seeker.educations.map((e) => e.degree),
        birthDate: seeker.birth_date,
        gradYear:
          Math.max(
            0,
            ...seeker.educations.map((e) => e.end_date?.getUTCFullYear() ?? 0),
          ) || null,
        hasPhoto: !!seeker.user.avatar_key,
        wish: alerts.map((a) => a.company).filter((c): c is string => !!c),
        references: seeker.reference_people,
        location: seeker.location as { city?: unknown; country?: unknown },
      },
    );
    // Questions skipped before they became required count as unanswered again.
    const skipped = (seeker.skipped_questions ?? []).filter(canHaveNone);
    // An autosaved draft (step 2 left half done), sent apart: only onboarding lays it over the saved
    // answers; Profile and its strength count what is really saved.
    const d = profileDraftSchema
      .extend({ saved_at: z.string().optional() })
      .safeParse(seeker.onboarding_draft);
    return {
      ...read,
      skipped,
      ...(seeker.onboarding_draft &&
        d.success && {
          draft: {
            ...upgradeDraft(d.data),
            ...(d.data.saved_at && { saved_at: d.data.saved_at }),
          },
        }),
    };
  }

  // Onboarding, while the seeker edits (owner screen 02): "With these settings
  // Plato sees about N open jobs" and whether the salary is in the usual range.
  // Cheap: one count over the local index, no AI, no tokens.
  @Post('estimate')
  @HttpCode(200)
  async estimate(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = preferenceEstimateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues);
    const p = parsed.data;
    const seeker = await this.jobSeekerService.getByUserId(req.userId);
    if (!seeker) throw new NotFoundException('Job seeker profile not found');

    const remoteTypes = p.work_setup.filter(
      (w): w is 'onsite' | 'hybrid' | 'remote' | 'any' =>
        ['onsite', 'hybrid', 'remote', 'any'].includes(w),
    );
    const home = seeker.location as { city?: string; country?: string } | null;
    const residence = home
      ? resolveCountry([home.city, home.country].filter(Boolean).join(', '))
      : null;
    let openJobs = 0;
    if (p.roles.length) {
      // The same filter a search runs on the job index (local-index.adapter.ts), with every rule given.
      const res = (await this.prisma.job.aggregateRaw({
        pipeline: [
          {
            $match: listedFilter({
              titles: p.roles,
              occupations: (await this.occupations?.knownCodes(p.roles)) ?? [],
              locations: p.preferred_locations,
              remoteTypes,
              willingToRelocate: !!p.willing_to_relocate,
              jobTypes: p.preferred_job_types ?? [],
              seniorityLevels: p.seniority_levels ?? [],
              excludeKeywords: p.avoid_words ?? [],
              visaSponsorshipRequired: !!p.visa_sponsorship_required,
              homeCountry: residence,
            }),
          },
          { $count: 'n' },
        ] as Prisma.InputJsonValue[],
      })) as unknown as { n: number }[];
      openJobs = res[0]?.n ?? 0;
    }

    const amount = p.salary_max ?? p.salary_min;
    const targets = [
      ...new Set(
        p.preferred_locations
          .map((l) => resolveCountry(l))
          .filter((c): c is string => !!c),
      ),
    ];
    const salary =
      amount && p.salary_currency
        ? checkSalary({
            amount,
            currency: p.salary_currency,
            period: p.salary_period ?? 'MONTHLY',
            residence,
            targets,
            remote: remoteTypes.includes('remote'),
          })
        : null;
    return { openJobs, salary };
  }
}
