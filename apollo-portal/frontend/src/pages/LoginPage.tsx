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
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Input, Space, Typography, theme } from 'antd';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  buildUrl,
  type CsrfTokenPayload,
  getLegacySignInUrl,
  getPortalEntryUrl,
  loadPrefixPath,
  loadSignInCsrfToken,
  savePostLoginHash,
} from '@/api/client';
import { ApolloLogo } from '@/components/ApolloLogo';
import { ThemeLangControls } from '@/components/ThemeLangControls';
import type { ThemePreset } from '@/theme/presets';

interface LoginPageProps {
  themePreset: ThemePreset;
  onThemeChange: (preset: ThemePreset) => void;
  primaryColor: string;
  onPrimaryColorChange: (hex: string) => void;
  onResetPrimaryColor: () => void;
}

export function LoginPage({
  themePreset,
  onThemeChange,
  primaryColor,
  onPrimaryColorChange,
  onResetPrimaryColor,
}: LoginPageProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [ready, setReady] = useState(false);
  const [csrf, setCsrf] = useState<CsrfTokenPayload>({ parameterName: '_csrf', token: '' });

  const searchParams = new URLSearchParams(window.location.search);
  const hash = window.location.hash;
  const hasError = searchParams.has('error') || hash.includes('error');
  const hasLogout = searchParams.has('logout') || hash.includes('logout');

  const [retryingCsrf, setRetryingCsrf] = useState(false);

  const initSecurity = useCallback(async () => {
    setRetryingCsrf(true);
    try {
      await loadPrefixPath();
      const loadedCsrf = await loadSignInCsrfToken();
      setCsrf(loadedCsrf);
    } finally {
      setReady(true);
      setRetryingCsrf(false);
    }
  }, []);

  useEffect(() => {
    // Preserve deep #hash fragments carried across 302 redirects into /v2/signin#/apps/...
    savePostLoginHash(window.location.hash);
    void initSecurity();
  }, [initSecurity]);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (!username.trim() || !password) {
      e.preventDefault();
      return;
    }
    setSubmitting(true);
  };

  return (
    <div
      className="min-h-screen flex flex-col justify-between px-4 py-6"
      style={{
        background: themePreset === 'glass' ? 'transparent' : token.colorBgLayout,
      }}
    >
      {/* Top-right compact Theme & Language controls */}
      <div className="w-full max-w-5xl mx-auto flex items-center justify-end">
        <ThemeLangControls
          themePreset={themePreset}
          onThemeChange={onThemeChange}
          primaryColor={primaryColor}
          onPrimaryColorChange={onPrimaryColorChange}
          onResetPrimaryColor={onResetPrimaryColor}
        />
      </div>

      {/* Centered Pure AntD 6 Login Card */}
      <div className="w-full max-w-[400px] mx-auto my-auto py-8">
        <Card
          className="apollo-surface"
          style={{
            borderRadius: token.borderRadiusLG,
            borderColor: token.colorBorderSecondary,
          }}
          styles={{ body: { padding: '32px 28px 28px' } }}
        >
          {/* Official Apollo Logo Header */}
          <div className="flex flex-col items-center text-center mb-6" data-testid="login-brand">
            <div className="inline-flex items-center justify-center mb-3 py-1">
              <ApolloLogo size={38} showWordmark />
            </div>
            <Typography.Text type="secondary" className="text-sm">
              {t('login.subtitle')}
            </Typography.Text>
          </div>

          {/* Auth State Banners */}
          {hasError && (
            <Alert
              type="error"
              showIcon
              className="mb-4"
              title={t('login.errorBanner')}
              data-testid="login-error-alert"
            />
          )}

          {hasLogout && !hasError && (
            <Alert
              type="success"
              showIcon
              className="mb-4"
              title={t('login.logoutBanner')}
              data-testid="login-logout-alert"
            />
          )}

          {ready && !csrf.token && (
            <Alert
              type="error"
              showIcon
              className="mb-4"
              title={t('login.csrfErrorTitle')}
              description={
                <div className="flex flex-col gap-2">
                  <span>{t('login.csrfErrorDesc')}</span>
                  <Space size={8} wrap>
                    <Button
                      size="small"
                      loading={retryingCsrf}
                      onClick={() => void initSecurity()}
                      data-testid="login-csrf-retry-btn"
                    >
                      {t('login.retryInit')}
                    </Button>
                    <Button
                      size="small"
                      type="primary"
                      href={getPortalEntryUrl()}
                      data-testid="login-sso-entry-btn"
                    >
                      {t('login.ssoEntry')}
                    </Button>
                  </Space>
                </div>
              }
              data-testid="login-csrf-error-alert"
            />
          )}

          {/* Native Spring Security form POST /signin (DB & LDAP SPI compatible) */}
          <form
            id="v2-login-form"
            method="post"
            action={buildUrl('/signin')}
            onSubmit={handleSubmit}
            className="flex flex-col gap-4"
          >
            <input type="hidden" name={csrf.parameterName} value={csrf.token} />
            <input type="hidden" name="ui" value="v2" />

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="login-username"
                className="text-xs font-medium"
                style={{ color: token.colorText }}
              >
                {t('login.username')}
              </label>
              <Input
                id="login-username"
                name="username"
                size="large"
                prefix={<UserOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder={t('login.usernamePlaceholder')}
                autoComplete="username"
                autoFocus
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="login-password"
                className="text-xs font-medium"
                style={{ color: token.colorText }}
              >
                {t('login.password')}
              </label>
              <Input.Password
                id="login-password"
                name="password"
                size="large"
                prefix={<LockOutlined style={{ color: token.colorTextQuaternary }} />}
                placeholder={t('login.passwordPlaceholder')}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <Button
              type="primary"
              htmlType="submit"
              size="large"
              block
              loading={submitting || !ready}
              disabled={!ready || !csrf.token}
              className="mt-1"
              data-testid="login-submit-btn"
            >
              {ready ? t('login.submit') : t('login.csrfMissing')}
            </Button>
          </form>

          <div
            className="mt-5 pt-4 text-center"
            style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}
          >
            <a
              href={getLegacySignInUrl()}
              className="text-xs hover:underline"
              style={{ color: token.colorTextSecondary }}
            >
              {t('login.legacyLink')}
            </a>
          </div>
        </Card>
      </div>

      <div className="text-center text-xs" style={{ color: token.colorTextQuaternary }}>
        Apollo Configuration Center
      </div>
    </div>
  );
}
