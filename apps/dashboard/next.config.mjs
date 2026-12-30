/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  trailingSlash: true,
  images: {
    unoptimized: true
  },
  experimental: {
    // Shared hosting (CloudLinux) limits the number of processes the account
    // can start. Build with one worker process: no extra build process and
    // one static-generation worker instead of four.
    cpus: 1,
    webpackBuildWorker: false
  }
};

export default nextConfig;
