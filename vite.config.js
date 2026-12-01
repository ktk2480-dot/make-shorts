import { defineConfig } from 'vite';

// GitHub Pages 프로젝트 주소(/저장소이름/)에서도 동작하도록 상대 경로로 빌드한다.
// 포트는 이 프로젝트 전용으로 고정한다 (다른 프로젝트 서버와 겹치지 않게).
export default defineConfig({
  base: './',
  server: { port: 5791, strictPort: true },
  preview: { port: 4791, strictPort: true },
  // Anthropic SDK가 포함되어 JS가 500KB를 조금 넘는다(gzip 약 130KB)
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700 },
  test: { include: ['tests/unit/**/*.test.js'], environment: 'node' },
});
