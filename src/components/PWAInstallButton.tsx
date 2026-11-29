import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Loader2,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { copyTextToClipboard, formatFileSize, getCreatorToken } from '../lib/vault';
import { useToast } from './ToastProvider';

interface ApkStatusResponse {
  available: boolean;
  fileName?: string;
  version?: string;
  size?: number;
  uploadedAt?: string;
  downloadUrl?: string;
  isOwner?: boolean;
}

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);
  const [apkStatus, setApkStatus] = useState<ApkStatusResponse>({ available: false });
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [showBuilderSection, setShowBuilderSection] = useState(false);
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [apkVersion, setApkVersion] = useState('1.0.0');
  const [uploadingApk, setUploadingApk] = useState(false);
  const [deletingApk, setDeletingApk] = useState(false);
  const [uploadError, setUploadError] = useState('');

  const { showToast } = useToast();

  const fetchApkStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/app/apk', {
        headers: { 'x-creator-token': getCreatorToken() },
      });
      if (res.ok) {
        const data = (await res.json()) as ApkStatusResponse;
        setApkStatus(data);
      }
    } catch {
      // Non-blocking status check
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchApkStatus();
  }, [fetchApkStatus]);

  useEffect(() => {
    if (!modalOpen) return;
    void fetchApkStatus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [modalOpen, fetchApkStatus]);

  async function handleCopyUrl(url: string, successMessage: string) {
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedLink(true);
      showToast({ type: 'success', message: successMessage });
      window.setTimeout(() => setCopiedLink(false), 2000);
    } else {
      showToast({ type: 'error', message: 'មិនអាចចម្លងតំណបានទេ' });
    }
  }

  async function handleUploadApk(e: FormEvent) {
    e.preventDefault();
    if (!apkFile) {
      setUploadError('សូមជ្រើសរើសឯកសារ .apk ជាមុនសិន');
      return;
    }
    setUploadError('');
    setUploadingApk(true);
    try {
      const formData = new FormData();
      formData.append('apk', apkFile);
      formData.append('version', apkVersion.trim() || '1.0.0');
      formData.append('creatorToken', getCreatorToken());

      const res = await fetch('/api/app/apk', {
        method: 'POST',
        headers: { 'x-creator-token': getCreatorToken() },
        body: formData,
      });
      const data = (await res.json()) as ApkStatusResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'មិនអាចផ្ទុកឡើង APK បានទេ');
      }
      setApkStatus(data);
      setApkFile(null);
      setShowBuilderSection(false);
      showToast({
        type: 'success',
        message: 'បានផ្ទុកឡើង MekongReel.apk ដោយជោគជ័យ! អ្នកប្រើប្រាស់អាចដោនឡូតបានហើយ។',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'មានបញ្ហាក្នុងការផ្ទុកឡើង APK';
      setUploadError(msg);
      showToast({ type: 'error', message: msg });
    } finally {
      setUploadingApk(false);
    }
  }

  async function handleDeleteApk() {
    setDeletingApk(true);
    try {
      const res = await fetch('/api/app/apk', {
        method: 'DELETE',
        headers: { 'x-creator-token': getCreatorToken() },
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'មិនអាចលុប APK បានទេ');
      }
      setApkStatus({ available: false });
      showToast({ type: 'info', message: 'បានលុបឯកសារ APK ចេញពីម៉ាស៊ីនមេ' });
    } catch (err) {
      showToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'មិនអាចលុប APK បានទេ',
      });
    } finally {
      setDeletingApk(false);
    }
  }

  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const directApkUrl = `${appOrigin}/download/mekongreel.apk`;
  const publicDownloadUrl = `${appOrigin}/?view=download`;

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        aria-label="ទាញយក App ឬ APK"
        title="ទាញយក App / APK"
        className="min-h-[40px] px-2.5 sm:px-3 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
      >
        {apkStatus.available ? (
          <Download className="w-4 h-4 text-[#E11D48] shrink-0" />
        ) : (
          <Smartphone className="w-4 h-4 text-[#E11D48] shrink-0" />
        )}
        <span className="sm:hidden">APK</span>
        <span className="hidden sm:inline">
          {apkStatus.available ? 'ទាញយក APK' : 'ទាញយក App / APK'}
        </span>
      </button>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="ទាញយក និងដំឡើងកម្មវិធី MekongReel"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 shadow-2xl overflow-hidden my-auto">
            {/* Header */}
            <div className="px-5 py-4 border-b border-[#E4E4E7] dark:border-zinc-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#09090B] dark:text-white">
                    ទាញយក MekongReel សម្រាប់ទូរស័ព្ទ
                  </h2>
                  <p className="text-xs text-[#52525B] dark:text-zinc-400">
                    ដំឡើងលើ Android (APK / WebAPK) ឬ iPhone
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="បិទ"
                className="w-9 h-9 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Section 1: Direct APK Download if hosted */}
              {loadingStatus && !apkStatus.available ? (
                <div className="p-4 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 flex items-center gap-2.5 text-xs text-[#52525B] dark:text-zinc-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>កំពុងពិនិត្យឯកសារ APK...</span>
                </div>
              ) : apkStatus.available ? (
                <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#09090B] dark:text-white">
                        {apkStatus.fileName || 'MekongReel.apk'}
                      </p>
                      <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5 tabular-nums">
                        កំណែ {apkStatus.version || '1.0.0'} ·{' '}
                        {formatFileSize(apkStatus.size)} · Android 7.0+
                      </p>
                    </div>
                    {apkStatus.isOwner && (
                      <button
                        type="button"
                        disabled={deletingApk}
                        onClick={handleDeleteApk}
                        title="លុបឯកសារ APK"
                        className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={apkStatus.downloadUrl || '/api/app/apk/download'}
                      download={apkStatus.fileName || 'MekongReel.apk'}
                      className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-rose-700 transition-colors"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>ទាញយក MekongReel.apk</span>
                    </a>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyUrl(
                          directApkUrl,
                          'បានចម្លងតំណដោនឡូត APK'
                        )
                      }
                      className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
                    >
                      {copiedLink ? (
                        <Check className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                      <span>ចម្លងតំណ APK</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-[#52525B] dark:text-zinc-400 leading-relaxed">
                    ក្រោយពេលដោនឡូតរួច សូមចុចលើឯកសារ <strong>MekongReel.apk</strong> រួចអនុញ្ញាត
                    &quot;Install unknown apps&quot; ដើម្បីដំឡើងលើទូរស័ព្ទ Android ។
                  </p>
                </div>
              ) : null}

              {/* Section 2: Instant App Install on Android/iOS (WebAPK / PWA) */}
              <div className="p-4 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950/60 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#09090B] dark:text-white">
                      {isIOS
                        ? 'ដំឡើងលើ iPhone / iPad'
                        : 'ដំឡើងភ្លាមលើ Android (WebAPK App)'}
                    </h3>
                    <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5 leading-relaxed">
                      ប្រើប្រាស់ពេញអេក្រង់ដូចកម្មវិធី APK ដោយមិនបាច់ចាំទាញយកឯកសារធំ។
                    </p>
                  </div>
                </div>

                {isInstalled ? (
                  <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    អ្នកកំពុងប្រើប្រាស់ MekongReel ក្នុងទម្រង់ App រួចហើយ។
                  </p>
                ) : isInstallable ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const accepted = await install();
                      if (accepted) {
                        setModalOpen(false);
                        showToast({
                          type: 'success',
                          message: 'បានដំឡើងកម្មវិធី MekongReel ដោយជោគជ័យ',
                        });
                      }
                    }}
                    className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-zinc-800 dark:hover:bg-white transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>ដំឡើងកម្មវិធីលើទូរស័ព្ទឥឡូវនេះ</span>
                  </button>
                ) : isIOS ? (
                  <ol className="space-y-1.5 text-xs text-[#52525B] dark:text-zinc-300 list-decimal list-inside leading-relaxed">
                    <li>
                      ចុចប៊ូតុង <strong className="text-[#09090B] dark:text-white">Share</strong> នៅក្នុង Safari toolbar ។
                    </li>
                    <li>
                      រំកិលចុះក្រោម រួចចុច <strong className="text-[#09090B] dark:text-white">Add to Home Screen</strong> ។
                    </li>
                  </ol>
                ) : (
                  <div className="space-y-2.5">
                    <ol className="space-y-1.5 text-xs text-[#52525B] dark:text-zinc-300 list-decimal list-inside leading-relaxed">
                      <li>
                        បើកតំណកម្មវិធីខាងក្រោមក្នុង <strong className="text-[#09090B] dark:text-white">Google Chrome</strong> លើទូរស័ព្ទ Android ។
                      </li>
                      <li>
                        ចុចម៉ឺនុយ (⋮) រួចជ្រើស <strong className="text-[#09090B] dark:text-white">Install app</strong> ឬ <strong className="text-[#09090B] dark:text-white">Add to Home screen</strong> ។
                      </li>
                    </ol>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyUrl(appOrigin, 'បានចម្លងតំណកម្មវិធី MekongReel')
                        }
                        className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-100 inline-flex items-center justify-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap"
                      >
                        {copiedLink ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>ចម្លងតំណ App</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyUrl(
                            publicDownloadUrl,
                            'បានចម្លងតំណទាញយកសាធារណៈ (Google / Web)'
                          )
                        }
                        className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-100 inline-flex items-center justify-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5 text-[#E11D48]" />
                        <span>ចម្លងតំណទាញយកសាធារណៈ</span>
                      </button>
                      <a
                        href={appOrigin}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>បើកផ្ទាំងពេញ</span>
                      </a>
                    </div>
                  </div>
                )}
              </div>

              {/* Section 3: Build & Upload Real .apk Package */}
              <div className="rounded-xl border border-[#E4E4E7] dark:border-zinc-800 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowBuilderSection((prev) => !prev)}
                  className="w-full px-4 py-3 text-left flex items-center justify-between gap-2 text-xs font-semibold text-[#09090B] dark:text-white hover:bg-zinc-50 dark:hover:bg-zinc-800/60 transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <FileCode2 className="w-4 h-4 text-[#E11D48]" />
                    <span>
                      {apkStatus.available
                        ? 'គ្រប់គ្រង / ជំនួសឯកសារ .apk លើម៉ាស៊ីនមេ'
                        : 'បង្កើត និងដាក់ឯកសារ .apk ឱ្យគេដោនឡូត'}
                    </span>
                  </span>
                  <span className="text-[#52525B] dark:text-zinc-400">
                    {showBuilderSection ? 'បិទ' : 'បើក'}
                  </span>
                </button>

                {showBuilderSection && (
                  <div className="px-4 pb-4 pt-2 border-t border-[#E4E4E7] dark:border-zinc-800 space-y-4">
                    <div className="space-y-2">
                      <p className="text-xs text-[#52525B] dark:text-zinc-400 leading-relaxed">
                        ទាញយកគម្រោង Android Studio ឬប្រើ PWABuilder ដើម្បីបង្កើតឯកសារ <code>MekongReel.apk</code> រួចផ្ទុកឡើងនៅទីនេះ ដើម្បីឱ្យអ្នកប្រើប្រាស់គ្រប់គ្នាដោនឡូតដោយចុចតែម្តង។
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href="/api/app/android-project.zip"
                          download="MekongReel-Android-Project.zip"
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-100 inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                        >
                          <Download className="w-3.5 h-3.5 text-[#E11D48]" />
                          <span>ទាញយក Android Project (.zip)</span>
                        </a>
                        <a
                          href={`https://www.pwabuilder.com/reportcard?site=${encodeURIComponent(appOrigin)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-100 inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>បង្កើតតាម PWABuilder</span>
                        </a>
                      </div>
                    </div>

                    <form
                      onSubmit={handleUploadApk}
                      className="pt-3 border-t border-zinc-100 dark:border-zinc-800 space-y-3"
                    >
                      <p className="text-xs font-semibold text-[#09090B] dark:text-white">
                        ផ្ទុកឡើងឯកសារ .apk ដែលបាន Build រួច
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="file"
                          accept=".apk,application/vnd.android.package-archive"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            setApkFile(f);
                            setUploadError('');
                          }}
                          className="sm:col-span-2 text-xs text-[#52525B] dark:text-zinc-300 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-zinc-100 dark:file:bg-zinc-800 file:text-[#09090B] dark:file:text-zinc-100 hover:file:bg-zinc-200 dark:hover:file:bg-zinc-700"
                        />
                        <input
                          type="text"
                          value={apkVersion}
                          onChange={(e) => setApkVersion(e.target.value)}
                          placeholder="កំណែ (1.0.0)"
                          maxLength={20}
                          className="px-3 py-1.5 text-xs bg-white dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                        />
                      </div>

                      {uploadError && (
                        <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                          {uploadError}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={uploadingApk || !apkFile}
                        className="w-full min-h-[38px] px-3.5 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-rose-700 disabled:opacity-50 transition-colors"
                      >
                        {uploadingApk ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>កំពុងផ្ទុកឡើង APK...</span>
                          </>
                        ) : (
                          <>
                            <Upload className="w-4 h-4" />
                            <span>ដាក់បង្ហោះ MekongReel.apk</span>
                          </>
                        )}
                      </button>
                    </form>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
