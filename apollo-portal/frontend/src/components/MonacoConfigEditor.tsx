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
import Editor, { DiffEditor, loader } from '@monaco-editor/react';
import { Segmented, Switch, Typography } from 'antd';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ThemePreset } from '@/theme/presets';

// Configure local bundled Monaco workers so the portal works completely offline / air-gapped.
const globalScope = self as unknown as {
  MonacoEnvironment?: {
    getWorker: (_moduleId: string, label: string) => Worker;
  };
};

if (!globalScope.MonacoEnvironment) {
  globalScope.MonacoEnvironment = {
    getWorker(_moduleId: string, label: string) {
      if (label === 'json') {
        return new jsonWorker();
      }
      return new editorWorker();
    },
  };
}

loader.config({ monaco });

// monaco-editor@0.52 internally uses Delayer / DiffEditorWidget promises that reject with
// CancellationError (`name === 'Canceled' && message === 'Canceled'`) when a mounted editor
// or diff widget is disposed while async diffing or tokenization is in flight.
const monacoCancelGuardScope = globalThis as unknown as {
  __apolloMonacoCancelGuardInstalled?: boolean;
};
if (typeof window !== 'undefined' && !monacoCancelGuardScope.__apolloMonacoCancelGuardInstalled) {
  monacoCancelGuardScope.__apolloMonacoCancelGuardInstalled = true;
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { name?: unknown; message?: unknown } | undefined;
    if (reason && reason.name === 'Canceled' && reason.message === 'Canceled') {
      event.preventDefault();
    }
  });
}

// Neutral Ant Design 6 aligned Monaco themes (pure neutral dark #141414 / neutral light #fafafa)
monaco.editor.defineTheme('apollo-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#141414',
    'editorGutter.background': '#141414',
    'editor.lineHighlightBackground': '#1f1f1f',
    'editorLineNumber.foreground': '#595959',
    'editorLineNumber.activeForeground': '#a6a6a6',
    'diffEditor.insertedTextBackground': '#52c41a2e',
    'diffEditor.removedTextBackground': '#ff4d4f2e',
    'diffEditor.insertedLineBackground': '#52c41a14',
    'diffEditor.removedLineBackground': '#ff4d4f14',
    'diffEditor.diagonalFill': '#26262680',
  },
});

monaco.editor.defineTheme('apollo-light', {
  base: 'vs',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#fafafa',
    'editorGutter.background': '#fafafa',
    'editor.lineHighlightBackground': '#f0f0f0',
    'editorLineNumber.foreground': '#bfbfbf',
    'editorLineNumber.activeForeground': '#595959',
    'diffEditor.insertedTextBackground': '#52c41a24',
    'diffEditor.removedTextBackground': '#ff4d4f24',
    'diffEditor.insertedLineBackground': '#52c41a10',
    'diffEditor.removedLineBackground': '#ff4d4f10',
    'diffEditor.diagonalFill': '#e8e8e880',
  },
});

function getMonacoThemeName(preset: ThemePreset): string {
  return preset === 'dark' ? 'apollo-dark' : 'apollo-light';
}

interface MonacoCodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  language: string;
  themePreset: ThemePreset;
  height?: string | number;
  readOnly?: boolean;
}

export function MonacoCodeEditor({
  value,
  onChange,
  language,
  themePreset,
  height = '520px',
  readOnly = false,
}: MonacoCodeEditorProps) {
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);

  useEffect(() => {
    return () => {
      const editor = editorRef.current;
      editorRef.current = null;
      if (!editor) return;
      const model = editor.getModel();
      try {
        editor.setModel(null);
      } catch {
        // Editor may already be disposed
      }
      if (model && !model.isDisposed()) {
        try {
          model.dispose();
        } catch {
          // Ignore already-disposed model
        }
      }
    };
  }, []);

  return (
    <Editor
      height={height}
      language={language}
      value={value}
      theme={getMonacoThemeName(themePreset)}
      keepCurrentModel={true}
      onMount={(editor) => {
        editorRef.current = editor;
      }}
      onChange={(nextValue) => onChange?.(nextValue ?? '')}
      options={{
        readOnly,
        minimap: { enabled: false },
        fontSize: 13,
        lineHeight: 21,
        fontFamily:
          '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, monospace',
        scrollBeyondLastLine: false,
        wordWrap: 'on',
        automaticLayout: true,
        tabSize: 2,
        padding: { top: 12, bottom: 12 },
        renderLineHighlight: 'line',
        smoothScrolling: true,
      }}
    />
  );
}

interface MonacoDiffViewerProps {
  original: string;
  modified: string;
  language: string;
  themePreset: ThemePreset;
  height?: string | number;
  renderSideBySide?: boolean;
  showControls?: boolean;
}

function applyDiffPaneOptions(editor: monaco.editor.IStandaloneDiffEditor, wrap: boolean) {
  const mode = wrap ? 'on' : 'off';
  const paneOptions: monaco.editor.IEditorOptions = {
    wordWrap: mode,
    padding: { top: 10, bottom: 10 },
    scrollBeyondLastLine: false,
  };
  editor.getOriginalEditor().updateOptions(paneOptions);
  editor.getModifiedEditor().updateOptions(paneOptions);
}

export function MonacoDiffViewer({
  original,
  modified,
  language,
  themePreset,
  height = '420px',
  renderSideBySide = true,
  showControls = true,
}: MonacoDiffViewerProps) {
  const { t } = useTranslation();
  const [sideBySide, setSideBySide] = useState(renderSideBySide);
  const [wrapLines, setWrapLines] = useState(true);
  const diffEditorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);

  useEffect(() => {
    if (diffEditorRef.current) {
      applyDiffPaneOptions(diffEditorRef.current, wrapLines);
    }
  }, [wrapLines]);

  // Detach DiffEditorWidget models BEFORE disposing them to prevent both
  // monaco-editor@0.52's "TextModel got disposed before DiffEditorWidget model got reset"
  // error and orphaned TextModel leaks across modal/route unmounts.
  useEffect(() => {
    return () => {
      const editor = diffEditorRef.current;
      diffEditorRef.current = null;
      if (!editor) return;
      const model = editor.getModel();
      try {
        editor.setModel(null);
      } catch {
        // Editor may already be disposed
      }
      if (model?.original && !model.original.isDisposed()) {
        try {
          model.original.dispose();
        } catch {
          // Ignore already-disposed model
        }
      }
      if (model?.modified && !model.modified.isDisposed()) {
        try {
          model.modified.dispose();
        } catch {
          // Ignore already-disposed model
        }
      }
    };
  }, []);

  return (
    <div className="flex flex-col">
      {showControls && (
        <div
          className="px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
          style={{
            background: 'var(--apollo-bg-subtle)',
            borderBottom: '1px solid var(--apollo-border)',
          }}
        >
          <Segmented
            size="small"
            value={sideBySide ? 'split' : 'inline'}
            onChange={(val) => setSideBySide(val === 'split')}
            options={[
              { label: t('publish.diffSplit'), value: 'split' },
              { label: t('publish.diffInline'), value: 'inline' },
            ]}
          />

          <div className="flex items-center gap-1.5">
            <Switch size="small" checked={wrapLines} onChange={setWrapLines} />
            <Typography.Text type="secondary" className="text-xs">
              {t('publish.diffWordWrap')}
            </Typography.Text>
          </div>
        </div>
      )}

      <DiffEditor
        height={height}
        language={language}
        original={original}
        modified={modified}
        theme={getMonacoThemeName(themePreset)}
        keepCurrentOriginalModel={true}
        keepCurrentModifiedModel={true}
        onMount={(editor) => {
          diffEditorRef.current = editor;
          applyDiffPaneOptions(editor, wrapLines);
        }}
        options={{
          readOnly: true,
          renderSideBySide: sideBySide,
          minimap: { enabled: false },
          fontSize: 12.5,
          lineHeight: 20,
          fontFamily:
            '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, monospace',
          scrollBeyondLastLine: false,
          wordWrap: wrapLines ? 'on' : 'off',
          diffWordWrap: wrapLines ? 'on' : 'off',
          automaticLayout: true,
          originalEditable: false,
          padding: { top: 10, bottom: 10 },
        }}
      />
    </div>
  );
}
