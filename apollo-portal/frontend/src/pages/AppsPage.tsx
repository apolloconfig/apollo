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
  App as AntdApp,
  Button,
  Empty,
  Input,
  Segmented,
  Skeleton,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { addFavorite, fetchAllApps, fetchFavorites, fetchMyApps, removeFavorite } from '@/api/apps';
import type { FavoriteDTO, OpenAppDTO, OpenUserInfoDTO } from '@/api/types';

type AppTab = 'all' | 'mine' | 'favorites';

interface AppsPageProps {
  currentUser?: OpenUserInfoDTO;
  onOpenCreateApp: () => void;
}

const REMOTE_PAGE_SIZE = 200;
const GRID_PAGE_SIZE = 60;

export function AppsPage({ currentUser, onOpenCreateApp }: AppsPageProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<AppTab>('all');
  const [searchText, setSearchText] = useState('');
  const [visibleCount, setVisibleCount] = useState(GRID_PAGE_SIZE);

  const {
    data: allApps = [],
    isLoading: allLoading,
    refetch: refetchAll,
  } = useQuery({
    queryKey: ['apps', 'all'],
    queryFn: fetchAllApps,
  });

  const {
    data: myAppsPages,
    isLoading: mineLoading,
    hasNextPage: hasMoreMyApps,
    isFetchingNextPage: fetchingMoreMyApps,
    fetchNextPage: fetchMoreMyApps,
    refetch: refetchMine,
  } = useInfiniteQuery({
    queryKey: ['apps', 'mine'],
    queryFn: ({ pageParam }) => fetchMyApps(pageParam, REMOTE_PAGE_SIZE),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) =>
      lastPage.length >= REMOTE_PAGE_SIZE ? allPages.length : undefined,
  });

  const {
    data: favPages,
    isLoading: favLoading,
    hasNextPage: hasMoreFavs,
    isFetchingNextPage: fetchingMoreFavs,
    fetchNextPage: fetchMoreFavs,
    refetch: refetchFavs,
  } = useInfiniteQuery({
    queryKey: ['favorites-infinite', currentUser?.userId],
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
      void queryClient.invalidateQueries({ queryKey: ['favorites'] });
      void queryClient.invalidateQueries({ queryKey: ['favorites-infinite'] });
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

    return filtered.slice().sort((a, b) => {
      const aFav = favoriteByAppId.has(a.appId) ? 0 : 1;
      const bFav = favoriteByAppId.has(b.appId) ? 0 : 1;
      if (aFav !== bFav) return aFav - bFav;
      return a.appId.localeCompare(b.appId);
    });
  }, [activeTab, allApps, myApps, favorites, searchText, favoriteByAppId]);

  const isLoading =
    (activeTab === 'all' && allLoading) ||
    (activeTab === 'mine' && mineLoading) ||
    (activeTab === 'favorites' && (favLoading || allLoading));

  const handleRefresh = () => {
    void refetchAll();
    void refetchMine();
    void refetchFavs();
    void queryClient.invalidateQueries({ queryKey: ['favorites', currentUser?.userId] });
  };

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
              {t('apps.totalApps', { count: displayedApps.length })}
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
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={onOpenCreateApp}
            data-testid="create-app-btn"
          >
            {t('apps.createApp')}
          </Button>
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
            { label: `${t('apps.tabAll')} (${allApps.length})`, value: 'all' },
            { label: `${t('apps.tabMine')} (${myApps.length})`, value: 'mine' },
            { label: `${t('apps.tabFavorites')} (${favorites.length})`, value: 'favorites' },
          ]}
        />

        <Input
          allowClear
          prefix={<SearchOutlined className="opacity-50" />}
          placeholder={t('apps.searchPlaceholder')}
          value={searchText}
          onChange={(e) => {
            setSearchText(e.target.value);
            setVisibleCount(GRID_PAGE_SIZE);
          }}
          style={{ width: 320, maxWidth: '100%' }}
          data-testid="apps-search-input"
        />
      </div>

      {/* Apps Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div key={idx} className="apollo-surface rounded-xl p-4">
              <Skeleton active paragraph={{ rows: 2 }} />
            </div>
          ))}
        </div>
      ) : displayedApps.length === 0 ? (
        <div className="apollo-surface rounded-xl py-16">
          <Empty description={emptyMessage}>
            <Button type="primary" icon={<PlusOutlined />} onClick={onOpenCreateApp}>
              {t('apps.createApp')}
            </Button>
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
