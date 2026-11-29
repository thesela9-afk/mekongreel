import {
  Bookmark,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Gauge,
  GripHorizontal,
  Heart,
  Loader2,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  copyVideoShareLink,
  downloadVideoWithProgress,
  formatDuration,
  formatFileSize,
  formatRelativeTimeKhmer,
  getCreatorToken,
  getSavedAuthorName,
  getVideoWatchProgress,
  removeFromLocalVault,
  saveVideoWatchProgress,
  setSavedAuthorName,
  VideoDownloadError,
} from '../lib/vault';
import { VideoCategory, VideoComment, VideoPost } from '../types';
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
const PLAYBACK_SPEED_KEY = 'mekongreel_playback_rate';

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

interface VideoPlayerModalProps {
  video: VideoPost | null;
  isLiked: boolean;
  isSaved: boolean;
  isPip?: boolean;
  onTogglePip?: () => void;
  onClose: () => void;
  onToggleLike: (videoId: string) => void;
  onToggleSave: (videoId: string) => void;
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
  isPip = false,
  onTogglePip,
  onClose,
  onToggleLike,
  onToggleSave,
  onCommentAdded,
  onVideoUpdated,
  onVideoDeleted,
  onShare,
  onWatchProgress,
}: VideoPlayerModalProps) {
  const [commentText, setCommentText] = useState('');
  const [commentAuthor, setCommentAuthor] = useState(() => getSavedAuthorName());
  const [commentPending, setCommentPending] = useState(false);
  const [copied, setCopied] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCategory, setEditCategory] =
    useState<Exclude<VideoCategory, 'ទាំងអស់'>>('កម្សាន្ត');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState('');
  const [playbackError, setPlaybackError] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isNativePip, setIsNativePip] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(() => getSavedPlaybackRate());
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
  const { showToast } = useToast();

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

  const supportsNativePip =
    typeof document !== 'undefined' &&
    'pictureInPictureEnabled' in document &&
    Boolean(document.pictureInPictureEnabled);

  const exitFullscreenMode = useCallback(async () => {
    setIsFullscreen(false);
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
        message: 'កម្មវិធីរុករកនេះមិនអនុញ្ញាតឱ្យបើកបង្អួច PiP ខាងក្រៅទេ (ប្រើ PiP ក្នុងកម្មវិធីជំនួស)',
      });
    }
  }, [supportsNativePip, showToast]);

  useEffect(() => {
    const handleFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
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
    setDownloading(false);
    setDownloadProgress(0);
    setIsFullscreen(false);
    setIsNativePip(false);
    setDragOffset({ x: 0, y: 0 });
    lastSavedSecondRef.current = -1;
    setEditTitle(video.title);
    setEditDesc(video.description);
    setEditCategory(video.category);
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
  ]);

  if (!video) return null;

  async function handleCopyLink() {
    if (!video) return;
    const ok = await copyVideoShareLink(video.id);
    if (ok) {
      setCopied(true);
      showToast({ type: 'success', message: 'បានចម្លងតំណវីដេអូ' });
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      showToast({ type: 'error', message: 'មិនអាចចម្លងតំណបានទេ' });
    }
  }

  async function handleAddComment(e: FormEvent) {
    e.preventDefault();
    if (!video) return;
    const text = commentText.trim();
    if (!text) return;

    setCommentPending(true);
    setActionError('');
    try {
      const author = commentAuthor.trim() || 'ទស្សនិកជន';
      if (commentAuthor.trim()) setSavedAuthorName(commentAuthor.trim());

      const res = await fetch(`/api/videos/${video.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, authorName: author }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'មិនអាចបញ្ចេញមតិបានទេ');
      }
      setCommentText('');
      onCommentAdded(video.id, data.comment);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'មានបញ្ហាបច្ចេកទេស');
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
        throw new Error(data.error || 'មិនអាចកែប្រែបានទេ');
      }
      setIsEditing(false);
      onVideoUpdated(data.video);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'មានបញ្ហាក្នុងការកែប្រែ');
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
        throw new Error(data.error || 'មិនអាចលុបបានទេ');
      }
      await removeFromLocalVault(video.id);
      onVideoDeleted(video.id);
      onClose();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'មានបញ្ហាក្នុងការលុប');
    }
  }

  const isIframeEmbed =
    video.sourceType === 'link' &&
    (video.embedProvider === 'youtube' ||
      video.embedProvider === 'vimeo' ||
      video.embedProvider === 'google_drive' ||
      video.embedProvider === 'x') &&
    Boolean(video.embedUrl);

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
      aria-label={isPip ? `បង្អួចតូច៖ ${video.title}` : video.title}
    >
      <div
        className={
          isPip
            ? 'relative flex flex-col w-full bg-zinc-950'
            : 'relative w-full max-w-6xl bg-white dark:bg-zinc-900 rounded-2xl overflow-hidden shadow-2xl grid grid-cols-1 lg:grid-cols-12 max-h-[92vh]'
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
              {!isIframeEmbed && supportsNativePip && (
                <button
                  type="button"
                  onClick={() => void handleToggleNativePip()}
                  aria-label="បើក PiP ក្រៅកម្មវិធី"
                  title="បើក PiP ក្រៅកម្មវិធីរុករក"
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
                  aria-label="ពង្រីកផ្ទាំងទស្សនាវិញ"
                  title="ពង្រីកវិញ (P)"
                  className="w-7 h-7 rounded-lg text-zinc-300 hover:text-white hover:bg-zinc-800 inline-flex items-center justify-center transition-colors"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="បិទបង្អួចតូច"
                title="បិទ"
                className="w-7 h-7 rounded-lg text-zinc-300 hover:text-white hover:bg-rose-600/80 inline-flex items-center justify-center transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Modal Close Button */}
        {!isPip && (
          <button
            key="modal-close"
            type="button"
            onClick={onClose}
            aria-label="បិទផ្ទាំងទស្សនាវីដេអូ"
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
                ? 'fixed inset-0 z-[55] bg-[#050505] flex items-center justify-center w-screen h-screen'
                : 'relative lg:col-span-8 bg-[#050505] flex items-center justify-center min-h-[260px] sm:min-h-[420px] lg:min-h-[560px]'
          }
        >
          {/* Media Stage Top Controls: Fullscreen + PiP (hidden in PiP mini mode since header has controls) */}
          {!isPip && (
            <div className="absolute top-3 left-3 right-14 z-20 flex items-center justify-between pointer-events-none">
              <div className="flex items-center gap-2 pointer-events-auto">
                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  aria-label={isFullscreen ? 'បង្រួមអេក្រង់វិញ' : 'មើលពេញអេក្រង់'}
                  title={isFullscreen ? 'បង្រួមអេក្រង់វិញ (Esc)' : 'ពេញអេក្រង់ (F)'}
                  className="min-h-[40px] px-3 py-1.5 rounded-full bg-zinc-900/80 text-white hover:bg-zinc-900 inline-flex items-center gap-1.5 text-xs font-medium backdrop-blur-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
                >
                  {isFullscreen ? (
                    <>
                      <Minimize2 className="w-4 h-4" />
                      <span>បង្រួមវិញ</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-4 h-4" />
                      <span>ពេញអេក្រង់</span>
                    </>
                  )}
                </button>

                {onTogglePip && (
                  <button
                    type="button"
                    onClick={() => void handleTogglePipMode()}
                    aria-label="បង្រួមជាបង្អួចតូច (PiP)"
                    title="បង្អួចតូច PiP (P) — រុករកទំព័រផ្សេងទៀតពេលកំពុងមើល"
                    className="min-h-[40px] px-3 py-1.5 rounded-full bg-zinc-900/80 text-white hover:bg-zinc-900 inline-flex items-center gap-1.5 text-xs font-medium backdrop-blur-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
                  >
                    <PictureInPicture2 className="w-4 h-4" />
                    <span>PiP</span>
                  </button>
                )}

                {!isIframeEmbed && (
                  <div
                    role="group"
                    aria-label="ជ្រើសរើសល្បឿនចាក់វីដេអូ"
                    className="min-h-[40px] px-2 py-1 rounded-full bg-zinc-900/80 backdrop-blur-xs inline-flex items-center gap-0.5"
                  >
                    <Gauge className="w-3.5 h-3.5 text-zinc-300 mx-1 hidden sm:block shrink-0" />
                    {PLAYBACK_SPEEDS.filter((s) => s === 0.5 || s === 1 || s === 1.5 || s === 2).map(
                      (rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => handleSelectPlaybackRate(rate)}
                          aria-pressed={playbackRate === rate}
                          className={`min-h-[30px] px-2 rounded-full text-[11px] font-mono font-semibold tabular-nums transition-colors ${
                            playbackRate === rate
                              ? 'bg-[#E11D48] text-white'
                              : 'text-zinc-200 hover:bg-zinc-800 hover:text-white'
                          }`}
                        >
                          {rate}x
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>

              {isFullscreen && (
                <button
                  type="button"
                  onClick={async () => {
                    await exitFullscreenMode();
                    onClose();
                  }}
                  aria-label="បិទផ្ទាំងទស្សនាវីដេអូ"
                  className="pointer-events-auto -mr-11 w-10 h-10 rounded-full bg-zinc-900/80 text-white hover:bg-zinc-900 inline-flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>
          )}

          {isIframeEmbed ? (
            <iframe
              src={video.embedUrl}
              title={video.title}
              referrerPolicy="no-referrer"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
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
                កម្មវិធីរុករកមិនអាចចាក់ឯកសារវីដេអូពីតំណនេះដោយផ្ទាល់បានទេ
              </p>
              {!isPip && (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  តំណវីដេអូខាងក្រៅខ្លះ (ដូចជា MOV ឬ Google link ដែលដាក់កំហិត) អាចបើកទស្សនា
                  ឬទាញយកនៅផ្ទាំងថ្មីបាន។
                </p>
              )}
              <a
                href={video.videoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white text-[#09090B] text-xs font-medium inline-flex items-center gap-2 hover:bg-zinc-200 transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                <span>បើកតំណវីដេអូផ្ទាល់</span>
              </a>
            </div>
          ) : (
            <video
              key={video.id}
              ref={(node) => {
                videoElRef.current = node;
                if (node) {
                  node.onenterpictureinpicture = () => setIsNativePip(true);
                  node.onleavepictureinpicture = () => setIsNativePip(false);
                }
              }}
              src={video.videoUrl}
              poster={video.thumbnailUrl}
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
              onError={() => setPlaybackError(true)}
              className={
                isPip
                  ? 'w-full h-full object-contain bg-black'
                  : isFullscreen
                    ? 'w-full h-full max-h-screen object-contain'
                    : 'w-full h-full max-h-[75vh] object-contain'
              }
            />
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
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">{video.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTimeKhmer(video.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{video.views} ទស្សនា</span>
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
                    បង្ហោះដោយ៖ {video.authorName}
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
                    title="ចូលចិត្ត (L)"
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                      isLiked
                        ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-[#E11D48]'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isLiked ? 'fill-current' : ''}`} />
                    <span className="tabular-nums">{video.likes} ចូលចិត្ត</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleSave(video.id)}
                    title="រក្សាទុក (S)"
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors ${
                      isSaved
                        ? 'border-zinc-900 dark:border-zinc-100 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-[#09090B]'
                        : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700'
                    }`}
                  >
                    <Bookmark className={`w-4 h-4 ${isSaved ? 'fill-current' : ''}`} />
                    <span>{isSaved ? 'បានរក្សាទុក' : 'រក្សាទុក'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onShare(video)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>ចែករំលែក</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                  >
                    {copied ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <span>បានចម្លង</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>ចម្លងតំណ</span>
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
                          externalUrl: video.videoUrl,
                          title: video.title,
                          mimeType: video.mimeType,
                          onProgress: (pct) => setDownloadProgress(pct),
                        });
                        showToast({
                          type: 'success',
                          message: 'បានទាញយកវីដេអូដោយជោគជ័យ',
                        });
                      } catch (err) {
                        const msg =
                          err instanceof VideoDownloadError
                            ? err.message
                            : 'មិនអាចទាញយកវីដេអូបានទេ';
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
                          {downloadProgress > 0 ? `${downloadProgress}%` : 'កំពុងទាញយក...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>ទាញយក</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                  >
                    {isFullscreen ? (
                      <>
                        <Minimize2 className="w-4 h-4" />
                        <span>បង្រួមវិញ</span>
                      </>
                    ) : (
                      <>
                        <Maximize2 className="w-4 h-4" />
                        <span>ពេញអេក្រង់</span>
                      </>
                    )}
                  </button>

                  {onTogglePip && (
                    <button
                      type="button"
                      onClick={() => void handleTogglePipMode()}
                      title="បង្អួចតូច PiP (P)"
                      className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                    >
                      <PictureInPicture2 className="w-4 h-4" />
                      <span>បង្អួចតូច (PiP)</span>
                    </button>
                  )}

                  {video.sourceType === 'link' && (
                    <a
                      href={video.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>បើកប្រភពដើម</span>
                    </a>
                  )}
                </div>

                {/* Playback Speed Bar */}
                {!isIframeEmbed && (
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#52525B] dark:text-zinc-400 inline-flex items-center gap-1.5">
                      <Gauge className="w-3.5 h-3.5" />
                      <span>ល្បឿនចាក់វីដេអូ៖</span>
                    </span>
                    <div
                      role="group"
                      aria-label="ល្បឿនចាក់វីដេអូ"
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
                              ? 'bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Management & Delete */}
                <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-2">
                  {video.isOwner ? (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>កែប្រែព័ត៌មាន</span>
                    </button>
                  ) : (
                    <span />
                  )}

                  {!confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>លុបវីដេអូ</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleDelete}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#E11D48] text-white hover:bg-rose-700"
                      >
                        បញ្ជាក់ការលុប
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                      >
                        ទេ
                      </button>
                    </div>
                  )}
                </div>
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
                      {cat}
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
                    បោះបង់
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] rounded-lg hover:bg-zinc-800 dark:hover:bg-white"
                  >
                    រក្សាទុកការកែប្រែ
                  </button>
                </div>
              </form>
            )}

            {actionError && (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{actionError}</p>
            )}
          </div>

          {/* Comments List */}
          <div className="flex-1 p-5 overflow-y-auto space-y-4">
            <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
              មតិយោបល់ ({video.comments.length})
            </h3>
            {video.comments.length === 0 ? (
              <p className="text-xs text-[#52525B] dark:text-zinc-400">
                មិនទាន់មានមតិយោបល់នៅឡើយទេ។ ក្លាយជាអ្នកបញ្ចេញមតិដំបូងគេ!
              </p>
            ) : (
              <ul className="space-y-3">
                {video.comments.map((c) => (
                  <li
                    key={c.id}
                    className="pb-3 border-b border-zinc-100 dark:border-zinc-800 last:border-b-0"
                  >
                    <div className="flex items-center gap-2 text-xs text-[#52525B] dark:text-zinc-400 mb-1">
                      <span className="font-semibold text-[#09090B] dark:text-white">
                        {c.authorName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTimeKhmer(c.createdAt)}</span>
                    </div>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">{c.text}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Add Comment Form */}
          <form
            onSubmit={handleAddComment}
            className="p-4 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950 space-y-2"
          >
            <input
              type="text"
              maxLength={60}
              value={commentAuthor}
              onChange={(e) => setCommentAuthor(e.target.value)}
              placeholder="ឈ្មោះរបស់អ្នក (ស្រេចចិត្ត)"
              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
            />
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={500}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="សរសេរមតិយោបល់..."
                className="flex-1 px-3 py-2 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
              <button
                type="submit"
                disabled={commentPending || !commentText.trim()}
                aria-label="ផ្ញើមតិយោបល់"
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
