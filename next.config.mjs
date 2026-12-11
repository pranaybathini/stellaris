/** @type {import('next').NextConfig} */
const nextConfig = {
  // The game mutates the page's DOM directly, so React's dev-only double effects would
  // start it twice. GameBoot imports src/main.js, which only runs once, but keep this off
  // so behaviour in dev matches production.
  reactStrictMode: false,
  poweredByHeader: false
};

export default nextConfig;
