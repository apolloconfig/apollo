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
import { createItem, saveNamespaceText, validateNamespaceSyntax } from '@/api/config';
import { fetchAssociatedPublicNamespace } from '@/api/phase2';
import { queryKeys } from '@/api/queryKeys';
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
  onDirtyChange?: (dirty: boolean) => void;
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
  onDirtyChange,
}: ConfigTextTabProps) {
  const { t } = useTranslation();
  const { message } = AntdApp.useApp();
  const isReadOnly = lockedByOther || !canModify;

  const namespaceScopeKey = `${env}::${appId}::${clusterName}::${namespace.namespaceName}`;
  const hasActiveContentItem = useMemo(
    () =>
      Boolean((namespace.items ?? []).some((i) => i.key === 'content' && !i.extendInfo?.isDeleted)),
    [namespace.items],
  );
  const rawServerText = useMemo(() => extractNamespaceSourceText(namespace), [namespace]);
  const serverText =
    !hasActiveContentItem && rawServerText === '' && fallbackInitialText !== undefined
      ? fallbackInitialText
      : rawServerText;

  const [draftText, setDraftText] = useState(serverText);
  const [acceptedServerText, setAcceptedServerText] = useState(serverText);
  const [syntaxFeedback, setSyntaxFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const draftRevisionRef = useRef(0);
  const inFlightSaveRef = useRef<{ submittedText: string } | null>(null);
  const pendingSavedTextRef = useRef<string | null>(null);
  const prevServerTextRef = useRef(serverText);
  const lastScopeKeyRef = useRef(namespaceScopeKey);

  const parentAppId = namespace.extendInfo?.parentAppId;
  const isLinkedNamespace = Boolean(namespace.isPublic && parentAppId && parentAppId !== appId);

  const { data: parentNamespace } = useQuery({
    queryKey: queryKeys.associatedPublicNs(env, appId, clusterName, namespace.namespaceName),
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

  // Sync draftText when switching namespaces, OR when serverText refreshes on the SAME
  // namespace and the editor is semantically clean against the last accepted server baseline
  // (including after Edit -> Undo back to baseline!). Never clobber genuinely dirty edits,
  // edits typed while a save request is in flight, or a just-saved value waiting for `onSaved()`
  // refetch to deliver the updated `serverText` prop.
  useEffect(() => {
    const scopeChanged = lastScopeKeyRef.current !== namespaceScopeKey;
    if (scopeChanged) {
      lastScopeKeyRef.current = namespaceScopeKey;
      prevServerTextRef.current = serverText;
      draftRevisionRef.current += 1;
      inFlightSaveRef.current = null;
      pendingSavedTextRef.current = null;
      setAcceptedServerText(serverText);
      setDraftText(serverText);
      setSyntaxFeedback(null);
      return;
    }

    const serverChanged = prevServerTextRef.current !== serverText;
    prevServerTextRef.current = serverText;

    if (inFlightSaveRef.current) {
      return;
    }

    if (pendingSavedTextRef.current !== null) {
      if (serverText === pendingSavedTextRef.current || serverChanged) {
        pendingSavedTextRef.current = null;
      } else {
        return;
      }
    }

    if (draftText === acceptedServerText && serverText !== acceptedServerText) {
      setAcceptedServerText(serverText);
      setDraftText(serverText);
      setSyntaxFeedback(null);
    }
  }, [namespaceScopeKey, serverText, draftText, acceptedServerText]);

  const isDirty = draftText !== acceptedServerText;
  const lineCount = draftText ? draftText.split('\n').length : 0;
  const normalizedFormat = normalizeFormat(namespace.format);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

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
    mutationFn: async (vars: { text: string; submittedRevision: number }) => {
      inFlightSaveRef.current = { submittedText: vars.text };
      // Apollo's FileTextResolver treats `updateItemsByText("")` as a silent no-op when
      // a non-properties namespace/branch has no active `content` item yet. Persist an
      // explicit empty `content` item via createItem so clearing inherited master text
      // on a gray branch creates a real publishable override.
      if (!isPropertiesFormat(normalizedFormat) && vars.text === '' && !hasActiveContentItem) {
        await createItem({
          env,
          appId,
          clusterName,
          namespaceName: namespace.namespaceName,
          key: 'content',
          value: '',
          type: 0,
          comment: '',
        });
      } else {
        await saveNamespaceText({
          env,
          appId,
          clusterName,
          namespaceName: namespace.namespaceName,
          configText: vars.text,
          format: normalizedFormat,
        });
      }
      return vars;
    },
    onSuccess: (vars) => {
      inFlightSaveRef.current = null;
      pendingSavedTextRef.current = vars.text;
      // Advance acceptedServerText ONLY to the exact text that was persisted; if the user
      // typed newer edits while the save was in flight, `draftText !== vars.text` keeps
      // those newer edits intact and Save enabled.
      setAcceptedServerText(vars.text);
      if (draftRevisionRef.current === vars.submittedRevision) {
        setSyntaxFeedback(null);
      }
      message.success(t('configText.saveSuccess'));
      onSaved();
    },
    onError: (err: Error) => {
      inFlightSaveRef.current = null;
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
            <Tag color="processing" className="m-0 text-xs" data-testid="source-unsaved-tag">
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
                pendingSavedTextRef.current = null;
                setAcceptedServerText(serverText);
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
              onClick={() =>
                saveMutation.mutate({
                  text: draftText,
                  submittedRevision: draftRevisionRef.current,
                })
              }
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
