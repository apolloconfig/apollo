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
import { type ThemeConfig, theme } from 'antd';

export type ThemePreset = 'default' | 'dark' | 'glass';

export interface ColorPreset {
  key: 'blue' | 'cyan' | 'green' | 'geekblue' | 'orange' | 'red';
  hex: string;
}

export const DEFAULT_PRIMARY_COLOR = '#1677ff';
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Official Ant Design 6 Design Color System presets (neutral, timeless — zero purple/AI gradients).
 */
export const COLOR_PRESETS: readonly ColorPreset[] = [
  { key: 'blue', hex: '#1677ff' },
  { key: 'cyan', hex: '#13c2c2' },
  { key: 'green', hex: '#52c41a' },
  { key: 'geekblue', hex: '#2f54eb' },
  { key: 'orange', hex: '#fa8c16' },
  { key: 'red', hex: '#f5222d' },
] as const;

export function normalizeHexColor(value: string | null | undefined): string {
  if (!value) return DEFAULT_PRIMARY_COLOR;
  const trimmed = value.trim().toLowerCase();
  return HEX_COLOR_REGEX.test(trimmed) ? trimmed : DEFAULT_PRIMARY_COLOR;
}

export function getAntdThemeConfig(
  preset: ThemePreset,
  primaryColor: string = DEFAULT_PRIMARY_COLOR,
): ThemeConfig {
  const safePrimary = normalizeHexColor(primaryColor);
  const baseToken: ThemeConfig['token'] = {
    colorPrimary: safePrimary,
    borderRadius: 8,
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", sans-serif',
    fontFamilyCode:
      '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, monospace',
  };

  if (preset === 'dark') {
    return {
      cssVar: { key: 'apollo-dark' },
      algorithm: theme.darkAlgorithm,
      token: {
        ...baseToken,
      },
      components: {
        Layout: {
          siderBg: '#141414',
          headerBg: '#141414',
          bodyBg: '#0a0a0a',
        },
      },
    };
  }

  if (preset === 'glass') {
    return {
      cssVar: { key: 'apollo-glass' },
      algorithm: theme.defaultAlgorithm,
      token: {
        ...baseToken,
        colorBgContainer: 'rgba(255, 255, 255, 0.72)',
        colorBgElevated: 'rgba(255, 255, 255, 0.90)',
        colorBgLayout: 'transparent',
      },
      components: {
        Layout: {
          siderBg: 'rgba(255, 255, 255, 0.66)',
          headerBg: 'rgba(255, 255, 255, 0.72)',
          bodyBg: 'transparent',
        },
      },
    };
  }

  return {
    cssVar: { key: 'apollo-default' },
    algorithm: theme.defaultAlgorithm,
    token: {
      ...baseToken,
    },
    components: {
      Layout: {
        siderBg: '#ffffff',
        headerBg: '#ffffff',
        bodyBg: '#f5f5f5',
      },
    },
  };
}
