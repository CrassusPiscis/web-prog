/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async rewrites() {
    return [
      {
        source: "/realtime/:path+",
        destination: `${process.env.REALTIME_URL || "http://127.0.0.1:3001"}/realtime/:path+`,
      },
    ];
  },
};
export default nextConfig;
