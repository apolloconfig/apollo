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
  AuditOutlined,
  BookOutlined,
  CloudServerOutlined,
  CloudSyncOutlined,
  ControlOutlined,
  DeleteOutlined,
  DiffOutlined,
  EnterOutlined,
  ExportOutlined,
  KeyOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SettingOutlined,
  SlidersOutlined,
  StarFilled,
  SyncOutlined,
  TableOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { Empty, Input, type InputRef, Modal, Tag, Typography } from 'antd';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { getLegacyUiUrl } from '@/api/client';
import type { OpenAppDTO } from '@/api/types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  apps: OpenAppDTO[];
  favoriteAppIds: Set<string>;
  isSuperAdmin: boolean;
  canCreateApp?: boolean;
  auditEnabled: boolean;
  wikiAddress?: string;
  onCreateApp: () => void;
  onOpenShortcuts: () => void;
}

interface PaletteCommand {
  id: string;
  label: string;
  subtitle?: string;
  keywords: string;
  icon: ReactNode;
  badge?: string;
  action: () => void;
}

type PaletteEntry = { kind: 'command'; command: PaletteCommand } | { kind: 'app'; app: OpenAppDTO };

const DEFAULT_WIKI_URL = 'https://www.apolloconfig.com';

export function CommandPalette({
  open,
  onClose,
  apps,
  favoriteAppIds,
  isSuperAdmin,
  canCreateApp = true,
  auditEnabled,
  wikiAddress,
  onCreateApp,
  onOpenShortcuts,
}: CommandPaletteProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<InputRef>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const isAppScoped =
    location.pathname.startsWith('/apps/') && location.pathname.length > '/apps/'.length;
  const currentAppId = isAppScoped
    ? decodeURIComponent(location.pathname.replace(/^\/apps\//, '').split('/')[0] ?? '')
    : '';
  const resolvedWikiUrl = wikiAddress?.trim() || DEFAULT_WIKI_URL;

  const allCommands = useMemo<PaletteCommand[]>(() => {
    const go = (path: string) => () => {
      onClose();
      navigate(path);
    };

    const list: PaletteCommand[] = [
      {
        id: 'cmd-apps',
        label: t('nav.apps'),
        keywords: 'apps applications 应用列表 首页 home',
        icon: <AppstoreOutlined />,
        action: go('/apps'),
      },
      ...(canCreateApp
        ? [
            {
              id: 'cmd-create-app',
              label: t('apps.createApp'),
              keywords: 'create new app 创建应用 新建应用',
              icon: <PlusOutlined />,
              action: () => {
                onClose();
                onCreateApp();
              },
            },
          ]
        : []),
      {
        id: 'cmd-export-import',
        label: t('nav.exportImport'),
        keywords: 'export import zip backup 导入 导出 备份',
        icon: <CloudSyncOutlined />,
        action: go('/tools/export-import'),
      },
      {
        id: 'cmd-user-tokens',
        label: t('nav.userTokens'),
        keywords: 'token personal api key 个人令牌 密钥',
        icon: <KeyOutlined />,
        action: go('/tokens'),
      },
      {
        id: 'cmd-account',
        label: t('nav.accountSettings'),
        keywords: 'account password profile user 账号 密码 个人资料',
        icon: <SettingOutlined />,
        action: go('/admin/system?tab=users'),
      },
    ];

    if (currentAppId) {
      const prefix = `${t('commandPalette.cmdOpenAppPrefix')}: ${currentAppId}`;
      list.push(
        {
          id: 'cmd-app-workbench',
          label: `${t('nav.workbench')} (${currentAppId})`,
          subtitle: prefix,
          keywords: `workbench config ${currentAppId} 工作台 配置`,
          icon: <TableOutlined />,
          action: go(`/apps/${encodeURIComponent(currentAppId)}`),
        },
        {
          id: 'cmd-app-diff',
          label: `${t('nav.configDiff')} (${currentAppId})`,
          subtitle: prefix,
          keywords: `diff compare ${currentAppId} 配置对比 差异`,
          icon: <DiffOutlined />,
          action: go(`/apps/${encodeURIComponent(currentAppId)}/diff`),
        },
        {
          id: 'cmd-app-sync',
          label: `${t('nav.configSync')} (${currentAppId})`,
          subtitle: prefix,
          keywords: `sync synchronize ${currentAppId} 配置同步`,
          icon: <SyncOutlined />,
          action: go(`/apps/${encodeURIComponent(currentAppId)}/sync`),
        },
        {
          id: 'cmd-app-access-keys',
          label: `${t('nav.accessKeys')} (${currentAppId})`,
          subtitle: prefix,
          keywords: `access key secret ${currentAppId} 访问密钥`,
          icon: <KeyOutlined />,
          action: go(`/apps/${encodeURIComponent(currentAppId)}/access-keys`),
        },
        {
          id: 'cmd-app-manage',
          label: `${t('nav.appManage')} (${currentAppId})`,
          subtitle: prefix,
          keywords: `manage settings permissions roles masters ${currentAppId} 应用设置 权限 成员`,
          icon: <SettingOutlined />,
          action: go(`/apps/${encodeURIComponent(currentAppId)}/manage`),
        },
      );
    }

    if (isSuperAdmin) {
      list.push(
        {
          id: 'cmd-admin-center',
          label: t('nav.adminCenter'),
          keywords: 'admin center console 管理中心 控制台',
          icon: <ControlOutlined />,
          badge: 'Admin',
          action: go('/admin'),
        },
        {
          id: 'cmd-global-search',
          label: t('nav.globalSearch'),
          keywords: 'global search key value 全局搜索 配置搜索',
          icon: <SearchOutlined />,
          badge: 'Admin',
          action: go('/search'),
        },
        {
          id: 'cmd-openapi',
          label: t('nav.openApiConsumers'),
          keywords: 'openapi consumer token 开放平台 第三方授权',
          icon: <ApiOutlined />,
          badge: 'Admin',
          action: go('/admin/open'),
        },
        {
          id: 'cmd-admin-tokens',
          label: t('nav.adminTokens'),
          keywords: 'admin user tokens revoke 用户令牌管理',
          icon: <KeyOutlined />,
          badge: 'Admin',
          action: go('/admin/tokens'),
        },
      );
      if (auditEnabled) {
        list.push({
          id: 'cmd-audit-logs',
          label: t('nav.auditLogs'),
          keywords: 'audit logs trace 审计日志 操作记录',
          icon: <AuditOutlined />,
          badge: 'Admin',
          action: go('/admin/audit'),
        });
      }
      list.push(
        {
          id: 'cmd-sys-users',
          label: `${t('nav.systemAdmin')} — ${t('systemAdmin.tabs.users')}`,
          keywords: 'system admin users local accounts 用户管理',
          icon: <TeamOutlined />,
          badge: 'Admin',
          action: go('/admin/system?tab=users'),
        },
        {
          id: 'cmd-sys-roles',
          label: `${t('nav.systemAdmin')} — ${t('systemAdmin.tabs.roles')}`,
          keywords: 'system roles permissions 系统权限 角色',
          icon: <SafetyCertificateOutlined />,
          badge: 'Admin',
          action: go('/admin/system?tab=roles'),
        },
        {
          id: 'cmd-sys-config',
          label: `${t('nav.systemAdmin')} — ${t('systemAdmin.tabs.serverConfig')}`,
          keywords: 'server config portaldb configdb 系统参数',
          icon: <SlidersOutlined />,
          badge: 'Admin',
          action: go('/admin/system?tab=server-config'),
        },
        {
          id: 'cmd-sys-info',
          label: `${t('nav.systemAdmin')} — ${t('systemAdmin.tabs.systemInfo')}`,
          keywords: 'system info health status nodes 系统信息 健康检查',
          icon: <CloudServerOutlined />,
          badge: 'Admin',
          action: go('/admin/system?tab=system-info'),
        },
        {
          id: 'cmd-sys-delete',
          label: `${t('nav.systemAdmin')} — ${t('systemAdmin.tabs.delete')}`,
          keywords: 'delete app cluster namespace danger 删除资源',
          icon: <DeleteOutlined />,
          badge: 'Admin',
          action: go('/admin/system?tab=delete'),
        },
      );
    }

    list.push(
      {
        id: 'cmd-help-wiki',
        label: t('help.docsWiki'),
        keywords: 'help docs wiki documentation 帮助 文档',
        icon: <BookOutlined />,
        action: () => {
          onClose();
          window.open(resolvedWikiUrl, '_blank', 'noopener,noreferrer');
        },
      },
      {
        id: 'cmd-help-shortcuts',
        label: t('help.shortcuts'),
        keywords: 'shortcuts keyboard keys 快捷键 帮助',
        icon: <QuestionCircleOutlined />,
        action: () => {
          onClose();
          onOpenShortcuts();
        },
      },
      {
        id: 'cmd-legacy-ui',
        label: t('common.legacyUi'),
        keywords: 'legacy classic old ui 回到旧版 旧版界面',
        icon: <ExportOutlined />,
        action: () => {
          onClose();
          const params = new URLSearchParams(location.search);
          const url = getLegacyUiUrl(
            currentAppId
              ? {
                  appId: currentAppId,
                  env: params.get('env') ?? undefined,
                  cluster: params.get('cluster') ?? undefined,
                  namespace: params.get('namespace') ?? undefined,
                }
              : undefined,
          );
          window.open(url, '_blank', 'noopener,noreferrer');
        },
      },
    );

    return list;
  }, [
    t,
    currentAppId,
    location.search,
    isSuperAdmin,
    canCreateApp,
    auditEnabled,
    resolvedWikiUrl,
    navigate,
    onClose,
    onCreateApp,
    onOpenShortcuts,
  ]);

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return allCommands.slice(0, 6);
    }
    return allCommands
      .filter((cmd) =>
        `${cmd.label} ${cmd.subtitle ?? ''} ${cmd.keywords}`.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [allCommands, query]);

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? apps.filter(
          (app) =>
            app.appId.toLowerCase().includes(q) ||
            app.name.toLowerCase().includes(q) ||
            (app.orgName ?? '').toLowerCase().includes(q),
        )
      : apps;
    return list
      .slice()
      .sort((a, b) => {
        const aFav = favoriteAppIds.has(a.appId) ? 0 : 1;
        const bFav = favoriteAppIds.has(b.appId) ? 0 : 1;
        if (aFav !== bFav) return aFav - bFav;
        return a.appId.localeCompare(b.appId);
      })
      .slice(0, 8);
  }, [apps, favoriteAppIds, query]);

  const flatEntries = useMemo<PaletteEntry[]>(
    () => [
      ...filteredApps.map((app): PaletteEntry => ({ kind: 'app', app })),
      ...filteredCommands.map((command): PaletteEntry => ({ kind: 'command', command })),
    ],
    [filteredApps, filteredCommands],
  );

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    if (selectedIndex >= flatEntries.length) {
      setSelectedIndex(0);
    }
  }, [flatEntries.length, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, selectedIndex]);

  const executeEntry = (entry: PaletteEntry) => {
    if (entry.kind === 'app') {
      onClose();
      navigate(`/apps/${encodeURIComponent(entry.app.appId)}`);
    } else {
      entry.command.action();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatEntries.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % flatEntries.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatEntries.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + flatEntries.length) % flatEntries.length);
      }
    } else if (e.key === 'Enter' && flatEntries[selectedIndex]) {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a')) {
        return;
      }
      e.preventDefault();
      executeEntry(flatEntries[selectedIndex]);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      width={620}
      styles={{ body: { padding: 0 } }}
      destroyOnHidden
    >
      <div className="flex flex-col" onKeyDown={handleKeyDown} data-testid="command-palette">
        <div
          className="flex items-center gap-2 px-4 py-3"
          style={{ borderBottom: '1px solid var(--apollo-border)' }}
        >
          <SearchOutlined className="text-base opacity-60" />
          <Input
            ref={inputRef}
            variant="borderless"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder={t('commandPalette.placeholder')}
            className="apollo-palette-input text-sm"
            allowClear
            data-testid="command-palette-input"
          />
          <Tag className="m-0 apollo-mono text-xs">ESC</Tag>
        </div>

        <div className="max-h-[420px] overflow-y-auto py-2 px-2 flex flex-col gap-2">
          {flatEntries.length === 0 ? (
            <div className="py-8">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t('commandPalette.noMatch')}
              />
            </div>
          ) : (
            <>
              {filteredApps.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider opacity-55">
                    {t('commandPalette.recentAndMatched')} ({filteredApps.length})
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {filteredApps.map((app, index) => {
                      const isSelected = index === selectedIndex;
                      const isFav = favoriteAppIds.has(app.appId);
                      return (
                        <button
                          key={app.appId}
                          ref={(el) => {
                            itemRefs.current[index] = el;
                          }}
                          type="button"
                          onMouseEnter={() => setSelectedIndex(index)}
                          onClick={() => executeEntry({ kind: 'app', app })}
                          className="w-full text-left flex items-center justify-between px-3 py-2 rounded-lg border-0 cursor-pointer transition-colors"
                          style={{
                            background: isSelected ? 'var(--apollo-bg-subtle)' : 'transparent',
                            color: 'var(--apollo-text-primary)',
                          }}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <AppstoreOutlined className="opacity-65 shrink-0" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="apollo-mono font-medium text-sm truncate">
                                  {app.appId}
                                </span>
                                {isFav && <StarFilled style={{ color: '#f59e0b', fontSize: 12 }} />}
                              </div>
                              <div className="text-xs opacity-60 truncate">
                                {app.name}
                                {app.orgName ? ` · ${app.orgName}` : ''}
                              </div>
                            </div>
                          </div>
                          {isSelected && (
                            <span className="text-xs opacity-50 flex items-center gap-1 shrink-0">
                              <EnterOutlined />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {filteredCommands.length > 0 && (
                <div>
                  <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider opacity-55">
                    {t('commandPalette.commandsSection')} ({filteredCommands.length})
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {filteredCommands.map((cmd, idx) => {
                      const flatIdx = filteredApps.length + idx;
                      const isSelected = flatIdx === selectedIndex;
                      return (
                        <button
                          key={cmd.id}
                          ref={(el) => {
                            itemRefs.current[flatIdx] = el;
                          }}
                          type="button"
                          onMouseEnter={() => setSelectedIndex(flatIdx)}
                          onClick={() => executeEntry({ kind: 'command', command: cmd })}
                          data-testid={cmd.id}
                          className="w-full text-left flex items-center justify-between px-3 py-2 rounded-lg border-0 cursor-pointer transition-colors"
                          style={{
                            background: isSelected ? 'var(--apollo-bg-subtle)' : 'transparent',
                            color: 'var(--apollo-text-primary)',
                          }}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="opacity-70 shrink-0">{cmd.icon}</span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-medium truncate">{cmd.label}</span>
                                {cmd.badge && (
                                  <Tag className="m-0 text-[10px] leading-4 px-1" color="blue">
                                    {cmd.badge}
                                  </Tag>
                                )}
                              </div>
                              {cmd.subtitle && (
                                <div className="text-xs opacity-55 truncate">{cmd.subtitle}</div>
                              )}
                            </div>
                          </div>
                          {isSelected && (
                            <span className="text-xs opacity-50 flex items-center gap-1 shrink-0">
                              <EnterOutlined />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div
          className="flex items-center justify-between px-4 py-2.5 text-xs"
          style={{
            borderTop: '1px solid var(--apollo-border)',
            color: 'var(--apollo-text-muted)',
          }}
        >
          <Typography.Text type="secondary" className="text-xs">
            {t('commandPalette.hintNavigate')}
          </Typography.Text>
          {canCreateApp && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateApp();
              }}
              data-testid="palette-create-app-footer-btn"
              className="flex items-center gap-1 bg-transparent border-0 cursor-pointer text-xs font-medium hover:underline"
              style={{ color: 'var(--apollo-primary)' }}
            >
              <PlusOutlined />
              {t('commandPalette.createNewApp')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
