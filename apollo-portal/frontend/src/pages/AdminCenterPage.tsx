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
  AuditOutlined,
  CloudServerOutlined,
  CloudSyncOutlined,
  DeleteOutlined,
  KeyOutlined,
  LockOutlined,
  RightOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SlidersOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Card, Result, Skeleton, Tag, Typography, theme } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { checkRootPermission } from '@/api/auth';
import { fetchAuditProperties } from '@/api/tokensAudit';
import type { OpenUserInfoDTO } from '@/api/types';

interface AdminCenterPageProps {
  currentUser?: OpenUserInfoDTO;
}

interface AdminCardItem {
  key: string;
  title: string;
  description: string;
  path: string;
  icon: ReactNode;
  testId: string;
  danger?: boolean;
  badge?: string;
}

export function AdminCenterPage({ currentUser }: AdminCenterPageProps) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const navigate = useNavigate();

  const { data: rootPerm, isLoading: permLoading } = useQuery({
    queryKey: ['perm-root', currentUser?.userId],
    queryFn: () => checkRootPermission(currentUser!.userId),
    enabled: Boolean(currentUser?.userId),
  });
  const isSuperAdmin = Boolean(rootPerm?.hasPermission);

  const { data: auditProps } = useQuery({
    queryKey: ['audit-properties'],
    queryFn: fetchAuditProperties,
    enabled: isSuperAdmin,
    staleTime: 60_000,
    retry: false,
  });

  if (permLoading) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-6">
        <div className="apollo-surface rounded-xl p-6">
          <Skeleton active paragraph={{ rows: 6 }} />
        </div>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="max-w-3xl mx-auto px-6 py-12">
        <div className="apollo-surface rounded-xl p-6">
          <Result
            icon={<LockOutlined />}
            title={t('adminCenter.superAdminRequiredTitle')}
            subTitle={t('adminCenter.superAdminRequiredDesc')}
          />
        </div>
      </div>
    );
  }

  const sections: Array<{ key: string; title: string; items: AdminCardItem[] }> = [
    {
      key: 'config-ops',
      title: t('adminCenter.groupConfigOps'),
      items: [
        {
          key: 'global-search',
          title: t('nav.globalSearch'),
          description: t('adminCenter.cardGlobalSearchDesc'),
          path: '/search',
          icon: <SearchOutlined />,
          testId: 'admin-card-global-search',
        },
        {
          key: 'export-import',
          title: t('nav.exportImport'),
          description: t('adminCenter.cardExportImportDesc'),
          path: '/tools/export-import',
          icon: <CloudSyncOutlined />,
          testId: 'admin-card-export-import',
        },
        {
          key: 'audit-logs',
          title: t('nav.auditLogs'),
          description: t('adminCenter.cardAuditLogsDesc'),
          path: '/admin/audit',
          icon: <AuditOutlined />,
          testId: 'admin-card-audit-logs',
          badge: auditProps?.enabled === false ? t('adminCenter.auditDisabledTag') : undefined,
        },
      ],
    },
    {
      key: 'governance',
      title: t('adminCenter.groupGovernance'),
      items: [
        {
          key: 'openapi-consumers',
          title: t('nav.openApiConsumers'),
          description: t('adminCenter.cardOpenApiDesc'),
          path: '/admin/open',
          icon: <ApiOutlined />,
          testId: 'admin-card-openapi-consumers',
        },
        {
          key: 'admin-tokens',
          title: t('nav.adminTokens'),
          description: t('adminCenter.cardAdminTokensDesc'),
          path: '/admin/tokens',
          icon: <KeyOutlined />,
          testId: 'admin-card-admin-tokens',
        },
        {
          key: 'users',
          title: t('systemAdmin.tabs.users'),
          description: t('adminCenter.cardUsersDesc'),
          path: '/admin/system?tab=users',
          icon: <TeamOutlined />,
          testId: 'admin-card-users',
        },
        {
          key: 'roles',
          title: t('systemAdmin.tabs.roles'),
          description: t('adminCenter.cardRolesDesc'),
          path: '/admin/system?tab=roles',
          icon: <SafetyCertificateOutlined />,
          testId: 'admin-card-roles',
        },
      ],
    },
    {
      key: 'platform',
      title: t('adminCenter.groupPlatform'),
      items: [
        {
          key: 'server-config',
          title: t('systemAdmin.tabs.serverConfig'),
          description: t('adminCenter.cardServerConfigDesc'),
          path: '/admin/system?tab=server-config',
          icon: <SlidersOutlined />,
          testId: 'admin-card-server-config',
        },
        {
          key: 'system-info',
          title: t('systemAdmin.tabs.systemInfo'),
          description: t('adminCenter.cardSystemInfoDesc'),
          path: '/admin/system?tab=system-info',
          icon: <CloudServerOutlined />,
          testId: 'admin-card-system-info',
        },
        {
          key: 'delete',
          title: t('systemAdmin.tabs.delete'),
          description: t('adminCenter.cardDeleteDesc'),
          path: '/admin/system?tab=delete',
          icon: <DeleteOutlined />,
          testId: 'admin-card-delete',
          danger: true,
        },
      ],
    },
  ];

  return (
    <div
      className="max-w-6xl mx-auto px-6 py-6 flex flex-col gap-6"
      data-testid="admin-center-page"
    >
      <div>
        <Typography.Title level={3} style={{ margin: 0 }}>
          {t('adminCenter.title')}
        </Typography.Title>
        <Typography.Text type="secondary" className="text-sm block mt-1">
          {t('adminCenter.subtitle')}
        </Typography.Text>
      </div>

      {sections.map((section) => (
        <section key={section.key} className="flex flex-col gap-3">
          <Typography.Text
            strong
            className="text-xs uppercase tracking-wider"
            style={{ color: token.colorTextTertiary }}
          >
            {section.title}
          </Typography.Text>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {section.items.map((item) => (
              <Card
                key={item.key}
                hoverable
                size="small"
                className="apollo-surface apollo-app-card"
                styles={{ body: { padding: 18 } }}
                onClick={() => navigate(item.path)}
                data-testid={item.testId}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className="w-9 h-9 rounded-lg flex items-center justify-center text-base shrink-0"
                      style={{
                        background: item.danger ? token.colorErrorBg : token.colorPrimaryBg,
                        color: item.danger ? token.colorError : token.colorPrimary,
                      }}
                    >
                      {item.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Typography.Text strong className="text-sm">
                          {item.title}
                        </Typography.Text>
                        {item.badge && (
                          <Tag className="m-0 text-[11px]" color="default">
                            {item.badge}
                          </Tag>
                        )}
                      </div>
                      <Typography.Paragraph
                        type="secondary"
                        className="text-xs mb-0 mt-1"
                        ellipsis={{ rows: 2 }}
                      >
                        {item.description}
                      </Typography.Paragraph>
                    </div>
                  </div>
                  <RightOutlined
                    className="text-xs mt-1 shrink-0"
                    style={{ color: token.colorTextQuaternary }}
                  />
                </div>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export default AdminCenterPage;
