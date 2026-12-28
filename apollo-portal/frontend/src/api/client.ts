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
import type { ApiErrorPayload } from '@/api/types';

function inferPrefixPathFromLocation(): string {
  if (typeof window === 'undefined') {
    return '';
  }
  const pathname = window.location.pathname;
  const stripped = pathname.replace(/\/v2(?:\/(?:index\.html|signin|login))?\/?$/, '');
  if (stripped === pathname) {
    return '';
  }
  return stripped.replace(/\/+$/, '');
}

let cachedPrefixPath = inferPrefixPathFromLocation();
let prefixLoaded = false;
let redirectingToSignIn = false;

export function resetSignInRedirectLatch(): void {
  redirectingToSignIn = false;
}

const POST_LOGIN_HASH_KEY = 'apollo.portal.postLoginHash';

function isRestorableHash(rawHash: string): boolean {
  if (!rawHash?.startsWith('#/')) return false;
  const path = rawHash.slice(1).split('?')[0];
  if (!path || path === '/' || path === '/signin' || path === '/login') {
    return false;
  }
  return true;
}

export function savePostLoginHash(rawHash: string = window.location.hash): void {
  if (!isRestorableHash(rawHash)) return;
  try {
    window.sessionStorage.setItem(POST_LOGIN_HASH_KEY, rawHash);
  } catch {
    // sessionStorage may be unavailable in restricted contexts
  }
}

export function consumePostLoginHash(): string | null {
  try {
    const saved = window.sessionStorage.getItem(POST_LOGIN_HASH_KEY);
    if (!saved) return null;
    window.sessionStorage.removeItem(POST_LOGIN_HASH_KEY);
    return isRestorableHash(saved) ? saved.slice(1) : null;
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  status: number;
  payload?: ApiErrorPayload;

  constructor(message: string, status: number, payload?: ApiErrorPayload) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

export function getPrefixPath(): string {
  return cachedPrefixPath;
}

export function buildUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${cachedPrefixPath}${normalized}`;
}

export function isOnSignInPage(): boolean {
  const path = window.location.pathname;
  const hash = window.location.hash;
  return (
    /\/v2\/(signin|login)\/?$/.test(path) ||
    path.endsWith('/signin') ||
    hash.startsWith('#/signin') ||
    hash.startsWith('#/login')
  );
}

export function getSignInUrl(): string {
  if (import.meta.env.DEV) {
    return '/#/signin';
  }
  return buildUrl('/v2/');
}

export function getPortalEntryUrl(): string {
  if (import.meta.env.DEV) {
    return '/';
  }
  return buildUrl('/v2/');
}

function getDevPortalBase(): string {
  const base =
    typeof __APOLLO_DEV_PORTAL_URL__ === 'string' && __APOLLO_DEV_PORTAL_URL__
      ? __APOLLO_DEV_PORTAL_URL__
      : 'http://127.0.0.1:8070';
  return base.replace(/\/+$/, '');
}

export function getLegacySignInUrl(): string {
  if (import.meta.env.DEV) {
    return `${getDevPortalBase()}/signin`;
  }
  return buildUrl('/signin');
}

export function getLogoutUrl(): string {
  return buildUrl('/v2/logout');
}

export interface LegacyUiContext {
  appId?: string;
  env?: string;
  cluster?: string;
  namespace?: string;
}

export function getLegacyUiUrl(context?: LegacyUiContext): string {
  const base = import.meta.env.DEV ? `${getDevPortalBase()}/` : buildUrl('/');
  if (context?.appId) {
    const parts: string[] = [`appid=${encodeURIComponent(context.appId)}`];
    if (context.env) {
      parts.push(`env=${encodeURIComponent(context.env)}`);
    }
    if (context.cluster) {
      parts.push(`cluster=${encodeURIComponent(context.cluster)}`);
    }
    if (context.namespace) {
      parts.push(`namespace=${encodeURIComponent(context.namespace)}`);
    }
    return `${base}config.html?#/${parts.join('&')}`;
  }
  return base;
}

export function encodeBase64UrlKey(key: string): string {
  const bytes = new TextEncoder().encode(key);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function loadPrefixPath(): Promise<string> {
  if (prefixLoaded) {
    return cachedPrefixPath;
  }
  const inferred = inferPrefixPathFromLocation();
  const pathname = window.location.pathname;
  const rawCandidates = [
    ...(inferred ? [`${inferred}/prefix-path`] : []),
    ...(/\/v2(?:\/(?:index\.html|signin|login))?\/?$/.test(pathname)
      ? ['../prefix-path', '/prefix-path']
      : ['prefix-path', '/prefix-path']),
  ];
  const candidates = Array.from(new Set(rawCandidates));

  let loadedFromServer = false;
  try {
    for (const candidate of candidates) {
      const res = await fetch(candidate, {
        credentials: 'same-origin',
        headers: { Accept: 'text/plain, */*' },
      });
      if (res.ok) {
        const contentType = res.headers.get('content-type') ?? '';
        if (!contentType.includes('text/html')) {
          const text = (await res.text()).trim();
          cachedPrefixPath = text.replace(/\/+$/, '');
          loadedFromServer = true;
          break;
        }
      }
    }
  } catch {
    // Keep prefixLoaded=false on transient network/5xx error so a later retry can succeed
  }

  if (loadedFromServer) {
    prefixLoaded = true;
  } else if (inferred && !cachedPrefixPath) {
    cachedPrefixPath = inferred;
  }
  return cachedPrefixPath;
}

export interface CsrfTokenPayload {
  parameterName: string;
  token: string;
}

export async function loadSignInCsrfToken(): Promise<CsrfTokenPayload> {
  const metaParam = document
    .querySelector('meta[name="apollo-csrf-param"]')
    ?.getAttribute('content')
    ?.trim();
  const metaToken = document
    .querySelector('meta[name="apollo-csrf-token"]')
    ?.getAttribute('content')
    ?.trim();

  if (metaParam && metaToken) {
    return { parameterName: metaParam, token: metaToken };
  }

  try {
    const res = await fetch(buildUrl('/v2/csrf'), {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as Partial<CsrfTokenPayload>;
      if (data.token) {
        return {
          parameterName: data.parameterName || '_csrf',
          token: data.token,
        };
      }
    }
  } catch {
    // Fall back to /signin HTML parsing only if /v2/csrf is unavailable
  }

  try {
    const fallback = await fetch(buildUrl('/signin'), {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (fallback.ok) {
      const html = await fallback.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const csrfInput = doc.querySelector<HTMLInputElement>('input[name="_csrf"]');
      if (csrfInput?.value) {
        return { parameterName: csrfInput.name || '_csrf', token: csrfInput.value };
      }
    }
  } catch {
    // Ignore
  }

  return { parameterName: '_csrf', token: '' };
}

function redirectToSignIn(): never {
  if (!redirectingToSignIn && !isOnSignInPage()) {
    redirectingToSignIn = true;
    savePostLoginHash();
    window.location.href = getSignInUrl();
  }
  throw new ApiError('Unauthorized', 401);
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  expectText?: boolean;
  skipAuthRedirect?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { query, body, expectText, skipAuthRedirect, headers: extraHeaders, ...rest } = options;

  let url = buildUrl(path);
  if (query) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) {
        params.set(k, String(v));
      }
    }
    const qs = params.toString();
    if (qs) {
      url += url.includes('?') ? `&${qs}` : `?${qs}`;
    }
  }

  const headers = new Headers(extraHeaders);
  if (!headers.has('Accept')) {
    headers.set('Accept', expectText ? 'text/plain, */*' : 'application/json, text/plain, */*');
  }
  if (body !== undefined && !(body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    credentials: 'same-origin',
    ...rest,
    headers,
    body:
      body === undefined
        ? undefined
        : body instanceof FormData
          ? body
          : typeof body === 'string'
            ? body
            : JSON.stringify(body),
  });

  const contentType = response.headers.get('content-type') ?? '';
  const isHtmlResponse = contentType.includes('text/html');
  const isAuthRedirectUrl = /\/(signin|v2\/signin|login\.html|oauth2\/|login\/)/i.test(
    response.url ?? '',
  );
  const hitSignInRedirect =
    response.status === 401 ||
    (response.redirected && isAuthRedirectUrl) ||
    (response.ok && !expectText && isHtmlResponse && (response.redirected || isAuthRedirectUrl));

  if (hitSignInRedirect) {
    if (skipAuthRedirect) {
      throw new ApiError('Unauthorized', 401);
    }
    redirectToSignIn();
  }

  if (!response.ok) {
    let payload: ApiErrorPayload | undefined;
    let message = response.statusText || `HTTP ${response.status}`;
    const raw = await response.text();
    if (raw) {
      try {
        payload = JSON.parse(raw) as ApiErrorPayload;
        if (payload?.message) {
          message = payload.message;
        }
      } catch {
        message = raw.slice(0, 300);
      }
    }
    throw new ApiError(message, response.status, payload);
  }

  if (!expectText && isHtmlResponse) {
    throw new ApiError(`Unexpected HTML response (HTTP ${response.status})`, response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) {
    return undefined as T;
  }

  if (expectText) {
    return text as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(
      `Invalid JSON response (HTTP ${response.status}): ${text.slice(0, 200)}`,
      response.status,
    );
  }
}
