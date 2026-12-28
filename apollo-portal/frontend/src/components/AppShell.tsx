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
import {
  ApiOutlined,
  AppstoreOutlined,
  ArrowLeftOutlined,
  AuditOutlined,
  BookOutlined,
  BugOutlined,
  CloudSyncOutlined,
  ControlOutlined,
  DashboardOutlined,
  DiffOutlined,
  ExportOutlined,
  GithubOutlined,
  KeyOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  QuestionCircleOutlined,
  SearchOutlined,
  SettingOutlined,
  SyncOutlined,
  TableOutlined,
  UserOutlined,
} from '@ant-design/icons';
import {
  Avatar,
  Button,
  Dropdown,
  Layout,
  type MenuProps,
  Modal,
  Space,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { getLegacyUiUrl, getLogoutUrl } from '@/api/client';
import type { OpenUserInfoDTO } from '@/api/types';
import { ApolloLogo } from '@/components/ApolloLogo';
import { ThemeLangControls } from '@/components/ThemeLangControls';
import { useUnsavedChanges } from '@/contexts/UnsavedChangesContext';
import type { ThemePreset } from '@/theme/presets';

const { Header, Sider, Content } = Layout;

const DEFAULT_WIKI_URL = 'https://www.apolloconfig.com';
const APOLLO_GITHUB_URL = 'https://github.com/apolloconfig/apollo';
const APOLLO_ISSUES_URL = 'https://github.com/apolloconfig/apollo/issues';

interface AppShellProps {
  user?: OpenUserInfoDTO;
  isSuperAdmin: boolean;
  auditEnabled: boolean;
  wikiAddress?: string;
  themePreset: ThemePreset;
  onThemeChange: (preset: ThemePreset) => void;
  primaryColor: string;
  onPrimaryColorChange: (hex: string) => void;
  onResetPrimaryColor: () => void;
  onOpenCommandPalette: () => void;
  shortcutsOpen: boolean;
  onOpenShortcuts: () => void;
  onCloseShortcuts: () => void;
  children: ReactNode;
}

interface SidebarNavItem {
  key: string;
  path: string;
  label: string;
  icon: ReactNode;
  testId: string;
  active: boolean;
}

export function AppShell({
  user,
  isSuperAdmin,
  auditEnabled,
  wikiAddress,
  themePreset,
  onThemeChange,
  primaryColor,
  onPrimaryColorChange,
  onResetPrimaryColor,
  onOpenCommandPalette,
  shortcutsOpen,
  onOpenShortcuts,
  onCloseShortcuts,
  children,
}: AppShellProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const location = useLocation();
  const { confirmExternalNavigation } = useUnsavedChanges();
  const [collapsed, setCollapsed] = useState(false);

  // Global Cmd+K / Ctrl+K listener
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenCommandPalette();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onOpenCommandPalette]);

  const pathname = location.pathname;
  const isAppScoped = pathname.startsWith('/apps/') && pathname.length > '/apps/'.length;
  const appSegments = isAppScoped ? pathname.replace(/^\/apps\//, '').split('/') : [];
  const currentAppId = isAppScoped ? decodeURIComponent(appSegments[0] ?? '') : '';
  const appSubSection = appSegments[1] ?? '';

  // Admin Center mode: ONLY when super-admin is inside /admin, /admin/*, or /search
  // (Ordinary users visiting /admin/system?tab=users for Account & Password stay in Workspace sidebar)
  const isAdminRoute =
    pathname === '/admin' || pathname.startsWith('/admin/') || pathname.startsWith('/search');
  const isAdminMode = isSuperAdmin && isAdminRoute;

  const resolvedWikiUrl = wikiAddress?.trim() || DEFAULT_WIKI_URL;

  const workspaceNavItems: SidebarNavItem[] = [
    {
      key: 'apps',
      path: '/apps',
      label: t('nav.apps'),
      icon: <AppstoreOutlined className="text-base shrink-0" />,
      testId: 'nav-apps',
      active: pathname === '/apps' || pathname === '/',
    },
    {
      key: 'export-import',
      path: '/tools/export-import',
      label: t('nav.exportImport'),
      icon: <CloudSyncOutlined className="text-base shrink-0" />,
      testId: 'nav-export-import',
      active: pathname.startsWith('/tools/export-import'),
    },
  ];

  const currentAppNavItems: SidebarNavItem[] =
    isAppScoped && currentAppId
      ? [
          {
            key: 'app-workbench',
            path: `/apps/${encodeURIComponent(currentAppId)}`,
            label: t('nav.workbench'),
            icon: <TableOutlined className="text-base shrink-0" />,
            testId: 'sidebar-app-workbench',
            active: appSubSection === '',
          },
          {
            key: 'app-diff',
            path: `/apps/${encodeURIComponent(currentAppId)}/diff`,
            label: t('nav.configDiff'),
            icon: <DiffOutlined className="text-base shrink-0" />,
            testId: 'sidebar-app-diff',
            active: appSubSection === 'diff',
          },
          {
            key: 'app-sync',
            path: `/apps/${encodeURIComponent(currentAppId)}/sync`,
            label: t('nav.configSync'),
            icon: <SyncOutlined className="text-base shrink-0" />,
            testId: 'sidebar-app-sync',
            active: appSubSection === 'sync',
          },
          {
            key: 'app-access-keys',
            path: `/apps/${encodeURIComponent(currentAppId)}/access-keys`,
            label: t('nav.accessKeys'),
            icon: <KeyOutlined className="text-base shrink-0" />,
            testId: 'sidebar-app-access-keys',
            active: appSubSection === 'access-keys',
          },
          {
            key: 'app-manage',
            path: `/apps/${encodeURIComponent(currentAppId)}/manage`,
            label: t('nav.appManage'),
            icon: <SettingOutlined className="text-base shrink-0" />,
            testId: 'sidebar-app-manage',
            active: appSubSection === 'manage',
          },
        ]
      : [];

  const adminNavItems: SidebarNavItem[] = [
    {
      key: 'admin-home',
      path: '/admin',
      label: t('nav.adminOverview'),
      icon: <DashboardOutlined className="text-base shrink-0" />,
      testId: 'nav-admin-home',
      active: pathname === '/admin',
    },
    {
      key: 'search',
      path: '/search',
      label: t('nav.globalSearch'),
      icon: <SearchOutlined className="text-base shrink-0" />,
      testId: 'nav-global-search',
      active: pathname.startsWith('/search'),
    },
    {
      key: 'open-api',
      path: '/admin/open',
      label: t('nav.openApiConsumers'),
      icon: <ApiOutlined className="text-base shrink-0" />,
      testId: 'nav-openapi-consumers',
      active: pathname.startsWith('/admin/open'),
    },
    {
      key: 'admin-tokens',
      path: '/admin/tokens',
      label: t('nav.adminTokens'),
      icon: <KeyOutlined className="text-base shrink-0" />,
      testId: 'nav-admin-tokens',
      active: pathname === '/admin/tokens',
    },
    ...(auditEnabled
      ? [
          {
            key: 'audit',
            path: '/admin/audit',
            label: t('nav.auditLogs'),
            icon: <AuditOutlined className="text-base shrink-0" />,
            testId: 'nav-audit-logs',
            active: pathname.startsWith('/admin/audit'),
          },
        ]
      : []),
    {
      key: 'system',
      path: '/admin/system',
      label: t('nav.systemAdmin'),
      icon: <ControlOutlined className="text-base shrink-0" />,
      testId: 'nav-system-admin',
      active: pathname.startsWith('/admin/system'),
    },
    {
      key: 'admin-export-import',
      path: '/tools/export-import',
      label: t('nav.exportImport'),
      icon: <CloudSyncOutlined className="text-base shrink-0" />,
      testId: 'nav-admin-export-import',
      active: pathname.startsWith('/tools/export-import'),
    },
  ];

  const adminSubLabel = (() => {
    if (pathname.startsWith('/search')) return t('nav.globalSearch');
    if (pathname === '/admin/tokens') return t('nav.adminTokens');
    if (pathname.startsWith('/admin/open')) return t('nav.openApiConsumers');
    if (pathname.startsWith('/admin/audit')) return t('nav.auditLogs');
    if (pathname.startsWith('/admin/system')) return t('nav.systemAdmin');
    return '';
  })();

  const workspaceHeaderTitle = (() => {
    if (pathname.startsWith('/tools/export-import')) return t('nav.exportImport');
    if (pathname.startsWith('/tokens')) return t('nav.userTokens');
    if (!isSuperAdmin && pathname.startsWith('/admin/system')) return t('nav.accountSettings');
    if (pathname.startsWith('/search')) return t('nav.globalSearch');
    return t('apps.title');
  })();

  const appSubLabel = (() => {
    if (appSubSection === 'diff') return t('nav.configDiff');
    if (appSubSection === 'sync') return t('nav.configSync');
    if (appSubSection === 'manage') return t('nav.appManage');
    if (appSubSection === 'access-keys') return t('nav.accessKeys');
    return '';
  })();

  const helpMenu: MenuProps = {
    items: [
      {
        key: 'wiki',
        icon: <BookOutlined />,
        label: (
          <a
            href={resolvedWikiUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="help-wiki-link"
          >
            {t('help.docsWiki')}
          </a>
        ),
      },
      {
        key: 'github',
        icon: <GithubOutlined />,
        label: (
          <a href={APOLLO_GITHUB_URL} target="_blank" rel="noopener noreferrer">
            {t('help.githubRepo')}
          </a>
        ),
      },
      {
        key: 'issues',
        icon: <BugOutlined />,
        label: (
          <a href={APOLLO_ISSUES_URL} target="_blank" rel="noopener noreferrer">
            {t('help.reportIssue')}
          </a>
        ),
      },
      { type: 'divider' },
      {
        key: 'shortcuts',
        icon: <QuestionCircleOutlined />,
        label: <span data-testid="help-shortcuts-item">{t('help.shortcuts')}</span>,
        onClick: onOpenShortcuts,
      },
    ],
  };

  const userMenu: MenuProps = {
    items: [
      {
        key: 'info',
        disabled: true,
        label: (
          <div className="py-0.5">
            <div className="flex items-center gap-1.5">
              <span className="font-medium text-xs">{user?.name || user?.userId}</span>
              {isSuperAdmin && (
                <Tag color="blue" className="m-0 text-[10px] leading-4 px-1">
                  Admin
                </Tag>
              )}
            </div>
            {user?.email && <div className="text-[11px] opacity-60">{user.email}</div>}
          </div>
        ),
      },
      { type: 'divider' },
      {
        key: 'my-tokens',
        icon: <KeyOutlined />,
        label: <span data-testid="user-menu-tokens">{t('nav.userTokens')}</span>,
        onClick: () => navigate('/tokens'),
      },
      {
        key: 'account-settings',
        icon: <SettingOutlined />,
        label: <span data-testid="user-menu-account">{t('nav.accountSettings')}</span>,
        onClick: () => navigate('/admin/system?tab=users'),
      },
      { type: 'divider' },
      {
        key: 'logout',
        icon: <LogoutOutlined />,
        danger: true,
        label: t('common.logout'),
        onClick: () => {
          confirmExternalNavigation(() => {
            window.location.href = getLogoutUrl();
          });
        },
      },
    ],
  };

  const renderNavItem = (item: SidebarNavItem) => {
    const btn = (
      <button
        key={item.key}
        type="button"
        onClick={() => navigate(item.path)}
        data-testid={item.testId}
        aria-current={item.active ? 'page' : undefined}
        className={`apollo-sidebar-item w-full flex items-center ${
          collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
        } py-2 rounded-lg border-0 cursor-pointer text-left text-sm font-medium transition-colors`}
        style={{
          background: item.active ? token.colorPrimaryBg : 'transparent',
          color: item.active ? token.colorPrimary : token.colorTextSecondary,
        }}
      >
        {item.icon}
        {!collapsed && <span className="truncate">{item.label}</span>}
      </button>
    );
    return collapsed ? (
      <Tooltip key={item.key} title={item.label} placement="right">
        {btn}
      </Tooltip>
    ) : (
      btn
    );
  };

  const searchParams = new URLSearchParams(location.search);
  const legacyUiUrl = getLegacyUiUrl(
    isAppScoped && currentAppId
      ? {
          appId: currentAppId,
          env: searchParams.get('env') ?? undefined,
          cluster: searchParams.get('cluster') ?? undefined,
          namespace: searchParams.get('namespace') ?? undefined,
        }
      : undefined,
  );

  const legacyFooterLink = (
    <a
      href={legacyUiUrl}
      target="_blank"
      rel="noreferrer"
      data-testid="legacy-ui-link"
      className={`apollo-sidebar-item w-full flex items-center no-underline ${
        collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
      } py-2 rounded-lg text-xs font-medium transition-colors`}
      style={{ color: token.colorTextSecondary }}
    >
      <ExportOutlined className="text-sm shrink-0" />
      {!collapsed && <span className="truncate">{t('common.legacyUi')}</span>}
    </a>
  );

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        trigger={null}
        width={220}
        collapsedWidth={60}
        style={{
          height: '100vh',
          position: 'sticky',
          top: 0,
          borderRight: `1px solid ${token.colorBorderSecondary}`,
          backdropFilter: 'var(--apollo-glass-backdrop)',
          WebkitBackdropFilter: 'var(--apollo-glass-backdrop)',
        }}
      >
        <div className="h-full flex flex-col">
          {/* Top Brand */}
          <div
            className={`h-14 shrink-0 flex items-center cursor-pointer select-none ${
              collapsed ? 'justify-center px-2' : 'gap-2 px-3.5'
            }`}
            style={{ borderBottom: `1px solid ${token.colorBorderSecondary}` }}
            onClick={() => navigate('/apps')}
            data-testid="sidebar-brand"
          >
            {collapsed ? (
              <Tooltip title={t('common.brand')} placement="right">
                <div className="flex items-center justify-center">
                  <ApolloLogo size={26} />
                </div>
              </Tooltip>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <ApolloLogo size={26} showWordmark />
                <span
                  className="text-[11px] font-medium px-1.5 py-0.5 rounded apollo-mono shrink-0"
                  style={{
                    background: token.colorFillQuaternary,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    color: token.colorTextTertiary,
                  }}
                >
                  Portal
                </span>
              </div>
            )}
          </div>

          {/* Main Navigation Area (Workspace OR Admin Center) */}
          <div className="flex-1 min-h-0 overflow-y-auto p-2 flex flex-col gap-1">
            {isAdminMode ? (
              <>
                {collapsed ? (
                  <Tooltip title={t('common.backToApps')} placement="right">
                    <button
                      type="button"
                      onClick={() => navigate('/apps')}
                      data-testid="admin-back-to-apps"
                      className="apollo-sidebar-item w-full flex items-center justify-center px-2 py-2 rounded-lg border-0 cursor-pointer text-xs font-medium transition-colors mb-1"
                      style={{
                        background: token.colorFillQuaternary,
                        color: token.colorTextSecondary,
                      }}
                    >
                      <ArrowLeftOutlined />
                    </button>
                  </Tooltip>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate('/apps')}
                    data-testid="admin-back-to-apps"
                    className="apollo-sidebar-item w-full flex items-center gap-2 px-3 py-2 rounded-lg border-0 cursor-pointer text-left text-xs font-medium transition-colors mb-1"
                    style={{
                      background: token.colorFillQuaternary,
                      color: token.colorTextSecondary,
                    }}
                  >
                    <ArrowLeftOutlined />
                    <span className="truncate">{t('common.backToApps')}</span>
                  </button>
                )}

                {!collapsed && (
                  <div
                    className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: token.colorTextQuaternary }}
                  >
                    {t('nav.sectionAdmin')}
                  </div>
                )}
                {adminNavItems.map(renderNavItem)}
              </>
            ) : (
              <>
                {!collapsed && (
                  <div
                    className="px-3 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-wider"
                    style={{ color: token.colorTextQuaternary }}
                  >
                    {t('nav.sectionWorkspace')}
                  </div>
                )}
                {workspaceNavItems.map(renderNavItem)}

                {currentAppNavItems.length > 0 && (
                  <>
                    {collapsed ? (
                      <div
                        className="my-1.5 mx-2"
                        style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}
                      />
                    ) : (
                      <div className="px-3 pt-3 pb-1 flex flex-col gap-0.5">
                        <span
                          className="text-[10px] font-semibold uppercase tracking-wider"
                          style={{ color: token.colorTextQuaternary }}
                        >
                          {t('nav.sectionCurrentApp')}
                        </span>
                        <span
                          className="apollo-mono text-xs font-semibold truncate"
                          style={{ color: token.colorText }}
                          title={currentAppId}
                        >
                          {currentAppId}
                        </span>
                      </div>
                    )}
                    {currentAppNavItems.map(renderNavItem)}
                  </>
                )}
              </>
            )}
          </div>

          {/* Bottom-Left Footer: Back to Legacy */}
          <div
            className="shrink-0 p-2"
            style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}
          >
            {collapsed ? (
              <Tooltip title={t('common.legacyUi')} placement="right">
                {legacyFooterLink}
              </Tooltip>
            ) : (
              legacyFooterLink
            )}
          </div>
        </div>
      </Sider>

      <Layout>
        <Header
          className="h-14 px-4 flex items-center justify-between gap-3 sticky top-0 z-20"
          style={{
            height: 56,
            lineHeight: 'normal',
            paddingInline: 16,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
            backdropFilter: 'var(--apollo-glass-backdrop)',
            WebkitBackdropFilter: 'var(--apollo-glass-backdrop)',
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Button
              type="text"
              size="small"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((c) => !c)}
              aria-label="Toggle navigation"
              data-testid="sidebar-collapse-btn"
            />
            {isAdminMode ? (
              <div className="flex items-center gap-2 min-w-0">
                {adminSubLabel ? (
                  <>
                    <Button
                      type="link"
                      size="small"
                      className="px-1"
                      onClick={() => navigate('/admin')}
                    >
                      {t('nav.adminCenter')}
                    </Button>
                    <span style={{ color: token.colorTextQuaternary }}>/</span>
                    <Typography.Text strong className="text-sm truncate">
                      {adminSubLabel}
                    </Typography.Text>
                  </>
                ) : (
                  <Typography.Text strong className="text-sm">
                    {t('nav.adminCenter')}
                  </Typography.Text>
                )}
              </div>
            ) : isAppScoped && currentAppId ? (
              <div className="flex items-center gap-2 min-w-0">
                <Button type="link" size="small" className="px-1" onClick={() => navigate('/apps')}>
                  {t('nav.apps')}
                </Button>
                <span style={{ color: token.colorTextQuaternary }}>/</span>
                {appSubLabel ? (
                  <>
                    <Button
                      type="link"
                      size="small"
                      className="px-1 apollo-mono"
                      onClick={() => navigate(`/apps/${encodeURIComponent(currentAppId)}`)}
                    >
                      {currentAppId}
                    </Button>
                    <span style={{ color: token.colorTextQuaternary }}>/</span>
                    <Typography.Text strong className="text-sm truncate">
                      {appSubLabel}
                    </Typography.Text>
                  </>
                ) : (
                  <Typography.Text strong className="apollo-mono text-sm truncate">
                    {currentAppId}
                  </Typography.Text>
                )}
              </div>
            ) : (
              <Typography.Text strong className="text-sm">
                {workspaceHeaderTitle}
              </Typography.Text>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenCommandPalette}
              data-testid="cmd-k-trigger"
              className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer transition-colors"
              style={{
                background: token.colorFillQuaternary,
                border: `1px solid ${token.colorBorderSecondary}`,
                color: token.colorTextSecondary,
              }}
            >
              <SearchOutlined />
              <span className="hidden sm:inline">{t('common.quickSearch')}</span>
              <kbd
                className="apollo-mono text-[11px] px-1.5 py-0.5 rounded"
                style={{
                  background: token.colorBgContainer,
                  border: `1px solid ${token.colorBorderSecondary}`,
                }}
              >
                ⌘K
              </kbd>
            </button>

            {isSuperAdmin && (
              <Button
                size="small"
                type={isAdminMode ? 'primary' : 'default'}
                icon={<ControlOutlined />}
                onClick={() => navigate('/admin')}
                data-testid="header-admin-btn"
              >
                <span className="hidden md:inline text-xs">{t('nav.adminCenter')}</span>
              </Button>
            )}

            <Dropdown menu={helpMenu} trigger={['click']} placement="bottomRight">
              <Button
                type="text"
                size="small"
                icon={<QuestionCircleOutlined />}
                data-testid="header-help-btn"
                aria-label={t('nav.help')}
              >
                <span className="hidden md:inline text-xs">{t('nav.help')}</span>
              </Button>
            </Dropdown>

            <ThemeLangControls
              themePreset={themePreset}
              onThemeChange={onThemeChange}
              primaryColor={primaryColor}
              onPrimaryColorChange={onPrimaryColorChange}
              onResetPrimaryColor={onResetPrimaryColor}
            />

            <Dropdown menu={userMenu} trigger={['click']}>
              <Space className="cursor-pointer pl-1" size={6} data-testid="user-menu">
                <Avatar
                  size={26}
                  icon={<UserOutlined />}
                  style={{ backgroundColor: token.colorPrimary, fontSize: 12 }}
                >
                  {(user?.name || user?.userId || 'U').slice(0, 1).toUpperCase()}
                </Avatar>
                <span className="hidden md:inline text-xs font-medium">
                  {user?.name || user?.userId}
                </span>
              </Space>
            </Dropdown>
          </div>
        </Header>

        <Content className="flex-1 min-h-0">{children}</Content>
      </Layout>

      {/* Keyboard Shortcuts Modal */}
      <Modal
        open={shortcutsOpen}
        onCancel={onCloseShortcuts}
        footer={
          <Button type="primary" onClick={onCloseShortcuts}>
            {t('common.close')}
          </Button>
        }
        title={t('help.shortcutsTitle')}
        width={460}
        destroyOnHidden
      >
        <div className="flex flex-col gap-3 mt-4" data-testid="shortcuts-modal-content">
          {[
            { keys: '⌘K / Ctrl+K', desc: t('help.shortcutPaletteDesc') },
            { keys: '↑ / ↓', desc: t('help.shortcutNavigateDesc') },
            { keys: 'Enter', desc: t('help.shortcutOpenDesc') },
            { keys: 'Esc', desc: t('help.shortcutCloseDesc') },
          ].map((row) => (
            <div
              key={row.keys}
              className="flex items-center justify-between gap-4 py-1.5"
              style={{ borderBottom: `1px solid ${token.colorBorderSecondary}` }}
            >
              <Typography.Text className="text-xs">{row.desc}</Typography.Text>
              <Tag className="apollo-mono m-0 text-xs">{row.keys}</Tag>
            </div>
          ))}
        </div>
      </Modal>
    </Layout>
  );
}
