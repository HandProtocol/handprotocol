/** @type {import('next').NextConfig} */

// Static files only: `next build` writes out/, and nothing runs on a server.
module.exports = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  webpack: (config) => {
    config.resolve.fallback = { fs: false, net: false, tls: false }
    config.externals.push('pino-pretty', 'lokijs', 'encoding')
    return config
  }
}
