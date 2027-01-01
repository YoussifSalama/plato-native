import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApplyEngine, JobApplicationStatus, Prisma } from '@prisma/client';
import { AdminGuard, AdminPage } from '../admin/admin-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { OBJECT_ID, PAGE_SIZE, pageOf, parseRange } from '../usage/usage-stats';

const WAITING: JobApplicationStatus[] = [
  'NEEDS_INPUT',
  'NEEDS_USER_VERIFICATION',
];
// the page's tabs: what an admin asks, not every internal status
const GROUPS: Record<string, JobApplicationStatus[]> = {
  sent: ['SUBMITTED'],
  failed: ['FAILED'],
  waiting: WAITING,
  working: ['QUEUED', 'IN_PROGRESS', 'EXTENSION_ACTIVE'],
  closed: ['EXPIRED', 'SKIPPED'],
};

// Admin panel, Applications page: every application across seekers, where it stands and why it
// stopped. Never the answers or the files: only the reason.
@Controller('admin/applications')
@UseGuards(AdminGuard)
@AdminPage('users')
export class AdminApplicationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Query('status') status?: string,
    @Query('engine') engine?: string,
    @Query('reason') reason?: string,
    @Query('q') q?: string,
    @Query('userId') userId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
  ) {
    const range = parseRange(from, to);
    const needle = q?.trim();
    const base: Prisma.JobApplicationWhereInput = {
      created_at: { gte: range.from, lt: range.to },
      // no engine = from before the extension existed = the server
      ...(engine === 'extension' && { engine: ApplyEngine.EXTENSION }),
      ...(engine === 'server' && {
        OR: [
          { engine: ApplyEngine.LEGACY },
          { engine: null },
          { engine: { isSet: false } },
        ],
      }),
      ...((needle || userId) && {
        job_seeker: {
          ...(userId && {
            user_id: OBJECT_ID.test(userId)
              ? userId
              : '000000000000000000000000',
          }),
          ...(needle && {
            user: {
              OR: [
                { email: { contains: needle, mode: 'insensitive' } },
                { full_name: { contains: needle, mode: 'insensitive' } },
              ],
            },
          }),
        },
      }),
    };
    const where: Prisma.JobApplicationWhereInput = {
      ...base,
      ...(status && GROUPS[status] && { status: { in: GROUPS[status] } }),
      ...(reason && { failure_kind: reason }),
    };
    const [rows, total, byStatus, reasons] = await Promise.all([
      this.prisma.jobApplication.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (pageOf(page) - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
        select: {
          id: true,
          status: true,
          engine: true,
          failure_kind: true,
          error: true,
          attempts: true,
          needs_input: true,
          created_at: true,
          submitted_at: true,
          job: { select: { title: true, company: true, url: true } },
          job_seeker: {
            select: { user: { select: { id: true, email: true } } },
          },
        },
      }),
      this.prisma.jobApplication.count({ where }),
      this.prisma.jobApplication.groupBy({
        by: ['status'],
        where: base,
        _count: { _all: true },
      }),
      this.prisma.jobApplication.groupBy({
        by: ['failure_kind'],
        where: { ...base, status: 'FAILED' },
        _count: { _all: true },
      }),
    ]);
    const count = (of: JobApplicationStatus[]) =>
      byStatus
        .filter((s) => of.includes(s.status))
        .reduce((n, s) => n + s._count._all, 0);
    return {
      totals: Object.fromEntries(
        Object.entries(GROUPS).map(([k, of]) => [k, count(of)]),
      ),
      reasons: reasons
        .map((r) => ({
          reason: r.failure_kind ?? 'unknown',
          count: r._count._all,
        }))
        .sort((a, b) => b.count - a.count),
      items: rows.map((r) => ({
        id: r.id,
        userId: r.job_seeker.user.id,
        email: r.job_seeker.user.email,
        title: r.job.title,
        company: r.job.company,
        url: r.job.url,
        engine: r.engine === 'EXTENSION' ? 'extension' : 'server',
        status: r.status,
        reason:
          r.failure_kind ??
          (WAITING.includes(r.status)
            ? ((r.needs_input as { reason?: string } | null)?.reason ?? null)
            : null),
        error: r.error,
        attempts: r.attempts,
        createdAt: r.created_at,
        sentAt: r.submitted_at,
      })),
      total,
    };
  }
}
