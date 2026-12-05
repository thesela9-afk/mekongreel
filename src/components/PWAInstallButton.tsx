import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useLanguage } from '../lib/i18n';
import {
  copyTextToClipboard,
  formatFileSize,
  getCreatorToken,
  getPublicAppOrigin,
  isRunningInAndroidApk,
} from '../lib/vault';
import { useToast } from './ToastProvider';

interface ApkStatusResponse {
  available: boolean;
  fileName?: string;
  version?: string;
  size?: number;
  uploadedAt?: string;
  downloadUrl?: string;
  minSdk?: number;
  targetSdk?: number;
}

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [modalOpen, setModalOpen] = useState(false);
  const [apkStatus, setApkStatus] = useState<ApkStatusResponse>({ available: false });
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const { showToast } = useToast();
  const { t } = useLanguage();
  const insideNativeApk = isRunningInAndroidApk();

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
    if (insideNativeApk) return;
    void fetchApkStatus();
  }, [fetchApkStatus, insideNativeApk]);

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

  // Inside the installed native Android APK, behave cleanly like a native app without download nags
  if (insideNativeApk) {
    return null;
  }

  async function handleCopyUrl(url: string, successMessage: string) {
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedLink(true);
      showToast({ type: 'success', message: successMessage });
      window.setTimeout(() => setCopiedLink(false), 2000);
    } else {
      showToast({
        type: 'error',
        message: t('មិនអាចចម្លងតំណបានទេ', 'Could not copy link'),
      });
    }
  }

  const appOrigin = getPublicAppOrigin();
  const directApkUrl = `${appOrigin}/download/cloud-video-2026.apk`;
  const publicDownloadUrl = `${appOrigin}/?view=download`;

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        aria-label={t('ទាញយក APK', 'Download APK')}
        title={t('ទាញយក Cloud Video 2026 APK', 'Download Cloud Video 2026 APK')}
        className="min-h-[40px] px-2.5 sm:px-3 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
      >
        <Download className="w-4 h-4 text-[#E11D48] shrink-0" />
        <span className="sm:hidden">APK</span>
        <span className="hidden sm:inline">{t('ទាញយក APK', 'Get APK')}</span>
      </button>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={t('ទាញយកកម្មវិធី Cloud Video 2026 APK', 'Download Cloud Video 2026 APK')}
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
                    {t('Cloud Video 2026 — កម្មវិធី Android APK', 'Cloud Video 2026 — Android APK')}
                  </h2>
                  <p className="text-xs text-[#52525B] dark:text-zinc-400">
                    {t(
                      'ដំណើរការពេញលេញលើ Android 7.0, Android 8.0 និងកំណែថ្មីជាងនេះ',
                      'Full standalone app for Android 7.0, 8.0 and newer'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={t('បិទ', 'Close')}
                className="w-9 h-9 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Primary Native APK Card */}
              {loadingStatus && !apkStatus.available ? (
                <div className="p-4 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 flex items-center gap-2.5 text-xs text-[#52525B] dark:text-zinc-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {t(
                      'កំពុងរៀបចំឯកសារ Cloud-Video-2026.apk...',
                      'Preparing Cloud-Video-2026.apk...'
                    )}
                  </span>
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-[#09090B] dark:text-white">
                        {apkStatus.fileName || 'Cloud-Video-2026.apk'}
                      </p>
                      <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5 tabular-nums">
                        {t('កំណែ', 'Version')} {apkStatus.version || '1.4.0'}
                        {apkStatus.size ? ` · ${formatFileSize(apkStatus.size)}` : ''} · Android 7.0 &amp; 8.0+ (API {apkStatus.minSdk || 24}+)
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium shrink-0">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Signed APK</span>
                    </span>
                  </div>

                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-[#52525B] dark:text-zinc-300">
                    <li>• {t('ផ្ទាំងស្វាគមន៍ & របារដំណើរការពេញអេក្រង់', 'Splash screen & fullscreen progress')}</li>
                    <li>• {t('ទាញយកវីដេអូ 18mh, បណ្ដាញសង្គម និងឯកសារ', 'Download 18mh, social videos & files')}</li>
                    <li>• {t('ចាក់វីដេអូពេញអេក្រង់ដោយមិនរលត់អេក្រង់', 'Wake-lock fullscreen video playback')}</li>
                    <li>• {t('បង្ហោះវីដេអូទំហំធំដល់ 1000GB គ្រប់ប្រភេទ', 'Chunked uploads up to 1000GB')}</li>
                  </ul>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href={apkStatus.downloadUrl || '/api/app/apk/download'}
                      download={apkStatus.fileName || 'Cloud-Video-2026.apk'}
                      className="flex-1 min-h-[42px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-rose-700 transition-colors"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>{t('ទាញយក Cloud-Video-2026.apk', 'Download Cloud-Video-2026.apk')}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyUrl(
                          directApkUrl,
                          t('បានចម្លងតំណដោនឡូត APK', 'Copied APK download link')
                        )
                      }
                      className="min-h-[42px] px-3 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors"
                    >
                      {copiedLink ? (
                        <Check className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                      <span>{t('ចម្លងតំណ APK', 'Copy APK link')}</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-[#52525B] dark:text-zinc-400 leading-relaxed">
                    {t(
                      'ក្រោយពេលដោនឡូតរួច សូមចុចលើឯកសារ Cloud-Video-2026.apk រួចអនុញ្ញាត "Unknown sources" (Android 7) ឬ "Install unknown apps" (Android 8+) ដើម្បីដំឡើង។',
                      'After downloading, tap Cloud-Video-2026.apk and allow "Unknown sources" (Android 7) or "Install unknown apps" (Android 8+) to install.'
                    )}
                  </p>
                </div>
              )}

              {/* Compact iPhone / Chrome Quick Install Option */}
              <div className="p-4 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950/60 space-y-2.5">
                <div>
                  <h3 className="text-xs font-semibold text-[#09090B] dark:text-white">
                    {isIOS
                      ? t('សម្រាប់ iPhone / iPad (បន្ថែមលើ Home Screen)', 'For iPhone / iPad (Add to Home Screen)')
                      : t(
                          'ជម្រើសបន្ថែមលើអេក្រង់ដើម Chrome (គ្មានទាញយកឯកសារ)',
                          'Quick Chrome Home Screen Install (No file download)'
                        )}
                  </h3>
                </div>

                {isInstalled ? (
                  <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    {t(
                      'អ្នកកំពុងប្រើប្រាស់ Cloud Video 2026 ក្នុងទម្រង់ App រួចហើយ។',
                      'You are already using Cloud Video 2026 as an installed app.'
                    )}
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
                          message: t(
                            'បានដំឡើងកម្មវិធី Cloud Video 2026 ដោយជោគជ័យ',
                            'Cloud Video 2026 installed successfully'
                          ),
                        });
                      }
                    }}
                    className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center justify-center gap-2 hover:bg-zinc-800 dark:hover:bg-white transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>{t('បន្ថែមកម្មវិធីលើអេក្រង់ដើម', 'Add to Home Screen')}</span>
                  </button>
                ) : isIOS ? (
                  <p className="text-xs text-[#52525B] dark:text-zinc-300 leading-relaxed">
                    {t(
                      'នៅក្នុង Safari សូមចុច Share រួចជ្រើស Add to Home Screen ។',
                      'In Safari, tap Share and choose Add to Home Screen.'
                    )}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyUrl(
                          publicDownloadUrl,
                          t('បានចម្លងតំណទាញយកសាធារណៈ', 'Copied public download link')
                        )
                      }
                      className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-100 inline-flex items-center justify-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#E11D48]" />
                      <span>{t('ចម្លងតំណទាញយកសាធារណៈ', 'Copy public link')}</span>
                    </button>
                    <a
                      href={appOrigin}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t('បើកផ្ទាំងពេញ', 'Open full tab')}</span>
                    </a>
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
