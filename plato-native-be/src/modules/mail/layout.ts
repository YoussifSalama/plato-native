// The one look of every Plato email: white card, the logo, one cobalt button (the web app's --primary). Tables and
// inline styles only: that is what email clients render. Each email fills `body` with its own rows.

export const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

export const MAIL = {
  brand: '#005ba7',
  ink: '#0e1b2c',
  text: '#33445c',
  soft: '#4a5b73',
  line: '#dce8f7',
  page: '#f5f8fc',
};

const logoUrl = () =>
  `${(process.env.FRONTEND_URL ?? 'http://localhost:3001').replace(/\/$/, '')}/logo.png`;

export const row = (html: string, style = '') =>
  `<tr><td style="${style}">${html}</td></tr>`;

export const button = (label: string, url: string) =>
  row(
    `<a href="${esc(url)}" style="display:inline-block;background:${MAIL.brand};color:#ffffff;font-weight:700;font-size:15px;line-height:20px;padding:13px 24px;border-radius:10px;text-decoration:none">${esc(label)}</a>`,
    'padding-top:24px',
  );

/** `preview` is the grey line an inbox shows after the subject. */
export function layout(p: {
  preview: string;
  title: string;
  body: string;
  footer: string;
}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;background:${MAIL.page};font-family:'Plus Jakarta Sans','Segoe UI',Helvetica,Arial,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden">${esc(p.preview)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${MAIL.page};padding:28px 12px"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px">
      <tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="padding-right:10px"><img src="${esc(logoUrl())}" alt="" height="28" style="display:block;height:28px;width:auto;border:0"></td>
        <td style="font-size:16px;font-weight:800;color:${MAIL.ink}">Plato <span style="font-weight:600;color:${MAIL.soft}">Job Seeker</span></td>
      </tr></table></td></tr>
      <tr><td style="background:#ffffff;border:1px solid ${MAIL.line};border-radius:16px;padding:28px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${row(esc(p.title), `font-size:21px;line-height:1.35;font-weight:800;color:${MAIL.ink}`)}
        ${p.body}
      </table></td></tr>
      <tr><td style="padding:16px 4px 0;font-size:12px;line-height:1.6;color:${MAIL.soft}">${p.footer}</td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}
