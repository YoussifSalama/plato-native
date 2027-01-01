import { button, esc, layout, MAIL, row } from './layout';

// An email with a few lines and one button: confirm an address, reset a password, something needs you.
export function actionEmail(input: {
  subject: string;
  name: string;
  lines: string[];
  button: string;
  url: string;
  footer: string;
  /** Where these emails are switched off, for the ones that can be. */
  settingsUrl?: string;
}) {
  const first = input.name.trim().split(/\s+/)[0] || 'there';
  const html = layout({
    preview: input.lines[0] ?? '',
    title: `Hi ${first},`,
    body: [
      ...input.lines.map((l) =>
        row(
          esc(l),
          `padding-top:12px;font-size:15px;line-height:1.6;color:${MAIL.text};word-break:break-word`,
        ),
      ),
      button(input.button, input.url),
      row(
        `If the button doesn't work, open this link:<br><a href="${esc(input.url)}" style="color:${MAIL.brand};word-break:break-all">${esc(input.url)}</a>`,
        `padding-top:20px;font-size:12px;line-height:1.6;color:${MAIL.soft}`,
      ),
    ].join('\n        '),
    footer: `${esc(input.footer)}${
      input.settingsUrl
        ? ` <a href="${esc(input.settingsUrl)}" style="color:${MAIL.soft}">Change this in Settings</a>`
        : ''
    }`,
  });
  const text = [
    `Hi ${first},`,
    '',
    ...input.lines,
    '',
    `${input.button}: ${input.url}`,
    '',
    input.footer,
    ...(input.settingsUrl
      ? [`Change this in Settings: ${input.settingsUrl}`]
      : []),
  ].join('\n');
  return { subject: input.subject, html, text };
}
