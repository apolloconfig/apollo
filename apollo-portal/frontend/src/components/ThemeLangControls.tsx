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
import { CheckOutlined, GlobalOutlined, MoonOutlined, SunOutlined } from '@ant-design/icons';
import { Button, ColorPicker, Dropdown, type MenuProps, Popover, Tooltip, theme } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { setPortalLanguage } from '@/i18n';
import { COLOR_PRESETS, DEFAULT_PRIMARY_COLOR, type ThemePreset } from '@/theme/presets';

export function GlassPrismIcon() {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{ display: 'inline-block', verticalAlign: '-0.125em' }}
    >
      <path
        d="M8 1.5L13.5 5.2L8 14.5L2.5 5.2L8 1.5Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path
        d="M2.5 5.2H13.5M8 1.5V14.5"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeOpacity="0.6"
      />
    </svg>
  );
}

const COLOR_LABEL_KEYS: Record<(typeof COLOR_PRESETS)[number]['key'], string> = {
  blue: 'common.colorBlue',
  cyan: 'common.colorCyan',
  green: 'common.colorGreen',
  geekblue: 'common.colorGeekblue',
  orange: 'common.colorOrange',
  red: 'common.colorRed',
};

interface ThemeLangControlsProps {
  themePreset: ThemePreset;
  onThemeChange: (preset: ThemePreset) => void;
  primaryColor: string;
  onPrimaryColorChange: (hex: string) => void;
  onResetPrimaryColor: () => void;
}

export function ThemeLangControls({
  themePreset,
  onThemeChange,
  primaryColor,
  onPrimaryColorChange,
  onResetPrimaryColor,
}: ThemeLangControlsProps) {
  const { t, i18n } = useTranslation();
  const { token } = theme.useToken();

  const appearanceOptions: Array<{
    key: ThemePreset;
    label: string;
    icon: ReactNode;
  }> = [
    { key: 'default', label: t('common.themeDefault'), icon: <SunOutlined /> },
    { key: 'dark', label: t('common.themeDark'), icon: <MoonOutlined /> },
    { key: 'glass', label: t('common.themeGlass'), icon: <GlassPrismIcon /> },
  ];

  const isDefaultColor = primaryColor.toLowerCase() === DEFAULT_PRIMARY_COLOR;

  const themePopoverContent = (
    <div className="w-60 flex flex-col gap-3.5 py-0.5">
      {/* Surface Mode */}
      <div>
        <div
          className="text-[11px] font-semibold uppercase tracking-wider mb-2"
          style={{ color: token.colorTextTertiary }}
        >
          {t('common.themeAppearance')}
        </div>
        <div className="flex flex-col gap-1">
          {appearanceOptions.map((opt) => {
            const active = themePreset === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                data-testid={`theme-option-${opt.key}`}
                onClick={() => onThemeChange(opt.key)}
                className="apollo-sidebar-item w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border cursor-pointer text-xs font-medium transition-colors"
                style={{
                  background: active ? token.colorPrimaryBg : 'transparent',
                  borderColor: active ? token.colorPrimaryBorder : 'transparent',
                  color: active ? token.colorPrimary : token.colorText,
                }}
              >
                <span className="flex items-center gap-2">
                  {opt.icon}
                  <span>{opt.label}</span>
                </span>
                {active && <CheckOutlined className="text-[11px]" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* AntD 6 Official Color Theme Presets + Custom Picker */}
      <div className="pt-3" style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}>
        <div className="flex items-center justify-between mb-2">
          <span
            className="text-[11px] font-semibold uppercase tracking-wider"
            style={{ color: token.colorTextTertiary }}
          >
            {t('common.themeAccentColor')}
          </span>
          {!isDefaultColor && (
            <button
              type="button"
              data-testid="reset-color-btn"
              onClick={onResetPrimaryColor}
              className="bg-transparent border-0 p-0 text-[11px] cursor-pointer hover:underline"
              style={{ color: token.colorPrimary }}
            >
              {t('common.themeResetColor')}
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 mb-3">
          {COLOR_PRESETS.map((preset) => {
            const active = primaryColor.toLowerCase() === preset.hex.toLowerCase();
            return (
              <Tooltip key={preset.key} title={t(COLOR_LABEL_KEYS[preset.key])}>
                <button
                  type="button"
                  data-testid={`color-preset-${preset.key}`}
                  aria-label={t(COLOR_LABEL_KEYS[preset.key])}
                  aria-pressed={active}
                  onClick={() => onPrimaryColorChange(preset.hex)}
                  className="w-7 h-7 rounded-full border-0 cursor-pointer flex items-center justify-center transition-transform hover:scale-110"
                  style={{
                    backgroundColor: preset.hex,
                    boxShadow: active
                      ? `0 0 0 2px ${token.colorBgElevated}, 0 0 0 4px ${preset.hex}`
                      : 'inset 0 0 0 1px rgba(0, 0, 0, 0.12)',
                  }}
                >
                  {active && <CheckOutlined style={{ color: '#ffffff', fontSize: 12 }} />}
                </button>
              </Tooltip>
            );
          })}
        </div>

        <div
          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg"
          style={{
            background: token.colorFillQuaternary,
            border: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <span className="text-xs" style={{ color: token.colorTextSecondary }}>
            {t('common.themeCustomColor')}
          </span>
          <div data-testid="custom-color-picker">
            <ColorPicker
              size="small"
              value={primaryColor}
              format="hex"
              disabledAlpha
              showText={(color) => (
                <span className="apollo-mono text-xs">{color.toHexString()}</span>
              )}
              onChangeComplete={(color) => onPrimaryColorChange(color.toHexString())}
            />
          </div>
        </div>
      </div>
    </div>
  );

  const langMenu: MenuProps = {
    selectedKeys: [i18n.language],
    items: [
      {
        key: 'en',
        label: (
          <div
            className="flex items-center justify-between gap-4 min-w-[88px]"
            data-testid="lang-option-en"
          >
            <span>English</span>
            {i18n.language !== 'zh-CN' && (
              <CheckOutlined className="text-xs" style={{ color: token.colorPrimary }} />
            )}
          </div>
        ),
        onClick: () => setPortalLanguage('en'),
      },
      {
        key: 'zh-CN',
        label: (
          <div
            className="flex items-center justify-between gap-4 min-w-[88px]"
            data-testid="lang-option-zh-CN"
          >
            <span>简体中文</span>
            {i18n.language === 'zh-CN' && (
              <CheckOutlined className="text-xs" style={{ color: token.colorPrimary }} />
            )}
          </div>
        ),
        onClick: () => setPortalLanguage('zh-CN'),
      },
    ],
  };

  const themeIcon =
    themePreset === 'dark' ? (
      <MoonOutlined />
    ) : themePreset === 'glass' ? (
      <GlassPrismIcon />
    ) : (
      <SunOutlined />
    );

  return (
    <div className="flex items-center gap-1.5">
      <Popover content={themePopoverContent} trigger="click" placement="bottomRight" arrow={false}>
        <Button
          type="text"
          size="small"
          icon={themeIcon}
          data-testid="theme-switcher"
          aria-label={t('common.themeAppearance')}
        >
          <span
            className="w-2 h-2 rounded-full inline-block"
            style={{ backgroundColor: primaryColor }}
          />
        </Button>
      </Popover>

      <Dropdown menu={langMenu} trigger={['click']}>
        <Button type="text" size="small" icon={<GlobalOutlined />} data-testid="lang-switcher">
          <span className="text-xs">{i18n.language === 'zh-CN' ? '中文' : 'EN'}</span>
        </Button>
      </Dropdown>
    </div>
  );
}
