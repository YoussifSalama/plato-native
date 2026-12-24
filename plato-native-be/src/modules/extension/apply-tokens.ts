import { userOfSeeker } from '../auth/session-state';
import { APPLY_TOKENS_NEEDED } from '../credits/credit-prices';
import { CreditsService } from '../credits/credits.service';

/**
 * An application starts only when the seeker's balance covers a typical one, so the
 * extension says "not enough tokens" before it opens a form, never in the middle of one.
 * Throws the usual 402 (InsufficientTokensException). No credits system loaded: no check.
 */
export async function requireApplyTokens(jobSeekerId: string) {
  const credits = CreditsService.instance;
  if (!credits) return;
  const userId = await userOfSeeker(jobSeekerId);
  if (userId) await credits.require(userId, APPLY_TOKENS_NEEDED());
}

/** What the balance is and what one application usually costs; null = no credits system loaded. */
export async function applyTokens(jobSeekerId: string) {
  const credits = CreditsService.instance;
  const userId = credits && (await userOfSeeker(jobSeekerId));
  if (!credits || !userId) return null;
  const { balance } = await credits.account(userId);
  return { balance, each: APPLY_TOKENS_NEEDED() };
}
