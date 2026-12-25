/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // The simulator is one self-contained page with its own WebGL engine; missions.js plugs into it.
  async rewrites() {
    return { beforeFiles: [{ source: '/', destination: '/game.html' }] };
  }
};

export default nextConfig;
