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
import { apiRequest } from '@/api/client';
import type {
  FavoriteDTO,
  OpenAppDTO,
  OpenCreateAppDTO,
  OrganizationDTO,
  PageDTO,
} from '@/api/types';

export function fetchOrganizations(): Promise<OrganizationDTO[]> {
  return apiRequest<OrganizationDTO[]>('/openapi/v1/organizations');
}

export function fetchAllApps(): Promise<OpenAppDTO[]> {
  return apiRequest<OpenAppDTO[]>('/openapi/v1/apps');
}

export function fetchMyApps(page = 0, size = 100): Promise<OpenAppDTO[]> {
  return apiRequest<OpenAppDTO[]>('/openapi/v1/apps/by-self', {
    query: { page, size },
  });
}

export function fetchAppDetail(appId: string): Promise<OpenAppDTO> {
  return apiRequest<OpenAppDTO>(`/openapi/v1/apps/${encodeURIComponent(appId)}`);
}

export function createApp(payload: OpenCreateAppDTO): Promise<void> {
  return apiRequest<void>('/openapi/v1/apps', {
    method: 'POST',
    body: payload,
  });
}

export function searchApps(query: string, page = 0, size = 30): Promise<PageDTO<OpenAppDTO>> {
  return apiRequest<PageDTO<OpenAppDTO>>('/openapi/v1/apps/search/by-appid-or-name', {
    query: { query, page, size },
  });
}

export function fetchFavorites(userId: string, page = 0, size = 100): Promise<FavoriteDTO[]> {
  return apiRequest<FavoriteDTO[]>('/openapi/v1/favorites', {
    query: { userId, page, size },
  });
}

export function addFavorite(userId: string, appId: string): Promise<FavoriteDTO> {
  return apiRequest<FavoriteDTO>('/openapi/v1/favorites', {
    method: 'POST',
    body: { userId, appId },
  });
}

export function removeFavorite(favoriteId: number): Promise<void> {
  return apiRequest<void>(`/openapi/v1/favorites/${favoriteId}`, {
    method: 'DELETE',
  });
}
