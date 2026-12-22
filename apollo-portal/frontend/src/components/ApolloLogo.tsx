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
import { theme } from 'antd';
import type { CSSProperties } from 'react';

export interface ApolloLogoProps {
  /** Height/width of the triangular Apollo icon mark in pixels (default: 28). */
  size?: number;
  /** Render the crisp "Apollo" wordmark beside the icon mark. */
  showWordmark?: boolean;
  /** Primary neutral link & wordmark color; defaults to AntD 6 `token.colorText` (follows Light/Dark/Glass). */
  color?: string;
  /** Secondary neutral link color; defaults to AntD 6 `token.colorTextSecondary`. */
  secondaryColor?: string;
  /** Signature top-left accent ring color; defaults to AntD 6 `token.colorPrimary`. */
  accentColor?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * Exact traced single closed path for one interlocking "C-ring + arm + inner dot" unit
 * from official Apollo `logo-simple.png` (measured ratios: R_out=23.4, R_in=14.04, w=9.36,
 * r_dot=9.36, S=49.25, butt cap at -104.5deg, 90deg inner corner at x=R_in).
 * Merged into a single non-overlapping path so semi-transparent AntD `rgba()` tokens
 * (`token.colorText`, `token.colorTextSecondary`) render with zero double-blend seams.
 */
const APOLLO_UNIT_PATH =
  'M 14.04 0 L 14.04 -4.68 L 41.144 -4.68 A 9.36 9.36 0 1 1 41.144 4.68 L 22.927 4.68 A 23.4 23.4 0 1 1 -5.859 -22.655 L -3.515 -13.593 A 14.04 14.04 0 1 0 14.04 0 Z';

export function ApolloLogo({
  size = 28,
  showWordmark = false,
  color,
  secondaryColor,
  accentColor,
  className,
  style,
}: ApolloLogoProps) {
  const { token } = theme.useToken();
  const primaryNeutral = color ?? token.colorText;
  const secondaryNeutral = secondaryColor ?? token.colorTextSecondary;
  const specialAccent = accentColor ?? token.colorPrimary;

  return (
    <span
      data-testid="apollo-logo"
      className={`inline-flex items-center select-none shrink-0 ${className ?? ''}`}
      style={{
        color: primaryNeutral,
        gap: showWordmark ? Math.max(8, Math.round(size * 0.34)) : 0,
        lineHeight: 1,
        ...style,
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="block shrink-0"
      >
        {/* Top C-ring -> down-left bar -> Bottom-Left dot (signature distinct accent unit) */}
        <g transform="rotate(120 50 57.11)" data-apollo-ring="accent" fill={specialAccent}>
          <path d={APOLLO_UNIT_PATH} transform="translate(25.375 71.325)" />
        </g>

        {/* Bottom-Right C-ring -> up-left bar -> Top dot (secondary neutral unit) */}
        <g transform="rotate(-120 50 57.11)" data-apollo-ring="secondary" fill={secondaryNeutral}>
          <path d={APOLLO_UNIT_PATH} transform="translate(25.375 71.325)" />
        </g>

        {/* Bottom-Left C-ring -> horizontal bar -> Bottom-Right dot (primary neutral unit) */}
        <g data-apollo-ring="primary" fill="currentColor">
          <path d={APOLLO_UNIT_PATH} transform="translate(25.375 71.325)" />
        </g>
      </svg>

      {showWordmark && (
        <span
          style={{
            fontSize: Math.round(size * 0.72),
            fontWeight: 600,
            letterSpacing: '-0.025em',
            color: 'currentColor',
          }}
        >
          Apollo
        </span>
      )}
    </span>
  );
}
