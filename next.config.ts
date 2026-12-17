import type { NextConfig } from 'next'
import { buildCsp } from './src/lib/content-security-policy'
import { embedAncestors } from './src/lib/embed'

const isProd = process.env.NODE_ENV === 'production'

const csp = buildCsp({ isProd })

const nextConfig: NextConfig = {
  // Pin the workspace root: a package-lock.json in the parent directory
  // otherwise makes Turbopack guess wrong about where the project starts.
  turbopack: { root: __dirname },

  /**
   * The Hebrew font the signed PDF embeds.
   *
   * A function bundle only carries files the tracer can see, and this one is
   * read by path at runtime rather than imported. Without it the signed PDF
   * renders every Hebrew character as a box — and that failure only shows up on
   * a document someone has already signed.
   */
  outputFileTracingIncludes: {
    '/api/sign/**': ['./src/server/signing/assets/**'],
    /**
     * The Hebrew font and the headless browser, for every API route.
     *
     * `serverExternalPackages` keeps the bundler's hands off these, but the
     * tracer still only carries files it can see imported, and both are opened
     * by path at runtime. Without them a function deploys perfectly and then
     * reports that /var/task/node_modules/@sparticuz/chromium/bin does not
     * exist the first time someone renders a document.
     *
     * Listed as one glob rather than route by route on purpose. Enumerating
     * prefixes broke four separate times — each time a new route learned to
     * render a PDF and nobody remembered this file. The cost is a larger bundle
     * on routes that never render; the alternative is a runtime failure that
     * only appears in production, on a document a person is waiting for.
     */
    '/api/**': [
      './src/server/signing/assets/**',
      // The 18 ₪ appendix's printed pages, appended to the agreement at registration.
      './src/server/self-service/assets/**',
      // The signed agreement's font, logo and the company's signature.
      './public/fonts/**',
      './public/contracts/**',
      './src/server/contracts/assets/**',
      './node_modules/@sparticuz/chromium/bin/**',
    ],
  },

  /**
   * The headless browser used to convert a Fireberry template to PDF.
   *
   * Left to the bundler, the Chromium binary inside this package is treated as
   * something to trace and rewrite, which either bloats the bundle or breaks
   * the extraction at runtime. Both packages are loaded from node_modules at
   * runtime instead.
   */
  serverExternalPackages: ['@sparticuz/chromium', 'puppeteer-core', 'pdfjs-dist'],

  // The version banner tells an attacker which advisories to try.
  poweredByHeader: false,

  experimental: {
    /**
     * Server Actions carry their own origin check. Pinning the list means it is
     * configuration rather than an inference from the Host header, which a
     * misconfigured proxy would let an attacker control.
     */
    serverActions: {
      allowedOrigins: [
        ...(process.env.SIGN_PUBLIC_URL ? [new URL(process.env.SIGN_PUBLIC_URL).host] : []),
        ...(process.env.SIGN_EXTRA_ORIGINS?.split(',')
          .map((v) => v.trim())
          .filter(Boolean)
          .map((v) => new URL(v).host) ?? []),
      ],
      bodySizeLimit: '2mb',
    },
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          // A response must never be re-interpreted as a type it did not declare.
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // A signing URL must not leak to a third party through a referrer.
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
          },
          ...(isProd
            ? [
                {
                  // Two years, subdomains included. Only ever sent over HTTPS,
                  // so it cannot lock out a plain-HTTP development server.
                  key: 'Strict-Transport-Security',
                  value: 'max-age=63072000; includeSubDomains; preload',
                },
              ]
            : []),
        ],
      },
      {
        // Nothing under /api is cacheable: every response is either private
        // document data or a state change.
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }],
      },
      {
        /**
         * The public joining form is the one page other sites are MEANT to
         * frame — that is what the embed snippet does. It is unauthenticated
         * and its only action is creating a lead, so framing it risks nothing
         * a visit to the page itself does not. Everything else keeps 'none'.
         *
         * X-Frame-Options has no allow-everyone value; browsers that see the
         * CSP frame-ancestors directive ignore X-Frame-Options entirely, and
         * the non-standard value below reads as invalid (= no restriction)
         * for anything old enough to lack CSP2.
         */
        source: '/join/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: buildCsp({ isProd, frameAncestors: '*' }) },
          { key: 'X-Frame-Options', value: 'ALLOWALL' },
        ],
      },
      {
        /**
         * XTRA Sign inside the CRM. These pages are framed by our own CRM
         * panel and by nothing else: the allowed origins are named in
         * SIGN_EMBED_ANCESTORS, and with none named they stay unframeable.
         */
        source: '/embed/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: buildCsp({ isProd, frameAncestors: embedAncestors().join(' ') || "'none'" }) },
          { key: 'X-Frame-Options', value: 'ALLOWALL' },
        ],
      },
      {
        /**
         * Images that leave in emails. A mail client shows them inside its own
         * page, which is another origin; same-origin CORP made the browser
         * refuse them, and the email arrived with a broken logo. Only these
         * public, static images are released.
         */
        source: '/xtra-logo.png',
        headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
      },
      {
        source: '/tourism-2026/:path*',
        headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
      },
      {
        source: '/api/public/share-image/:path*',
        headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
      },
      {
        // The embed loader is fetched by <script> tags on other origins;
        // same-origin CORP would block every one of them.
        source: '/embed.js',
        headers: [
          { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
    ]
  },

  /**
   * Short link the Ministry can print: tourism.xtra.co.il/november-month → the Tourism Month
   * "חוויות ב-18 ₪" shop on xtra.co.il. A redirect, not a proxy — Shopify serves its storefront
   * (cart, checkout) only on its own domain. Temporary (307) so the target can change later.
   */
  async redirects() {
    return [
      { source: '/november-month', destination: 'https://xtra.co.il/collections/tayarot', permanent: false },
    ]
  },
}

export default nextConfig
