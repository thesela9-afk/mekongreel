import {
  Bookmark,
  Check,
  Download,
  Film,
  HardDriveDownload,
  Heart,
  Loader2,
  Lock,
  MessageSquare,
  Play,
  Share2,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useState } from 'react';
import { VideoPost } from '../types';
import { useToast } from './ToastProvider';
import { useLanguage } from '../lib/i18n';
import {
  downloadVideoWithProgress,
  formatDuration,
  formatFileSize,
  getYoutubeThumbnail,
  is18mhUrl,
  VideoDownloadError,
} from '../lib/vault';

interface VideoCardProps {
  video: VideoPost;
  isSaved: boolean;
  isLiked: boolean;
  isOffline?: boolean;
  isPrivate?: boolean;
  featured?: boolean;
  watchProgress?: number;
  onOpen: (video: VideoPost) => void;
  onToggleLike: (videoId: string) => void;
  onToggleSave: (videoId: string) => void;
  onTogglePrivate?: (videoId: string) => void;
  onCacheOffline?: (video: VideoPost) => Promise<void> | void;
  onShare: (video: VideoPost) => void;
  onDelete: (videoId: string) => Promise<void> | void;
}

export function VideoCard({
  video,
  isSaved,
  isLiked,
  isOffline = false,
  isPrivate = false,
  featured = false,
  watchProgress = 0,
  onOpen,
  onToggleLike,
  onToggleSave,
  onTogglePrivate,
  onCacheOffline,
  onShare,
  onDelete,
}: VideoCardProps) {
  const [thumbError, setThumbError] = useState(false);
  const [videoPreviewError, setVideoPreviewError] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [cachingOffline, setCachingOffline] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { showToast } = useToast();
  const { t, categoryLabel, formatTime } = useLanguage();

  const resolvedThumbnail =
    video.thumbnailUrl ||
    (video.sourceType === 'link' ? getYoutubeThumbnail(video.videoUrl) : undefined);
  const durationLabel = formatDuration(video.durationSeconds);
  const clampedProgress = Math.min(100, Math.max(0, Math.round(watchProgress)));

  const canRenderVideoElement =
    (video.sourceType !== 'link' || video.embedProvider === 'direct') &&
    !videoPreviewError;

  const providerLabel =
    video.sourceType === 'link'
      ? video.embedProvider === 'youtube'
        ? 'YouTube'
        : video.embedProvider === 'vimeo'
          ? 'Vimeo'
          : video.embedProvider === 'google_drive'
            ? 'Google Drive'
            : video.embedProvider === 'x'
              ? 'X (x.com)'
              : video.embedProvider === 'spankbang'
                ? 'SpankBang'
                : video.embedProvider === 'pornhub'
                  ? 'Pornhub'
                  : t('តំណវីដេអូ', 'Video Link')
      : null;

  return (
    <article
      className={`group flex flex-col bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl overflow-hidden transition-colors duration-200 hover:border-zinc-400 dark:hover:border-zinc-700 ${
        featured ? 'md:col-span-2' : ''
      }`}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpen(video)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen(video);
          }
        }}
        aria-label={t(`ចាក់វីដេអូ ${video.title}`, `Play video ${video.title}`)}
        className="relative aspect-video w-full bg-zinc-950 overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
      >
        {resolvedThumbnail && !thumbError ? (
          <img
            src={resolvedThumbnail}
            alt={video.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setThumbError(true)}
            className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
          />
        ) : canRenderVideoElement ? (
          <video
            src={video.videoUrl}
            muted
            playsInline
            preload="none"
            onError={() => setVideoPreviewError(true)}
            className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-950 flex flex-col items-center justify-center p-6 text-center">
            <Film className="w-8 h-8 text-zinc-400 mb-2" strokeWidth={1.5} />
            {providerLabel && (
              <span className="text-[11px] font-medium text-zinc-400 mb-1">
                {providerLabel}
              </span>
            )}
            <span className="text-sm font-medium text-zinc-200 line-clamp-2 max-w-xs">
              {video.title}
            </span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent opacity-80 group-hover:opacity-95 transition-opacity duration-200" />

        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full bg-white/95 text-[#09090B] flex items-center justify-center shadow-lg transition-transform duration-200 group-hover:scale-110">
            <Play className="w-5 h-5 fill-current ml-0.5" />
          </div>
        </div>

        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2 text-xs text-white/90">
          <span className="truncate font-medium">
            {video.authorName}
          </span>
          {durationLabel && (
            <span className="font-mono tabular-nums bg-black/75 px-2 py-0.5 rounded text-[11px] text-white shrink-0">
              {durationLabel}
            </span>
          )}
        </div>
      </div>

      <div className="p-5 flex-1 flex flex-col justify-between gap-4">
        <div>
          <div className="flex items-center flex-wrap gap-2 text-xs text-[#52525B] dark:text-zinc-400 mb-2">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              {categoryLabel(video.category)}
            </span>
            {providerLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span>{providerLabel}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{formatTime(video.createdAt)}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {video.views} {t('ទស្សនា', 'views')}
            </span>
            {video.fileSize && video.fileSize > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatFileSize(video.fileSize)}
                </span>
              </>
            ) : null}
            <span aria-hidden="true">·</span>
            <span
              className={
                isOffline
                  ? 'font-medium text-emerald-600 dark:text-emerald-400'
                  : 'text-zinc-500 dark:text-zinc-400'
              }
            >
              {isOffline ? 'Offline' : 'Online'}
            </span>
            {clampedProgress > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums font-medium text-[#E11D48] dark:text-rose-400">
                  {t(`បានមើល ${clampedProgress}%`, `${clampedProgress}% watched`)}
                </span>
              </>
            )}
          </div>

          <h3 className="text-base font-semibold text-[#09090B] dark:text-white leading-snug line-clamp-2">
            <button
              type="button"
              onClick={() => onOpen(video)}
              className="text-left hover:text-[#E11D48] transition-colors focus-visible:outline-none focus-visible:underline"
            >
              {video.title}
            </button>
          </h3>

          {video.description && (
            <p className="mt-1.5 text-sm text-[#52525B] dark:text-zinc-400 line-clamp-2 leading-relaxed">
              {video.description}
            </p>
          )}
        </div>

        <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onToggleLike(video.id)}
              aria-label={t('ចូលចិត្តវីដេអូ', 'Like video')}
              className={`min-h-[38px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] ${
                isLiked
                  ? 'text-[#E11D48] bg-rose-50 dark:bg-rose-950/50'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800'
              }`}
            >
              <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
              <span className="tabular-nums">{video.likes}</span>
            </button>

            <button
              type="button"
              onClick={() => onOpen(video)}
              aria-label={t('មើលមតិយោបល់', 'View comments')}
              className="min-h-[38px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
            >
              <MessageSquare className="w-4 h-4" />
              <span className="tabular-nums">{video.comments.length}</span>
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={downloading}
              onClick={async () => {
                setDownloadErr(null);
                setDownloading(true);
                setDownloadProgress(5);
                try {
                  await downloadVideoWithProgress({
                    videoId: video.id,
                    sourceType: video.sourceType,
                    externalUrl: video.videoUrl,
                    sourcePageUrl: video.videoUrl,
                    refererUrl: is18mhUrl(video.videoUrl)
                      ? 'https://18mh.net/'
                      : undefined,
                    title: video.title,
                    mimeType: video.mimeType,
                    onProgress: (pct) => setDownloadProgress(pct),
                  });
                  showToast({
                    type: 'success',
                    message: t('បានទាញយកវីដេអូដោយជោគជ័យ', 'Video downloaded successfully'),
                  });
                } catch (err) {
                  const msg =
                    err instanceof VideoDownloadError
                      ? err.message
                      : t('មិនអាចទាញយកបានទេ', 'Could not download video');
                  setDownloadErr(msg);
                  showToast({ type: 'error', message: msg });
                } finally {
                  setDownloading(false);
                }
              }}
              aria-label={t('ទាញយកវីដេអូ', 'Download video')}
              className="min-h-[38px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
            >
              {downloading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="tabular-nums">
                    {downloadProgress > 0 ? `${downloadProgress}%` : '...'}
                  </span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>{t('យក', 'Get')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onShare(video)}
              aria-label={t('ចែករំលែកវីដេអូ', 'Share video')}
              title={t('ចែករំលែកវីដេអូ', 'Share video')}
              className="min-h-[38px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
            >
              <Share2 className="w-4 h-4" />
              <span className="hidden sm:inline">{t('ចែករំលែក', 'Share')}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleSave(video.id)}
              aria-label={isSaved ? t('ដកចេញពីកន្លែងសេវវីដេអូ', 'Remove from saved') : t('សេវវីដេអូទុក', 'Save video')}
              title={isSaved ? t('បានសេវវីដេអូរួចហើយ', 'Saved in vault') : t('សេវវីដេអូទុកកុំឱ្យបាត់', 'Save video permanently')}
              className={`min-h-[38px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] ${
                isSaved
                  ? 'text-[#09090B] dark:text-white bg-zinc-100 dark:bg-zinc-800'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
              <span className="hidden sm:inline">
                {isSaved ? t('បានសេវ', 'Saved') : t('សេវវីដេអូ', 'Save')}
              </span>
            </button>

            {onCacheOffline &&
              (video.sourceType !== 'link' || video.embedProvider === 'direct') && (
                <button
                  type="button"
                  disabled={cachingOffline || isOffline}
                  onClick={async () => {
                    if (isOffline || cachingOffline) return;
                    setCachingOffline(true);
                    try {
                      await onCacheOffline(video);
                    } finally {
                      setCachingOffline(false);
                    }
                  }}
                  aria-label={isOffline ? t('មានសម្រាប់ Offline រួចហើយ', 'Available offline') : t('រក្សាទុកមើល Offline', 'Save for offline')}
                  title={isOffline ? t('អាចចាក់បានដោយគ្មានអ៊ីនធឺណិត (Offline)', 'Ready for offline playback') : t('រក្សាទុកមើល Offline', 'Save for offline')}
                  className={`min-w-[38px] min-h-[38px] px-2 inline-flex items-center justify-center gap-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] ${
                    isOffline
                      ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40'
                      : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  {cachingOffline ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : isOffline ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <HardDriveDownload className="w-4 h-4" />
                  )}
                </button>
              )}

            {onTogglePrivate && (
              <button
                type="button"
                onClick={() => onTogglePrivate(video.id)}
                aria-label={isPrivate ? t('ដកចេញពី Private Folder', 'Remove from Private Folder') : t('ដាក់ចូល Private Folder', 'Move to Private Folder')}
                title={isPrivate ? t('ដកចេញពី Private Folder', 'Manage Private Folder') : t('ដាក់ចូល Private Folder (ចាក់សោ PIN)', 'Lock in Private Folder (PIN)')}
                className={`min-w-[38px] min-h-[38px] px-2 inline-flex items-center justify-center rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] ${
                  isPrivate
                    ? 'text-[#E11D48] bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-950/70'
                    : 'text-[#52525B] dark:text-zinc-400 hover:text-[#E11D48] hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                {isPrivate ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              </button>
            )}

            {video.isOwner && (
              <button
                type="button"
                onClick={() => setConfirmDelete((prev) => !prev)}
                aria-label={t('លុបវីដេអូ', 'Delete video')}
                title={t('លុបវីដេអូ', 'Delete video')}
                className={`min-w-[38px] min-h-[38px] px-2 inline-flex items-center justify-center rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] ${
                  confirmDelete
                    ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50'
                    : 'text-[#52525B] dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                }`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {video.isOwner && confirmDelete && (
          <div className="pt-2.5 border-t border-rose-100 dark:border-rose-950/60 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {t('លុបវីដេអូនេះមែនទេ?', 'Delete this video?')}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true);
                  try {
                    await onDelete(video.id);
                  } finally {
                    setDeleting(false);
                    setConfirmDelete(false);
                  }
                }}
                className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium bg-[#E11D48] text-white hover:bg-rose-700 disabled:opacity-60 inline-flex items-center gap-1 transition-colors"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{deleting ? t('កំពុងលុប...', 'Deleting...') : t('បញ្ជាក់ការលុប', 'Confirm Delete')}</span>
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(false)}
                className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-60 transition-colors"
              >
                {t('បោះបង់', 'Cancel')}
              </button>
            </div>
          </div>
        )}

        {downloadErr && (
          <p className="text-[11px] text-rose-600 dark:text-rose-400 leading-snug">{downloadErr}</p>
        )}
      </div>

      {/* Bottom Watch Progress Indicator */}
      <div
        role="progressbar"
        aria-label={t('វឌ្ឍនភាពការទស្សនា', 'Watch progress')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clampedProgress}
        title={t(`បានទស្សនា ${clampedProgress}%`, `${clampedProgress}% watched`)}
        className="h-1.5 w-full bg-zinc-200/80 dark:bg-zinc-800 overflow-hidden"
      >
        <div
          className="h-full bg-[#E11D48] transition-[width] duration-300 ease-out"
          style={{ width: `${clampedProgress}%` }}
        />
      </div>
    </article>
  );
}
