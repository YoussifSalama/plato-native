import { expect, test, type Page } from '@playwright/test';
import { fixtures, USER_ID } from './fixtures';

// Every page opens, shows its title, raises no error in the browser and has no sideways scroll,
// on a laptop and on a phone. The API is mocked (fixtures.ts).
const PAGES: [path: string, heading: RegExp][] = [
  ['/', /Dashboard/],
  ['/usage', /Usage & cost/],
  ['/usage/fantastic', /Usage & cost/],
  ['/usage/searches', /Usage & cost/],
  ['/plans', /Plans/],
  ['/fantastic', /Fantastic Jobs/],
  ['/costs', /System cost/],
  ['/credits', /Credits/],
  ['/users', /Users/],
  [`/users/${USER_ID}`, /Mona Test/],
  ['/rate-limits', /Rate limits/],
  ['/logs', /Logs/],
  ['/logs?view=all', /Logs/],
  ['/logs/extension', /Logs/],
  ['/logs/extension?view=users', /Logs/],
  [`/logs/extension/${USER_ID}`, /Logs/],
  ['/payments', /Payments/],
  ['/payments?status=review', /Payments/],
  ['/applications', /Applications/],
  ['/applications?status=failed', /Applications/],
  ['/health', /System health/],
  ['/team', /Team/],
  ['/team?tab=roles', /Team/],
  ['/team?tab=audit', /Team/],
  ['/nope', /Page not found/],
];

async function mockApi(page: Page) {
  await page.route('**/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    // the SPA's own routes are not the API (only the API is under /admin)
    if (route.request().resourceType() === 'document') return route.continue();
    const hit = fixtures.find(([re]) => re.test(path));
    await route.fulfill({ json: hit ? hit[1] : { items: [], total: 0 } });
  });
}

for (const [path, heading] of PAGES) {
  test(`opens ${path}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await mockApi(page);
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(heading);
    await page.waitForLoadState('networkidle');
    expect(errors).toEqual([]);
    const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(scroll).toBeLessThanOrEqual(width);
  });
}

test('Fantastic Jobs: shows the plan and the pulls, and never opens the paid preview', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => asked.push(new URL(r.url()).pathname));
  await mockApi(page);
  await page.goto('/fantastic');
  await expect(page.getByText('$250.00')).toBeVisible();
  await expect(page.getByText('Fantastic answered 503 after 3 attempts').first()).toBeAttached();
  await page.waitForLoadState('networkidle');
  expect(asked).toContain('/admin/ingest/status');
  expect(asked.some((p) => p.startsWith('/admin/ingest/preview'))).toBe(false);
});

test('Usage lists Fantastic Jobs and leaves the old Apify row out of By feature', async ({ page }) => {
  await mockApi(page);
  await page.goto('/usage');
  await expect(page.getByText('Fantastic Jobs plan')).toBeVisible();
  await expect(page.getByText('discovery.apify')).toHaveCount(0);
  await expect(page.locator('[data-guide="usage-tabs"]').getByRole('link', { name: 'Fantastic Jobs' })).toBeVisible();
});

test('System health: a broken job comes first with its reason, a refused key shows as down', async ({ page }) => {
  await mockApi(page);
  await page.goto('/health');
  const jobs = page.locator('[data-guide="health-jobs"]');
  await expect(jobs.getByText('mail server said no').first()).toBeAttached();
  await expect(jobs.getByText('Failing').first()).toBeAttached();
  const services = page.locator('[data-guide="health-integrations"]');
  await expect(services.getByText('Key refused (401)').first()).toBeAttached();
  await expect(page.getByText('1 to look at')).toBeVisible();
});

test('System cost: full application, Fantastic once, unpriced models, and cost settings saved by the super admin', async ({ page }) => {
  const patched: unknown[] = [];
  page.on('request', (r) => r.method() === 'PATCH' && new URL(r.url()).pathname === '/admin/costs/settings' && patched.push(r.postDataJSON()));
  await mockApi(page);
  await page.goto('/costs');
  await expect(page.getByText('1 AI model has no price')).toBeVisible();
  await expect(page.getByText('gpt-9-preview')).toBeVisible();
  await expect(page.getByText('Full application', { exact: true })).toBeVisible();
  await expect(page.getByText('Value of jobs pulled')).toBeVisible();
  await expect(page.getByText('Inside the plan, not extra')).toBeVisible();
  await expect(page.getByText(/No data in this range for Reading the CV/)).toBeVisible();
  await expect(page.getByText(/so the Fantastic Jobs plan is not counted twice/)).toBeVisible();
  await expect(page.getByText('Default, assumed', { exact: true })).toHaveCount(2);
  await expect(page.getByText(/apify/i)).toHaveCount(0);
  await page.locator('[data-guide="cost-settings-edit"]').click();
  await page.getByLabel('Payment fee, % of each payment').fill('3.4');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => patched).toEqual([{ paymentFeePct: 3.4 }]);
});

test('System cost: an admin who is not super reads the cost settings but cannot edit them', async ({ page }) => {
  await mockApi(page);
  await page.route('**/admin/auth/me', (route) =>
    route.fulfill({ json: { id: 'a2', email: 'ops@example.com', isSuper: false, active: true, role: 'Ops', pages: ['dashboard', 'costs'] } }),
  );
  await page.goto('/costs');
  await expect(page.locator('[data-guide="cost-settings"]').getByText('$250.00')).toBeVisible();
  await expect(page.getByText(/Only the super admin can change these/)).toBeVisible();
  await expect(page.locator('[data-guide="cost-settings-edit"]')).toHaveCount(0);
});

test('Dashboard points to System cost when a model has no price', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  const line = page.getByRole('link', { name: /gpt-9-preview has no price/ });
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute('href', '/costs');
});

test('Ctrl+K finds a seeker and opens their page', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'keyboard shortcut');
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(/Dashboard/);
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('mona');
  await expect(page.getByRole('option', { name: /mona@example.com/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/users/${USER_ID}`));
});

// ---------- The form controls (Base UI select / checkbox / switch, the popover calendar) ----------

test('the date range: a preset, then a day picked from the calendar', async ({ page }) => {
  await mockApi(page);
  await page.goto('/usage');
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(/Usage & cost/);
  await page.getByRole('button', { name: '7d' }).click();
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}/);
  const from = new URL(page.url()).searchParams.get('from')!;
  await page.getByRole('button', { name: /^From:/ }).click();
  const cal = page.getByRole('dialog', { name: 'Pick the from date' });
  await expect(cal).toBeVisible();
  // the day before the current start: one step back on the calendar's own keyboard grid
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(cal).toBeHidden();
  const day = new Date(`${from}T12:00:00`);
  day.setDate(day.getDate() - 1);
  const want = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  await expect(page).toHaveURL(new RegExp(`from=${want}`));
  // "To" cannot go before "From"
  await page.getByRole('button', { name: /^To:/ }).click();
  await expect(page.getByRole('dialog', { name: 'Pick the to date' }).locator('[data-disabled=true]').first()).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Pick the to date' })).toBeHidden();
});

test('the plan dialog: roomy, its select works inside it, Esc closes the list first', async ({ page, isMobile }) => {
  await mockApi(page);
  await page.goto('/plans');
  await page.getByRole('button', { name: 'New plan' }).click();
  const dialog = page.getByRole('dialog', { name: 'New plan or top-up' });
  await expect(dialog).toBeVisible();
  // measured once its open animation (a small scale-in) has settled
  const width = () => dialog.boundingBox().then((b) => Math.round(b!.width));
  const vw = page.viewportSize()!.width;
  if (isMobile) await expect.poll(width).toBe(vw); // the whole phone screen
  else await expect.poll(width).toBeGreaterThanOrEqual(1000);

  // Kind: a Base UI select whose list opens inside the modal dialog and can be clicked
  await dialog.getByRole('combobox', { name: 'Kind' }).click();
  await page.getByRole('option', { name: 'Top-up pack' }).click();
  await expect(dialog.getByText('Tokens in the pack (T)')).toBeVisible();

  // Esc with the list open closes the list, not the dialog
  await dialog.getByRole('combobox', { name: 'Kind' }).click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(dialog).toBeVisible();

  // the calculator's "What N tokens buy" list shows every row, no small scroll box
  await dialog.getByLabel('Tokens in the pack (T)').fill('1000');
  const list = dialog.getByRole('list').last();
  await expect(list.getByRole('listitem')).toHaveCount(12);
  const [sh, ch] = await list.evaluate((el) => [el.scrollHeight, el.clientHeight]);
  expect(sh).toBeLessThanOrEqual(ch);
  const [scroll, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scroll).toBeLessThanOrEqual(inner);

  // the footer's Create is disabled until the key is valid
  const create = dialog.getByRole('button', { name: 'Create' });
  await expect(create).toBeDisabled();
  await dialog.getByLabel(/^Key/).fill('pro_plus');
  await expect(create).toBeEnabled();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the users filters: a select and a checkbox write the URL', async ({ page, isMobile }) => {
  await mockApi(page);
  await page.goto('/users');
  await expect(page.getByRole('heading', { level: 1 }).first()).toHaveText(/Users/);
  if (isMobile) await page.getByRole('button', { name: /Filters/ }).click();
  await page.getByRole('combobox', { name: 'Plan' }).click();
  await page.getByRole('option', { name: 'pro' }).click();
  await expect(page).toHaveURL(/plan=pro/);
  await expect(page.getByRole('combobox', { name: 'Plan' })).toHaveText(/pro/);
  await page.getByRole('checkbox', { name: 'Active in the last 7 days' }).click();
  await expect(page).toHaveURL(/active=1/);
  await expect(page.getByRole('checkbox', { name: 'Active in the last 7 days' })).toBeChecked();
  await page.getByText('Active in the last 7 days').click();
  await expect(page).not.toHaveURL(/active=1/);
});

test('the sidebar has one entry per section; its tabs reach every page and keep the date range', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'the sidebar is a drawer on a phone');
  await mockApi(page);
  await page.goto('/payments?from=2026-11-01&to=2026-11-20');
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link')).toHaveText(['Dashboard', 'Users', 'Billing', 'Costs', 'System', 'Team']);
  await page.getByRole('navigation', { name: 'Billing pages' }).getByRole('link', { name: 'Credits' }).click();
  await expect(page).toHaveURL(/\/credits\?from=2026-11-01&to=2026-11-20/);
  await expect(menu.getByRole('link', { name: 'Billing' })).toHaveAttribute('aria-current', 'page');
});
