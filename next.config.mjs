/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // O ffmpeg (binário) e a fonte são lidos por caminho em tempo de execução, então a
    // Vercel precisa ser avisada pra incluí-los na função que gera o vídeo.
    outputFileTracingIncludes: {
      "/api/videos/gerar": ["./node_modules/@ffmpeg-installer/linux-x64/**/*", "./assets/fonts/**/*"],
    },
  },
};

export default nextConfig;
