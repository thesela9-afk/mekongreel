import { Check, FolderLock, Lock, Unlock, X } from 'lucide-react';
import { useEffect } from 'react';
import { useLanguage } from '../lib/i18n';
import {
  hasPrivatePinConfigured,
  PRIVATE_FOLDER_DEFINITIONS,
  PrivateFolderId,
} from '../lib/privateFolder';

interface PrivateFolderPickerModalProps {
  isOpen: boolean;
  videoTitle: string;
  currentFolderId: PrivateFolderId | null;
  folderNames: Record<PrivateFolderId, string>;
  folderCounts: Record<PrivateFolderId, number>;
  unlockedFolderIds: Set<PrivateFolderId>;
  onSelectFolder: (folderId: PrivateFolderId) => void;
  onRemoveFromPrivate: () => void;
  onClose: () => void;
}

export function PrivateFolderPickerModal({
  isOpen,
  videoTitle,
  currentFolderId,
  folderNames,
  folderCounts,
  unlockedFolderIds,
  onSelectFolder,
  onRemoveFromPrivate,
  onClose,
}: PrivateFolderPickerModalProps) {
  const { t } = useLanguage();
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('ជ្រើសរើស Private Folder', 'Choose Private Folder')}
    >
      <div
        className="w-full sm:max-w-md bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-t-3xl sm:rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h3 className="text-base font-bold text-[#09090B] dark:text-white flex items-center gap-2">
              <FolderLock className="w-4 h-4 text-[#E11D48] shrink-0" />
              <span>{t('ជ្រើសរើសថតឯកជន (Private Folder)', 'Choose Private Folder')}</span>
            </h3>
            <p className="text-xs text-[#52525B] dark:text-zinc-400 truncate">
              {videoTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('បិទ', 'Close')}
            className="min-w-[40px] min-h-[40px] rounded-xl text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 max-h-[60vh] overflow-y-auto pr-0.5">
          {PRIVATE_FOLDER_DEFINITIONS.map((def) => {
            const isCurrent = currentFolderId === def.id;
            const isUnlocked = unlockedFolderIds.has(def.id);
            const hasPin = hasPrivatePinConfigured(def.id);
            const count = folderCounts[def.id] || 0;
            const label = folderNames[def.id] || def.defaultName;

            return (
              <button
                key={def.id}
                type="button"
                onClick={() => {
                  onSelectFolder(def.id);
                  onClose();
                }}
                className={`min-h-[52px] px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                  isCurrent
                    ? 'border-[#E11D48] bg-rose-50/70 dark:bg-rose-950/30'
                    : 'border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold font-mono tabular-nums ${
                      isCurrent
                        ? 'bg-[#E11D48] text-white'
                        : 'bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-700 text-[#09090B] dark:text-zinc-100'
                    }`}
                  >
                    {def.index}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#09090B] dark:text-white truncate">
                      {label}
                    </p>
                    <p className="text-xs text-[#52525B] dark:text-zinc-400 tabular-nums">
                      {count} {t('វីដេអូ', 'videos')} ·{' '}
                      {!hasPin
                        ? t('មិនទាន់កំណត់ PIN', 'PIN not set')
                        : isUnlocked
                          ? t('កំពុងបើកសោ', 'Unlocked')
                          : t('ចាក់សោ', 'Locked')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-xs font-medium">
                  {isCurrent ? (
                    <span className="inline-flex items-center gap-1 text-[#E11D48]">
                      <Check className="w-4 h-4" />
                      <span>{t('នៅទីនេះ', 'Current')}</span>
                    </span>
                  ) : isUnlocked ? (
                    <Unlock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Lock className="w-4 h-4 text-zinc-400 dark:text-zinc-500" />
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {currentFolderId && (
          <button
            type="button"
            onClick={() => {
              onRemoveFromPrivate();
              onClose();
            }}
            className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-medium text-[#09090B] dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-700 inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Unlock className="w-4 h-4 text-[#E11D48]" />
            <span>
              {t(
                'ដកចេញពីថតឯកជន (ត្រឡប់ទៅបញ្ជីទូទៅ)',
                'Remove from Private Folder (Move to public)'
              )}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
