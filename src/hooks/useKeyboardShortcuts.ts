import { useEffect } from 'react';

export interface GlobalShortcutOptions {
  hasActiveVideo: boolean;
  isPostModalOpen: boolean;
  onCloseActiveVideo: () => void;
  onClosePostModal: () => void;
  onToggleLikeActive: () => void;
  onToggleSaveActive: () => void;
  onOpenPostModal: () => void;
  onToggleTheme: () => void;
  onFocusSearch: () => void;
  onSwitchView: (index: number) => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

export function useKeyboardShortcuts({
  hasActiveVideo,
  isPostModalOpen,
  onCloseActiveVideo,
  onClosePostModal,
  onToggleLikeActive,
  onToggleSaveActive,
  onOpenPostModal,
  onToggleTheme,
  onFocusSearch,
  onSwitchView,
}: GlobalShortcutOptions) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;

      // Global Escape handler: close open modals or blur focused input
      if (e.key === 'Escape') {
        if (hasActiveVideo) {
          e.preventDefault();
          onCloseActiveVideo();
          return;
        }
        if (isPostModalOpen) {
          e.preventDefault();
          onClosePostModal();
          return;
        }
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        return;
      }

      // Never trigger single-key shortcuts with modifier keys or inside inputs
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      const key = e.key.toLowerCase();

      // Active video modal shortcuts
      if (hasActiveVideo) {
        if (key === 'l') {
          e.preventDefault();
          onToggleLikeActive();
          return;
        }
        if (key === 's') {
          e.preventDefault();
          onToggleSaveActive();
          return;
        }
        return;
      }

      if (isPostModalOpen) return;

      // Workspace navigation shortcuts
      if (key === '/') {
        e.preventDefault();
        onFocusSearch();
        return;
      }
      if (key === 'n') {
        e.preventDefault();
        onOpenPostModal();
        return;
      }
      if (key === 'd') {
        e.preventDefault();
        onToggleTheme();
        return;
      }
      if (key >= '1' && key <= '6') {
        e.preventDefault();
        onSwitchView(Number(key) - 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    hasActiveVideo,
    isPostModalOpen,
    onCloseActiveVideo,
    onClosePostModal,
    onToggleLikeActive,
    onToggleSaveActive,
    onOpenPostModal,
    onToggleTheme,
    onFocusSearch,
    onSwitchView,
  ]);
}
