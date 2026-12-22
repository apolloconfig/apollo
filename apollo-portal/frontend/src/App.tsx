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
import { StyleProvider } from '@ant-design/cssinjs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App as AntdApp, Button, ConfigProvider, Result, Spin, theme } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCNLocale from 'antd/locale/zh_CN';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { fetchAllApps, fetchFavorites } from '@/api/apps';
import { checkRootPermission, fetchCurrentUser, fetchPageSettings } from '@/api/auth';
import { isOnSignInPage, loadPrefixPath } from '@/api/client';
import { fetchAuditProperties } from '@/api/tokensAudit';
import { AppShell } from '@/components/AppShell';
import { CommandPalette } from '@/components/CommandPalette';
import { CreateAppModal } from '@/components/CreateAppModal';
import { useThemeMode } from '@/hooks/useThemeMode';
import { AccessKeysPage } from '@/pages/AccessKeysPage';
import { AdminCenterPage } from '@/pages/AdminCenterPage';
import { AppManagePage } from '@/pages/AppManagePage';
import { AppsPage } from '@/pages/AppsPage';
import { AuditLogsPage } from '@/pages/AuditLogsPage';
import { ConfigDiffPage } from '@/pages/ConfigDiffPage';
import { ConfigSyncPage } from '@/pages/ConfigSyncPage';
import { ExportImportPage } from '@/pages/ExportImportPage';
import { GlobalSearchPage } from '@/pages/GlobalSearchPage';
import { LoginPage } from '@/pages/LoginPage';
import { OpenApiConsumersPage } from '@/pages/OpenApiConsumersPage';
import { SystemAdminPage } from '@/pages/SystemAdminPage';
import { UserTokensPage } from '@/pages/UserTokensPage';
import { WorkbenchPage } from '@/pages/WorkbenchPage';
import { getAntdThemeConfig, type ThemePreset } from '@/theme/presets';

/**
 * Mirrors Ant Design 6's computed design tokens to CSS variables on `:root`
 * so custom CSS rules stay 100% aligned with AntD's official token system.
 */
function ThemeTokenBridge() {
  const { token } = theme.useToken();

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--apollo-primary', token.colorPrimary);
    root.style.setProperty('--apollo-primary-bg', token.colorPrimaryBg);
    root.style.setProperty('--apollo-primary-border', token.colorPrimaryBorder);
    root.style.setProperty('--apollo-border', token.colorBorderSecondary);
    root.style.setProperty('--apollo-border-strong', token.colorBorder);
    root.style.setProperty('--apollo-text-primary', token.colorText);
    root.style.setProperty('--apollo-text-secondary', token.colorTextSecondary);
    root.style.setProperty('--apollo-text-muted', token.colorTextTertiary);
  }, [token]);

  return null;
}

interface PortalProps {
  themePreset: ThemePreset;
  onThemeChange: (preset: ThemePreset) => void;
  primaryColor: string;
  onPrimaryColorChange: (hex: string) => void;
  onResetPrimaryColor: () => void;
}

function AuthenticatedPortal({
  themePreset,
  onThemeChange,
  primaryColor,
  onPrimaryColorChange,
  onResetPrimaryColor,
}: PortalProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [prefixReady, setPrefixReady] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [createAppOpen, setCreateAppOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  useEffect(() => {
    void loadPrefixPath().finally(() => setPrefixReady(true));
  }, []);

  const {
    data: currentUser,
    isLoading: userLoading,
    isError: userError,
    error: userErrorObj,
    refetch: refetchUser,
  } = useQuery({
    queryKey: ['current-user'],
    queryFn: fetchCurrentUser,
    enabled: prefixReady,
    retry: false,
  });

  const { data: rootPerm } = useQuery({
    queryKey: ['perm-root', currentUser?.userId],
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const { data: pageSettings } = useQuery({
    queryKey: ['page-settings'],
    queryFn: fetchPageSettings,
    enabled: Boolean(currentUser),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const { data: auditProps } = useQuery({
    queryKey: ['audit-properties'],
    queryFn: fetchAuditProperties,
    enabled: isSuperAdmin,
    staleTime: 60_000,
    retry: false,
  });
  const auditEnabled = auditProps?.enabled !== false;

  const { data: allApps = [] } = useQuery({
    queryKey: ['apps', 'all'],
    queryFn: fetchAllApps,
    enabled: Boolean(currentUser),
  });

  const { data: favorites = [] } = useQuery({
    queryKey: ['favorites', currentUser?.userId],
    queryFn: () => fetchFavorites(currentUser!.userId, 0, 200),
    enabled: Boolean(currentUser?.userId),
  });

  const favoriteAppIds = useMemo(() => new Set(favorites.map((f) => f.appId)), [favorites]);

  if (userError && !currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <Result
          status="error"
          title={t('errors.loadUserTitle')}
          subTitle={
            userErrorObj instanceof Error ? userErrorObj.message : t('errors.requestFailed')
          }
          extra={
            <Button type="primary" onClick={() => void refetchUser()}>
              {t('errors.retryBtn')}
            </Button>
          }
        />
      </div>
    );
  }

  if (!prefixReady || userLoading || !currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Spin size="large" />
      </div>
    );
  }

  return (
    <AppShell
      user={currentUser}
      isSuperAdmin={isSuperAdmin}
      auditEnabled={auditEnabled}
      wikiAddress={pageSettings?.wikiAddress}
      themePreset={themePreset}
      onThemeChange={onThemeChange}
      primaryColor={primaryColor}
      onPrimaryColorChange={onPrimaryColorChange}
      onResetPrimaryColor={onResetPrimaryColor}
      onOpenCommandPalette={() => setPaletteOpen(true)}
      shortcutsOpen={shortcutsOpen}
      onOpenShortcuts={() => setShortcutsOpen(true)}
      onCloseShortcuts={() => setShortcutsOpen(false)}
    >
      <Routes>
        <Route
          path="/apps"
          element={
            <AppsPage currentUser={currentUser} onOpenCreateApp={() => setCreateAppOpen(true)} />
          }
        />
        <Route
          path="/apps/:appId"
          element={<WorkbenchPage currentUser={currentUser} themePreset={themePreset} />}
        />
        <Route path="/apps/:appId/diff" element={<ConfigDiffPage themePreset={themePreset} />} />
        <Route path="/apps/:appId/sync" element={<ConfigSyncPage />} />
        <Route path="/apps/:appId/manage" element={<AppManagePage currentUser={currentUser} />} />
        <Route
          path="/apps/:appId/access-keys"
          element={<AccessKeysPage currentUser={currentUser} />}
        />
        <Route path="/search" element={<GlobalSearchPage currentUser={currentUser} />} />
        <Route
          path="/tools/export-import"
          element={<ExportImportPage currentUser={currentUser} />}
        />
        <Route path="/tokens" element={<UserTokensPage currentUser={currentUser} />} />
        <Route path="/admin" element={<AdminCenterPage currentUser={currentUser} />} />
        <Route
          path="/admin/tokens"
          element={<UserTokensPage currentUser={currentUser} adminMode />}
        />
        <Route path="/admin/open" element={<OpenApiConsumersPage currentUser={currentUser} />} />
        <Route path="/admin/audit" element={<AuditLogsPage currentUser={currentUser} />} />
        <Route path="/admin/system" element={<SystemAdminPage currentUser={currentUser} />} />
        <Route path="*" element={<Navigate to="/apps" replace />} />
      </Routes>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        apps={allApps}
        favoriteAppIds={favoriteAppIds}
        isSuperAdmin={isSuperAdmin}
        auditEnabled={auditEnabled}
        wikiAddress={pageSettings?.wikiAddress}
        onCreateApp={() => setCreateAppOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <CreateAppModal
        open={createAppOpen}
        onClose={() => setCreateAppOpen(false)}
        currentUser={currentUser}
        onCreated={(appId) => {
          void queryClient.invalidateQueries({ queryKey: ['apps'] });
          navigate(`/apps/${encodeURIComponent(appId)}`);
        }}
      />
    </AppShell>
  );
}

function PortalRouter(props: PortalProps) {
  const location = useLocation();
  const isHashLogin = location.pathname === '/signin' || location.pathname === '/login';

  if (isOnSignInPage() || isHashLogin) {
    return <LoginPage {...props} />;
  }

  return <AuthenticatedPortal {...props} />;
}

export function App() {
  const { i18n } = useTranslation();
  const { preset, setPreset, primaryColor, setPrimaryColor, resetPrimaryColor } = useThemeMode();
  const antdTheme = useMemo(() => getAntdThemeConfig(preset, primaryColor), [preset, primaryColor]);
  const antdLocale = i18n.language === 'zh-CN' ? zhCNLocale : enUS;

  return (
    <StyleProvider layer>
      <ConfigProvider theme={antdTheme} locale={antdLocale}>
        <ThemeTokenBridge />
        <AntdApp>
          <HashRouter>
            <PortalRouter
              themePreset={preset}
              onThemeChange={setPreset}
              primaryColor={primaryColor}
              onPrimaryColorChange={setPrimaryColor}
              onResetPrimaryColor={resetPrimaryColor}
            />
          </HashRouter>
        </AntdApp>
      </ConfigProvider>
    </StyleProvider>
  );
}

export default App;
