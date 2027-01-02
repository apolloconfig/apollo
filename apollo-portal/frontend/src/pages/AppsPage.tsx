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
  ArrowRightOutlined,
  GlobalOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  StarFilled,
  StarOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Empty,
  Input,
  Segmented,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { addFavorite, fetchAllApps, fetchFavorites, fetchMyApps, removeFavorite } from '@/api/apps';
import { fetchPublicAppNamespaces } from '@/api/phase2';
import { invalidateFavorites, queryKeys } from '@/api/queryKeys';
import type { FavoriteDTO, OpenAppDTO, OpenAppNamespaceDTO, OpenUserInfoDTO } from '@/api/types';
import { getFormatBadgeColor } from '@/utils/format';

type AppTab = 'all' | 'mine' | 'favorites' | 'public-namespaces';

interface AppsPageProps {
  currentUser?: OpenUserInfoDTO;
  canCreateApp?: boolean;
  onOpenCreateApp: () => void;
}

const REMOTE_PAGE_SIZE = 200;
const GRID_PAGE_SIZE = 60;

export function AppsPage({ currentUser, canCreateApp = true, onOpenCreateApp }: AppsPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<AppTab>('all');
  const [searchText, setSearchText] = useState('');
  const [visibleCount, setVisibleCount] = useState(GRID_PAGE_SIZE);

  const {
    data: allApps = [],
    isLoading: allLoading,
    isError: allError,
    error: allErrObj,
    refetch: refetchAll,
  } = useQuery({
    queryKey: queryKeys.appsAll(),
    queryFn: fetchAllApps,
  });

  const {
    data: publicNamespaces = [],
    isLoading: publicNsLoading,
    isError: publicNsError,
    error: publicNsErrObj,
    refetch: refetchPublicNs,
  } = useQuery({
    queryKey: queryKeys.publicAppNamespaces(),
    queryFn: fetchPublicAppNamespaces,
  });

  const {
    data: myAppsPages,
    isLoading: mineLoading,
    isError: mineError,
    error: mineErrObj,
    hasNextPage: hasMoreMyApps,
    isFetchingNextPage: fetchingMoreMyApps,
    fetchNextPage: fetchMoreMyApps,
    refetch: refetchMine,
  } = useInfiniteQuery({
    queryKey: queryKeys.appsMine(),
    queryFn: ({ pageParam }) => fetchMyApps(pageParam, REMOTE_PAGE_SIZE),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length >= REMOTE_PAGE_SIZE ? allPages.length : undefined,
  });

  const {
    data: favPages,
    isLoading: favLoading,
    isError: favError,
    error: favErrObj,
    hasNextPage: hasMoreFavs,
    isFetchingNextPage: fetchingMoreFavs,
    fetchNextPage: fetchMoreFavs,
    refetch: refetchFavs,
  } = useInfiniteQuery({
    queryKey: queryKeys.favoritesInfinite(currentUser?.userId),
    queryFn: ({ pageParam }) => fetchFavorites(currentUser!.userId, pageParam, REMOTE_PAGE_SIZE),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length >= REMOTE_PAGE_SIZE ? allPages.length : undefined,
    enabled: Boolean(currentUser?.userId),
  });

  const myApps = useMemo(() => myAppsPages?.pages.flat() ?? [], [myAppsPages]);
  const favorites = useMemo(() => favPages?.pages.flat() ?? [], [favPages]);

  const favoriteByAppId = useMemo(() => {
    const map = new Map<string, FavoriteDTO>();
    for (const fav of favorites) {
      map.set(fav.appId, fav);
    }
    return map;
  }, [favorites]);

  const toggleFavoriteMutation = useMutation({
    mutationFn: async (appId: string) => {
      if (!currentUser?.userId) return;
      const existing = favoriteByAppId.get(appId);
      if (existing) {
        await removeFavorite(existing.id);
        return { added: false };
      }
      await addFavorite(currentUser.userId, appId);
      return { added: true };
    },
    onSuccess: (result) => {
      if (!result) return;
      message.success(result.added ? t('apps.favoriteAdded') : t('apps.favoriteRemoved'));
      void invalidateFavorites(queryClient, currentUser?.userId);
    },
    onError: (err: Error) => {
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  const displayedApps = useMemo(() => {
    let base: OpenAppDTO[];
    if (activeTab === 'mine') {
      base = myApps;
    } else if (activeTab === 'favorites') {
      const appMap = new Map<string, OpenAppDTO>();
      for (const a of allApps) appMap.set(a.appId, a);
      for (const a of myApps) appMap.set(a.appId, a);
      base = favorites.map((f) => appMap.get(f.appId)).filter((a): a is OpenAppDTO => Boolean(a));
    } else {
      base = allApps;
    }

    const q = searchText.trim().toLowerCase();
    const filtered = q
      ? base.filter(
          (app) =>
            app.appId.toLowerCase().includes(q) ||
            app.name.toLowerCase().includes(q) ||
            (app.orgName ?? '').toLowerCase().includes(q) ||
            (app.ownerName ?? '').toLowerCase().includes(q),
        )
      : base;

    // Preserve backend favorite position order on the Favorites tab
    if (activeTab === 'favorites') {
      return filtered;
    }

    return filtered.slice().sort((a, b) => {
      const aFav = favoriteByAppId.has(a.appId) ? 0 : 1;
      const bFav = favoriteByAppId.has(b.appId) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      return a.appId.localeCompare(b.appId);
    });
  }, [activeTab, allApps, myApps, favorites, searchText, favoriteByAppId]);

  const filteredPublicNamespaces = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = q
      ? publicNamespaces.filter(
          (ns) =>
            ns.name.toLowerCase().includes(q) ||
            ns.appId.toLowerCase().includes(q) ||
            (ns.format ?? '').toLowerCase().includes(q) ||
            (ns.comment ?? '').toLowerCase().includes(q) ||
            (ns.dataChangeCreatedBy ?? '').toLowerCase().includes(q),
        )
      : publicNamespaces;
    return list
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name) || a.appId.localeCompare(b.appId));
  }, [publicNamespaces, searchText]);

  const isLoading =
    (activeTab === 'all' && allLoading) ||
    (activeTab === 'mine' && mineLoading) ||
    (activeTab === 'favorites' && (favLoading || allLoading)) ||
    (activeTab === 'public-namespaces' && publicNsLoading);

  const handleRefresh = () => {
    void refetchAll();
    void refetchMine();
    void refetchFavs();
    void refetchPublicNs();
    void queryClient.invalidateQueries({ queryKey: queryKeys.favorites(currentUser?.userId) });
  };

  const publicNamespaceColumns: ColumnsType<OpenAppNamespaceDTO> = [
    {
      title: t('apps.publicNsName'),
      dataIndex: 'name',
      key: 'name',
      width: '28%',
      render: (name: string, ns) => {
        const href = `/apps/${encodeURIComponent(ns.appId)}?namespace=${encodeURIComponent(ns.name)}`;
        return (
          <Space size={6} wrap>
            <Link
              to={href}
              className="apollo-mono font-semibold text-xs hover:underline"
              data-testid={`public-ns-link-${ns.appId}-${ns.name}`}
            >
              {name}
            </Link>
            <Tag color="blue" className="m-0 text-[11px]">
              {t('workbench.publicBadge')}
            </Tag>
          </Space>
        );
      },
    },
    {
      title: t('apps.publicNsOwnerApp'),
      dataIndex: 'appId',
      key: 'appId',
      width: '22%',
      render: (ownerAppId: string) => (
        <Link
          to={`/apps/${encodeURIComponent(ownerAppId)}`}
          className="apollo-mono text-xs hover:underline"
        >
          {ownerAppId}
        </Link>
      ),
    },
    {
      title: t('apps.publicNsFormat'),
      dataIndex: 'format',
      key: 'format',
      width: 112,
      render: (fmt?: string) => (
        <Tag color={getFormatBadgeColor(fmt)} className="apollo-mono m-0 text-xs">
          {fmt || 'properties'}
        </Tag>
      ),
    },
    {
      title: t('apps.publicNsComment'),
      dataIndex: 'comment',
      key: 'comment',
      render: (comment?: string) => (
        <span className="text-xs opacity-75 break-words">{comment || '—'}</span>
      ),
    },
    {
      title: t('apps.publicNsCreatedBy'),
      dataIndex: 'dataChangeCreatedBy',
      key: 'createdBy',
      width: 128,
      render: (creator?: string) => (
        <span className="text-xs opacity-70 truncate">{creator || '—'}</span>
      ),
    },
    {
      title: t('common.actions'),
      key: 'actions',
      width: 104,
      render: (_, ns) => {
        const href = `/apps/${encodeURIComponent(ns.appId)}?namespace=${encodeURIComponent(ns.name)}`;
        return (
          <Button
            type="link"
            size="small"
            className="px-0 text-xs"
            icon={<ArrowRightOutlined />}
            onClick={() => navigate(href)}
            data-testid={`public-ns-open-${ns.appId}-${ns.name}`}
          >
            {t('apps.openNamespace')}
          </Button>
        );
      },
    },
  ];

  const emptyMessage =
    activeTab === 'mine'
      ? t('apps.emptyMine')
      : activeTab === 'favorites'
        ? t('apps.emptyFavorites')
        : t('apps.emptyAll');

  return (
    <div className="max-w-7xl mx-auto px-6 py-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2.5">
            <Typography.Title level={3} style={{ margin: 0 }}>
              {t('apps.title')}
            </Typography.Title>
            <Tag className="m-0 apollo-mono text-xs">
              {activeTab === 'public-namespaces'
                ? t('apps.totalPublicNamespaces', { count: filteredPublicNamespaces.length })
                : t('apps.totalApps', { count: displayedApps.length })}
            </Tag>
          </div>
          <Typography.Text type="secondary" className="text-sm block mt-1">
            {t('apps.subtitle')}
          </Typography.Text>
        </div>

        <div className="flex items-center gap-2">
          <Button icon={<ReloadOutlined />} onClick={handleRefresh}>
            {t('common.refresh')}
          </Button>
          <Tooltip title={!canCreateApp ? t('apps.noCreatePermission') : undefined}>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!canCreateApp}
              onClick={onOpenCreateApp}
              data-testid="create-app-btn"
            >
              {t('apps.createApp')}
            </Button>
          </Tooltip>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="apollo-surface rounded-xl p-3.5 mb-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={activeTab}
          onChange={(val) => {
            setActiveTab(val as AppTab);
            setVisibleCount(GRID_PAGE_SIZE);
          }}
          options={[
            {
              label: (
                <span data-testid="apps-tab-all">{`${t('apps.tabAll')} (${allApps.length})`}</span>
              ),
              value: 'all',
            },
            {
              label: (
                <span data-testid="apps-tab-mine">{`${t('apps.tabMine')} (${myApps.length})`}</span>
              ),
              value: 'mine',
            },
            {
              label: (
                <span data-testid="apps-tab-favorites">
                  {`${t('apps.tabFavorites')} (${favorites.length})`}
                </span>
              ),
              value: 'favorites',
            },
            {
              label: (
                <span
                  className="inline-flex items-center gap-1"
                  data-testid="apps-tab-public-namespaces"
                >
                  <GlobalOutlined />
                  {`${t('apps.tabPublicNamespaces')} (${publicNamespaces.length})`}
                </span>
              ),
              value: 'public-namespaces',
            },
          ]}
        />

        <Input
          allowClear
          prefix={<SearchOutlined className="opacity-50" />}
          placeholder={
            activeTab === 'public-namespaces'
              ? t('apps.searchPublicNsPlaceholder')
              : t('apps.searchPlaceholder')
          }
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setVisibleCount(GRID_PAGE_SIZE);
          }}
          style={{ width: 320, maxWidth: '100%' }}
          data-testid="apps-search-input"
        />
      </div>

      {/* Public Namespaces Table OR Apps Grid */}
      {activeTab === 'public-namespaces' && publicNsError && (
        <Alert
          type="error"
          showIcon
          className="mb-4"
          title={t('errors.loadDataFailed')}
          description={
            publicNsErrObj instanceof Error ? publicNsErrObj.message : t('errors.requestFailed')
          }
          action={
            <Button size="small" onClick={() => void refetchPublicNs()}>
              {t('errors.retryBtn')}
            </Button>
          }
          data-testid="apps-public-ns-error-alert"
        />
      )}

      {activeTab !== 'public-namespaces' &&
        ((activeTab === 'all' && allError) ||
          (activeTab === 'mine' && mineError) ||
          (activeTab === 'favorites' && (favError || allError))) && (
          <Alert
            type="error"
            showIcon
            className="mb-4"
            title={t('errors.loadAppsFailed')}
            description={
              (activeTab === 'mine'
                ? mineErrObj
                : activeTab === 'favorites'
                  ? (favErrObj ?? allErrObj)
                  : allErrObj) instanceof Error
                ? (
                    (activeTab === 'mine'
                      ? mineErrObj
                      : activeTab === 'favorites'
                        ? (favErrObj ?? allErrObj)
                        : allErrObj) as Error
                  ).message
                : t('errors.requestFailed')
            }
            action={
              <Button size="small" onClick={handleRefresh}>
                {t('errors.retryBtn')}
              </Button>
            }
            data-testid="apps-load-error-alert"
          />
        )}

      {activeTab === 'public-namespaces' ? (
        publicNsError && publicNamespaces.length === 0 ? null : (
          <div
            className="apollo-surface rounded-xl overflow-hidden"
            data-testid="public-namespaces-table"
          >
            <Table<OpenAppNamespaceDTO>
              className="apollo-config-table"
              tableLayout="fixed"
              rowKey={(ns) => `${ns.appId}::${ns.name}`}
              loading={publicNsLoading}
              columns={publicNamespaceColumns}
              dataSource={filteredPublicNamespaces}
              size="middle"
              pagination={{
                defaultPageSize: 30,
                showSizeChanger: true,
                hideOnSinglePage: filteredPublicNamespaces.length <= 30,
              }}
              locale={{
                emptyText: (
                  <div className="py-10">
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description={t('apps.emptyPublicNamespaces')}
                    />
                  </div>
                ),
              }}
            />
          </div>
        )
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div key={idx} className="apollo-surface rounded-xl p-4">
              <Skeleton active paragraph={{ rows: 2 }} />
            </div>
          ))}
        </div>
      ) : displayedApps.length === 0 &&
        ((activeTab === 'all' && allError) ||
          (activeTab === 'mine' && mineError) ||
          (activeTab === 'favorites' && (favError || allError))) ? null : displayedApps.length ===
        0 ? (
        <div className="apollo-surface rounded-xl py-16">
          <Empty description={emptyMessage}>
            {canCreateApp && (
              <Button type="primary" icon={<PlusOutlined />} onClick={onOpenCreateApp}>
                {t('apps.createApp')}
              </Button>
            )}
          </Empty>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {displayedApps.slice(0, visibleCount).map((app) => {
              const isFav = favoriteByAppId.has(app.appId);
              const appHref = `/apps/${encodeURIComponent(app.appId)}`;
              return (
                <article
                  key={app.appId}
                  data-testid={`app-card-${app.appId}`}
                  className="relative apollo-surface apollo-app-card rounded-xl p-4 cursor-pointer transition-all hover:-translate-y-0.5 group flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Tooltip title={app.appId} mouseEnterDelay={0.4}>
                          <Link
                            to={appHref}
                            className="apollo-mono apollo-app-card-id font-semibold text-[15px] truncate transition-colors block no-underline text-inherit after:absolute after:inset-0 after:content-['']"
                          >
                            {app.appId}
                          </Link>
                        </Tooltip>
                        <Tooltip title={app.name} mouseEnterDelay={0.4}>
                          <div className="text-xs opacity-70 truncate mt-0.5">{app.name}</div>
                        </Tooltip>
                      </div>

                      <Tooltip title={isFav ? t('apps.favoriteRemove') : t('apps.favoriteAdd')}>
                        <Button
                          type="text"
                          size="small"
                          className="relative z-10"
                          data-testid={`favorite-btn-${app.appId}`}
                          icon={
                            isFav ? (
                              <StarFilled style={{ color: '#f59e0b' }} />
                            ) : (
                              <StarOutlined style={{ opacity: 0.45 }} />
                            )
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavoriteMutation.mutate(app.appId);
                          }}
                        />
                      </Tooltip>
                    </div>
                  </div>

                  <div
                    className="pt-3 flex items-center justify-between gap-2 text-xs"
                    style={{ borderTop: '1px solid var(--apollo-border)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0 opacity-70">
                      {app.orgName && (
                        <span className="flex items-center gap-1 truncate">
                          <TeamOutlined />
                          <span className="truncate">{app.orgName}</span>
                        </span>
                      )}
                      <span className="flex items-center gap-1 truncate">
                        <UserOutlined />
                        <span className="truncate">{app.ownerDisplayName || app.ownerName}</span>
                      </span>
                    </div>

                    <span
                      className="font-medium flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100"
                      style={{ color: 'var(--apollo-primary)' }}
                    >
                      <ArrowRightOutlined />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>

          {(displayedApps.length > visibleCount ||
            (activeTab === 'mine' && hasMoreMyApps) ||
            (activeTab === 'favorites' && hasMoreFavs)) && (
            <div className="mt-6 flex flex-col items-center gap-2">
              <Typography.Text type="secondary" className="text-xs">
                {t('apps.showingCount', {
                  shown: Math.min(visibleCount, displayedApps.length),
                  total: displayedApps.length,
                })}
              </Typography.Text>
              <Button
                loading={fetchingMoreMyApps || fetchingMoreFavs}
                onClick={() => {
                  if (displayedApps.length > visibleCount) {
                    setVisibleCount((c) => c + GRID_PAGE_SIZE);
                  } else if (activeTab === 'mine' && hasMoreMyApps) {
                    void fetchMoreMyApps().then(() => setVisibleCount((c) => c + GRID_PAGE_SIZE));
                  } else if (activeTab === 'favorites' && hasMoreFavs) {
                    void fetchMoreFavs().then(() => setVisibleCount((c) => c + GRID_PAGE_SIZE));
                  }
                }}
                data-testid="apps-load-more-btn"
              >
                {t('apps.loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
