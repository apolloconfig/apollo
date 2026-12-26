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
import type { ConfigFormat, OpenItemDTO, OpenNamespaceDTO } from '@/api/types';

export function formatToMonacoLanguage(format?: string): string {
  switch ((format ?? 'properties').toLowerCase()) {
    case 'yaml':
    case 'yml':
      return 'yaml';
    case 'json':
      return 'json';
    case 'xml':
      return 'xml';
    case 'properties':
      return 'ini';
    default:
      return 'plaintext';
  }
}

export function isPropertiesFormat(format?: string): boolean {
  return !format || format.toLowerCase() === 'properties';
}

export function normalizeFormat(format?: string): ConfigFormat {
  const f = (format ?? 'properties').toLowerCase();
  if (f === 'yaml' || f === 'yml' || f === 'json' || f === 'xml' || f === 'txt') {
    return f;
  }
  return 'properties';
}

export function getFormatBadgeColor(format?: string): string {
  switch ((format ?? 'properties').toLowerCase()) {
    case 'yaml':
    case 'yml':
      return 'geekblue';
    case 'json':
      return 'cyan';
    case 'xml':
      return 'orange';
    case 'txt':
      return 'default';
    default:
      return 'blue';
  }
}

/**
 * Matches Apollo Portal's PropertyResolver / namespace-panel-directive serialization
 * for properties text mode, preserving comments and blank lines.
 */
export function extractNamespaceSourceText(namespace: OpenNamespaceDTO | undefined): string {
  if (!namespace) return '';
  const items = namespace.items ?? [];
  if (!isPropertiesFormat(namespace.format)) {
    const contentItem = items.find((i) => i.key === 'content' && !i.extendInfo?.isDeleted);
    if (contentItem) return contentItem.value ?? '';
    const firstActive = items.find((i) => !i.extendInfo?.isDeleted);
    return firstActive?.value ?? '';
  }

  return items
    .filter((item) => !item.extendInfo?.isDeleted)
    .map((item) => {
      if (item.key) {
        const escapedVal = (item.value ?? '').replace(/\n/g, '\\n');
        return `${item.key} = ${escapedVal}`;
      }
      return item.comment ?? '';
    })
    .join('\n');
}

/**
 * Extracts only the PUBLISHED source text of a namespace (excluding unpublished additions
 * and reverting unpublished edits/deletions back to `extendInfo.oldValue`), matching
 * Apollo's linked public namespace inheritance semantics.
 */
export function extractPublishedNamespaceSourceText(
  namespace: OpenNamespaceDTO | undefined,
): string {
  if (!namespace) return '';
  const items = namespace.items ?? [];
  if (!isPropertiesFormat(namespace.format)) {
    const contentItem = items.find((i) => i.key === 'content') ?? items[0];
    if (!contentItem) return '';
    const ext = contentItem.extendInfo;
    if (ext?.isNewlyAdded) return '';
    return ext?.isModified || ext?.isDeleted ? (ext.oldValue ?? '') : (contentItem.value ?? '');
  }

  const lines: string[] = [];
  for (const item of items) {
    const ext = item.extendInfo;
    if (item.key) {
      if (ext?.isNewlyAdded) continue;
      const publishedVal =
        ext?.isModified || ext?.isDeleted ? (ext.oldValue ?? '') : (item.value ?? '');
      lines.push(`${item.key} = ${publishedVal.replace(/\n/g, '\\n')}`);
    } else if (!ext?.isDeleted && !ext?.isNewlyAdded) {
      lines.push(item.comment ?? '');
    }
  }
  return lines.join('\n');
}

export function getVisibleTableItems(items: OpenItemDTO[] | undefined): OpenItemDTO[] {
  if (!items) return [];
  return items.filter((item) => item.key !== '');
}

/**
 * Escapes backslashes before newlines/carriage returns/tabs so literal `\n`
 * stays visually distinct from actual newline characters in diff views.
 */
export function escapePropertiesDiffValue(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

export function buildPrePublishDiffTexts(namespace: OpenNamespaceDTO | undefined): {
  original: string;
  modified: string;
  added: number;
  modifiedCount: number;
  deleted: number;
} {
  if (!namespace) {
    return { original: '', modified: '', added: 0, modifiedCount: 0, deleted: 0 };
  }

  const items = namespace.items ?? [];
  if (!isPropertiesFormat(namespace.format)) {
    const contentItem = items.find((i) => i.key === 'content') ?? items[0];
    if (!contentItem) {
      return { original: '', modified: '', added: 0, modifiedCount: 0, deleted: 0 };
    }
    const ext = contentItem.extendInfo;
    const original = ext?.isNewlyAdded
      ? ''
      : ext?.isModified || ext?.isDeleted
        ? (ext.oldValue ?? '')
        : (contentItem.value ?? '');
    const modified = ext?.isDeleted ? '' : (contentItem.value ?? '');
    const added = ext?.isNewlyAdded ? 1 : 0;
    const deleted = ext?.isDeleted ? 1 : 0;
    const modifiedCount = !added && !deleted && ext?.isModified ? 1 : 0;
    return { original, modified, added, modifiedCount, deleted };
  }

  const kvItems = items
    .filter((i) => i.key !== '')
    .slice()
    .sort((a, b) => a.key.localeCompare(b.key));

  const originalLines: string[] = [];
  const modifiedLines: string[] = [];
  let added = 0;
  let modifiedCount = 0;
  let deleted = 0;

  for (const item of kvItems) {
    const ext = item.extendInfo;
    if (ext?.isNewlyAdded) {
      added += 1;
    } else if (ext?.isDeleted) {
      deleted += 1;
    } else if (ext?.isModified) {
      modifiedCount += 1;
    }

    if (!ext?.isNewlyAdded) {
      const oldVal = ext?.isModified || ext?.isDeleted ? (ext.oldValue ?? '') : (item.value ?? '');
      originalLines.push(`${item.key} = ${escapePropertiesDiffValue(oldVal)}`);
    }
    if (!ext?.isDeleted) {
      modifiedLines.push(`${item.key} = ${escapePropertiesDiffValue(item.value ?? '')}`);
    }
  }

  return {
    original: originalLines.join('\n'),
    modified: modifiedLines.join('\n'),
    added,
    modifiedCount,
    deleted,
  };
}

export function serializeConfigurationsToText(
  configurations: Record<string, string> | undefined,
  format?: string,
): string {
  if (!configurations) return '';
  if (!isPropertiesFormat(format)) {
    return configurations.content ?? '';
  }
  return Object.keys(configurations)
    .sort((a, b) => a.localeCompare(b))
    .map((key) => `${key} = ${escapePropertiesDiffValue(configurations[key] ?? '')}`)
    .join('\n');
}

export function releaseHistoryConfigToRecord(
  pairs: Array<{ firstEntity: string; secondEntity: string }> | undefined,
): Record<string, string> {
  const record: Record<string, string> = {};
  if (!pairs) return record;
  for (const pair of pairs) {
    record[pair.firstEntity] = pair.secondEntity;
  }
  return record;
}

export const APOLLO_ID_REGEX = /^[0-9a-zA-Z_-][0-9a-zA-Z_.-]*$/;
export const FORBIDDEN_NAMESPACE_SUFFIXES = ['.json', '.yml', '.yaml', '.xml', '.properties'];

export function validateNamespaceNameLength(params: {
  name: string;
  format: ConfigFormat;
  isPublic: boolean;
  appendNamespacePrefix: boolean;
  orgId?: string;
}): { valid: boolean; totalLen: number; prefixLen: number; suffixLen: number } {
  const prefixLen =
    params.isPublic && params.appendNamespacePrefix && params.orgId ? params.orgId.length + 1 : 0;
  const suffixLen = params.format === 'properties' ? 0 : params.format.length + 1;
  const totalLen = prefixLen + params.name.length + suffixLen;
  return {
    valid: totalLen <= 32,
    totalLen,
    prefixLen,
    suffixLen,
  };
}
