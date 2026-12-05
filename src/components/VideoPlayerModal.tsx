import {
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Gauge,
  GripHorizontal,
  Heart,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Send,
  Share2,
  SlidersHorizontal,
  Trash2,
  Unlock,
  User,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useLanguage } from '../lib/i18n';
import {
  addVideoTimestamp,
  copyVideoShareLink,
  downloadVideoWithProgress,
  formatDuration,
  formatFileSize,
  formatTimestamp,
  getCreatorToken,
  getLocalVaultEntry,
  getSavedAuthorName,
  getVaultBlobObjectUrl,
  getVideoTimestamps,
  getVideoWatchProgress,
  is18mhUrl,
  parseTimestampInput,
  removeFromLocalVault,
  removeVideoTimestamp,
  saveVideoWatchProgress,
  setSavedAuthorName,
  VideoDownloadError,
  VideoTimestampBookmark,
} from '../lib/vault';
import { UserProfile, VideoCategory, VideoComment, VideoPost } from '../types';
import { isHlsMediaUrl, SmartVideoElement } from './SmartVideoElement';
import { useToast } from './ToastProvider';

const CATEGORIES: Exclude<VideoCategory, 'ទាំងអស់'>[] = [
  'វីដេអូខ្លី',
  'តន្ត្រី',
  'អប់រំ',
  'កម្សាន្ត',
  'បច្ចេកវិទ្យា',
  'ទេសចរណ៍',
];

const PLAYBACK_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const PLAYBACK_SPEED_KEY = 'cloudvideo2026_playback_rate';
const PLAYER_CONTROLS_OPEN_KEY = 'cloudvideo2026_player_controls_open';

function getSavedPlaybackRate(): number {
  try {
    const raw = localStorage.getItem(PLAYBACK_SPEED_KEY);
    if (!raw) return 1;
    const parsed = Number(raw);
    if (PLAYBACK_SPEEDS.includes(parsed as (typeof PLAYBACK_SPEEDS)[number])) {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return 1;
}

function getSavedControlsOpen(): boolean {
  try {
    return localStorage.getItem(PLAYER_CONTROLS_OPEN_KEY) === 'true';
  } catch {
    return false;
  }
}

interface VideoPlayerModalProps {
  video: VideoPost | null;
  isLiked: boolean;
  isSaved: boolean;
  isPrivate?: boolean;
  isPip?: boolean;
  userProfile?: UserProfile;
  onOpenProfile?: () => void;
  onTogglePip?: () => void;
  onClose: () => void;
  onToggleLike: (videoId: string) => void;
  onToggleSave: (videoId: string) => void;
  onTogglePrivate?: (videoId: string) => void;
  onCommentAdded: (videoId: string, comment: VideoComment) => void;
  onVideoUpdated: (updated: VideoPost) => void;
  onVideoDeleted: (videoId: string) => void;
  onShare: (video: VideoPost) => void;
  onWatchProgress?: (videoId: string, progress: number) => void;
}

export function VideoPlayerModal({
  video,
  isLiked,
  isSaved,
  isPrivate = false,
  isPip = false,
  userProfile,
  onOpenProfile,
  onTogglePip,
  onClose,
  onToggleLike,
  onToggleSave,
  onTogglePrivate,
  onCommentAdded,
  onVideoUpdated,
  onVideoDeleted,
  onShare,
  onWatchProgress,
}: VideoPlayerModalProps) {
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState(
    () => userProfile?.displayName || getSavedAuthorName()
  );
  const [commentPending, setCommentPending] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (userProfile?.displayName) {
      setCommentAuthor(userProfile.displayName);
    }
  }, [userProfile?.displayName]);

  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCategory, setEditCategory] =
    useState<Exclude<VideoCategory, 'ទាំងអស់'>>('កម្សាន្ត');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState('');
  const [playbackError, setPlaybackError] = useState(false);
  const [proxyFallbackTried, setProxyFallbackTried] = useState(false);
  const [embedFallbackActive, setEmbedFallbackActive] = useState(false);
  const [vaultFallbackUrl, setVaultFallbackUrl] = useState<string | null>(null);
  const [vaultFallbackTried, setVaultFallbackTried] = useState(false);
  const [reInspectTried, setReInspectTried] = useState(false);
  const [resolvedOverride, setResolvedOverride] = useState<{
    url: string;
    isHls?: boolean;
    refererUrl?: string;
    embedUrl?: string;
  } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isNativePip, setIsNativePip] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(() => getSavedPlaybackRate());
  const [controlsOpen, setControlsOpen] = useState<boolean>(() => getSavedControlsOpen());
  const [fsControlsOpen, setFsControlsOpen] = useState(false);
  const [timestamps, setTimestamps] = useState<VideoTimestampBookmark[]>([]);
  const [timestampComposerOpen, setTimestampComposerOpen] = useState(false);
  const [timestampTimeInput, setTimestampTimeInput] = useState('0:00');
  const [timestampNoteInput, setTimestampNoteInput] = useState('');
  const timestampNoteRef = useRef<HTMLInputElement | null>(null);
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const mediaStageRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const lastSavedSecondRef = useRef<number>(-1);
  const [skipHud, setSkipHud] = useState<{ delta: number; nonce: number } | null>(null);
  const skipHudTimerRef = useRef<number | null>(null);
  const { showToast } = useToast();
  const { t, categoryLabel, formatTime } = useLanguage();

  const handleToggleControlsDrawer = useCallback(() => {
    setControlsOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PLAYER_CONTROLS_OPEN_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const handleSelectPlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoElRef.current) {
      videoElRef.current.playbackRate = rate;
    }
    try {
      localStorage.setItem(PLAYBACK_SPEED_KEY, String(rate));
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (videoElRef.current) {
      videoElRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, video?.id]);

  const handleSkipSeconds = useCallback(
    (deltaSeconds: number) => {
      const el = videoElRef.current;
      if (!el) return;
      const duration =
        Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
      const current = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      const target = Math.max(0, Math.min(duration, current + deltaSeconds));
      el.currentTime = target;
      if (video && Number.isFinite(el.duration) && el.duration > 0) {
        const pct = saveVideoWatchProgress(video.id, target, el.duration);
        onWatchProgress?.(video.id, pct);
      }
      setSkipHud((prev) => {
        const sameDirection =
          prev &&
          ((prev.delta < 0 && deltaSeconds < 0) ||
            (prev.delta > 0 && deltaSeconds > 0));
        return {
          delta: sameDirection ? prev.delta + deltaSeconds : deltaSeconds,
          nonce: (prev?.nonce || 0) + 1,
        };
      });
      if (skipHudTimerRef.current !== null) {
        window.clearTimeout(skipHudTimerRef.current);
      }
      skipHudTimerRef.current = window.setTimeout(() => {
        setSkipHud(null);
        skipHudTimerRef.current = null;
      }, 750);
    },
    [video, onWatchProgress]
  );

  useEffect(() => {
    return () => {
      if (skipHudTimerRef.current !== null) {
        window.clearTimeout(skipHudTimerRef.current);
      }
    };
  }, []);

  const supportsNativePip =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean(document.pictureInPictureEnabled);

  const exitFullscreenMode = useCallback(async () => {
    setIsFullscreen(false);
    setFsControlsOpen(false);
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore if already exited
      }
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (isPip && onTogglePip) {
      onTogglePip();
      return;
    }
    if (isFullscreen) {
      await exitFullscreenMode();
      return;
    }
    setFsControlsOpen(false);
    setIsFullscreen(true);
    const el = mediaStageRef.current;
    if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
      try {
        await el.requestFullscreen();
      } catch {
        // Fallback to full-viewport expanded cinema mode seamlessly
      }
    }
  }, [isPip, onTogglePip, isFullscreen, exitFullscreenMode]);

  const handleTogglePipMode = useCallback(async () => {
    if (!onTogglePip) return;
    if (isFullscreen) {
      await exitFullscreenMode();
    }
    if (!isPip) {
      setDragOffset({ x: 0, y: 0 });
    }
    onTogglePip();
  }, [onTogglePip, isFullscreen, isPip, exitFullscreenMode]);

  const handleToggleNativePip = useCallback(async () => {
    const el = videoElRef.current;
    if (!el || !supportsNativePip) return;
    try {
      if (document.pictureInPictureElement === el) {
        await document.exitPictureInPicture();
      } else if (typeof el.requestPictureInPicture === 'function') {
        await el.requestPictureInPicture();
      }
    } catch {
      showToast({
        type: 'info',
        message: t(
          'កម្មវិធីរុករកនេះមិនអនុញ្ញាតឱ្យបើកបង្អួច PiP ខាងក្រៅទេ (ប្រើ PiP ក្នុងកម្មវិធីជំនួស)',
          'External browser PiP is blocked here (using in-app PiP instead)'
        ),
      });
    }
  }, [supportsNativePip, showToast, t]);

  useEffect(() => {
    const handleFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
        setFsControlsOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  useEffect(() => {
    if (!video) {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
      }
      setIsFullscreen(false);
      setIsNativePip(false);
      setDragOffset({ x: 0, y: 0 });
      return;
    }
    setIsEditing(false);
    setConfirmDelete(false);
    setActionError('');
    setPlaybackError(false);
    setProxyFallbackTried(false);
    setEmbedFallbackActive(false);
    setVaultFallbackUrl(null);
    setVaultFallbackTried(false);
    setReInspectTried(false);
    setResolvedOverride(null);
    setRetryNonce(0);
    setDownloading(false);
    setDownloadProgress(0);
    setIsFullscreen(false);
    setIsNativePip(false);
    setDragOffset({ x: 0, y: 0 });
    lastSavedSecondRef.current = -1;
    setEditTitle(video.title);
    setEditDesc(video.description);
    setEditCategory(video.category);
    setTimestamps(getVideoTimestamps(video.id));
    setTimestampComposerOpen(false);
    setTimestampTimeInput('0:00');
    setTimestampNoteInput('');
    setSkipHud(null);
    if (skipHudTimerRef.current !== null) {
      window.clearTimeout(skipHudTimerRef.current);
      skipHudTimerRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video?.id]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragStateRef.current.active) return;
      const dx = e.clientX - dragStateRef.current.startX;
      const dy = e.clientY - dragStateRef.current.startY;
      const maxLeft = -(window.innerWidth - 340);
      const maxTop = -(window.innerHeight - 240);
      setDragOffset({
        x: Math.max(Math.min(0, maxLeft), Math.min(20, dragStateRef.current.origX + dx)),
        y: Math.max(Math.min(0, maxTop), Math.min(20, dragStateRef.current.origY + dy)),
      });
    };
    const onPointerUp = () => {
      dragStateRef.current.active = false;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  useEffect(() => {
    if (!video) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        e.preventDefault();
        e.stopPropagation();
        void exitFullscreenMode();
        return;
      }
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement) &&
        !(e.target instanceof HTMLSelectElement)
      ) {
        if ((e.key === 'f' || e.key === 'F') && !isPip) {
          e.preventDefault();
          void toggleFullscreen();
          return;
        }
        if ((e.key === 'p' || e.key === 'P') && onTogglePip) {
          e.preventDefault();
          void handleTogglePipMode();
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
          if (videoElRef.current) {
            e.preventDefault();
            e.stopPropagation();
            handleSkipSeconds(-10);
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          if (videoElRef.current) {
            e.preventDefault();
            e.stopPropagation();
            handleSkipSeconds(10);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [
    video,
    isFullscreen,
    isPip,
    onTogglePip,
    exitFullscreenMode,
    toggleFullscreen,
    handleTogglePipMode,
    handleSkipSeconds,
  ]);

  if (!video) return null;

  async function handleCopyLink() {
    if (!video) return;
    const ok = await copyVideoShareLink(video.id);
    if (ok) {
      setCopied(true);
      showToast({ type: 'success', message: t('បានចម្លងតំណវីដេអូ', 'Copied video link') });
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      showToast({ type: 'error', message: t('មិនអាចចម្លងតំណបានទេ', 'Could not copy link') });
    }
  }

  function handleOpenTimestampComposer() {
    if (!video) return;
    const current =
      videoElRef.current && Number.isFinite(videoElRef.current.currentTime)
        ? Math.floor(videoElRef.current.currentTime)
        : 0;
    setTimestampTimeInput(formatTimestamp(current));
    setTimestampNoteInput('');
    setTimestampComposerOpen(true);
    window.setTimeout(() => {
      timestampNoteRef.current?.focus();
    }, 20);
  }

  function handleSaveTimestamp(e: FormEvent) {
    e.preventDefault();
    if (!video) return;
    const parsedSeconds = parseTimestampInput(timestampTimeInput);
    if (parsedSeconds === null) {
      showToast({
        type: 'error',
        message: t(
          'ទម្រង់ពេលវេលាមិនត្រឹមត្រូវ (ឧ. 1:25 ឬ 0:45)',
          'Invalid time format (e.g. 1:25 or 0:45)'
        ),
      });
      return;
    }
    const updated = addVideoTimestamp(video.id, parsedSeconds, timestampNoteInput);
    setTimestamps(updated);
    setTimestampComposerOpen(false);
    setTimestampNoteInput('');
    showToast({
      type: 'success',
      message: t(
        `បានចំណាំពេលវេលា ${formatTimestamp(parsedSeconds)}`,
        `Saved timestamp at ${formatTimestamp(parsedSeconds)}`
      ),
    });
  }

  function handleJumpToTimestamp(seconds: number) {
    const el = videoElRef.current;
    if (el) {
      el.currentTime = seconds;
      void el.play().catch(() => {});
      return;
    }
    showToast({
      type: 'info',
      message: t(
        `ចំណាំពេលវេលា៖ ${formatTimestamp(seconds)}`,
        `Timestamp: ${formatTimestamp(seconds)}`
      ),
    });
  }

  function handleDeleteTimestamp(bookmarkId: string) {
    if (!video) return;
    setTimestamps(removeVideoTimestamp(video.id, bookmarkId));
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!video) return;
    const text = commentText.trim();
    if (!text) return;

    setCommentPending(true);
    setActionError('');
    try {
      const author =
        commentAuthor.trim() || userProfile?.displayName || t('ទស្សនិកជន', 'Viewer');
      if (commentAuthor.trim()) setSavedAuthorName(commentAuthor.trim());

      const res = await fetch(`/api/videos/${video.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          authorName: author,
          authorAvatar: userProfile?.avatarUrl || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('មិនអាចបញ្ចេញមតិបានទេ', 'Could not post comment'));
      }
      setCommentText('');
      onCommentAdded(video.id, data.comment);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : t('មានបញ្ហាបច្ចេកទេស', 'Something went wrong')
      );
    } finally {
      setCommentPending(false);
    }
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!video) return;
    setActionError('');
    try {
      const res = await fetch(`/api/videos/${video.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-creator-token': getCreatorToken(),
        },
        body: JSON.stringify({
          title: editTitle.trim(),
          description: editDesc.trim(),
          category: editCategory,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('មិនអាចកែប្រែបានទេ', 'Could not update video'));
      }
      setIsEditing(false);
      onVideoUpdated(data.video);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : t('មានបញ្ហាក្នុងការកែប្រែ', 'Error updating video')
      );
    }
  }

  async function handleDelete() {
    if (!video) return;
    setActionError('');
    try {
      const res = await fetch(`/api/videos/${video.id}`, {
        method: 'DELETE',
        headers: {
          'x-creator-token': getCreatorToken(),
        },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('មិនអាចលុបបានទេ', 'Could not delete video'));
      }
      await removeFromLocalVault(video.id);
      onVideoDeleted(video.id);
      onClose();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : t('មានបញ្ហាក្នុងការលុប', 'Error deleting video')
      );
    }
  }

  const activeMediaSrc = vaultFallbackUrl || resolvedOverride?.url || video.videoUrl;
  const activeEmbedUrl = resolvedOverride?.embedUrl || video.embedUrl;
  const activeIsHls =
    !vaultFallbackUrl &&
    (Boolean(resolvedOverride?.isHls) || isHlsMediaUrl(activeMediaSrc));
  const inferredReferer = (() => {
    if (resolvedOverride?.refererUrl) return resolvedOverride.refererUrl;
    const candidate = activeEmbedUrl || video.videoUrl || '';
    if (/18mh\.net|dzuxta\.cn/i.test(candidate)) return 'https://18mh.net/';
    if (/pornhub\.com|phncdn\.com/i.test(candidate)) return 'https://www.pornhub.com/';
    if (/spankbang\.com|sb-cd\.com/i.test(candidate)) return 'https://spankbang.com/';
    if (/twitter\.com|x\.com|twimg\.com/i.test(candidate)) return 'https://x.com/';
    if (/tiktok\.com|tiktokcdn|tiktokv/i.test(candidate)) return 'https://www.tiktok.com/';
    return undefined;
  })();

  const isIframeEmbed =
    video.sourceType === 'link' &&
    Boolean(activeEmbedUrl) &&
    (embedFallbackActive ||
      (!activeIsHls &&
        !vaultFallbackUrl &&
        !resolvedOverride?.url &&
        (video.embedProvider === 'youtube' ||
          video.embedProvider === 'vimeo' ||
          video.embedProvider === 'google_drive' ||
          video.embedProvider === 'x' ||
          video.embedProvider === 'spankbang' ||
          video.embedProvider === 'pornhub')));

  return (
    <div
      className={
        isPip
          ? 'fixed bottom-20 right-3 lg:bottom-5 lg:right-5 z-[45] w-[300px] sm:w-[360px] rounded-2xl overflow-hidden shadow-2xl border border-zinc-200 dark:border-zinc-700 bg-zinc-950'
          : 'fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-6 overflow-y-auto'
      }
      style={
        isPip
          ? { transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)` }
          : undefined
      }
      role={isPip ? 'region' : 'dialog'}
      aria-modal={isPip ? undefined : true}
      aria-label={isPip ? `${t('បង្អួចតូច៖', 'Mini player:')} ${video.title}` : video.title}
    >
      <div
        className={
          isPip
            ? 'relative flex flex-col w-full bg-zinc-950'
            : 'relative w-full max-w-6xl bg-white dark:bg-zinc-900 rounded-2xl overflow-y-auto lg:overflow-hidden shadow-2xl grid grid-cols-1 lg:grid-cols-12 max-h-[92vh]'
        }
      >
        {/* PiP Mini-Window Header Bar (drag handle + restore + close) */}
        {isPip && (
          <div
            key="pip-header"
            onPointerDown={(e) => {
              dragStateRef.current = {
                active: true,
                startX: e.clientX,
                startY: e.clientY,
                origX: dragOffset.x,
                origY: dragOffset.y,
              };
            }}
            className="px-3 py-2 bg-zinc-900/95 border-b border-zinc-800 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none touch-none"
          >
            <div className="flex items-center gap-2 min-w-0">
              <GripHorizontal className="w-4 h-4 text-zinc-400 shrink-0" />
              <span className="text-xs font-medium text-white truncate">
                {video.title}
              </span>
            </div>
            <div
              className="flex items-center gap-1 shrink-0"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {!isIframeEmbed && !playbackError && (
                <>
                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(-10)}
                    aria-label={t('ថយក្រោយ 10 វិនាទី', 'Rewind 10 seconds')}
                    title={t('ថយ 10 វិនាទី', 'Rewind 10s')}
                    className="h-7 px-1.5 rounded-lg text-[11px] font-mono font-semibold tabular-nums text-zinc-300 hover:text-white hover:bg-zinc-800 inline-flex items-center gap-0.5 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>10</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(10)}
                    aria-label={t('រំលងទៅមុខ 10 វិនាទី', 'Forward 10 seconds')}
                    title={t('រំលង 10 វិនាទី', 'Forward 10s')}
                    className="h-7 px-1.5 rounded-lg text-[11px] font-mono font-semibold tabular-nums text-zinc-300 hover:text-white hover:bg-zinc-800 inline-flex items-center gap-0.5 transition-colors"
                  >
                    <span>10</span>
                    <RotateCw className="w-3 h-3" />
                  </button>
                </>
              )}
              {!isIframeEmbed && supportsNativePip && (
                <button
                  type="button"
                  onClick={() => void handleToggleNativePip()}
                  aria-label={t('បើក PiP ក្រៅកម្មវិធី', 'Open external PiP')}
                  title={t('បើក PiP ក្រៅកម្មវិធីរុករក', 'Open browser Picture-in-Picture')}
                  className={`w-7 h-7 rounded-lg inline-flex items-center justify-center transition-colors ${
                    isNativePip
                      ? 'bg-[#E11D48] text-white'
                      : 'text-zinc-300 hover:text-white hover:bg-zinc-800'
                  }`}
                >
                  <PictureInPicture2 className="w-3.5 h-3.5" />
                </button>
              )}
              {onTogglePip && (
                <button
                  type="button"
                  onClick={() => void handleTogglePipMode()}
                  aria-label={t('ពង្រីកផ្ទាំងទស្សនាវិញ', 'Expand player')}
                  title={t('ពង្រីកវិញ (P)', 'Restore (P)')}
                  className="w-7 h-7 rounded-lg text-zinc-300 hover:text-white hover:bg-zinc-800 inline-flex items-center justify-center transition-colors"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label={t('បិទបង្អួចតូច', 'Close mini player')}
                title={t('បិទ', 'Close')}
                className="w-7 h-7 rounded-lg text-zinc-300 hover:text-white hover:bg-rose-600/80 inline-flex items-center justify-center transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Modal Close Button */}
        {!isPip && !isFullscreen && (
          <button
            key="modal-close"
            type="button"
            onClick={onClose}
            aria-label={t('បិទផ្ទាំងទស្សនាវីដេអូ', 'Close video player')}
            className="absolute top-3 right-3 z-20 w-10 h-10 rounded-full bg-zinc-900/80 text-white hover:bg-zinc-900 inline-flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
          >
            <X className="w-5 h-5" />
          </button>
        )}

        {/* Left / Mini Media Stage (stable key keeps video/iframe playing seamlessly!) */}
        <div
          key="media-stage"
          ref={mediaStageRef}
          className={
            isPip
              ? 'relative w-full aspect-video bg-[#050505] flex items-center justify-center'
              : isFullscreen
                ? 'fixed inset-0 z-[55] bg-[#050505] flex flex-col w-screen h-screen'
                : 'relative lg:col-span-8 bg-[#050505] flex flex-col justify-between min-h-[240px] sm:min-h-[420px] lg:min-h-[560px]'
          }
        >
          <div
            className={
              isPip
                ? 'relative w-full h-full flex items-center justify-center'
                : isFullscreen
                  ? 'relative flex-1 w-full h-full flex items-center justify-center overflow-hidden'
                  : 'relative flex-1 w-full flex items-center justify-center overflow-hidden min-h-[220px] sm:min-h-[380px] lg:min-h-[480px]'
            }
          >
            {/* Fullscreen-only attached compact corner toggle (stays out of the way until tapped) */}
            {!isPip && isFullscreen && (
              <div className="absolute top-3 right-3 z-30 flex flex-col items-end gap-2 pointer-events-none">
                <div className="flex items-center gap-1.5 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => setFsControlsOpen((prev) => !prev)}
                    aria-expanded={fsControlsOpen}
                    aria-label={t('បិទ/បើកផ្ទាំងបញ្ជាការចាក់', 'Toggle player controls')}
                    className="min-h-[38px] px-3 py-1.5 rounded-full bg-black/50 hover:bg-black/80 text-white text-xs font-medium inline-flex items-center gap-1.5 backdrop-blur-xs transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#E11D48]" />
                    <span>{fsControlsOpen ? t('បិទផ្ទាំង', 'Hide') : t('បញ្ជាការចាក់', 'Controls')}</span>
                    {fsControlsOpen ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    aria-label={t('បង្រួមអេក្រង់វិញ', 'Exit fullscreen')}
                    title={t('បង្រួមអេក្រង់វិញ (Esc)', 'Exit Fullscreen (Esc)')}
                    className="w-9 h-9 rounded-full bg-black/50 hover:bg-black/80 text-white inline-flex items-center justify-center backdrop-blur-xs transition-colors"
                  >
                    <Minimize2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await exitFullscreenMode();
                      onClose();
                    }}
                    aria-label={t('បិទផ្ទាំងទស្សនាវីដេអូ', 'Close video player')}
                    className="w-9 h-9 rounded-full bg-black/50 hover:bg-black/80 text-white inline-flex items-center justify-center backdrop-blur-xs transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {fsControlsOpen && (
                  <div className="pointer-events-auto max-w-[92vw] p-2.5 rounded-2xl bg-zinc-950/90 border border-zinc-800 backdrop-blur-md shadow-xl flex flex-wrap items-center gap-2">
                    {onTogglePip && (
                      <button
                        type="button"
                        onClick={() => void handleTogglePipMode()}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <PictureInPicture2 className="w-3.5 h-3.5 text-[#E11D48]" />
                        <span>{t('បង្អួចតូច (PiP)', 'Mini (PiP)')}</span>
                      </button>
                    )}

                    {!isIframeEmbed && !playbackError && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleSkipSeconds(-10)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-[#E11D48]" />
                          <span className="font-mono tabular-nums">-10s</span>
                          <span>{t('ថយក្រោយ', 'Back')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSkipSeconds(10)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <span>{t('ទៅមុខ', 'Forward')}</span>
                          <span className="font-mono tabular-nums">+10s</span>
                          <RotateCw className="w-3.5 h-3.5 text-[#E11D48]" />
                        </button>
                      </div>
                    )}

                    {!isIframeEmbed && (
                      <div className="inline-flex items-center gap-1 bg-zinc-900 px-1.5 py-1 rounded-xl">
                        <Gauge className="w-3.5 h-3.5 text-zinc-400 mx-1" />
                        {PLAYBACK_SPEEDS.map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => handleSelectPlaybackRate(rate)}
                            aria-pressed={playbackRate === rate}
                            className={`min-h-[28px] px-2 rounded-lg text-[11px] font-mono font-semibold tabular-nums transition-colors ${
                              playbackRate === rate
                                ? 'bg-[#E11D48] text-white'
                                : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
                            }`}
                          >
                            {rate}x
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

          {/* Skip 10s Floating HUD Feedback */}
          {skipHud && !isIframeEmbed && !playbackError && (
            <div
              key={skipHud.nonce}
              aria-live="polite"
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-30 px-3.5 py-2 rounded-full bg-black/75 text-white text-sm font-mono font-bold tabular-nums inline-flex items-center gap-1.5 backdrop-blur-xs shadow-lg ${
                skipHud.delta < 0 ? 'left-4 sm:left-8' : 'right-4 sm:right-8'
              }`}
            >
              {skipHud.delta < 0 ? (
                <RotateCcw className="w-4 h-4 text-rose-400" />
              ) : (
                <RotateCw className="w-4 h-4 text-rose-400" />
              )}
              <span>{skipHud.delta > 0 ? `+${skipHud.delta}s` : `${skipHud.delta}s`}</span>
            </div>
          )}

          {isIframeEmbed ? (
            <iframe
              src={activeEmbedUrl}
              title={video.title}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              className={
                isFullscreen || isPip
                  ? 'w-full h-full border-0'
                  : 'w-full h-full aspect-video border-0'
              }
            />
          ) : playbackError ? (
            <div className="p-6 text-center max-w-md space-y-3">
              <p className="text-xs sm:text-sm font-medium text-white">
                {video.sourceType === 'link'
                  ? t(
                      'កម្មវិធីរុករកមិនអាចចាក់ឯកសារវីដេអូពីតំណនេះដោយផ្ទាល់បានទេ',
                      'Browser cannot play this external video URL directly'
                    )
                  : t(
                      'មិនអាចចាក់ឯកសារវីដេអូនេះបានទេ (ឯកសារអាចត្រូវបានផ្លាស់ប្តូរ ឬបាត់ពីម៉ាស៊ីនមេ)',
                      'Could not play this video file (it may have moved or been removed from server)'
                    )}
              </p>
              {!isPip && (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {t(
                    'អ្នកអាចសាកល្បងផ្ទុកឡើងវិញ ឬទាញយកវីដេអូនេះទុកមើលក្នុងឧបករណ៍របស់អ្នកបាន។',
                    'You can retry loading or download this video to watch on your device.'
                  )}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPlaybackError(false);
                    setProxyFallbackTried(false);
                    setVaultFallbackTried(false);
                    setVaultFallbackUrl(null);
                    setReInspectTried(false);
                    setResolvedOverride(null);
                    setEmbedFallbackActive(false);
                    setRetryNonce((n) => n + 1);
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-200 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('សាកល្បងចាក់ម្តងទៀត', 'Retry Playback')}</span>
                </button>
                <button
                  type="button"
                  disabled={downloading}
                  onClick={async () => {
                    if (!video) return;
                    setDownloading(true);
                    setDownloadProgress(5);
                    try {
                      await downloadVideoWithProgress({
                        videoId: video.id,
                        sourceType: video.sourceType,
                        externalUrl: activeMediaSrc,
                        sourcePageUrl: video.videoUrl,
                        refererUrl:
                          inferredReferer ||
                          (is18mhUrl(video.videoUrl) ? 'https://18mh.net/' : undefined),
                        title: video.title,
                        mimeType: video.mimeType,
                        onProgress: (pct) => setDownloadProgress(pct),
                      });
                      showToast({
                        type: 'success',
                        message: t('បានទាញយកវីដេអូដោយជោគជ័យ', 'Video downloaded'),
                      });
                    } catch (err) {
                      showToast({
                        type: 'error',
                        message:
                          err instanceof VideoDownloadError
                            ? err.message
                            : t('មិនអាចទាញយកវីដេអូបានទេ', 'Could not download video'),
                      });
                    } finally {
                      setDownloading(false);
                    }
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 disabled:opacity-60 transition-colors"
                >
                  {downloading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{downloading ? `${downloadProgress}%` : t('ទាញយកវីដេអូ', 'Download Video')}</span>
                </button>
              </div>
            </div>
          ) : (
            <SmartVideoElement
              key={`${video.id}-${retryNonce}-${vaultFallbackUrl ? 'vault' : resolvedOverride ? 'fresh' : proxyFallbackTried ? 'proxy' : 'direct'}`}
              videoRef={(node) => {
                videoElRef.current = node;
                if (node) {
                  node.onenterpictureinpicture = () => setIsNativePip(true);
                  node.onleavepictureinpicture = () => setIsNativePip(false);
                }
              }}
              src={activeMediaSrc}
              refererUrl={inferredReferer}
              isHls={activeIsHls}
              useMediaProxy={
                !vaultFallbackUrl &&
                !activeIsHls &&
                proxyFallbackTried &&
                video.sourceType === 'link'
              }
              playbackRate={playbackRate}
              poster={video.thumbnailUrl}
              preload="auto"
              controls
              autoPlay
              playsInline
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                el.playbackRate = playbackRate;
                const saved = getVideoWatchProgress(video.id);
                if (
                  saved &&
                  saved.progress > 0 &&
                  saved.progress < 98 &&
                  Number.isFinite(el.duration) &&
                  saved.currentTime < el.duration - 1
                ) {
                  el.currentTime = saved.currentTime;
                }
              }}
              onPlay={(e) => {
                e.currentTarget.playbackRate = playbackRate;
              }}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                if (!Number.isFinite(el.duration) || el.duration <= 0) return;
                const currentSec = Math.floor(el.currentTime);
                if (currentSec !== lastSavedSecondRef.current) {
                  lastSavedSecondRef.current = currentSec;
                  const pct = saveVideoWatchProgress(video.id, el.currentTime, el.duration);
                  onWatchProgress?.(video.id, pct);
                }
              }}
              onPause={(e) => {
                const el = e.currentTarget;
                if (!Number.isFinite(el.duration) || el.duration <= 0) return;
                const pct = saveVideoWatchProgress(video.id, el.currentTime, el.duration);
                onWatchProgress?.(video.id, pct);
              }}
              onEnded={(e) => {
                const el = e.currentTarget;
                const dur =
                  Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 1;
                const pct = saveVideoWatchProgress(video.id, dur, dur);
                onWatchProgress?.(video.id, pct);
              }}
              onFatalPlaybackError={() => {
                const tryRefreshOrEmbedOrError = () => {
                  const inspectTarget = activeEmbedUrl || video.videoUrl;
                  if (
                    video.sourceType === 'link' &&
                    !reInspectTried &&
                    /^https?:\/\//i.test(inspectTarget)
                  ) {
                    setReInspectTried(true);
                    void fetch(
                      `/api/links/inspect?url=${encodeURIComponent(inspectTarget)}`
                    )
                      .then((r) => (r.ok ? r.json() : null))
                      .then((data) => {
                        const freshUrl =
                          data?.videos?.[0]?.url || data?.directDownloadUrl;
                        const freshIsHls =
                          Boolean(data?.videos?.[0]?.isHls) ||
                          Boolean(freshUrl && isHlsMediaUrl(freshUrl));
                        if (freshUrl && freshUrl !== activeMediaSrc) {
                          setProxyFallbackTried(false);
                          setResolvedOverride({
                            url: freshUrl,
                            isHls: freshIsHls,
                            refererUrl: data?.videos?.[0]?.refererUrl || data?.refererUrl,
                            embedUrl: data?.embedUrl || activeEmbedUrl,
                          });
                        } else if (data?.embedUrl || activeEmbedUrl) {
                          setEmbedFallbackActive(true);
                        } else {
                          setPlaybackError(true);
                        }
                      })
                      .catch(() => {
                        if (activeEmbedUrl) setEmbedFallbackActive(true);
                        else setPlaybackError(true);
                      });
                    return;
                  }
                  if (activeEmbedUrl) {
                    setEmbedFallbackActive(true);
                  } else {
                    setPlaybackError(true);
                  }
                };

                if (!vaultFallbackTried) {
                  setVaultFallbackTried(true);
                  void getLocalVaultEntry(video.id).then((entry) => {
                    const localUrl = getVaultBlobObjectUrl(
                      `v:${video.id}`,
                      entry?.videoBlob
                    );
                    if (localUrl) {
                      setVaultFallbackUrl(localUrl);
                    } else if (
                      !activeIsHls &&
                      video.sourceType === 'link' &&
                      !proxyFallbackTried &&
                      /^https?:\/\//i.test(activeMediaSrc)
                    ) {
                      setProxyFallbackTried(true);
                    } else {
                      tryRefreshOrEmbedOrError();
                    }
                  });
                  return;
                }
                if (
                  !activeIsHls &&
                  video.sourceType === 'link' &&
                  !proxyFallbackTried &&
                  /^https?:\/\//i.test(activeMediaSrc)
                ) {
                  setProxyFallbackTried(true);
                } else {
                  tryRefreshOrEmbedOrError();
                }
              }}
              className={
                isPip
                  ? 'w-full h-full object-contain bg-black'
                  : isFullscreen
                    ? 'w-full h-full max-h-screen object-contain'
                    : 'w-full h-full max-h-[68vh] object-contain'
              }
            />
          )}
          </div>

          {/* Docked Collapsible Playback Bar (attached cleanly below video, zero distraction while watching) */}
          {!isPip && !isFullscreen && (
            <div className="border-t border-zinc-800/90 bg-zinc-950 text-zinc-200 shrink-0">
              <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleToggleControlsDrawer}
                  aria-expanded={controlsOpen}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg hover:bg-zinc-800/80 inline-flex items-center gap-2 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#E11D48] shrink-0" />
                  <span>{t('ផ្ទាំងបញ្ជាការចាក់', 'Playback Controls')}</span>
                  {!isIframeEmbed && (
                    <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                      {playbackRate}x
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleToggleControlsDrawer}
                  aria-expanded={controlsOpen}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg hover:bg-zinc-800/80 text-xs font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>
                    {controlsOpen
                      ? t('បិទផ្ទាំង', 'Hide')
                      : t('បើកផ្ទាំង', 'Open')}
                  </span>
                  {controlsOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {controlsOpen && (
                <div className="px-3 pb-3 pt-2 border-t border-zinc-800/70 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        title={t('ពេញអេក្រង់ (F)', 'Fullscreen (F)')}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-medium text-white hover:bg-zinc-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Maximize2 className="w-3.5 h-3.5 text-[#E11D48]" />
                        <span>{t('ពេញអេក្រង់', 'Fullscreen')}</span>
                      </button>

                      {onTogglePip && (
                        <button
                          type="button"
                          onClick={() => void handleTogglePipMode()}
                          title={t('បង្អួចតូច PiP (P)', 'Mini Player PiP (P)')}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-medium text-white hover:bg-zinc-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <PictureInPicture2 className="w-3.5 h-3.5 text-[#E11D48]" />
                          <span>{t('បង្អួចតូច (PiP)', 'Mini (PiP)')}</span>
                        </button>
                      )}
                    </div>

                    {!isIframeEmbed && !playbackError && (
                      <div
                        role="group"
                        aria-label={t('រំលងពេលវេលាវីដេអូ 10 វិនាទី', 'Skip video 10 seconds')}
                        className="flex items-center gap-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => handleSkipSeconds(-10)}
                          title={t('ថយក្រោយ 10 វិនាទី (ArrowLeft / J)', 'Rewind 10s (ArrowLeft / J)')}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-medium text-white hover:bg-zinc-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-[#E11D48]" />
                          <span className="font-mono tabular-nums">-10s</span>
                          <span>{t('ថយក្រោយ', 'Back')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSkipSeconds(10)}
                          title={t('រំលងទៅមុខ 10 វិនាទី (ArrowRight)', 'Forward 10s (ArrowRight)')}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs font-medium text-white hover:bg-zinc-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <span>{t('ទៅមុខ', 'Forward')}</span>
                          <span className="font-mono tabular-nums">+10s</span>
                          <RotateCw className="w-3.5 h-3.5 text-[#E11D48]" />
                        </button>
                      </div>
                    )}
                  </div>

                  {!isIframeEmbed && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/60">
                      <span className="text-xs font-medium text-zinc-400 inline-flex items-center gap-1.5">
                        <Gauge className="w-3.5 h-3.5" />
                        <span>{t('ល្បឿនចាក់វីដេអូ៖', 'Playback speed:')}</span>
                      </span>
                      <div
                        role="group"
                        aria-label={t('ល្បឿនចាក់វីដេអូ', 'Playback speed')}
                        className="flex flex-wrap items-center gap-1"
                      >
                        {PLAYBACK_SPEEDS.map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => handleSelectPlaybackRate(rate)}
                            aria-pressed={playbackRate === rate}
                            className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-mono font-semibold tabular-nums transition-colors ${
                              playbackRate === rate
                                ? 'bg-[#E11D48] text-white'
                                : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white'
                            }`}
                          >
                            {rate}x
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Metadata, Controls & Comments (hidden cleanly while in PiP mode) */}
        {!isPip && (
          <div
            key="side-panel"
            className="lg:col-span-4 flex flex-col bg-white dark:bg-zinc-900 border-l border-zinc-200 dark:border-zinc-800 max-h-[60vh] lg:max-h-[92vh]"
          >
          <div className="p-5 border-b border-zinc-200 dark:border-zinc-800 space-y-4 overflow-y-auto">
            {!isEditing ? (
              <>
                <div>
                  <div className="flex items-center gap-2 text-xs text-[#52525B] dark:text-zinc-400 mb-1.5 flex-wrap">
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">
                      {categoryLabel(video.category)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatTime(video.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {video.views} {t('ទស្សនា', 'views')}
                    </span>
                    {video.fileSize && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatFileSize(video.fileSize)}
                        </span>
                      </>
                    )}
                    {video.durationSeconds && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDuration(video.durationSeconds)}
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="text-lg font-semibold text-[#09090B] dark:text-white leading-snug pr-8">
                    {video.title}
                  </h2>
                  <p className="mt-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {t('បង្ហោះដោយ៖', 'Uploaded by:')} {video.authorName}
                  </p>
                  {video.description && (
                    <p className="mt-2.5 text-sm text-[#52525B] dark:text-zinc-400 leading-relaxed whitespace-pre-line">
                      {video.description}
                    </p>
                  )}
                </div>

                {/* Action Bar */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleLike(video.id)}
                    title={t('ចូលចិត្ត (L)', 'Like (L)')}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                      isLiked
                        ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-[#E11D48]'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                    <span className="tabular-nums">
                      {video.likes} {t('ចូលចិត្ត', 'likes')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleSave(video.id)}
                    title={t('សេវវីដេអូទុកកុំឱ្យបាត់ (S)', 'Save to vault (S)')}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                      isSaved
                        ? 'border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-[#09090B]'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700'
                    }`}
                  >
                    <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
                    <span>{isSaved ? t('បានសេវវីដេអូ', 'Saved') : t('សេវវីដេអូ', 'Save')}</span>
                  </button>

                  {onTogglePrivate && (
                    <button
                      type="button"
                      onClick={() => onTogglePrivate(video.id)}
                      className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                        isPrivate
                          ? 'border-[#E11D48] bg-rose-50 dark:bg-rose-950/50 text-[#E11D48]'
                          : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700'
                      }`}
                    >
                      {isPrivate ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                      <span>
                        {isPrivate
                          ? t('ដកពីថតឯកជន', 'Remove Private')
                          : t('ថតឯកជន', 'Private Folder')}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onShare(video)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>{t('ចែករំលែក', 'Share')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                  >
                    {copied ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <span>{t('បានចម្លង', 'Copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>{t('ចម្លងតំណ', 'Copy Link')}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={downloading}
                    onClick={async () => {
                      if (!video) return;
                      setActionError('');
                      setDownloading(true);
                      setDownloadProgress(5);
                      try {
                        await downloadVideoWithProgress({
                          videoId: video.id,
                          sourceType: video.sourceType,
                          externalUrl: activeMediaSrc || video.videoUrl,
                          sourcePageUrl: video.videoUrl,
                          refererUrl:
                            inferredReferer ||
                            (is18mhUrl(video.videoUrl) ? 'https://18mh.net/' : undefined),
                          title: video.title,
                          mimeType: video.mimeType,
                          onProgress: (pct) => setDownloadProgress(pct),
                        });
                        showToast({
                          type: 'success',
                          message: t('បានទាញយកវីដេអូដោយជោគជ័យ', 'Video downloaded'),
                        });
                      } catch (err) {
                        const msg =
                          err instanceof VideoDownloadError
                            ? err.message
                            : t('មិនអាចទាញយកវីដេអូបានទេ', 'Could not download video');
                        setActionError(msg);
                        showToast({ type: 'error', message: msg });
                      } finally {
                        setDownloading(false);
                      }
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 disabled:opacity-60 transition-colors"
                  >
                    {downloading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span className="tabular-nums">
                          {downloadProgress > 0
                            ? `${downloadProgress}%`
                            : t('កំពុងទាញយក...', 'Downloading...')}
                        </span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>{t('ទាញយក', 'Download')}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenTimestampComposer}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-[#E11D48]/30 bg-rose-50/70 dark:bg-rose-950/30 text-[#E11D48] dark:text-rose-400 hover:bg-rose-100/80 dark:hover:bg-rose-950/60 transition-colors"
                  >
                    <BookmarkPlus className="w-4 h-4" />
                    <span>{t('ចំណាំពេលវេលា', 'Add Timestamp')}</span>
                  </button>

                  {video.sourceType === 'link' &&
                    !is18mhUrl(video.videoUrl) &&
                    video.embedProvider !== 'direct' && (
                    <a
                      href={video.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>{t('បើកប្រភពដើម', 'Open Source')}</span>
                    </a>
                  )}
                </div>

                {/* Inline Timestamp Composer */}
                {timestampComposerOpen && (
                  <form
                    onSubmit={handleSaveTimestamp}
                    className="pt-3 border-t border-zinc-100 dark:border-zinc-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#09090B] dark:text-white inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#E11D48]" />
                        <span>{t('បន្ថែមចំណាំពេលវេលា', 'Add Timestamp Bookmark')}</span>
                      </span>
                      <input
                        type="text"
                        aria-label={t('ពេលវេលា (mm:ss)', 'Time (mm:ss)')}
                        value={timestampTimeInput}
                        onChange={(e) => setTimestampTimeInput(e.target.value)}
                        placeholder="0:00"
                        className="w-20 px-2.5 py-1 text-xs font-mono tabular-nums text-center bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={timestampNoteRef}
                        type="text"
                        maxLength={200}
                        value={timestampNoteInput}
                        onChange={(e) => setTimestampNoteInput(e.target.value)}
                        placeholder={t('សរសេរចំណាំសម្រាប់ពេលវេលានេះ...', 'Write a note for this timestamp...')}
                        className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                      />
                      <button
                        type="submit"
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-[#E11D48] text-white text-xs font-medium hover:bg-rose-700 transition-colors shrink-0"
                      >
                        {t('រក្សាទុក', 'Save')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTimestampComposerOpen(false)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors shrink-0"
                      >
                        {t('បោះបង់', 'Cancel')}
                      </button>
                    </div>
                  </form>
                )}

                {/* Management & Delete */}
                {video.isOwner && (
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{t('កែប្រែព័ត៌មាន', 'Edit Details')}</span>
                    </button>

                    {!confirmDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('លុបវីដេអូ', 'Delete Video')}</span>
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleDelete}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#E11D48] text-white hover:bg-rose-700"
                        >
                          {t('បញ្ជាក់ការលុប', 'Confirm Delete')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          {t('ទេ', 'No')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <form onSubmit={handleSaveEdit} className="space-y-3">
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                />
                <select
                  value={editCategory}
                  onChange={(e) =>
                    setEditCategory(
                      e.target.value as Exclude<VideoCategory, 'ទាំងអស់'>
                    )
                  }
                  className="w-full px-3 py-2 text-sm border border-zinc-300 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-950 text-[#09090B] dark:text-zinc-100"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {categoryLabel(cat)}
                    </option>
                  ))}
                </select>
                <textarea
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-lg"
                  >
                    {t('បោះបង់', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] rounded-lg hover:bg-zinc-800 dark:hover:bg-white"
                  >
                    {t('រក្សាទុកការកែប្រែ', 'Save Changes')}
                  </button>
                </div>
              </form>
            )}

            {actionError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{actionError}</p>
            )}
          </div>

          {/* Time-stamped Notes & Comments List */}
          <div className="flex-1 p-5 overflow-y-auto space-y-5">
            {timestamps.length > 0 && (
              <div className="pb-4 border-b border-zinc-200 dark:border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#E11D48]" />
                    <span>
                      {t(
                        `បញ្ជីចំណាំពេលវេលា (${timestamps.length})`,
                        `Timestamps (${timestamps.length})`
                      )}
                    </span>
                  </h3>
                  <button
                    type="button"
                    onClick={handleOpenTimestampComposer}
                    className="text-[11px] font-medium text-[#E11D48] hover:underline"
                  >
                    {t('+ បន្ថែមទៀត', '+ Add More')}
                  </button>
                </div>
                <ul className="space-y-1.5">
                  {timestamps.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 py-1.5 border-b border-zinc-100 dark:border-zinc-800/80 last:border-b-0"
                    >
                      <button
                        type="button"
                        onClick={() => handleJumpToTimestamp(item.seconds)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left group"
                      >
                        <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] dark:text-rose-400 font-mono text-xs font-semibold tabular-nums shrink-0 group-hover:bg-[#E11D48] group-hover:text-white transition-colors">
                          {formatTimestamp(item.seconds)}
                        </span>
                        <span className="text-xs sm:text-sm text-[#09090B] dark:text-zinc-200 truncate group-hover:text-[#E11D48] transition-colors">
                          {item.note}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTimestamp(item.id)}
                        aria-label={`${t('លុបចំណាំ', 'Delete timestamp')} ${formatTimestamp(item.seconds)}`}
                        className="w-7 h-7 rounded-lg text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-4">
              <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                {t(`មតិយោបល់ (${video.comments.length})`, `Comments (${video.comments.length})`)}
              </h3>
            {video.comments.length === 0 ? (
              <p className="text-xs text-[#52525B] dark:text-zinc-400">
                {t(
                  'មិនទាន់មានមតិយោបល់នៅឡើយទេ។ ក្លាយជាអ្នកបញ្ចេញមតិដំបូងគេ!',
                  'No comments yet. Be the first to comment!'
                )}
              </p>
            ) : (
              <ul className="space-y-3">
                {video.comments.map((c) => {
                  const initial = (c.authorName || t('ទ', 'V')).slice(0, 1).toUpperCase();
                  return (
                    <li
                      key={c.id}
                      className="pb-3 border-b border-zinc-100 dark:border-zinc-800 last:border-b-0 flex items-start gap-3"
                    >
                      {c.authorAvatar ? (
                        <img
                          src={c.authorAvatar}
                          alt={c.authorName}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 shrink-0 mt-0.5"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                          {initial}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs text-[#52525B] dark:text-zinc-400 mb-1">
                          <span className="font-semibold text-[#09090B] dark:text-white truncate">
                            {c.authorName}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">{formatTime(c.createdAt)}</span>
                        </div>
                        <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed break-words">
                          {c.text}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            </div>
          </div>

          {/* Add Comment Form */}
          <form
            onSubmit={handleAddComment}
            className="p-4 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {userProfile?.avatarUrl ? (
                  <img
                    src={userProfile.avatarUrl}
                    alt={commentAuthor || t('ទម្រង់អ្នកប្រើប្រាស់', 'User Profile')}
                    className="w-7 h-7 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center shrink-0">
                    <User className="w-3.5 h-3.5" />
                  </div>
                )}
                <input
                  type="text"
                  maxLength={60}
                  value={commentAuthor}
                  onChange={(e) => setCommentAuthor(e.target.value)}
                  placeholder={t('ឈ្មោះរបស់អ្នក (ស្រេចចិត្ត)', 'Your name (optional)')}
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                />
              </div>

              {onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="min-h-[30px] px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[11px] font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
                >
                  {userProfile?.avatarUrl ? t('ប្តូរទម្រង់', 'Edit Profile') : t('ថតរូបទម្រង់', 'Set Photo')}
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={500}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={t('សរសេរមតិយោបល់...', 'Write a comment...')}
                className="flex-1 px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
              <button
                type="submit"
                disabled={commentPending || !commentText.trim()}
                aria-label={t('ផ្ញើមតិយោបល់', 'Post comment')}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-50 inline-flex items-center justify-center transition-colors"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
          </form>
        </div>
        )}
      </div>
    </div>
  );
}
