import {
  Check,
  Delete,
  Edit3,
  FolderLock,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  ShieldAlert,
  Unlock,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { VideoPost } from '../types';
import {
  hasPrivatePinConfigured,
  isValidPrivatePin,
  PRIVATE_FOLDER_DEFINITIONS,
  PrivateFolderId,
  resetPrivateFolderAll,
  setPrivatePin,
  verifyPrivatePin,
} from '../lib/privateFolder';
import { useLanguage } from '../lib/i18n';
import { formatFileSize } from '../lib/vault';
import { useToast } from './ToastProvider';
import { VideoCard } from './VideoCard';

export type NetworkModeFilter = 'all' | 'online' | 'offline';

interface PrivateFolderViewProps {
  activeFolderId: PrivateFolderId;
  onSelectFolder: (folderId: PrivateFolderId) => void;
  folderNames: Record<PrivateFolderId, string>;
  onRenameFolder: (folderId: PrivateFolderId, newName: string) => void;
  folderVideoCounts: Record<PrivateFolderId, number>;
  activeFolderVideos: VideoPost[];
  offlineBlobIds: Set<string>;
  savedIds: string[];
  voterId: string;
  watchProgressMap: Record<string, number>;
  isOnline: boolean;
  unlockedFolderIds: Set<PrivateFolderId>;
  onUnlockFolder: (folderId: PrivateFolderId) => void;
  onLockFolder: (folderId: PrivateFolderId) => void;
  onLockAllFolders: () => void;
  onResetPrivateFolder: (folderId: PrivateFolderId) => void;
  onOpenVideo: (video: VideoPost) => void;
  onToggleLike: (videoId: string) => void;
  onToggleSave: (videoId: string) => void;
  onTogglePrivate: (videoId: string) => void;
  onCacheOffline: (video: VideoPost) => Promise<void> | void;
  onShare: (video: VideoPost) => void;
  onDelete: (videoId: string) => Promise<void> | void;
  onUploadToPrivate: (folderId: PrivateFolderId) => void;
}

const PIN_MAX_LEN = 6;
const PIN_MIN_LEN = 4;

export function PrivateFolderView({
  activeFolderId,
  onSelectFolder,
  folderNames,
  onRenameFolder,
  folderVideoCounts,
  activeFolderVideos,
  offlineBlobIds,
  savedIds,
  voterId,
  watchProgressMap,
  isOnline,
  unlockedFolderIds,
  onUnlockFolder,
  onLockFolder,
  onLockAllFolders,
  onResetPrivateFolder,
  onOpenVideo,
  onToggleLike,
  onToggleSave,
  onTogglePrivate,
  onCacheOffline,
  onShare,
  onDelete,
  onUploadToPrivate,
}: PrivateFolderViewProps) {
  const [hasPinMap, setHasPinMap] = useState<Record<PrivateFolderId, boolean>>(() => {
    const map = {} as Record<PrivateFolderId, boolean>;
    for (const def of PRIVATE_FOLDER_DEFINITIONS) {
      map[def.id] = hasPrivatePinConfigured(def.id);
    }
    return map;
  });

  const [pinInput, setPinInput] = useState('');
  const [setupStage, setSetupStage] = useState<'enter' | 'confirm'>('enter');
  const [firstPinDraft, setFirstPinDraft] = useState('');
  const [pinError, setPinError] = useState('');
  const [wrongAttemptsMap, setWrongAttemptsMap] = useState<
    Partial<Record<PrivateFolderId, number>>
  >({});
  const [cooldownMap, setCooldownMap] = useState<
    Partial<Record<PrivateFolderId, number>>
  >({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const [changingPin, setChangingPin] = useState(false);
  const [changeStep, setChangeStep] = useState<'verify' | 'new' | 'confirm'>('verify');
  const [newPinDraft, setNewPinDraft] = useState('');

  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  const [networkFilter, setNetworkFilter] = useState<NetworkModeFilter>('all');
  const { showToast } = useToast();
  const { t } = useLanguage();

  const unlocked = unlockedFolderIds.has(activeFolderId);
  const hasPin = hasPinMap[activeFolderId] ?? hasPrivatePinConfigured(activeFolderId);
  const activeDef =
    PRIVATE_FOLDER_DEFINITIONS.find((d) => d.id === activeFolderId) ||
    PRIVATE_FOLDER_DEFINITIONS[0];
  const activeFolderName = folderNames[activeFolderId] || activeDef.defaultName;

  // Reset transient keypad state whenever switching between the 6 folders
  useEffect(() => {
    setPinInput('');
    setSetupStage('enter');
    setFirstPinDraft('');
    setPinError('');
    setConfirmResetOpen(false);
    setChangingPin(false);
    setChangeStep('verify');
    setNewPinDraft('');
    setRenaming(false);
    setHasPinMap((prev) => ({
      ...prev,
      [activeFolderId]: hasPrivatePinConfigured(activeFolderId),
    }));
  }, [activeFolderId]);

  const cooldownUntilMs = cooldownMap[activeFolderId] || 0;

  useEffect(() => {
    if (cooldownUntilMs <= Date.now()) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [cooldownUntilMs]);

  const cooldownSeconds = Math.max(0, Math.ceil((cooldownUntilMs - nowMs) / 1000));
  const isCoolingDown = cooldownSeconds > 0;

  const handleDigit = useCallback(
    (digit: string) => {
      if (isCoolingDown) return;
      setPinError('');
      setPinInput((prev) => (prev.length < PIN_MAX_LEN ? `${prev}${digit}` : prev));
    },
    [isCoolingDown]
  );

  const handleBackspace = useCallback(() => {
    setPinError('');
    setPinInput((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    setPinError('');
    setPinInput('');
  }, []);

  const handleSubmitPin = useCallback(async () => {
    if (isCoolingDown) return;
    if (!isValidPrivatePin(pinInput)) {
      setPinError(
        t(
          `សូមបញ្ចូលលេខ PIN ពី ${PIN_MIN_LEN} ទៅ ${PIN_MAX_LEN} ខ្ទង់`,
          `Please enter a ${PIN_MIN_LEN} to ${PIN_MAX_LEN} digit PIN`
        )
      );
      return;
    }

    // Mode A: Changing PIN for this specific folder while unlocked
    if (unlocked && changingPin) {
      if (changeStep === 'verify') {
        const ok = await verifyPrivatePin(pinInput, activeFolderId);
        if (!ok) {
          setPinError(t('លេខ PIN បច្ចុប្បន្នមិនត្រឹមត្រូវទេ', 'Current PIN is incorrect'));
          setPinInput('');
          return;
        }
        setPinInput('');
        setChangeStep('new');
        return;
      }
      if (changeStep === 'new') {
        setNewPinDraft(pinInput);
        setPinInput('');
        setChangeStep('confirm');
        return;
      }
      if (pinInput !== newPinDraft) {
        setPinError(
          t(
            'លេខ PIN បញ្ជាក់មិនត្រូវគ្នាទេ សូមវាយម្តងទៀត',
            'Confirmation PIN does not match. Please try again.'
          )
        );
        setPinInput('');
        setChangeStep('new');
        setNewPinDraft('');
        return;
      }
      await setPrivatePin(pinInput, activeFolderId);
      setChangingPin(false);
      setChangeStep('verify');
      setNewPinDraft('');
      setPinInput('');
      showToast({
        type: 'success',
        message: t(
          `បានផ្លាស់ប្តូរលេខ PIN សម្រាប់ ${activeFolderName} ដោយជោគជ័យ`,
          `PIN changed for ${activeFolderName}`
        ),
      });
      return;
    }

    // Mode B: First-time PIN creation for this specific folder
    if (!hasPin) {
      if (setupStage === 'enter') {
        setFirstPinDraft(pinInput);
        setPinInput('');
        setSetupStage('confirm');
        return;
      }
      if (pinInput !== firstPinDraft) {
        setPinError(
          t(
            'លេខ PIN ទាំងពីរមិនដូចគ្នាទេ សូមកំណត់ម្តងទៀត',
            'PINs do not match. Please set again.'
          )
        );
        setFirstPinDraft('');
        setPinInput('');
        setSetupStage('enter');
        return;
      }
      await setPrivatePin(pinInput, activeFolderId);
      setHasPinMap((prev) => ({ ...prev, [activeFolderId]: true }));
      setSetupStage('enter');
      setFirstPinDraft('');
      setPinInput('');
      onUnlockFolder(activeFolderId);
      showToast({
        type: 'success',
        message: t(
          `បានបង្កើត PIN និងបើក ${activeFolderName} ដោយជោគជ័យ`,
          `PIN created and ${activeFolderName} unlocked`
        ),
      });
      return;
    }

    // Mode C: Unlock this specific Private Folder
    const matched = await verifyPrivatePin(pinInput, activeFolderId);
    if (matched) {
      setWrongAttemptsMap((prev) => ({ ...prev, [activeFolderId]: 0 }));
      setPinInput('');
      setPinError('');
      onUnlockFolder(activeFolderId);
      return;
    }

    const prevWrong = wrongAttemptsMap[activeFolderId] || 0;
    const nextWrong = prevWrong + 1;
    setPinInput('');
    if (nextWrong >= 5) {
      const until = Date.now() + 15_000;
      setCooldownMap((prev) => ({ ...prev, [activeFolderId]: until }));
      setNowMs(Date.now());
      setWrongAttemptsMap((prev) => ({ ...prev, [activeFolderId]: 0 }));
      setPinError(
        t(
          'បញ្ចូលខុសច្រើនដងពេក។ សូមរង់ចាំ 15 វិនាទី។',
          'Too many wrong attempts. Please wait 15 seconds.'
        )
      );
    } else {
      setWrongAttemptsMap((prev) => ({ ...prev, [activeFolderId]: nextWrong }));
      setPinError(
        t(
          `លេខ PIN មិនត្រឹមត្រូវទេ (ខុសលើកទី ${nextWrong}/5)`,
          `Incorrect PIN (attempt ${nextWrong}/5)`
        )
      );
    }
  }, [
    isCoolingDown,
    pinInput,
    unlocked,
    changingPin,
    changeStep,
    newPinDraft,
    activeFolderId,
    activeFolderName,
    hasPin,
    setupStage,
    firstPinDraft,
    wrongAttemptsMap,
    onUnlockFolder,
    showToast,
    t,
  ]);

  useEffect(() => {
    const activeKeypad = !unlocked || changingPin;
    if (!activeKeypad) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void handleSubmitPin();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [unlocked, changingPin, handleDigit, handleBackspace, handleSubmitPin]);

  const counts = useMemo(() => {
    let offline = 0;
    let online = 0;
    let offlineBytes = 0;
    for (const v of activeFolderVideos) {
      if (offlineBlobIds.has(v.id)) {
        offline += 1;
        offlineBytes += v.fileSize || 0;
      } else {
        online += 1;
      }
    }
    return {
      total: activeFolderVideos.length,
      offline,
      online,
      offlineSizeLabel: offlineBytes > 0 ? formatFileSize(offlineBytes) : '0 MB',
    };
  }, [activeFolderVideos, offlineBlobIds]);

  const visibleVideos = useMemo(() => {
    if (networkFilter === 'offline') {
      return activeFolderVideos.filter((v) => offlineBlobIds.has(v.id));
    }
    if (networkFilter === 'online') {
      return activeFolderVideos.filter((v) => !offlineBlobIds.has(v.id));
    }
    return activeFolderVideos;
  }, [activeFolderVideos, offlineBlobIds, networkFilter]);

  function handleSaveRename(e: FormEvent) {
    e.preventDefault();
    onRenameFolder(activeFolderId, renameDraft);
    setRenaming(false);
    showToast({
      type: 'success',
      message: t('បានកែឈ្មោះថតឯកជនរួចរាល់', 'Private folder renamed'),
    });
  }

  // Always show the 6 distinct Private Folder selector strip at the top
  const folderDirectorySection = (
    <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm sm:text-base font-semibold text-[#09090B] dark:text-white">
            {t('ថតឯកជនទាំង ៦ (Private Folders)', 'All 6 Private Folders')}
          </h2>
          <p className="text-xs text-[#52525B] dark:text-zinc-400">
            {t(
              'ថតនីមួយៗមានលេខកូដ PIN និងបញ្ជីវីដេអូដាច់ដោយឡែកពីគ្នា',
              'Each folder has its own PIN lock and isolated video list'
            )}
          </p>
        </div>

        {unlockedFolderIds.size > 0 && (
          <button
            type="button"
            onClick={() => {
              onLockAllFolders();
              showToast({
                type: 'info',
                message: t('បានចាក់សោថតឯកជនទាំងអស់រួចរាល់', 'All private folders locked'),
              });
            }}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 text-xs font-medium text-[#09090B] dark:text-zinc-100 inline-flex items-center gap-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Lock className="w-3.5 h-3.5 text-[#E11D48]" />
            <span>
              {t(`ចាក់សោទាំងអស់ (${unlockedFolderIds.size})`, `Lock All (${unlockedFolderIds.size})`)}
            </span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {PRIVATE_FOLDER_DEFINITIONS.map((def) => {
          const isSelected = def.id === activeFolderId;
          const isFolderUnlocked = unlockedFolderIds.has(def.id);
          const folderHasPin = hasPinMap[def.id] ?? hasPrivatePinConfigured(def.id);
          const count = folderVideoCounts[def.id] || 0;
          const displayName = folderNames[def.id] || def.defaultName;

          return (
            <button
              key={def.id}
              type="button"
              onClick={() => onSelectFolder(def.id)}
              className={`min-h-[72px] p-3 rounded-xl border text-left transition-colors flex flex-col justify-between gap-2 ${
                isSelected
                  ? 'border-[#E11D48] bg-rose-50/70 dark:bg-rose-950/30'
                  : 'border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 w-full">
                <span
                  className={`w-6 h-6 rounded-lg text-xs font-bold font-mono tabular-nums inline-flex items-center justify-center shrink-0 ${
                    isSelected
                      ? 'bg-[#E11D48] text-white'
                      : 'bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-700 text-[#09090B] dark:text-zinc-100'
                  }`}
                >
                  {def.index}
                </span>
                {isFolderUnlocked ? (
                  <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" />
                )}
              </div>

              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#09090B] dark:text-white truncate">
                  {displayName}
                </p>
                <p className="text-[11px] text-[#52525B] dark:text-zinc-400 truncate tabular-nums">
                  {count} {t('វីដេអូ', 'videos')} ·{' '}
                  {!folderHasPin
                    ? t('កំណត់ PIN', 'Set PIN')
                    : isFolderUnlocked
                      ? t('បានបើក', 'Unlocked')
                      : t('ចាក់សោ', 'Locked')}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );

  // Lock Screen OR Change PIN Screen for the currently selected folder
  if (!unlocked || changingPin) {
    const title = changingPin
      ? changeStep === 'verify'
        ? t(`បញ្ចូល PIN បច្ចុប្បន្ន (${activeFolderName})`, `Enter Current PIN (${activeFolderName})`)
        : changeStep === 'new'
          ? t(`បញ្ចូល PIN ថ្មី (${activeFolderName})`, `Enter New PIN (${activeFolderName})`)
          : t('បញ្ជាក់ PIN ថ្មីម្តងទៀត', 'Confirm New PIN')
      : !hasPin
        ? setupStage === 'enter'
          ? t(`បង្កើត PIN សម្រាប់ ${activeFolderName}`, `Create PIN for ${activeFolderName}`)
          : t('បញ្ជាក់ PIN របស់អ្នកម្តងទៀត', 'Confirm Your PIN')
        : `Enter your PIN — ${activeFolderName}`;

    const subtitle = changingPin
      ? t(
          `កែប្រែលេខសម្ងាត់ PIN សម្រាប់ការពារ ${activeFolderName}`,
          `Update the PIN protecting ${activeFolderName}`
        )
      : !hasPin
        ? t(
            `កំណត់លេខកូដសម្ងាត់ 4 ទៅ 6 ខ្ទង់ ដាច់ដោយឡែកសម្រាប់ ${activeFolderName}`,
            `Set an independent 4 to 6 digit PIN for ${activeFolderName}`
          )
        : t(
            `បញ្ចូលលេខ PIN របស់ ${activeFolderName} (${counts.total} វីដេអូ)`,
            `Enter PIN for ${activeFolderName} (${counts.total} videos)`
          );

    return (
      <div className="space-y-6">
        {folderDirectorySection}

        <section className="max-w-md mx-auto bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center mx-auto">
              {changingPin ? <KeyRound className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
            </div>
            <h2
              className="text-lg sm:text-xl font-bold text-[#09090B] dark:text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {title}
            </h2>
            <p className="text-xs sm:text-sm text-[#52525B] dark:text-zinc-400 leading-relaxed">
              {subtitle}
            </p>
          </div>

          <div
            className="flex items-center justify-center gap-3 py-2"
            aria-label={t(`បានបញ្ចូល ${pinInput.length} ខ្ទង់`, `${pinInput.length} digits entered`)}
          >
            {Array.from({ length: PIN_MAX_LEN }).map((_, idx) => {
              const filled = idx < pinInput.length;
              const optionalSlot = idx >= PIN_MIN_LEN;
              return (
                <div
                  key={idx}
                  className={`w-4 h-4 rounded-full border transition-colors ${
                    filled
                      ? 'bg-[#E11D48] border-[#E11D48] scale-105'
                      : optionalSlot
                        ? 'border-dashed border-zinc-300 dark:border-zinc-700 bg-transparent'
                        : 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800'
                  }`}
                />
              );
            })}
          </div>

          {pinError && (
            <p
              role="alert"
              className="text-center text-xs font-medium text-rose-600 dark:text-rose-400"
            >
              {pinError}
            </p>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                disabled={isCoolingDown}
                onClick={() => handleDigit(digit)}
                className="min-h-[52px] rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-lg font-semibold font-mono tabular-nums text-[#09090B] dark:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-95 disabled:opacity-50 transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              disabled={isCoolingDown}
              onClick={handleClear}
              className="min-h-[52px] rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-xs font-medium text-[#52525B] dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-95 disabled:opacity-50 transition-all"
            >
              {t('សម្អាត', 'Clear')}
            </button>
            <button
              type="button"
              disabled={isCoolingDown}
              onClick={() => handleDigit('0')}
              className="min-h-[52px] rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-lg font-semibold font-mono tabular-nums text-[#09090B] dark:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-95 disabled:opacity-50 transition-all"
            >
              0
            </button>
            <button
              type="button"
              disabled={isCoolingDown || pinInput.length === 0}
              onClick={handleBackspace}
              aria-label={t('លុបមួយខ្ទង់', 'Backspace')}
              className="min-h-[52px] rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-[#09090B] dark:text-white inline-flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-95 disabled:opacity-40 transition-all"
            >
              <Delete className="w-5 h-5" />
            </button>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={isCoolingDown || pinInput.length < PIN_MIN_LEN}
              onClick={() => void handleSubmitPin()}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#E11D48] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-rose-700 disabled:opacity-50 transition-colors"
            >
              <Unlock className="w-4 h-4" />
              <span>
                {isCoolingDown
                  ? t(`សូមរង់ចាំ (${cooldownSeconds}s)`, `Please wait (${cooldownSeconds}s)`)
                  : changingPin
                    ? changeStep === 'confirm'
                      ? t('រក្សាទុក PIN ថ្មី', 'Save New PIN')
                      : t('បន្ត', 'Continue')
                    : !hasPin
                      ? setupStage === 'enter'
                        ? t('បន្តបញ្ជាក់ PIN', 'Continue to Confirm PIN')
                        : t(`បង្កើត & បើក ${activeFolderName}`, `Create & Unlock ${activeFolderName}`)
                      : t(`បើក ${activeFolderName}`, `Unlock ${activeFolderName}`)}
              </span>
            </button>

            {changingPin && (
              <button
                type="button"
                onClick={() => {
                  setChangingPin(false);
                  setChangeStep('verify');
                  setNewPinDraft('');
                  setPinInput('');
                  setPinError('');
                }}
                className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 text-xs font-medium text-[#52525B] dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
              >
                {t('បោះបង់', 'Cancel')}
              </button>
            )}

            {!changingPin && hasPin && (
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 text-center">
                {!confirmResetOpen ? (
                  <button
                    type="button"
                    onClick={() => setConfirmResetOpen(true)}
                    className="text-xs text-[#52525B] dark:text-zinc-400 hover:text-[#E11D48] transition-colors"
                  >
                    {t(
                      `ភ្លេចលេខ PIN? កំណត់ ${activeFolderName} ឡើងវិញ`,
                      `Forgot PIN? Reset ${activeFolderName}`
                    )}
                  </button>
                ) : (
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 space-y-2.5 text-left">
                    <div className="flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        {t(
                          `ការកំណត់ PIN ឡើងវិញ នឹងលុបលេខសម្ងាត់ និងសម្អាតបញ្ជីក្នុង ${activeFolderName} តែប៉ុណ្ណោះ (មិនប៉ះពាល់ថតផ្សេងទៀតទេ)។`,
                          `Resetting the PIN clears the passcode and video list inside ${activeFolderName} only (other folders are untouched).`
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmResetOpen(false)}
                        className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-white dark:hover:bg-zinc-800"
                      >
                        {t('បោះបង់', 'Cancel')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          resetPrivateFolderAll(activeFolderId);
                          onResetPrivateFolder(activeFolderId);
                          setHasPinMap((prev) => ({ ...prev, [activeFolderId]: false }));
                          setConfirmResetOpen(false);
                          setPinInput('');
                          setPinError('');
                          setSetupStage('enter');
                          showToast({
                            type: 'info',
                            message: t(
                              `បានកំណត់ ${activeFolderName} ឡើងវិញ សូមបង្កើត PIN ថ្មី`,
                              `${activeFolderName} reset. Please create a new PIN.`
                            ),
                          });
                        }}
                        className="min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium bg-[#E11D48] text-white hover:bg-rose-700"
                      >
                        {t('បញ្ជាក់កំណត់ឡើងវិញ', 'Confirm Reset')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {folderDirectorySection}

      {/* Unlocked Header & Controls for Active Folder */}
      <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
              <FolderLock className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              {renaming ? (
                <form onSubmit={handleSaveRename} className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    maxLength={32}
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    placeholder={activeDef.defaultName}
                    autoFocus
                    className="min-h-[38px] px-3 py-1 rounded-lg border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-950 text-sm text-[#09090B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                  />
                  <button
                    type="submit"
                    className="min-h-[38px] px-3 py-1 rounded-lg bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{t('រក្សាទុក', 'Save')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenaming(false)}
                    className="min-h-[38px] px-2.5 py-1 rounded-lg border border-[#E4E4E7] dark:border-zinc-700 text-xs text-[#52525B] dark:text-zinc-300 inline-flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-semibold text-[#09090B] dark:text-white truncate">
                    {activeFolderName} ({t('បានបើកសោ', 'Unlocked')})
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setRenameDraft(activeFolderName);
                      setRenaming(true);
                    }}
                    title={t('កែឈ្មោះថតឯកជន', 'Rename private folder')}
                    className="min-h-[32px] px-2 py-1 rounded-lg text-xs text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1 transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{t('ប្ដូរឈ្មោះ', 'Rename')}</span>
                  </button>
                </div>
              )}
              <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5 tabular-nums">
                {t('វីដេអូឯកជន', 'Private videos')} {counts.total} · Offline {counts.offline} ({counts.offlineSizeLabel}) · Online {counts.online}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onUploadToPrivate(activeFolderId)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t('បង្ហោះចូលថតនេះ', 'Upload Here')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setChangingPin(true);
                setChangeStep('verify');
                setPinInput('');
                setPinError('');
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{t('ប្តូរលេខ PIN', 'Change PIN')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onLockFolder(activeFolderId);
                showToast({
                  type: 'info',
                  message: t(
                    `បានចាក់សោ ${activeFolderName} រួចរាល់`,
                    `${activeFolderName} locked`
                  ),
                });
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white transition-colors whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{t('ចាក់សោថតនេះ', 'Lock Folder')}</span>
            </button>
          </div>
        </div>

        {/* Private Online & Offline Filter Switcher */}
        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800">
            <button
              type="button"
              onClick={() => setNetworkFilter('all')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                networkFilter === 'all'
                  ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
              }`}
            >
              {t('ទាំងអស់', 'All')} ({counts.total})
            </button>
            <button
              type="button"
              onClick={() => setNetworkFilter('offline')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                networkFilter === 'offline'
                  ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Offline ({counts.offline})</span>
            </button>
            <button
              type="button"
              onClick={() => setNetworkFilter('online')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                networkFilter === 'online'
                  ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
              }`}
            >
              <Wifi className="w-3.5 h-3.5 text-[#E11D48]" />
              <span>Online ({counts.online})</span>
            </button>
          </div>

          <span className="inline-flex items-center gap-1.5 text-xs text-[#52525B] dark:text-zinc-400">
            {isOnline ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{t('ស្ថានភាព៖ Online', 'Status: Online')}</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>{t('ស្ថានភាព៖ Offline', 'Status: Offline')}</span>
              </>
            )}
          </span>
        </div>
      </section>

      {/* Private Videos Grid for Selected Folder */}
      {visibleVideos.length === 0 ? (
        <div className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 flex items-center justify-center mx-auto">
            <FolderLock className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-[#09090B] dark:text-white">
              {activeFolderVideos.length === 0
                ? t(
                    `មិនទាន់មានវីដេអូក្នុង ${activeFolderName} នៅឡើយទេ`,
                    `No videos in ${activeFolderName} yet`
                  )
                : t('មិនមានវីដេអូក្នុងប្រភេទនេះទេ', 'No videos match this filter')}
            </h3>
            <p className="text-xs sm:text-sm text-[#52525B] dark:text-zinc-400 leading-relaxed">
              {activeFolderVideos.length === 0
                ? t(
                    `អ្នកអាចបង្ហោះវីដេអូថ្មីផ្ទាល់ចូល ${activeFolderName} ឬចុចប៊ូតុងសោលើកាតវីដេអូណាមួយ រួចជ្រើសរើសថតនេះ។`,
                    `Upload a video directly into ${activeFolderName}, or click the lock icon on any video card to move it here.`
                  )
                : t(
                    'សាកល្បងប្តូរទៅ "ទាំងអស់" ដើម្បីមើលវីដេអូឯកជនទាំងអស់នៅក្នុងថតនេះ។',
                    'Switch back to "All" to view every private video in this folder.'
                  )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUploadToPrivate(activeFolderId)}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-2 hover:bg-rose-700 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>
              {t(`បង្ហោះវីដេអូចូល ${activeFolderName}`, `Upload to ${activeFolderName}`)}
            </span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {visibleVideos.map((video) => (
            <VideoCard
              key={video.id}
              video={video}
              isSaved={savedIds.includes(video.id)}
              isLiked={video.likedBy.includes(voterId)}
              isOffline={offlineBlobIds.has(video.id)}
              isPrivate
              watchProgress={watchProgressMap[video.id] ?? 0}
              onOpen={onOpenVideo}
              onToggleLike={onToggleLike}
              onToggleSave={onToggleSave}
              onTogglePrivate={onTogglePrivate}
              onCacheOffline={onCacheOffline}
              onShare={onShare}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}
