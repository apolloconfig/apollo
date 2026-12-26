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
import { App as AntdApp, Modal } from 'antd';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';

interface UnsavedChangesContextValue {
  setSourceDirty: (sourceId: string, dirty: boolean, onDiscard?: () => void) => void;
  hasUnsavedChanges: () => boolean;
  discardAllDirty: () => void;
  confirmExternalNavigation: (proceed: () => void) => void;
  /** Alias for non-router state transitions (e.g. internal sub-tabs) or external exits. */
  confirmNavigation: (proceed: () => void) => void;
}

const noopContext: UnsavedChangesContextValue = {
  setSourceDirty: () => {},
  hasUnsavedChanges: () => false,
  discardAllDirty: () => {},
  confirmExternalNavigation: (proceed) => proceed(),
  confirmNavigation: (proceed) => proceed(),
};

const UnsavedChangesContext = createContext<UnsavedChangesContextValue>(noopContext);

export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { modal } = AntdApp.useApp();
  const dirtySourcesRef = useRef<Map<string, (() => void) | undefined>>(new Map());

  const setSourceDirty = useCallback((sourceId: string, dirty: boolean, onDiscard?: () => void) => {
    if (dirty) {
      dirtySourcesRef.current.set(sourceId, onDiscard);
    } else {
      dirtySourcesRef.current.delete(sourceId);
    }
  }, []);

  const hasUnsavedChanges = useCallback(() => dirtySourcesRef.current.size > 0, []);

  const discardAllDirty = useCallback(() => {
    const callbacks = Array.from(dirtySourcesRef.current.values());
    dirtySourcesRef.current.clear();
    for (const cb of callbacks) {
      cb?.();
    }
  }, []);

  const confirmExternalNavigation = useCallback(
    (proceed: () => void) => {
      if (dirtySourcesRef.current.size === 0) {
        proceed();
        return;
      }
      modal.confirm({
        title: t('configText.unsavedConfirmTitle'),
        content: <div data-testid="unsaved-nav-modal">{t('configText.unsavedConfirmDesc')}</div>,
        okText: t('configText.unsavedDiscardBtn'),
        cancelText: t('configText.unsavedStayBtn'),
        okButtonProps: { danger: true, 'data-testid': 'unsaved-discard-btn' },
        cancelButtonProps: { 'data-testid': 'unsaved-stay-btn' },
        onOk: () => {
          discardAllDirty();
          proceed();
        },
      });
    },
    [discardAllDirty, modal, t],
  );

  const value = useMemo<UnsavedChangesContextValue>(
    () => ({
      setSourceDirty,
      hasUnsavedChanges,
      discardAllDirty,
      confirmExternalNavigation,
      confirmNavigation: confirmExternalNavigation,
    }),
    [setSourceDirty, hasUnsavedChanges, discardAllDirty, confirmExternalNavigation],
  );

  return <UnsavedChangesContext.Provider value={value}>{children}</UnsavedChangesContext.Provider>;
}

/**
 * Mounted inside the React Router Data Router root layout.
 * Intercepts all in-app route transitions (<Link>, navigate(), setSearchParams(),
 * browser Back/Forward) via React Router's native `useBlocker`, and guards browser
 * tab close / reload via `beforeunload`.
 */
export function UnsavedNavigationBlocker() {
  const { t } = useTranslation();
  const { hasUnsavedChanges, discardAllDirty } = useUnsavedChanges();

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!hasUnsavedChanges()) {
      return false;
    }
    return (
      currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search
    );
  });

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  return (
    <Modal
      open={blocker.state === 'blocked'}
      title={t('configText.unsavedConfirmTitle')}
      okText={t('configText.unsavedDiscardBtn')}
      cancelText={t('configText.unsavedStayBtn')}
      okButtonProps={{ danger: true, 'data-testid': 'unsaved-discard-btn' }}
      cancelButtonProps={{ 'data-testid': 'unsaved-stay-btn' }}
      onOk={() => {
        discardAllDirty();
        blocker.proceed?.();
      }}
      onCancel={() => {
        blocker.reset?.();
      }}
      destroyOnHidden
    >
      <div data-testid="unsaved-nav-modal">{t('configText.unsavedConfirmDesc')}</div>
    </Modal>
  );
}

export function useUnsavedChanges(): UnsavedChangesContextValue {
  return useContext(UnsavedChangesContext);
}
