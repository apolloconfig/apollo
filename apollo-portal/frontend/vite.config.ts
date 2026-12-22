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

const APOLLO_PORTAL_TARGET = process.env.APOLLO_PORTAL_URL || 'http://127.0.0.1:8070';

const proxyPaths = [
  '/openapi',
  '/prefix-path',
  '/v2/csrf',
  '/v2/logout',
  '/signin',
  '/login.html',
  '/user/logout',
  '/oauth2',
  '/login/oauth2',
  // Phase 2 & Phase 3 non-/openapi Portal & Audit endpoints (safe with HashRouter)
  '/configs',
  '/global-search',
  '/apps',
  '/appnamespaces',
  '/namespaces',
  '/envs',
  '/apollo/audit',
  '/consumers',
  '/consumer',
  '/consumer-tokens',
  '/server',
  '/system',
  '/system-info',
  '/permissions',
  '/users',
  '/user',
  '/favorites',
  '/organizations',
  '/page-settings',
  // Legacy assets so legacy /signin also works if opened via dev proxy
  '/vendor',
  '/styles',
  '/scripts',
  '/img',
  '/i18n',
  '/views',
];

const proxyConfig: Record<string, ProxyOptions> = Object.fromEntries(
  proxyPaths.map((p) => [
    p,
    {
      target: APOLLO_PORTAL_TARGET,
      changeOrigin: false,
      secure: false,
      cookieDomainRewrite: '',
      configure: (proxy) => {
        proxy.on('proxyRes', (proxyRes) => {
          const location = proxyRes.headers.location;
          if (location?.startsWith(APOLLO_PORTAL_TARGET)) {
            proxyRes.headers.location = location.slice(APOLLO_PORTAL_TARGET.length) || '/';
          }
          // Keep Vite dev redirects on the SPA login hash route cleanly
          if (
            proxyRes.headers.location === '/v2/signin?error' ||
            proxyRes.headers.location === '/v2/signin?logout' ||
            proxyRes.headers.location === '/v2/signin'
          ) {
            const qs = proxyRes.headers.location.includes('?')
              ? proxyRes.headers.location.slice(proxyRes.headers.location.indexOf('?'))
              : '';
            proxyRes.headers.location = `/${qs}#/signin`;
          }
          if (proxyRes.headers.location === '/v2/' || proxyRes.headers.location === '/v2') {
            proxyRes.headers.location = '/';
          }
        });
      },
    },
  ]),
);

export default defineConfig({
  base: './',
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
