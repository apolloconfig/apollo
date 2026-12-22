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
import { CheckCircleOutlined, SaveOutlined, UndoOutlined } from '@ant-design/icons';
import { useMutation } from '@tanstack/react-query';
import { Alert, App as AntdApp, Button, Space, Tag, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveNamespaceText, validateNamespaceSyntax } from '@/api/config';
import type { OpenNamespaceDTO } from '@/api/types';
import { MonacoCodeEditor } from '@/components/MonacoConfigEditor';
import type { ThemePreset } from '@/theme/presets';
import {
  extractNamespaceSourceText,
  formatToMonacoLanguage,
  normalizeFormat,
} from '@/utils/format';

interface ConfigTextTabProps {
  env: string;
  appId: string;
  clusterName: string;
  namespace: OpenNamespaceDTO;
  themePreset: ThemePreset;
  lockedByOther: boolean;
  onSaved: () => void;
}

export function ConfigTextTab({
  env,
  appId,
  clusterName,
  namespace,
  themePreset,
  lockedByOther,
  onSaved,
}: ConfigTextTabProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();

  const serverText = useMemo(() => extractNamespaceSourceText(namespace), [namespace]);
  const [draftText, setDraftText] = useState(serverText);
  const [syntaxFeedback, setSyntaxFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const draftRevisionRef = useRef(0);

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

          <Button
            type="primary"
            icon={<SaveOutlined />}
            disabled={lockedByOther || !isDirty}
            loading={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
            data-testid="save-text-btn"
          >
            {t('configText.saveChanges')}
          </Button>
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
          readOnly={lockedByOther}
        />
      </div>
    </div>
  );
}
