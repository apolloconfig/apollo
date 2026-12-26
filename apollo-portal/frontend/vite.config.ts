/*
 * Copyright 2025 Apollo Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions } from 'vite';

const APOLLO_PORTAL_URL = process.env.APOLLO_PORTAL_URL || 'http://127.0.0.1:8070';
const PARSED_PORTAL_URL = (() => {
  try {
    return new URL(APOLLO_PORTAL_URL);
  } catch {
    return new URL('http://127.0.0.1:8070');
  }
})();
const APOLLO_PORTAL_ORIGIN = PARSED_PORTAL_URL.origin;
const APOLLO_CONTEXT_PATH = PARSED_PORTAL_URL.pathname.replace(/\/+$/, '');
const APOLLO_PORTAL_BASE = `${APOLLO_PORTAL_ORIGIN}${APOLLO_CONTEXT_PATH}`;

function normalizeProxyPath(reqPath: string): string {
  if (!APOLLO_CONTEXT_PATH) {
    return reqPath;
  }
  if (
    reqPath === APOLLO_CONTEXT_PATH ||
    reqPath.startsWith(`${APOLLO_CONTEXT_PATH}/`) ||
    reqPath.startsWith(`${APOLLO_CONTEXT_PATH}?`)
  ) {
    return reqPath;
  }
  return `${APOLLO_CONTEXT_PATH}${reqPath.startsWith('/') ? reqPath : `/${reqPath}`}`;
}

const proxyPaths = [
  '/openapi',
  '/prefix-path',
  '/v2/csrf',
  '/v2/logout',
  '/v2/available',
  '/signin',
  '/login.html',
  '/user/logout',
  '/oauth2',
  '/login/oauth2',
  // Legacy login/fallback assets so legacy /signin also works if opened via dev proxy
  '/vendor',
  '/styles',
  '/scripts',
  '/img',
  '/i18n',
  '/views',
];

const allProxyKeys = Array.from(
  new Set([
    ...proxyPaths,
    ...(APOLLO_CONTEXT_PATH ? proxyPaths.map((p) => `${APOLLO_CONTEXT_PATH}${p}`) : []),
  ]),
);

const proxyConfig: Record<string, ProxyOptions> = Object.fromEntries(
  allProxyKeys.map((p) => [
    p,
    {
      target: APOLLO_PORTAL_ORIGIN,
      rewrite: normalizeProxyPath,
      changeOrigin: false,
      secure: false,
      cookieDomainRewrite: '',
      configure: (proxy) => {
        proxy.on('proxyRes', (proxyRes) => {
          const location = proxyRes.headers.location;
          if (location?.startsWith(APOLLO_PORTAL_BASE)) {
            proxyRes.headers.location = location.slice(APOLLO_PORTAL_BASE.length) || '/';
          } else if (location?.startsWith(APOLLO_PORTAL_ORIGIN)) {
            proxyRes.headers.location = location.slice(APOLLO_PORTAL_ORIGIN.length) || '/';
          }
          const normalizedLoc =
            APOLLO_CONTEXT_PATH && proxyRes.headers.location?.startsWith(APOLLO_CONTEXT_PATH)
              ? proxyRes.headers.location.slice(APOLLO_CONTEXT_PATH.length) || '/'
              : proxyRes.headers.location;
          // Keep Vite dev redirects on the SPA login hash route cleanly
          if (
            normalizedLoc === '/v2/signin?error' ||
            normalizedLoc === '/v2/signin?logout' ||
            normalizedLoc === '/v2/signin'
          ) {
            const qs = normalizedLoc.includes('?')
              ? normalizedLoc.slice(normalizedLoc.indexOf('?'))
              : '';
            proxyRes.headers.location = `/${qs}#/signin`;
          }
          if (normalizedLoc === '/v2/' || normalizedLoc === '/v2') {
            proxyRes.headers.location = '/';
          }
        });
      },
    },
  ]),
);

export default defineConfig({
  base: './',
  define: {
    __APOLLO_DEV_PORTAL_URL__: JSON.stringify(APOLLO_PORTAL_BASE),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: proxyConfig,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
});
