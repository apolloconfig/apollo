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
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_PRIMARY_COLOR, normalizeHexColor, type ThemePreset } from '@/theme/presets';

const THEME_STORAGE_KEY = 'apollo.portal.theme';
const PRIMARY_COLOR_STORAGE_KEY = 'apollo.portal.primaryColor';

function readInitialTheme(): ThemePreset {
  if (typeof window === 'undefined') return 'default';
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === 'default' || stored === 'dark' || stored === 'glass') {
    return stored;
  }
  return 'default';
}

function readInitialPrimaryColor(): string {
  if (typeof window === 'undefined') return DEFAULT_PRIMARY_COLOR;
  return normalizeHexColor(window.localStorage.getItem(PRIMARY_COLOR_STORAGE_KEY));
}

export function useThemeMode() {
  const [preset, setPreset] = useState<ThemePreset>(readInitialTheme);
  const [primaryColor, setPrimaryColorState] = useState<string>(readInitialPrimaryColor);

  const setPrimaryColor = useCallback((hex: string) => {
    setPrimaryColorState(normalizeHexColor(hex));
  }, []);

  const resetPrimaryColor = useCallback(() => {
    setPrimaryColorState(DEFAULT_PRIMARY_COLOR);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', preset);
    window.localStorage.setItem(THEME_STORAGE_KEY, preset);
  }, [preset]);

  useEffect(() => {
    const safe = normalizeHexColor(primaryColor);
    document.documentElement.style.setProperty('--apollo-primary', safe);
    window.localStorage.setItem(PRIMARY_COLOR_STORAGE_KEY, safe);
  }, [primaryColor]);

  return {
    preset,
    setPreset,
    primaryColor,
    setPrimaryColor,
    resetPrimaryColor,
  };
}
