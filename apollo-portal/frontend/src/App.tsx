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
import { Alert, App as AntdApp, Button, ConfigProvider, Result, Spin, theme } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCNLocale from 'antd/locale/zh_CN';
import {
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  createHashRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router';
import { fetchAllApps, fetchFavorites } from '@/api/apps';
import {
  checkCreateApplicationPermission,
  checkRootPermission,
  fetchCurrentUser,
  fetchPageSettings,
  isForbiddenError,
} from '@/api/auth';
import {
  consumePostLoginHash,
  isOnSignInPage,
  loadPrefixPath,
  resetSignInRedirectLatch,
} from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { fetchAuditProperties } from '@/api/tokensAudit';
import type { FavoriteDTO, OpenAppDTO, OpenUserInfoDTO } from '@/api/types';
import { AppShell } from '@/components/AppShell';
import { CommandPalette } from '@/components/CommandPalette';
import { CreateAppModal } from '@/components/CreateAppModal';
import { UnsavedChangesProvider, UnsavedNavigationBlocker } from '@/contexts/UnsavedChangesContext';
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

const EMPTY_APPS: OpenAppDTO[] = [];
const EMPTY_FAVORITES: FavoriteDTO[] = [];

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

const PortalThemeContext = createContext<PortalProps | null>(null);

function usePortalTheme(): PortalProps {
  const ctx = useContext(PortalThemeContext);
  if (!ctx) {
    throw new Error('usePortalTheme must be used within PortalThemeContext');
  }
  return ctx;
}

interface PortalOutletContext {
  currentUser: OpenUserInfoDTO;
  canCreateApp: boolean;
  onOpenCreateApp: () => void;
  themePreset: ThemePreset;
}

function usePortalOutlet(): PortalOutletContext {
  return useOutletContext<PortalOutletContext>();
}

function AppScopedRoute({ children }: { children: ReactNode }) {
  const { appId } = useParams<{ appId: string }>();
  return <Fragment key={appId ?? ''}>{children}</Fragment>;
}

function AppsRoute() {
  const { currentUser, canCreateApp, onOpenCreateApp } = usePortalOutlet();
  return (
    <AppsPage
      currentUser={currentUser}
      canCreateApp={canCreateApp}
      onOpenCreateApp={onOpenCreateApp}
    />
  );
}

function WorkbenchRoute() {
  const { currentUser, themePreset } = usePortalOutlet();
  return (
    <AppScopedRoute>
      <WorkbenchPage currentUser={currentUser} themePreset={themePreset} />
    </AppScopedRoute>
  );
}

function ConfigDiffRoute() {
  const { themePreset } = usePortalOutlet();
  return (
    <AppScopedRoute>
      <ConfigDiffPage themePreset={themePreset} />
    </AppScopedRoute>
  );
}

function ConfigSyncRoute() {
  return (
    <AppScopedRoute>
      <ConfigSyncPage />
    </AppScopedRoute>
  );
}

function AppManageRoute() {
  const { currentUser } = usePortalOutlet();
  return (
    <AppScopedRoute>
      <AppManagePage currentUser={currentUser} />
    </AppScopedRoute>
  );
}

function AccessKeysRoute() {
  const { currentUser } = usePortalOutlet();
  return (
    <AppScopedRoute>
      <AccessKeysPage currentUser={currentUser} />
    </AppScopedRoute>
  );
}

function GlobalSearchRoute() {
  const { currentUser } = usePortalOutlet();
  return <GlobalSearchPage currentUser={currentUser} />;
}

function ExportImportRoute() {
  const { currentUser } = usePortalOutlet();
  return <ExportImportPage currentUser={currentUser} />;
}

function UserTokensRoute({ adminMode }: { adminMode?: boolean }) {
  const { currentUser } = usePortalOutlet();
  return <UserTokensPage currentUser={currentUser} adminMode={adminMode} />;
}

function AdminCenterRoute() {
  const { currentUser } = usePortalOutlet();
  return <AdminCenterPage currentUser={currentUser} />;
}

function OpenApiConsumersRoute() {
  const { currentUser } = usePortalOutlet();
  return <OpenApiConsumersPage currentUser={currentUser} />;
}

function AuditLogsRoute() {
  const { currentUser } = usePortalOutlet();
  return <AuditLogsPage currentUser={currentUser} />;
}

function SystemAdminRoute() {
  const { currentUser } = usePortalOutlet();
  return <SystemAdminPage currentUser={currentUser} />;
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
  const location = useLocation();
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
    queryKey: queryKeys.currentUser(),
    queryFn: fetchCurrentUser,
    enabled: prefixReady,
    retry: false,
  });

  const {
    data: rootPerm,
    isError: rootPermError,
    error: rootPermErrorObj,
    refetch: refetchRootPerm,
  } = useQuery({
    queryKey: queryKeys.permRoot(currentUser?.userId),
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
    retry: false,
  });
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const {
    data: createAppPerm,
    isError: createAppPermError,
    error: createAppPermErrorObj,
    refetch: refetchCreateAppPerm,
  } = useQuery({
    queryKey: queryKeys.permCreateApp(currentUser?.userId),
    queryFn: () => checkCreateApplicationPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
    retry: false,
  });
  const canCreateApp = isSuperAdmin || Boolean(createAppPerm?.hasCreateApplicationPermission);
  const hasTransientPermError =
    (rootPermError && !isForbiddenError(rootPermErrorObj)) ||
    (createAppPermError && !isForbiddenError(createAppPermErrorObj));

  // Restore any deep #hash saved before login/401 redirect once authenticated
  useEffect(() => {
    if (!prefixReady || !currentUser) return;
    const savedTarget = consumePostLoginHash();
    if (!savedTarget) return;
    if (location.pathname === '/' || location.pathname === '/apps') {
      navigate(savedTarget, { replace: true });
    }
  }, [prefixReady, currentUser, location.pathname, navigate]);

  const { data: pageSettings } = useQuery({
    queryKey: queryKeys.pageSettings(),
    queryFn: fetchPageSettings,
    enabled: Boolean(currentUser),
    staleTime: 5 * 60_000,
    retry: false,
  });

  const { data: auditProps } = useQuery({
    queryKey: queryKeys.auditProperties(),
    queryFn: fetchAuditProperties,
    enabled: isSuperAdmin,
    staleTime: 60_000,
    retry: false,
  });
  const auditEnabled = auditProps?.enabled !== false;

  const { data: allApps = EMPTY_APPS } = useQuery({
    queryKey: queryKeys.appsAll(),
    queryFn: fetchAllApps,
    enabled: Boolean(currentUser),
  });

  const { data: favorites = EMPTY_FAVORITES } = useQuery({
    queryKey: queryKeys.favorites(currentUser?.userId),
    queryFn: () => fetchFavorites(currentUser!.userId, 0, 200),
    enabled: Boolean(currentUser?.userId),
  });

  const favoriteAppIds = useMemo(() => new Set(favorites.map((f) => f.appId)), [favorites]);

  const outletContext = useMemo<PortalOutletContext | null>(() => {
    if (!currentUser) return null;
    return {
      currentUser,
      canCreateApp,
      onOpenCreateApp: () => {
        if (canCreateApp) setCreateAppOpen(true);
      },
      themePreset,
    };
  }, [currentUser, canCreateApp, themePreset]);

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

  if (!prefixReady || userLoading || !currentUser || !outletContext) {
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
      {hasTransientPermError && (
        <div className="px-4 pt-3">
          <Alert
            type="error"
            showIcon
            data-testid="portal-perm-error-alert"
            title={t('errors.portalPermCheckFailedTitle')}
            description={t('errors.portalPermCheckFailedDesc')}
            action={
              <Button
                size="small"
                data-testid="portal-perm-retry-btn"
                onClick={() => {
                  if (rootPermError) void refetchRootPerm();
                  if (createAppPermError) void refetchCreateAppPerm();
                }}
              >
                {t('errors.retryBtn')}
              </Button>
            }
          />
        </div>
      )}
      <Outlet context={outletContext} />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        apps={allApps}
        favoriteAppIds={favoriteAppIds}
        isSuperAdmin={isSuperAdmin}
        canCreateApp={canCreateApp}
        auditEnabled={auditEnabled}
        wikiAddress={pageSettings?.wikiAddress}
        onCreateApp={() => {
          if (canCreateApp) setCreateAppOpen(true);
        }}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <CreateAppModal
        open={createAppOpen}
        onClose={() => setCreateAppOpen(false)}
        currentUser={currentUser}
        onCreated={(appId) => {
          void queryClient.invalidateQueries({ queryKey: queryKeys.appsRoot() });
          navigate(`/apps/${encodeURIComponent(appId)}`);
        }}
      />
    </AppShell>
  );
}

function RootRoute() {
  const location = useLocation();
  const portalTheme = usePortalTheme();
  const isHashLogin = location.pathname === '/signin' || location.pathname === '/login';
  const onSignIn = isOnSignInPage() || isHashLogin;

  useEffect(() => {
    if (!onSignIn) {
      resetSignInRedirectLatch();
    }
  }, [onSignIn]);

  if (onSignIn) {
    return <LoginPage {...portalTheme} />;
  }

  return (
    <>
      <UnsavedNavigationBlocker />
      <AuthenticatedPortal {...portalTheme} />
    </>
  );
}

const router = createHashRouter([
  {
    path: '/',
    element: <RootRoute />,
    children: [
      { index: true, element: <Navigate to="/apps" replace /> },
      { path: 'signin', element: null },
      { path: 'login', element: null },
      { path: 'apps', element: <AppsRoute /> },
      { path: 'apps/:appId', element: <WorkbenchRoute /> },
      { path: 'apps/:appId/diff', element: <ConfigDiffRoute /> },
      { path: 'apps/:appId/sync', element: <ConfigSyncRoute /> },
      { path: 'apps/:appId/manage', element: <AppManageRoute /> },
      { path: 'apps/:appId/access-keys', element: <AccessKeysRoute /> },
      { path: 'search', element: <GlobalSearchRoute /> },
      { path: 'tools/export-import', element: <ExportImportRoute /> },
      { path: 'tokens', element: <UserTokensRoute /> },
      { path: 'admin', element: <AdminCenterRoute /> },
      { path: 'admin/tokens', element: <UserTokensRoute adminMode /> },
      { path: 'admin/open', element: <OpenApiConsumersRoute /> },
      { path: 'admin/audit', element: <AuditLogsRoute /> },
      { path: 'admin/system', element: <SystemAdminRoute /> },
      { path: '*', element: <Navigate to="/apps" replace /> },
    ],
  },
]);

export function App() {
  const { i18n } = useTranslation();
  const { preset, setPreset, primaryColor, setPrimaryColor, resetPrimaryColor } = useThemeMode();
  const antdTheme = useMemo(() => getAntdThemeConfig(preset, primaryColor), [preset, primaryColor]);
  const antdLocale = i18n.language === 'zh-CN' ? zhCNLocale : enUS;

  const portalThemeValue = useMemo<PortalProps>(
    () => ({
      themePreset: preset,
      onThemeChange: setPreset,
      primaryColor,
      onPrimaryColorChange: setPrimaryColor,
      onResetPrimaryColor: resetPrimaryColor,
    }),
    [preset, setPreset, primaryColor, setPrimaryColor, resetPrimaryColor],
  );

  return (
    <StyleProvider layer>
      <ConfigProvider theme={antdTheme} locale={antdLocale}>
        <ThemeTokenBridge />
        <AntdApp>
          <UnsavedChangesProvider>
            <PortalThemeContext.Provider value={portalThemeValue}>
              <RouterProvider router={router} />
            </PortalThemeContext.Provider>
          </UnsavedChangesProvider>
        </AntdApp>
      </ConfigProvider>
    </StyleProvider>
  );
}

export default App;
