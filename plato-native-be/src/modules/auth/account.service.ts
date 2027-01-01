import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthTokenKind } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { actionEmail } from '../mail/action-email';
import { MailService } from '../mail/mail.service';
import { revokeMailbox } from '../email/mailbox.service';
import { StripeApi } from '../payments/stripe-api';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../documents/storage.service';
import {
  accountIds,
  deleteAccountRows,
  exportAccountRows,
  STORAGE_PREFIXES,
} from '../user/account-data';
import { forgetSessions } from './jwt-auth.guard';
import { SemanticService } from '../semantic/semantic.service';
import { imageType } from './image-type';

const RESET_TTL_MS = 60 * 60_000;
const CHANGE_EMAIL_TTL_MS = 86_400_000;
const VERIFY_TTL_MS = 3 * 86_400_000;
const DELETE_TTL_MS = 86_400_000;
const SALT_ROUNDS = 10;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const appUrl = () =>
  (process.env.FRONTEND_URL ?? 'http://localhost:3001').replace(/\/$/, '');

const help = () =>
  process.env.SUPPORT_EMAIL
    ? ` Need help? Write to ${process.env.SUPPORT_EMAIL}.`
    : '';

// Password reset and email confirmation: one-time links by email. The link
// carries a random secret; only its hash is stored, it expires, and it works once.
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly storage: StorageService,
    @Optional() private readonly stripe?: StripeApi,
    @Optional() private readonly semantic?: SemanticService,
  ) {}

  /** News about the account itself, after it happened. Never holds up or fails what it is about. */
  private tellOwner(
    to: { email: string; full_name: string },
    m: {
      subject: string;
      lines: string[];
      button: string;
      path: string;
      footer?: string;
    },
  ) {
    void this.mail
      .send({
        to: to.email,
        category: 'account',
        ...actionEmail({
          subject: m.subject,
          name: to.full_name,
          lines: m.lines,
          button: m.button,
          url: `${appUrl()}${m.path}`,
          footer:
            m.footer ?? `You get this to keep your account safe.${help()}`,
        }),
      })
      .catch(() => false);
  }

  private passwordChanged(user: { email: string; full_name: string }) {
    this.tellOwner(user, {
      subject: 'Your Plato password was changed',
      lines: [
        'Your password was just changed, and every other device was signed out.',
        "If this was you, there is nothing to do. If it wasn't, choose a new password now.",
      ],
      button: "It wasn't me",
      path: '/forgot-password',
    });
  }

  /** First sign-in with Google: no confirmation email goes out, so this is their first word from Plato. */
  welcome(user: { email: string; full_name: string }) {
    this.tellOwner(user, {
      subject: 'Welcome to Plato',
      lines: [
        'Your account is ready. You sign in with Google, so there is no password to remember.',
        'Add your CV and Plato finds the jobs that fit you.',
      ],
      button: 'Add my CV',
      path: '/onboarding',
      footer: `You get this because you signed up for Plato with Google.${help()}`,
    });
  }

  /** An admin paused the account or opened it again. The admin's reason stays internal. */
  async tellBlocked(userId: string, blocked: boolean) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) return;
    this.tellOwner(
      user,
      blocked
        ? {
            subject: 'Your Plato account is paused',
            lines: [
              "We paused your account, so you can't sign in and Plato won't apply to jobs for you.",
              'Your profile and applications are still saved.',
            ],
            button: 'Open Plato',
            path: '/login',
            footer: `This is about your Plato account.${help()}`,
          }
        : {
            subject: 'Your Plato account is open again',
            lines: ['You can sign in again. Everything is where you left it.'],
            button: 'Sign in',
            path: '/login',
            footer: `This is about your Plato account.${help()}`,
          },
    );
  }

  private async issue(
    userId: string,
    kind: AuthTokenKind,
    ttlMs: number,
    email: string | null = null,
  ) {
    // One live link per kind: a new one replaces the old.
    await this.prisma.authToken.deleteMany({
      where: { user_id: userId, kind, used_at: null },
    });
    const secret = randomBytes(32).toString('base64url');
    await this.prisma.authToken.create({
      data: {
        user_id: userId,
        kind,
        token_hash: sha256(secret),
        expires_at: new Date(Date.now() + ttlMs),
        used_at: null,
        email,
      },
    });
    return secret;
  }

  // Marks the link used and returns its user, or refuses. The conditional
  // update means a link opened twice at once still works only once.
  private async redeem(secret: string, ...kinds: AuthTokenKind[]) {
    const row = await this.prisma.authToken.findUnique({
      where: { token_hash: sha256(secret) },
    });
    if (
      !row ||
      !kinds.includes(row.kind) ||
      row.used_at ||
      row.expires_at < new Date()
    )
      throw new BadRequestException(
        'This link has expired or was already used. Ask for a new one.',
      );
    const claimed = await this.prisma.authToken.updateMany({
      where: { id: row.id, used_at: null },
      data: { used_at: new Date() },
    });
    if (!claimed.count)
      throw new BadRequestException(
        'This link has expired or was already used. Ask for a new one.',
      );
    return row;
  }

  // Signs out every session issued before now, and every linked browser extension.
  // Whole seconds: a JWT's issue time is in seconds, so a sign-in right after still counts.
  private async endSessions(userId: string, data: object = {}) {
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    await this.prisma.user.update({
      where: { id: userId },
      data: { ...data, sessions_valid_after: now },
    });
    forgetSessions(userId);
    const seeker = await this.prisma.jobSeeker.findUnique({
      where: { user_id: userId },
      select: { id: true },
    });
    if (seeker)
      await this.prisma.extensionDevice.updateMany({
        where: { job_seeker_id: seeker.id, revoked_at: null },
        data: { revoked_at: now },
      });
    return now;
  }

  /**
   * Google proved the address of an account that never confirmed it. Someone else may have signed up with it, so
   * the old password and every session stop working; the owner can set a new password by email.
   */
  async claimByGoogle(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    await this.endSessions(userId, {
      password_hash: await bcrypt.hash(
        randomBytes(32).toString('base64url'),
        SALT_ROUNDS,
      ),
      no_password: true,
      email_verified_at: new Date(),
    });
    if (user)
      this.tellOwner(user, {
        subject: 'You now sign in to Plato with Google',
        lines: [
          'You signed in with Google, which confirmed your email.',
          "The account's old password no longer works. Keep using Google, or choose a new password.",
        ],
        button: 'Choose a password',
        path: '/profile/settings',
      });
  }

  private async checkPassword(userId: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await bcrypt.compare(password, user.password_hash)))
      throw new UnauthorizedException('That password is not right');
    return user;
  }

  /** Always answers the same way, so it can't be used to find out who has an account. */
  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) return { ok: true };
    const secret = await this.issue(
      user.id,
      AuthTokenKind.RESET_PASSWORD,
      RESET_TTL_MS,
    );
    const sent = await this.mail.send({
      to: user.email,
      category: 'account',
      ...actionEmail({
        subject: user.no_password
          ? 'Choose a password for Plato'
          : 'Reset your Plato password',
        name: user.full_name,
        lines: [
          user.no_password
            ? 'You sign in to Plato with Google, so you have no password yet. Keep using Google, or choose a password below.'
            : 'Someone asked to reset the password for your Plato account. If it was you, choose a new one below.',
          'The link works once and expires in an hour.',
        ],
        button: 'Choose a new password',
        url: `${appUrl()}/reset-password?token=${secret}`,
        footer: "Didn't ask for this? Ignore this email: nothing changes.",
      }),
    });
    if (!sent) this.logger.warn(`Reset email not sent for user ${user.id}`);
    return { ok: true };
  }

  /** New password; every session signed in before now is signed out. */
  async resetPassword(secret: string, password: string) {
    const { user_id: userId } = await this.redeem(
      secret,
      AuthTokenKind.RESET_PASSWORD,
    );
    await this.endSessions(userId, {
      password_hash: await bcrypt.hash(password, SALT_ROUNDS),
      password_changed_at: new Date(),
      no_password: null,
      // Opening a link sent to the address proves it, too.
      email_verified_at: new Date(),
    });
    await this.prisma.authToken.deleteMany({
      where: {
        user_id: userId,
        kind: AuthTokenKind.RESET_PASSWORD,
        used_at: null,
      },
    });
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user) this.passwordChanged(user);
    return { ok: true };
  }

  /** Settings → Security. Every other session and linked browser is signed out; the caller re-issues this one's cookie. */
  async changePassword(userId: string, current: string, next: string) {
    const user = await this.checkPassword(userId, current);
    await this.endSessions(userId, {
      password_hash: await bcrypt.hash(next, SALT_ROUNDS),
      password_changed_at: new Date(),
    });
    this.passwordChanged(user);
    return { ok: true };
  }

  /** Settings → Account: a new profile photo replaces the old one (deleted from storage after). */
  async setPhoto(userId: string, data: Buffer) {
    const type = imageType(data);
    if (!type)
      throw new BadRequestException('Upload a JPG, PNG or WebP image.');
    const before = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { avatar_key: true },
    });
    const key = await this.storage.putBuffer(
      `avatars/${userId}/${randomUUID()}.${type.ext}`,
      data,
      type.mime,
    );
    await this.prisma.user.update({
      where: { id: userId },
      data: { avatar_key: key },
    });
    if (before.avatar_key)
      await this.storage.delete(before.avatar_key).catch(() => undefined); // an orphan file, never a broken photo
    return { ok: true };
  }

  async removePhoto(userId: string) {
    const { avatar_key } = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { avatar_key: true },
    });
    if (!avatar_key) return { ok: true };
    await this.prisma.user.update({
      where: { id: userId },
      data: { avatar_key: null },
    });
    await this.storage.delete(avatar_key).catch(() => undefined);
    return { ok: true };
  }

  /** The photo's bytes and type, or null when there is none. */
  async photo(userId: string) {
    const { avatar_key } = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { avatar_key: true },
    });
    if (!avatar_key) return null;
    const data = await this.storage.getObjectBuffer(avatar_key);
    return { data, mime: imageType(data)?.mime ?? 'application/octet-stream' };
  }

  /** "Sign out everywhere": every session, this one included, and every linked browser. */
  async signOutEverywhere(userId: string) {
    await this.endSessions(userId);
    return { ok: true };
  }

  /** A link to the new address; the account's email changes only when it is opened. */
  async requestEmailChange(userId: string, email: string, password: string) {
    const user = await this.checkPassword(userId, password);
    if (email === user.email)
      throw new BadRequestException('That is already your email');
    if (await this.prisma.user.findUnique({ where: { email } }))
      throw new ConflictException('Email is already registered');
    const secret = await this.issue(
      userId,
      AuthTokenKind.CHANGE_EMAIL,
      CHANGE_EMAIL_TTL_MS,
      email,
    );
    const sent = await this.mail.send({
      to: email,
      category: 'account',
      ...actionEmail({
        subject: 'Confirm your new email for Plato',
        name: user.full_name,
        lines: [
          `You asked to use this address for your Plato account instead of ${user.email}. Confirm it below and it becomes your login and the email on your applications.`,
          'The link works once and expires in a day.',
        ],
        button: 'Use this email',
        url: `${appUrl()}/verify-email?token=${secret}`,
        footer:
          "Didn't ask for this? Ignore this email: the account's email stays the same.",
      }),
    });
    if (!sent)
      this.logger.warn(`Change-email link not sent for user ${userId}`);
    return { sent };
  }

  async sendVerification(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.email_verified_at) return { sent: false };
    const secret = await this.issue(
      user.id,
      AuthTokenKind.VERIFY_EMAIL,
      VERIFY_TTL_MS,
    );
    const sent = await this.mail.send({
      to: user.email,
      category: 'account',
      ...actionEmail({
        subject: 'Confirm your email for Plato',
        name: user.full_name,
        lines: [
          'Welcome to Plato. Confirm this is your email so we can send you job alerts and account messages.',
        ],
        button: 'Confirm my email',
        url: `${appUrl()}/verify-email?token=${secret}`,
        footer:
          "Didn't sign up for Plato? Ignore this email and nothing will happen.",
      }),
    });
    return { sent };
  }

  // The welcome email's link, and the link sent to a new address (the swap happens here).
  async verifyEmail(secret: string) {
    const row = await this.redeem(
      secret,
      AuthTokenKind.VERIFY_EMAIL,
      AuthTokenKind.CHANGE_EMAIL,
    );
    const email = row.kind === AuthTokenKind.CHANGE_EMAIL ? row.email : null;
    if (email && (await this.prisma.user.findUnique({ where: { email } })))
      throw new ConflictException('Email is already registered');
    const before = email
      ? await this.prisma.user.findUnique({ where: { id: row.user_id } })
      : null;
    // a copy: what the old address needs, whatever the update does
    const old = before && { email: before.email, full_name: before.full_name };
    await this.prisma.user.update({
      where: { id: row.user_id },
      data: { email_verified_at: new Date(), ...(email && { email }) },
    });
    // To the old address: the only place its owner would hear of it if someone else did this.
    if (old)
      this.tellOwner(old, {
        subject: 'Your Plato email was changed',
        lines: [
          `Your Plato account now uses ${email} to sign in and on your applications. This address is no longer used.`,
          process.env.SUPPORT_EMAIL
            ? `If this wasn't you, write to ${process.env.SUPPORT_EMAIL} now.`
            : "If this wasn't you, reply to this email now.",
        ],
        button: 'Open Plato',
        path: '/login',
      });
    return email ? { ok: true, email } : { ok: true };
  }

  /** Everything the person gave Plato or Plato made for them, as one JSON object. */
  async exportData(userId: string) {
    return {
      exported_at: new Date().toISOString(),
      ...(await exportAccountRows(
        this.prisma,
        await accountIds(this.prisma, userId),
      )),
    };
  }

  /** Deletes the account and everything that belongs to it: rows, then files. Asks for the password first. */
  async deleteAccount(userId: string, password: string) {
    await this.checkPassword(userId, password);
    await this.wipe(userId);
    return { ok: true };
  }

  /**
   * Profile → Settings → Delete account (design board 4c): "Request received. We'll email you to confirm."
   * A link to the account's email; the account goes only when it is opened (confirmDelete).
   */
  async requestDelete(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    const secret = await this.issue(
      userId,
      AuthTokenKind.DELETE_ACCOUNT,
      DELETE_TTL_MS,
    );
    const sent = await this.mail.send({
      to: user.email,
      category: 'account',
      ...actionEmail({
        subject: 'Confirm deleting your Plato account',
        name: user.full_name,
        lines: [
          "You asked to delete your Plato account. Confirm below and Plato removes your profile, CV, answers and application history for good. It can't be undone.",
          'The link works once and expires in a day.',
        ],
        button: 'Delete my account',
        url: `${appUrl()}/delete-account?token=${secret}`,
        footer:
          "Didn't ask for this? Ignore this email: your account stays as it is. You may want to change your password.",
      }),
    });
    if (!sent)
      this.logger.warn(`Delete-account link not sent for user ${userId}`);
    return { sent };
  }

  /** The link from requestDelete: no login needed, the token is the proof. */
  async confirmDelete(secret: string) {
    const row = await this.redeem(secret, AuthTokenKind.DELETE_ACCOUNT);
    await this.wipe(row.user_id);
    return { ok: true };
  }

  /**
   * Files, then rows. keepUser (admin "Reset"): the users row stays with its email, password and
   * confirmation; the rest goes, a blank seeker is made, and the next sign-in starts onboarding.
   * Without it (self delete, admin "Delete") the account is gone as if it never signed up.
   */
  async wipe(userId: string, keepUser = false) {
    const ids = await accountIds(this.prisma, userId);
    // Billing before anything: an account must never be gone while its card is still charged.
    try {
      await this.stripe?.stopAll(userId);
    } catch (err) {
      this.logger.error(
        `Account delete: Stripe failed for ${userId}: ${String(err)}`,
      );
      throw new ServiceUnavailableException(
        'We could not stop your subscription right now. Nothing was deleted: try again in a few minutes.',
      );
    }
    // Files first: if storage is down nothing is deleted and the person can try again,
    // rather than an account gone with its CVs still in the bucket.
    const keys = ids.seekerId
      ? (
          await this.prisma.jobSeekerDocument.findMany({
            where: { job_seeker_id: ids.seekerId },
            select: { storage_key: true },
          })
        ).map((d) => d.storage_key)
      : [];
    const owner = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { avatar_key: true, email: true, full_name: true },
    });
    if (owner.avatar_key) keys.push(owner.avatar_key);
    try {
      // A CV brought from the guest search keeps its guests/ key; the rest sit under the seeker's folders.
      for (const key of keys) await this.storage.delete(key);
      if (ids.seekerId)
        for (const p of STORAGE_PREFIXES)
          await this.storage.deletePrefix(`${p}/${ids.seekerId}/`);
      if (ids.seekerId) await this.semantic?.forgetBank(ids.seekerId);
    } catch (err) {
      this.logger.error(
        `Account delete: storage failed for ${userId}: ${String(err)}`,
      );
      throw new ServiceUnavailableException(
        'We could not delete your files right now. Nothing was deleted: try again in a few minutes.',
      );
    }
    // While the token is still there to end it with.
    if (ids.seekerId) await revokeMailbox(this.prisma, ids.seekerId);
    const counts = await deleteAccountRows(this.prisma, ids, keepUser);
    if (keepUser) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          avatar_key: null,
          language: null,
          sessions_valid_after: new Date(Math.floor(Date.now() / 1000) * 1000),
          job_seeker: { create: {} },
        },
      });
    }
    forgetSessions(userId);
    if (!keepUser)
      this.tellOwner(owner, {
        subject: 'Your Plato account was deleted',
        lines: [
          'Your profile, CV, answers and application history are gone from Plato, and nothing more will be charged.',
          'You can sign up again any time with the same email.',
        ],
        button: 'Go to Plato',
        path: '/',
        footer: `This is the last email about this account.${help()}`,
      });
    this.logger.log(
      `Account ${userId} ${keepUser ? 'reset' : 'deleted'}: ${JSON.stringify(counts)}`,
    );
  }
}
