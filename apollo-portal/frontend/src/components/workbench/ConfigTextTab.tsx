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
import { CheckCircleOutlined, LinkOutlined, SaveOutlined, UndoOutlined } from '@ant-design/icons';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  App as AntdApp,
  Button,
  Collapse,
  Empty,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { saveNamespaceText, validateNamespaceSyntax } from '@/api/config';
import { fetchAssociatedPublicNamespace } from '@/api/phase2';
import type { OpenNamespaceDTO } from '@/api/types';
import { MonacoCodeEditor } from '@/components/MonacoConfigEditor';
import type { ThemePreset } from '@/theme/presets';
import {
  extractNamespaceSourceText,
  extractPublishedNamespaceSourceText,
  formatToMonacoLanguage,
  isPropertiesFormat,
  normalizeFormat,
} from '@/utils/format';

interface ConfigTextTabProps {
  env: string;
  appId: string;
  clusterName: string;
  namespace: OpenNamespaceDTO;
  /** Optional initial text fallback (e.g. seeding a newly created non-properties grayscale branch from master). */
  fallbackInitialText?: string;
  themePreset: ThemePreset;
  canModify?: boolean;
  lockedByOther: boolean;
  onSaved: () => void;
}

export function ConfigTextTab({
  env,
  appId,
  clusterName,
  namespace,
  fallbackInitialText,
  themePreset,
  canModify = true,
  lockedByOther,
  onSaved,
}: ConfigTextTabProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const isReadOnly = lockedByOther || !canModify;

  const rawServerText = useMemo(() => extractNamespaceSourceText(namespace), [namespace]);
  const serverText =
    rawServerText === '' && fallbackInitialText !== undefined ? fallbackInitialText : rawServerText;
  const [draftText, setDraftText] = useState(serverText);
  const [syntaxFeedback, setSyntaxFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const draftRevisionRef = useRef(0);

  const parentAppId = namespace.extendInfo?.parentAppId;
  const isLinkedNamespace = Boolean(namespace.isPublic && parentAppId && parentAppId !== appId);

  const { data: parentNamespace } = useQuery({
    queryKey: ['associated-public-ns', env, appId, clusterName, namespace.namespaceName],
    queryFn: () =>
      fetchAssociatedPublicNamespace({
        env,
        appId,
        clusterName,
        namespaceName: namespace.namespaceName,
      }),
    enabled: isLinkedNamespace,
  });

  const parentPublishedText = useMemo(
    () => extractPublishedNamespaceSourceText(parentNamespace ?? undefined),
    [parentNamespace],
  );

  useEffect(() => {
    draftRevisionRef.current += 1;
    setDraftText(serverText);
    setSyntaxFeedback(null);
  }, [serverText]);

  const isDirty = draftText !== serverText;
  const lineCount = draftText ? draftText.split('\n').length : 0;
  const normalizedFormat = normalizeFormat(namespace.format);

  const validateMutation = useMutation({
    mutationFn: async (revision: number) => {
      await validateNamespaceSyntax({
        env,
        appId,
        clusterName,
        namespaceName: namespace.namespaceName,
        configText: draftText,
        format: normalizedFormat,
      });
      return revision;
    },
    onSuccess: (revision) => {
      if (revision !== draftRevisionRef.current) return;
      setSyntaxFeedback({ type: 'success', text: t('configText.syntaxValid') });
      message.success(t('configText.syntaxValid'));
    },
    onError: (err: Error, revision) => {
      if (revision !== draftRevisionRef.current) return;
      setSyntaxFeedback({
        type: 'error',
        text: err.message || t('configText.syntaxInvalid'),
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      saveNamespaceText({
        env,
        appId,
        clusterName,
        namespaceName: namespace.namespaceName,
        configText: draftText,
        format: normalizedFormat,
      }),
    onSuccess: () => {
      setSyntaxFeedback(null);
      message.success(t('configText.saveSuccess'));
      onSaved();
    },
    onError: (err: Error) => {
      setSyntaxFeedback({
        type: 'error',
        text: err.message || t('errors.requestFailed'),
      });
      message.error(err.message || t('errors.requestFailed'));
    },
  });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Space size={8} wrap>
          <Tag className="m-0 apollo-mono text-xs">
            {t('configText.formatLabel')}: {normalizedFormat}
          </Tag>
          <Typography.Text type="secondary" className="text-xs apollo-mono">
            {t('configText.lineCount', { count: lineCount })}
          </Typography.Text>
          {isDirty && (
            <Tag color="processing" className="m-0 text-xs">
              {t('configText.unsavedIndicator')}
            </Tag>
          )}
        </Space>

        <Space size={8}>
          {isDirty && (
            <Button
              size="middle"
              icon={<UndoOutlined />}
              onClick={() => {
                draftRevisionRef.current += 1;
                setDraftText(serverText);
                setSyntaxFeedback(null);
              }}
            >
              {t('configText.resetChanges')}
            </Button>
          )}

          <Button
            icon={<CheckCircleOutlined />}
            loading={validateMutation.isPending}
            onClick={() => validateMutation.mutate(draftRevisionRef.current)}
            data-testid="syntax-check-btn"
          >
            {t('configText.syntaxCheck')}
          </Button>

          <Tooltip title={!canModify ? t('workbench.noModifyPermission') : undefined}>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              disabled={isReadOnly || !isDirty}
              loading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              data-testid="save-text-btn"
            >
              {t('configText.saveChanges')}
            </Button>
          </Tooltip>
        </Space>
      </div>

      {syntaxFeedback && (
        <Alert
          type={syntaxFeedback.type}
          showIcon
          closable
          onClose={() => setSyntaxFeedback(null)}
          title={syntaxFeedback.text}
        />
      )}

      <div
        className="rounded-lg overflow-hidden"
        style={{ border: '1px solid var(--apollo-border)' }}
        data-testid="monaco-source-editor"
      >
        <MonacoCodeEditor
          value={draftText}
          onChange={(val) => {
            draftRevisionRef.current += 1;
            setDraftText(val);
            if (syntaxFeedback) setSyntaxFeedback(null);
          }}
          language={formatToMonacoLanguage(normalizedFormat)}
          themePreset={themePreset}
          height="520px"
          readOnly={isReadOnly}
        />
      </div>

      {isLinkedNamespace && parentAppId && (
        <Collapse
          size="small"
          defaultActiveKey={isPropertiesFormat(namespace.format) ? [] : ['parent-public-text']}
          data-testid="linked-parent-text-panel"
          items={[
            {
              key: 'parent-public-text',
              label: (
                <Space size={8} wrap>
                  <LinkOutlined />
                  <Typography.Text strong className="text-xs">
                    {t('configText.parentPublicContentTitle')}
                  </Typography.Text>
                  <Link
                    to={`/apps/${encodeURIComponent(parentAppId)}?env=${encodeURIComponent(env)}&namespace=${encodeURIComponent(namespace.namespaceName)}`}
                    className="apollo-mono text-xs font-semibold hover:underline"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {parentAppId}
                  </Link>
                </Space>
              ),
              children: parentPublishedText ? (
                <div
                  className="rounded-lg overflow-hidden"
                  style={{ border: '1px solid var(--apollo-border)' }}
                >
                  <MonacoCodeEditor
                    value={parentPublishedText}
                    language={formatToMonacoLanguage(normalizedFormat)}
                    themePreset={themePreset}
                    height="280px"
                    readOnly
                  />
                </div>
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={t('configText.parentPublicContentEmpty')}
                />
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
