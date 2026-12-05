import {
  Check,
  Copy,
  Film,
  Mail,
  MessageCircle,
  Send,
  Share2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLanguage } from '../lib/i18n';
import {
  copyVideoShareLink,
  formatDuration,
  getVideoShareUrl,
  getYoutubeThumbnail,
} from '../lib/vault';
import { VideoPost } from '../types';
import { useToast } from './ToastProvider';

interface ShareVideoModalProps {
  video: VideoPost | null;
  onClose: () => void;
  onSendToMessages?: (video: VideoPost) => void;
}

export function ShareVideoModal({
  video,
  onClose,
  onSendToMessages,
}: ShareVideoModalProps) {
  const [copied, setCopied] = useState(false);
  const { showToast } = useToast();
  const { t, categoryLabel } = useLanguage();

  useEffect(() => {
    setCopied(false);
  }, [video?.id]);

  useEffect(() => {
    if (!video) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [video, onClose]);

  if (!video) return null;

  const shareUrl = getVideoShareUrl(video.id);
  const encodedUrl = encodeURIComponent(shareUrl);
  const encodedTitle = encodeURIComponent(video.title);
  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const resolvedThumbnail =
    video.thumbnailUrl ||
    (video.sourceType === 'link' ? getYoutubeThumbnail(video.videoUrl) : undefined);
  const durationLabel = formatDuration(video.durationSeconds);

  async function handleCopy() {
    if (!video) return;
    const ok = await copyVideoShareLink(video.id);
    if (ok) {
      setCopied(true);
      showToast({
        type: 'success',
        message: t('បានចម្លងតំណចែករំលែកវីដេអូ', 'Copied share link'),
      });
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      showToast({
        type: 'error',
        message: t('មិនអាចចម្លងតំណបានទេ', 'Could not copy link'),
      });
    }
  }

  async function handleNativeShare() {
    if (!video || !canNativeShare) return;
    try {
      await navigator.share({
        title: video.title,
        text: t(
          `ទស្សនាវីដេអូ "${video.title}" នៅលើ Cloud Video 2026`,
          `Watch "${video.title}" on Cloud Video 2026`
        ),
        url: shareUrl,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      await handleCopy();
    }
  }

  const platforms = [
    {
      name: 'X (x.com)',
      href: `https://x.com/intent/post?url=${encodedUrl}&text=${encodedTitle}`,
      icon: Share2,
      accent: 'text-[#09090B] dark:text-white bg-zinc-200/70 dark:bg-zinc-800',
    },
    {
      name: 'Telegram',
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedTitle}`,
      icon: Send,
      accent: 'text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/50',
    },
    {
      name: 'Facebook',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      icon: Share2,
      accent: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50',
    },
    {
      name: 'WhatsApp',
      href: `https://wa.me/?text=${encodedTitle}%20${encodedUrl}`,
      icon: MessageCircle,
      accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50',
    },
    {
      name: 'Email',
      href: `mailto:?subject=${encodedTitle}&body=${encodedTitle}%0A${encodedUrl}`,
      icon: Mail,
      accent: 'text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={t(`ចែករំលែកវីដេអូ ${video.title}`, `Share video ${video.title}`)}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E4E4E7] dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#09090B] dark:text-white">
                {t('ចែករំលែកវីដេអូ', 'Share Video')}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-zinc-400">
                {t(
                  'ផ្ញើតំណទស្សនាផ្ទាល់ទៅកាន់មិត្តភក្តិ ឬបណ្តាញសង្គម',
                  'Send direct watch link to friends or social apps'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('បិទផ្ទាំងចែករំលែក', 'Close share dialog')}
            className="w-9 h-9 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Video Preview Card */}
          <div className="flex items-center gap-3 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-[#E4E4E7] dark:border-zinc-800">
            <div className="w-20 aspect-video rounded-lg bg-zinc-900 overflow-hidden shrink-0 relative flex items-center justify-center">
              {resolvedThumbnail ? (
                <img
                  src={resolvedThumbnail}
                  alt={video.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <Film className="w-5 h-5 text-zinc-400" />
              )}
              {durationLabel && (
                <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-white leading-none">
                  {durationLabel}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#09090B] dark:text-white line-clamp-2 leading-snug">
                {video.title}
              </p>
              <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5 truncate">
                {video.authorName} · {categoryLabel(video.category)}
              </p>
            </div>
          </div>

          {/* Send to Video Messages Hub */}
          {onSendToMessages && (
            <button
              type="button"
              onClick={() => {
                onSendToMessages(video);
                onClose();
              }}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-[#E11D48]/30 bg-rose-50/70 dark:bg-rose-950/30 text-[#E11D48] dark:text-rose-400 text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-rose-100/80 dark:hover:bg-rose-950/60 transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span>{t('ផ្ញើចូលកន្លែងសារវីដេអូ', 'Send to Video Messages')}</span>
            </button>
          )}

          {/* Native Share (Android / iOS / supported browsers) */}
          {canNativeShare && (
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-rose-700 transition-colors"
            >
              <Share2 className="w-4 h-4" />
              <span>{t('ចែករំលែកតាមកម្មវិធីលើឧបករណ៍', 'Share via device apps')}</span>
            </button>
          )}

          {/* Social & Messaging Platforms */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-[#52525B] dark:text-zinc-400">
              {t('ចែករំលែកទៅកាន់៖', 'Share to:')}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {platforms.map((p) => {
                const Icon = p.icon;
                return (
                  <a
                    key={p.name}
                    href={p.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-950/60 hover:bg-zinc-50 dark:hover:bg-zinc-800 flex flex-col items-center justify-center gap-1.5 transition-colors"
                  >
                    <span
                      className={`w-9 h-9 rounded-full inline-flex items-center justify-center ${p.accent}`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="text-xs font-medium text-[#09090B] dark:text-zinc-200">
                      {p.name}
                    </span>
                  </a>
                );
              })}
            </div>
          </div>

          {/* Direct Share URL Copy Box */}
          <div className="space-y-1.5">
            <label
              htmlFor="share-video-url-input"
              className="block text-xs font-medium text-[#52525B] dark:text-zinc-400"
            >
              {t('តំណចែករំលែកផ្ទាល់', 'Direct share link')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="share-video-url-input"
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 text-xs font-mono bg-zinc-50 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
              <button
                type="button"
                onClick={() => void handleCopy()}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  copied
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] hover:bg-zinc-800 dark:hover:bg-white'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>{t('បានចម្លង', 'Copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>{t('ចម្លងតំណ', 'Copy')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
