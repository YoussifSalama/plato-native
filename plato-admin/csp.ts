// The panel's Content-Security-Policy. Production sends it from deploy/Caddyfile (with the API's
// origin in connect-src); `vite preview` sends it too, so the e2e smoke test fails on any violation.
// csp.test.ts keeps the two the same.
export const csp = (api: string) =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    `connect-src 'self'${api ? ` ${api}` : ''}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
