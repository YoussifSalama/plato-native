# 4. Welcome tokens, token codes, email campaigns

**Status:** decided 1 Dec 2026, to build after the Platforms and System cost pages (items 2 and 3).

## Decisions

1. **Free monthly tokens stay as they are.** The Free plan's monthly grant is already set by a super admin on the Plans page (no deploy). It is given once the email is confirmed and renewed every month.
2. **Welcome tokens: new, separate from the monthly grant.**
   - Given once per seeker, when the email is confirmed.
   - The amount is set by a super admin in the admin panel.
   - Optional start and end date, so a campaign ("sign up this week, get N tokens") ends by itself.
3. **Token codes, typed by the seeker** (like `PLATO50`):
   - A super admin creates a code with a token amount and an optional end date.
   - The seeker types it in the product and gets the tokens.
   - Codes are sent by email to people we choose (item 4 below).
4. **Email campaigns from the admin panel:**
   - A super admin picks the recipients (a list of emails, or seekers matching a filter), writes the email and attaches a code.
   - A background worker sends it in small batches, spaced out over time, so the website, the server and the email provider are never overloaded.
   - The page shows progress: sent, failed, waiting, codes used.
5. **Seeker side:** a place to enter a code (sign-up and the tokens / billing page), clear messages for a good, used, expired or unknown code, and the new balance shown at once.

## To settle when we build

- Per code: how many people in total can use it, and whether each person can use it once only (default: once per person).
- Campaign speed: batch size and gap. SendGrid's free trial sends only 100 emails a day, so a real campaign needs the paid plan ($19.95/month, already on the System cost page).
- Unsubscribe link and wording, so campaign emails are allowed and do not land in spam.
- Whether a code also works for guests who have not signed up yet (applied at sign-up).

## Safety

- Every code created, every grant and every campaign sent goes into the admin audit log.
- Tokens from a code go through the same ledger as every other grant, with the code in the reason.
- Code and campaign actions are super admin only.
