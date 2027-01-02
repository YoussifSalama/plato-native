import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PDFParse } from 'pdf-parse';
import { IEnvParams } from '../../types/config/env.types';
import { rangeOf } from '../resume-v2/cv/cv.engine';
import { CvTemplateService } from '../cv-template/cv-template.service';
import { CvTemplate2Service } from '../cv-template2/cv-template2.service';
import { ResumeV2Service } from '../resume-v2/resume-v2.service';
import { analyzeJob, writeResume } from './resume-ai';
import { AtsReport, buildAts, chooseHeadline } from './resume-ats';
import { buildDoc, findGaps, canon, verifyParsedText } from './resume-checks';
import { buildFacts } from './resume-facts';
import { resumePdf } from './resume-render';
import { ResumeProfileService } from './resume-profile.service';
import {
  decideStrategy,
  marketFromCountry,
  needsMarketPreference,
  stageOf,
} from './resume-strategy';
import {
  Check,
  Market,
  ResumeDoc,
  ResumeProfile,
  ResumeStrategy,
  TemplateId,
} from './resume.types';

export interface BuildInput {
  jobSeekerId: string;
  // interactive: the Career chat, which can ask. auto: auto-apply, which never asks.
  mode: 'interactive' | 'auto';
  targetRole: string | null;
  jobDescription: string | null;
  // The stored job this is for, when there is one.
  job?: { id: string; company: string };
  // Where the job is (ISO). Decides the market unless `market` is given.
  jobCountry?: string | null;
  market?: Market;
  template?: TemplateId;
  careerChanger?: boolean;
  // Skills confirmed for this build only (e.g. answered on one application).
  confirmedSkills?: string[];
  // The seeker was asked about the gaps and chose to go on without them.
  ignoreGaps?: boolean;
}

export type BuildResult =
  | {
      status: 'built';
      pdf: Buffer;
      doc: ResumeDoc;
      strategy: ResumeStrategy;
      checks: Check[];
      // Keyword coverage against the posting; null when there is none.
      ats: AtsReport | null;
      // Required skills left off because nothing shows them (when set aside).
      gaps: string[];
    }
  | { status: 'needs_input'; kind: 'skill_gaps'; gaps: string[] }
  | { status: 'needs_input'; kind: 'market_preference'; market: Market };

// More pages than any resume has: no limit to shrink to (a stored plan must stay a number).
const ANY_LENGTH = 20;

async function parsePdf(pdf: Buffer) {
  const parser = new PDFParse({ data: pdf });
  try {
    const r = await parser.getText();
    return {
      text: r.pages.map((p) => p.text).join('\n'),
      pages: r.pages.length,
    };
  } finally {
    await parser.destroy();
  }
}

// One engine for the Career chat, the Tailor screen and applying: resume-v2 writes every CV, for any profession;
// this turns it into the document and the PDF. `suggest` only rewords a part the seeker is editing.
@Injectable()
export class ResumeEngine {
  private readonly logger = new Logger(ResumeEngine.name);
  private readonly env: IEnvParams;

  constructor(
    private readonly profiles: ResumeProfileService,
    config: ConfigService,
    private readonly v2: ResumeV2Service,
    private readonly template: CvTemplateService,
    private readonly template2: CvTemplate2Service,
  ) {
    this.env = config.get<IEnvParams>('env')!;
  }

  // Draw the PDF, re-read it like a parser, and tighten once if it runs long.
  // Also used to redraw a resume the seeker edited by hand.
  async render(
    doc: ResumeDoc,
    strategy: Pick<ResumeStrategy, 'maxPages'>,
  ): Promise<{ pdf: Buffer; checks: Check[]; pages: number }> {
    let pdf = await resumePdf(doc, this.env.applyBrowserChannel);
    let parsed = await parsePdf(pdf);
    // template2 (it has skill groups) keeps the text at its normal size when narrower margins are enough
    for (const step of doc.skillGroups
      ? (['tight', 'compact'] as const)
      : (['compact'] as const)) {
      if (parsed.pages <= strategy.maxPages) break;
      doc[step] = true;
      pdf = await resumePdf(doc, this.env.applyBrowserChannel);
      parsed = await parsePdf(pdf);
    }
    return {
      pdf,
      pages: parsed.pages,
      checks: [
        ...verifyParsedText(parsed.text, doc),
        {
          name: 'page_limit',
          ok: parsed.pages <= strategy.maxPages,
          detail: `${parsed.pages} of ${strategy.maxPages} pages`,
        },
      ],
    };
  }

  // A fresh draft of the wording for one stored resume, gated like any build.
  // The caller takes just the summary or bullets it asked about.
  async suggest(input: {
    jobSeekerId: string;
    targetRole: string | null;
    jobDescription: string | null;
    strategy: ResumeStrategy;
    note: string;
  }): Promise<ResumeDoc> {
    const profile = await this.profiles.load(input.jobSeekerId);
    const job = input.jobDescription
      ? await analyzeJob(this.env.applyResumeModel, {
          title: input.targetRole ?? profile.headline ?? 'Role',
          company: '',
          description: input.jobDescription,
        })
      : null;
    const gaps = job ? findGaps(job.required, profile, []) : [];
    const facts = buildFacts(profile);
    const written = await writeResume(this.env.applyResumeModel, {
      profile,
      facts,
      strategy: input.strategy,
      targetRole: input.targetRole,
      job: job && {
        required: job.required,
        preferred: job.preferred,
        keywords: job.keywords,
      },
      note: input.note,
    });
    const headline = chooseHeadline(profile, input.targetRole, []);
    return buildDoc(written, profile, facts, input.strategy, gaps, [], {
      headline: headline.text,
      terms: job ? [...job.required, ...job.preferred, ...job.keywords] : [],
    }).doc;
  }

  // The resume-v2 CV (facts from the CV's and profile's own lines, checked in code) in the shared document, so the
  // PDF, the review screen, edits and scores work on it.
  private async write(
    input: BuildInput,
    p: ResumeProfile,
    strategy: ResumeStrategy,
    confirmed: string[],
  ): Promise<BuildResult> {
    // RESUME_ENGINE=template: the manager's-template engine (cv-template); template2: the CV tailored and checked
    // (cv-template2); anything else: resume-v2.
    if (process.env.RESUME_ENGINE === 'template2' && input.jobDescription)
      return this.writeTemplate2(input, p, strategy, confirmed);
    if (process.env.RESUME_ENGINE === 'template' && input.jobDescription)
      return this.writeTemplate(input, p, strategy);
    const made = await this.v2.tailor(
      input.jobSeekerId,
      input.targetRole || input.jobDescription
        ? {
            id: input.job?.id ?? null,
            title: input.targetRole ?? p.headline,
            company: input.job?.company ?? '',
            description: input.jobDescription,
          }
        : null,
      { profile: p, confirmed },
    );
    const { parts } = made.cv;
    const gaps = findGaps(
      made.cv.gaps.filter((g) => g.need === 'must').map((g) => g.skill),
      p,
      confirmed,
    );
    if (gaps.length && !input.ignoreGaps)
      return { status: 'needs_input', kind: 'skill_gaps', gaps };

    const learning = p.skillEvidence
      .filter((e) => e.level === 'LEARNING')
      .map((e) => e.skill)
      .filter((s) => !parts.skills.some((x) => canon(x) === canon(s)));
    const filled = {
      summary: true,
      skills: parts.skills.length + learning.length > 0,
      experience: parts.experience.length > 0,
      projects: parts.projects.length > 0,
      education: p.educations.length > 0,
      certifications: p.certifications.length > 0,
      languages: p.languages.length > 0,
    };
    const doc: ResumeDoc = {
      name: p.fullName,
      headline: parts.headline,
      contact: [
        p.email,
        p.phone,
        p.location,
        p.links.linkedin,
        p.links.github,
        p.links.portfolio,
      ].filter((x): x is string => !!x),
      nationality: strategy.nationality ? p.nationality : null,
      sections: strategy.sections.filter((s) => filled[s]),
      summary: parts.summary,
      skills: parts.skills,
      learning,
      experiences: parts.experience.map((e) => {
        const r = rangeOf(e.date, new Date());
        const iso = (m: number) =>
          `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
        return {
          title: e.title,
          company: e.company,
          start: r ? iso(r.start) : e.date || null,
          end:
            !r || /(present|current|now|today)\s*$/i.test(e.date)
              ? null
              : iso(r.end),
          bullets: e.bullets,
        };
      }),
      projects: parts.projects.map((x) => ({
        name: x.title,
        role: null,
        url: x.link,
        bullets: x.bullets,
      })),
      educations: p.educations,
      certifications: p.certifications,
      languages: p.languages,
      template: strategy.template,
      compact: false,
    };
    const names = (list: { any_of: string[] }[]) =>
      // An "A or B" requirement counts once, by the member the CV shows.
      list.flatMap(
        (r) =>
          r.any_of.find((s) =>
            parts.skills.some((x) => canon(x) === canon(s)),
          ) ??
          r.any_of[0] ??
          [],
      );
    const ats = !input.jobDescription
      ? null
      : buildAts(
          doc,
          {
            text: doc.headline,
            jobTitle: made.jd.role,
            aligned: parts.held,
            note: '',
          },
          {
            required: names(made.jd.must_have),
            preferred: names(made.jd.nice_to_have),
            keywords: [],
          },
        );
    const { pdf, checks } = await this.render(doc, strategy);
    this.logger.log(
      `Resume built: score ${made.cv.score.total}, ${checks.map((c) => `${c.name}=${c.ok}`).join(' ')}`,
    );
    return {
      status: 'built',
      pdf,
      doc,
      strategy,
      checks: [
        ...checks,
        { name: 'claims_gate', ok: true, detail: 'resume-v2' },
      ],
      ats,
      gaps,
    };
  }

  // The template engine's CV in the shared document, so the PDF, the review screen and edits work on it as on resume-v2's.
  private async writeTemplate(
    input: BuildInput,
    p: ResumeProfile,
    strategy: ResumeStrategy,
  ): Promise<BuildResult> {
    const { run } = await this.template.cvFor(input.jobSeekerId, {
      title: input.targetRole ?? p.headline,
      company: input.job?.company ?? '',
      description: input.jobDescription!,
      location: null,
      work_type: null,
    });
    const { cv } = run;
    const doc: ResumeDoc = {
      name: cv.name || p.fullName,
      headline: cv.job_title,
      contact: [cv.contact, ...cv.links].filter((x): x is string => !!x),
      nationality: null,
      sections: strategy.sections.filter(
        (s) =>
          ({
            summary: true,
            skills: cv.skills.length > 0,
            experience: cv.experience.length > 0,
            projects: cv.projects.length > 0,
            education: cv.education.length > 0,
            certifications: cv.certifications.length > 0,
            languages: cv.languages.length > 0,
          })[s],
      ),
      summary: cv.summary,
      skills: cv.skills.flatMap((g) => g.items),
      learning: [],
      experiences: cv.experience.map((e) => ({
        title: e.title,
        company: [e.company, e.city, e.country].filter(Boolean).join(', '),
        start: e.start || null,
        end: /present/i.test(e.end) ? null : e.end || null,
        bullets: e.bullets,
      })),
      projects: cv.projects.map((x) => ({
        name: x.name,
        role: x.context || null,
        url: x.link ?? null,
        bullets: x.bullets,
      })),
      educations: cv.education.map((e) => ({
        institution: e.university,
        degree: [
          e.gpa ? `${e.degree} (GPA ${e.gpa})` : e.degree,
          ...e.details,
        ].join(', '),
        field: e.major ?? null,
        end: e.date ?? null,
      })),
      certifications: cv.certifications.map((c) => ({
        name: c.name,
        issuer: c.issuer ?? null,
      })),
      languages: cv.languages.map((l) => ({
        language: l.language,
        proficiency: l.level,
      })),
      template: strategy.template,
      compact: false,
    };
    const { pdf, checks } = await this.render(doc, strategy);
    this.logger.log(
      `Resume built (template engine): failed ${run.failed.join(',') || 'none'}, removed ${run.removed.length}`,
    );
    return {
      status: 'built',
      pdf,
      doc,
      strategy,
      checks: [
        ...checks,
        { name: 'claims_gate', ok: true, detail: 'cv-template' },
      ],
      ats: null,
      gaps: [],
    };
  }

  private async writeTemplate2(
    input: BuildInput,
    p: ResumeProfile,
    strategy: ResumeStrategy,
    confirmed: string[],
  ): Promise<BuildResult> {
    const made = await this.template2.write(
      input.jobSeekerId,
      p,
      strategy,
      {
        id: input.job?.id,
        title: input.targetRole ?? p.headline,
        company: input.job?.company ?? '',
        description: input.jobDescription!,
      },
      confirmed,
    );
    let doc = made.doc;
    // Two pages when the original fits in two; else the extra page stays: work is never cut to save space.
    let maxPages = ANY_LENGTH;
    let drawn = await this.render(doc, { maxPages });
    if (drawn.pages <= 2) maxPages = 2;
    else if (
      made.kind === 'tailored' &&
      (made.cv?.page_count ??
        (await this.render(made.original, { maxPages })).pages) <= 2
    ) {
      maxPages = 2;
      drawn = await this.render(doc, { maxPages });
    }
    // An employer's system must read the page back; when it cannot, the original goes instead.
    if (
      made.kind === 'tailored' &&
      drawn.checks.some((c) => c.name.startsWith('parse_') && !c.ok)
    ) {
      this.logger.warn('template2: the PDF did not read back, original used');
      doc = made.original;
      drawn = await this.render(doc, { maxPages: ANY_LENGTH });
    }
    // No rewrite was better: the file they uploaded goes, unchanged.
    const file =
      doc === made.original ? await this.template2.originalFile(made.cv) : null;
    const { post } = made;
    const unbridged = (s: string) =>
      (made.bridges ?? []).reduce(
        (x, b) => x.replace(b.replace(/\.$/, ''), ''),
        s,
      );
    const scored: ResumeDoc = {
      ...doc,
      summary: unbridged(doc.summary),
      experiences: doc.experiences.map((e) => ({
        ...e,
        bullets: e.bullets.map(unbridged),
      })),
    };
    const names = (must: boolean) =>
      (post?.skills ?? []).filter((s) => s.must === must).map((s) => s.name);
    return {
      status: 'built',
      pdf: file ?? drawn.pdf,
      doc,
      // no draft was clearly better: say so, in the reasons the seeker reads
      strategy:
        doc === made.original
          ? {
              ...strategy,
              maxPages,
              reasons: [
                ...strategy.reasons,
                'Your own wording was kept: a rewritten version was not clearly better for this job.',
              ],
            }
          : { ...strategy, maxPages },
      checks: [
        ...(file ? [] : drawn.checks), // they are about our drawing, not the uploaded file
        { name: 'claims_gate', ok: true, detail: 'template2' },
      ],
      ats:
        post &&
        buildAts(
          scored,
          {
            text: doc.headline,
            jobTitle: post.title,
            aligned: true,
            note: '',
          },
          { required: names(true), preferred: names(false), keywords: [] },
        ),
      gaps: [],
    };
  }

  async build(input: BuildInput): Promise<BuildResult> {
    const profile = await this.profiles.load(input.jobSeekerId);
    const market =
      input.market ?? marketFromCountry(input.jobCountry ?? profile.country);
    const interactive = input.mode === 'interactive';

    // Egypt is a product default, not a known rule: ask once (chat only).
    if (interactive && needsMarketPreference(market, profile.marketOverrides))
      return { status: 'needs_input', kind: 'market_preference', market };

    const strategy = decideStrategy({
      market,
      stage: stageOf(profile.totalYears),
      careerChanger: input.careerChanger,
      // Auto-apply always uses the safest template.
      template: interactive ? input.template : 'classic',
      overrides: profile.marketOverrides,
    });

    return this.write(input, profile, strategy, input.confirmedSkills ?? []);
  }
}
