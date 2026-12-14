/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 服务端原生模块与数据库驱动不经 webpack 打包，以原生 require 外部加载
  // Next 14.2 该选项仍在 experimental 下（Next 15 才提升为顶层 serverExternalPackages）
  experimental: {
    serverComponentsExternalPackages: [
      "better-sqlite3",
      "pg",
      "mysql2",
      "mongodb",
      "ioredis",
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
