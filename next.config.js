// next.config.js

const { withSentryConfig } = require('@sentry/nextjs')

/** @type {import('next').NextConfig} */
const nextConfig = {
  outputFileTracingIncludes: {
    '/api/generate-image': Array.from(require('fs').readFileSync(require('path').join(__dirname,'lib/character-image-reference-manifest.ts'),'utf8').matchAll(/"file": "([^"]+)"/g)).map(m=>'./public/'+m[1]),
  },
  // Temporary BL23-A5 build-validation exception; standalone ESLint remains FAIL.
  eslint: {
    ignoreDuringBuilds: true,
  },
  images: {
    // Never turn an authenticated/private URL into a public optimizer cache entry.
    unoptimized: true,
    remotePatterns: [
      { protocol: 'https', hostname: 'images.goddessgridhq.com' },
      { protocol: 'https', hostname: '**.wiro.ai' },
      { protocol: 'https', hostname: '**.deepinfra.com' },
    ],
  },
  
  // ✅ Mantiene 'sharp' fuera del empaquetado de Webpack (Next 14)
  serverExternalPackages: ['sharp'],

  // Keep traced dependencies: excluding external sharp would remove its runtime binary.

  async headers() {
    return [
      {
        source: '/tonconnect-manifest.json',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Access-Control-Allow-Methods', value: 'GET, OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'X-Requested-With, content-type, Authorization' },
        ],
      },
    ]
  },
}

module.exports = withSentryConfig(
  nextConfig,
  {
    org: 'taboo-realm',
    project: 'javascript-nextjs',
    silent: true,
    widenClientFileUpload: true,
    sourcemaps: { deleteSourcemapsAfterUpload: true },
    disableLogger: true,
  }
)
