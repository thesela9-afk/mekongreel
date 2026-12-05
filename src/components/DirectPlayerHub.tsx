import {
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  FolderOpen,
  Gauge,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
} from 'lucide-react';
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  downloadVideoWithProgress,
  formatDuration,
  formatFileSize,
  getCreatorToken,
  getLocalVaultEntry,
  getSavedAuthorName,
  getVaultBlobObjectUrl,
  is18mhUrl,
  parseVideoLinkInfo,
  saveVideoPostToVault,
  UniversalLinkInspectResponse,
  VideoDownloadError,
} from '../lib/vault';
import { useLanguage } from '../lib/i18n';
import { VideoPost } from '../types';
import { isHlsMediaUrl, SmartVideoElement } from './SmartVideoElement';
import { useToast } from './ToastProvider';

type SourceTab = 'link' | 'file' | 'library';

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;

interface DirectPlayerHubProps {
  videos: VideoPost[];
  onVideoSaved: (video: VideoPost) => void;
  onOpenFullPlayer: (video: VideoPost) => void;
}

export function DirectPlayerHub({
  videos,
  onVideoSaved,
  onOpenFullPlayer,
}: DirectPlayerHubProps) {
  const [tab, setTab] = useState<SourceTab>('link');
  const [urlInput, setUrlInput] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspected, setInspected] = useState<UniversalLinkInspectResponse | null>(null);
  const [selectedStreamIdx, setSelectedStreamIdx] = useState(0);

  const [localFileUrl, setLocalFileUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState('');
  const [localFileSize, setLocalFileSize] = useState<number>(0);

  const [selectedLibraryVideoId, setSelectedLibraryVideoId] = useState<string>(
    () => videos[0]?.id || ''
  );

  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [controlsOpen, setControlsOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('cloudvideo2026_player_controls_open') === 'true';
    } catch {
      return false;
    }
  });
  const [fsControlsOpen, setFsControlsOpen] = useState(false);
  const [useProxy, setUseProxy] = useState(false);
  const [forceEmbed, setForceEmbed] = useState(false);
  const [playerError, setPlayerError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [libraryVaultUrl, setLibraryVaultUrl] = useState<string | null>(null);
  const [libraryVaultTried, setLibraryVaultTried] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [skipHud, setSkipHud] = useState<{ delta: number; nonce: number } | null>(null);
  const skipHudTimerRef = useRef<number | null>(null);
  const { showToast } = useToast();
  const { t, categoryLabel } = useLanguage();

  const handleToggleControlsDrawer = useCallback(() => {
    setControlsOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('cloudvideo2026_player_controls_open', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const handleSkipSeconds = useCallback((deltaSeconds: number) => {
    const el = videoElRef.current;
    if (!el) return;
    const duration =
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
    const current = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    el.currentTime = Math.max(0, Math.min(duration, current + deltaSeconds));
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
  }, []);

  useEffect(() => {
    return () => {
      if (skipHudTimerRef.current !== null) {
        window.clearTimeout(skipHudTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (localFileUrl) {
        URL.revokeObjectURL(localFileUrl);
      }
    };
  }, [localFileUrl]);

  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen(false);
        setFsControlsOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    if (!selectedLibraryVideoId && videos.length > 0) {
      setSelectedLibraryVideoId(videos[0].id);
    }
  }, [selectedLibraryVideoId, videos]);

  const parsedLink = useMemo(() => parseVideoLinkInfo(urlInput), [urlInput]);

  useEffect(() => {
    setUseProxy(false);
    setForceEmbed(false);
    setPlayerError(false);
    setLibraryVaultUrl(null);
    setLibraryVaultTried(false);
    setSkipHud(null);
  }, [tab, urlInput, selectedStreamIdx, localFileUrl, selectedLibraryVideoId, inspected]);

  useEffect(() => {
    if (tab !== 'link' || !parsedLink.valid) {
      setInspected(null);
      setInspecting(false);
      setSelectedStreamIdx(0);
      return;
    }

    let cancelled = false;
    setInspecting(true);
    setSelectedStreamIdx(parsedLink.videoIndex ?? 0);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/links/inspect?url=${encodeURIComponent(urlInput.trim())}`
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as UniversalLinkInspectResponse;
        if (cancelled) return;
        setInspected(data);
        if (typeof parsedLink.videoIndex === 'number' && data.videos?.length) {
          setSelectedStreamIdx(
            Math.min(parsedLink.videoIndex, Math.max(0, data.videos.length - 1))
          );
        } else {
          setSelectedStreamIdx(0);
        }
      } catch {
        // Fallback to basic link detection
      } finally {
        if (!cancelled) setInspecting(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, urlInput, parsedLink.valid, parsedLink.videoIndex, retryNonce]);

  const activeLibraryVideo = useMemo(
    () => videos.find((v) => v.id === selectedLibraryVideoId) || null,
    [videos, selectedLibraryVideoId]
  );

  const linkStreams = inspected?.videos || [];
  const chosenStream = linkStreams[selectedStreamIdx] || linkStreams[0];

  const activePlayback = useMemo(() => {
    if (tab === 'file') {
      return {
        title: localFileName || t('ឯកសារវីដេអូពីឧបករណ៍', 'Device Video File'),
        subtitle: localFileSize > 0 ? formatFileSize(localFileSize) : t('ចាក់ផ្ទាល់ក្រៅបណ្តាញ', 'Direct Offline Playback'),
        src: localFileUrl || '',
        isHls: false,
        refererUrl: undefined as string | undefined,
        poster: undefined as string | undefined,
        embedUrl: undefined as string | undefined,
        isEmbedOnly: false,
        canSaveLink: false,
        canDownload: false,
      };
    }
    if (tab === 'library' && activeLibraryVideo) {
      const libSrc = libraryVaultUrl || activeLibraryVideo.videoUrl;
      const libIsHls = !libraryVaultUrl && isHlsMediaUrl(libSrc);
      const embedProvider = activeLibraryVideo.embedProvider;
      const isEmbedOnly =
        !libraryVaultUrl &&
        !libIsHls &&
        activeLibraryVideo.sourceType === 'link' &&
        Boolean(activeLibraryVideo.embedUrl) &&
        (embedProvider === 'youtube' ||
          embedProvider === 'vimeo' ||
          embedProvider === 'google_drive' ||
          embedProvider === 'x' ||
          embedProvider === 'spankbang' ||
          embedProvider === 'pornhub');
      const inferredReferer = (() => {
        const refCandidate = activeLibraryVideo.embedUrl || activeLibraryVideo.videoUrl || '';
        if (/18mh\.net|dzuxta\.cn/i.test(refCandidate)) return 'https://18mh.net/';
        if (/pornhub\.com|phncdn\.com/i.test(refCandidate)) return 'https://www.pornhub.com/';
        if (/spankbang\.com|sb-cd\.com/i.test(refCandidate)) return 'https://spankbang.com/';
        if (/twitter\.com|x\.com|twimg\.com/i.test(refCandidate)) return 'https://x.com/';
        if (/tiktok\.com|tiktokcdn|tiktokv/i.test(refCandidate)) return 'https://www.tiktok.com/';
        return undefined;
      })();
      return {
        title: activeLibraryVideo.title,
        subtitle: `${activeLibraryVideo.authorName} · ${categoryLabel(activeLibraryVideo.category)}`,
        src: libSrc,
        isHls: libIsHls,
        refererUrl: inferredReferer,
        poster: activeLibraryVideo.thumbnailUrl,
        embedUrl: activeLibraryVideo.embedUrl,
        isEmbedOnly,
        canSaveLink: false,
        canDownload: true,
      };
    }
    if (tab === 'link' && parsedLink.valid) {
      const trimmedUrl = urlInput.trim();
      const looksDirectMediaFile =
        isHlsMediaUrl(trimmedUrl) ||
        /\.(mp4|webm|m4v|mov|ogv|mp3|m4a|wav|ogg|aac|m3u8)(?:[?#]|$)/i.test(trimmedUrl);
      const directUrl =
        chosenStream?.url ||
        inspected?.directDownloadUrl ||
        (parsedLink.provider === 'direct' && (looksDirectMediaFile || !inspecting)
          ? trimmedUrl
          : undefined);
      const embedUrl = inspected?.embedUrl || parsedLink.embedUrl;
      const isEmbedProvider =
        parsedLink.provider === 'youtube' ||
        parsedLink.provider === 'vimeo' ||
        parsedLink.provider === 'google_drive' ||
        parsedLink.provider === 'x' ||
        parsedLink.provider === 'spankbang' ||
        parsedLink.provider === 'pornhub';
      return {
        title: inspected?.title || inspected?.fileName || parsedLink.label,
        subtitle: inspected?.providerLabel || parsedLink.label,
        src: directUrl || '',
        isHls: Boolean(chosenStream?.isHls) || isHlsMediaUrl(directUrl || ''),
        refererUrl: chosenStream?.refererUrl || inspected?.refererUrl,
        poster: inspected?.thumbnailUrl,
        embedUrl,
        isEmbedOnly: !directUrl && Boolean(embedUrl) && isEmbedProvider,
        canSaveLink: true,
        canDownload: Boolean(directUrl || parsedLink.valid),
      };
    }
    return null;
  }, [
    tab,
    localFileName,
    localFileSize,
    localFileUrl,
    activeLibraryVideo,
    libraryVaultUrl,
    parsedLink,
    chosenStream,
    inspected,
    inspecting,
    urlInput,
    t,
    categoryLabel,
  ]);

  function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (localFileUrl) {
      URL.revokeObjectURL(localFileUrl);
    }
    const nextUrl = URL.createObjectURL(file);
    setLocalFileUrl(nextUrl);
    setLocalFileName(file.name);
    setLocalFileSize(file.size);
    setTab('file');
  }

  async function toggleFullscreen() {
    if (isFullscreen) {
      setIsFullscreen(false);
      setFsControlsOpen(false);
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }
      return;
    }
    setFsControlsOpen(false);
    setIsFullscreen(true);
    const el = stageRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
      } catch {
        // Fallback to CSS expanded stage
      }
    }
  }

  async function handleSaveLinkToLibrary(e?: FormEvent) {
    e?.preventDefault();
    if (!parsedLink.valid || savingToLibrary) return;
    setSavingToLibrary(true);
    try {
      const creatorToken = getCreatorToken();
      const res = await fetch('/api/videos/link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-creator-token': creatorToken,
        },
        body: JSON.stringify({
          title:
            inspected?.title ||
            inspected?.fileName ||
            t(`វីដេអូ ${parsedLink.label}`, `${parsedLink.label} Video`),
          description: '',
          category: 'កម្សាន្ត',
          authorName:
            inspected?.authorName ||
            getSavedAuthorName() ||
            t('អ្នកបង្កើតវីដេអូ', 'Creator'),
          videoUrl: urlInput.trim(),
          thumbnailUrl: inspected?.thumbnailUrl,
          videoIndex: selectedStreamIdx,
          creatorToken,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.video) {
        throw new Error(data.error || t('មិនអាចរក្សាទុកតំណវីដេអូបានទេ', 'Could not save video link'));
      }
      await saveVideoPostToVault(data.video as VideoPost, { markSaved: true });
      onVideoSaved(data.video as VideoPost);
      showToast({
        type: 'success',
        message: t('បានរក្សាទុកវីដេអូចូលបណ្ណាល័យដោយជោគជ័យ', 'Saved video to library'),
      });
    } catch (err) {
      showToast({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : t('មិនអាចរក្សាទុកវីដេអូបានទេ', 'Could not save video'),
      });
    } finally {
      setSavingToLibrary(false);
    }
  }

  async function handleDownloadActive() {
    if (!activePlayback || downloading) return;
    setDownloading(true);
    setDownloadProgress(5);
    try {
      if (tab === 'library' && activeLibraryVideo) {
        await downloadVideoWithProgress({
          videoId: activeLibraryVideo.id,
          sourceType: activeLibraryVideo.sourceType,
          externalUrl: activeLibraryVideo.videoUrl,
          sourcePageUrl: activeLibraryVideo.videoUrl,
          refererUrl: is18mhUrl(activeLibraryVideo.videoUrl)
            ? 'https://18mh.net/'
            : undefined,
          title: activeLibraryVideo.title,
          mimeType: activeLibraryVideo.mimeType,
          onProgress: (pct) => setDownloadProgress(pct),
        });
      } else if (tab === 'link' && parsedLink.valid) {
        await downloadVideoWithProgress({
          sourceType: 'link',
          externalUrl: chosenStream?.url || urlInput.trim(),
          sourcePageUrl: urlInput.trim(),
          preferredIndex: selectedStreamIdx,
          refererUrl: chosenStream?.refererUrl || inspected?.refererUrl,
          title: activePlayback.title,
          onProgress: (pct) => setDownloadProgress(pct),
        });
      }
      showToast({
        type: 'success',
        message: t('បានទាញយកវីដេអូដោយជោគជ័យ', 'Video downloaded successfully'),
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
  }

  const showEmbedIframe =
    Boolean(activePlayback?.embedUrl) &&
    (forceEmbed || Boolean(activePlayback?.isEmbedOnly) || !activePlayback?.src);

  useEffect(() => {
    if (!activePlayback || showEmbedIframe || playerError) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        if (videoElRef.current) {
          e.preventDefault();
          handleSkipSeconds(-10);
        }
      } else if (e.key === 'ArrowRight') {
        if (videoElRef.current) {
          e.preventDefault();
          handleSkipSeconds(10);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePlayback, showEmbedIframe, playerError, handleSkipSeconds]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main Column: Source Selector + In-App Direct Player */}
      <div className="lg:col-span-8 space-y-5">
        <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
                <PlayCircle className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-[#09090B] dark:text-white">
                  {t('ចាក់វីដេអូដោយផ្ទាល់ក្នុងកម្មវិធី', 'Direct In-App Video Player')}
                </h2>
                <p className="text-xs text-[#52525B] dark:text-zinc-400">
                  {t(
                    'បិទភ្ជាប់តំណ (18mh.net, Pornhub, SpankBang, TikTok, YouTube, X, M3U8, MP4) ឬជ្រើសឯកសារពីឧបករណ៍',
                    'Paste a link (18mh.net, Pornhub, SpankBang, TikTok, YouTube, X, M3U8, MP4) or choose a local file'
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-zinc-100 dark:bg-zinc-950 p-1 rounded-xl shrink-0">
              {(
                [
                  { key: 'link', label: t('ចាក់តាមលីង', 'Play Link'), icon: Link2 },
                  { key: 'file', label: t('ឯកសារក្នុងម៉ាស៊ីន', 'Local File'), icon: FolderOpen },
                  { key: 'library', label: t('បណ្ណាល័យ', 'Library'), icon: Film },
                ] as Array<{ key: SourceTab; label: string; icon: typeof Link2 }>
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      tab === item.key
                        ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                        : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Input Area per Mode */}
          {tab === 'link' && (
            <div className="space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={t(
                    'បិទភ្ជាប់តំណវីដេអូទីនេះ (18mh.net, Pornhub, SpankBang, TikTok, YouTube, X, .m3u8, .mp4)...',
                    'Paste video URL here (18mh.net, Pornhub, SpankBang, TikTok, YouTube, X, .m3u8, .mp4)...'
                  )}
                  aria-label={t('តំណវីដេអូសម្រាប់ចាក់ដោយផ្ទាល់', 'Video URL for direct playback')}
                  className="flex-1 min-h-[44px] px-4 py-2 text-sm bg-zinc-50 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                />
                {urlInput && (
                  <button
                    type="button"
                    onClick={() => setUrlInput('')}
                    className="min-h-[44px] px-4 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 text-xs font-medium text-[#52525B] dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 whitespace-nowrap"
                  >
                    {t('សម្អាត', 'Clear')}
                  </button>
                )}
              </div>

              {inspecting && (
                <p className="text-xs text-[#52525B] dark:text-zinc-400 inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E11D48]" />
                  <span>{t('កំពុងវិភាគប្រភពវីដេអូដើម្បីចាក់ដោយផ្ទាល់...', 'Analyzing video source for direct playback...')}</span>
                </p>
              )}

              {parsedLink.valid && linkStreams.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-xs font-medium text-[#52525B] dark:text-zinc-400 mr-1">
                    {t('ជ្រើសរើសកម្រិត៖', 'Select stream:')}
                  </span>
                  {linkStreams.map((stream, idx) => (
                    <button
                      key={`${stream.url}-${idx}`}
                      type="button"
                      onClick={() => setSelectedStreamIdx(idx)}
                      className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                        selectedStreamIdx === idx
                          ? 'bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                      }`}
                    >
                      {stream.label || stream.quality || `Stream #${idx + 1}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'file' && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-dashed border-zinc-300 dark:border-zinc-700">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#09090B] dark:text-white truncate">
                  {localFileName || t('ជ្រើសរើសឯកសារវីដេអូ ឬសំឡេងពីទូរស័ព្ទ / កុំព្យូទ័រ', 'Choose a video or audio file from your device')}
                </p>
                <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5">
                  {t(
                    'ចាក់ភ្លាមៗដោយផ្ទាល់មិនបាច់រង់ចាំផ្ទុកឡើង (MP4, WebM, MOV, MKV, AVI, TS, 3GP, MP3)',
                    'Instant local playback without uploading (MP4, WebM, MOV, MKV, AVI, TS, 3GP, MP3)'
                  )}
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*,audio/*,.mkv,.mov,.mp4,.webm,.m4v,.avi,.3gp,.ogv,.ts,.flv,.wmv,.mpeg,.mpg,.mp3"
                onChange={handleFileSelected}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 transition-colors whitespace-nowrap shrink-0"
              >
                <FolderOpen className="w-4 h-4" />
                <span>{t('ជ្រើសឯកសារចាក់', 'Choose File')}</span>
              </button>
            </div>
          )}

          {/* Video Player Stage */}
          <div
            ref={stageRef}
            className={
              isFullscreen
                ? 'fixed inset-0 z-50 bg-[#050505] flex flex-col justify-center'
                : 'relative rounded-2xl overflow-hidden bg-[#050505] border border-zinc-800 aspect-video flex items-center justify-center'
            }
          >
            {tab === 'link' && inspecting && (!activePlayback?.src && !activePlayback?.embedUrl) ? (
              <div className="p-6 text-center max-w-md space-y-2.5">
                <Loader2 className="w-10 h-10 text-[#E11D48] animate-spin mx-auto" />
                <p className="text-sm font-medium text-white">
                  {t('កំពុងវិភាគប្រភពវីដេអូដើម្បីចាក់ដោយផ្ទាល់...', 'Analyzing video stream...')}
                </p>
                <p className="text-xs text-zinc-400">
                  {t('សូមរង់ចាំបន្តិច ប្រព័ន្ធកំពុងទាញយកស្ទ្រីមចាក់ផ្ទាល់។', 'Please wait while we resolve the direct stream.')}
                </p>
              </div>
            ) : !activePlayback || (!activePlayback.src && !activePlayback.embedUrl) ? (
              <div className="p-6 text-center max-w-md space-y-2.5">
                <PlayCircle className="w-11 h-11 text-zinc-500 mx-auto" strokeWidth={1.5} />
                <p className="text-sm font-medium text-zinc-200">
                  {t('ត្រៀមចាក់វីដេអូដោយផ្ទាល់', 'Ready for Direct Playback')}
                </p>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {t(
                    'បិទភ្ជាប់តំណវីដេអូខាងលើ ជ្រើសឯកសារពីឧបករណ៍ ឬចុចលើវីដេអូណាមួយនៅបញ្ជីខាងស្តាំដើម្បីចាក់ភ្លាមៗ។',
                    'Paste a video link above, pick a local file, or click any video on the right playlist to play right away.'
                  )}
                </p>
              </div>
            ) : playerError ? (
              <div className="p-6 text-center max-w-md space-y-3">
                <p className="text-sm font-medium text-white">
                  {t('មិនអាចចាក់វីដេអូពីប្រភពនេះបានទេ', 'Could not play video from this source')}
                </p>
                <p className="text-xs text-zinc-400">
                  {t(
                    'សាកល្បងជ្រើសរើសកម្រិតផ្សេង ចុចផ្ទុកម្តងទៀត ឬទាញយកឯកសារទុកមើល។',
                    'Try another stream option, retry playback, or download the file directly.'
                  )}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerError(false);
                      setUseProxy(false);
                      setForceEmbed(false);
                      setLibraryVaultTried(false);
                      setLibraryVaultUrl(null);
                      setRetryNonce((n) => n + 1);
                    }}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-white text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-200 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t('សាកល្បងម្តងទៀត', 'Retry')}</span>
                  </button>
                  {activePlayback.canDownload && (
                    <button
                      type="button"
                      disabled={downloading}
                      onClick={() => void handleDownloadActive()}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 disabled:opacity-60 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t('ទាញយកវីដេអូ', 'Download Video')}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : showEmbedIframe && activePlayback.embedUrl ? (
              <iframe
                src={activePlayback.embedUrl}
                title={activePlayback.title}
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                allowFullScreen
                className="w-full h-full border-0"
              />
            ) : (
              <SmartVideoElement
                key={`${activePlayback.src}-${retryNonce}-${useProxy ? 'proxy' : 'direct'}`}
                videoRef={(node) => {
                  videoElRef.current = node;
                }}
                src={activePlayback.src}
                refererUrl={activePlayback.refererUrl}
                isHls={activePlayback.isHls}
                useMediaProxy={!activePlayback.isHls && useProxy}
                playbackRate={playbackRate}
                poster={activePlayback.poster}
                preload="auto"
                controls
                autoPlay
                playsInline
                onFatalPlaybackError={() => {
                  if (tab === 'library' && activeLibraryVideo && !libraryVaultTried) {
                    setLibraryVaultTried(true);
                    void getLocalVaultEntry(activeLibraryVideo.id).then((entry) => {
                      const localUrl = getVaultBlobObjectUrl(
                        `v:${activeLibraryVideo.id}`,
                        entry?.videoBlob
                      );
                      if (localUrl) {
                        setLibraryVaultUrl(localUrl);
                      } else if (
                        !activePlayback.isHls &&
                        !useProxy &&
                        /^https?:\/\//i.test(activePlayback.src)
                      ) {
                        setUseProxy(true);
                      } else if (activePlayback.embedUrl && !forceEmbed) {
                        setForceEmbed(true);
                      } else {
                        setPlayerError(true);
                      }
                    });
                    return;
                  }
                  if (!activePlayback.isHls && !useProxy && /^https?:\/\//i.test(activePlayback.src)) {
                    setUseProxy(true);
                  } else if (activePlayback.embedUrl && !forceEmbed) {
                    setForceEmbed(true);
                  } else {
                    setPlayerError(true);
                  }
                }}
                className="w-full h-full object-contain bg-black"
              />
            )}

            {/* Fullscreen-only compact corner toggle (never obscures normal video playback) */}
            {isFullscreen && activePlayback && (
              <div className="absolute top-3 right-3 z-30 flex flex-col items-end gap-2 pointer-events-none">
                <div className="flex items-center gap-1.5 pointer-events-auto">
                  {!showEmbedIframe && !playerError && activePlayback.src && (
                    <button
                      type="button"
                      onClick={() => setFsControlsOpen((prev) => !prev)}
                      aria-expanded={fsControlsOpen}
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
                  )}
                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    aria-label={t('បង្រួមអេក្រង់វិញ', 'Exit fullscreen')}
                    className="min-h-[38px] px-3 py-1.5 rounded-full bg-black/50 hover:bg-black/80 text-white inline-flex items-center gap-1.5 text-xs font-medium backdrop-blur-xs transition-colors"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>{t('បង្រួមវិញ', 'Exit')}</span>
                  </button>
                </div>

                {fsControlsOpen && !showEmbedIframe && !playerError && activePlayback.src && (
                  <div className="pointer-events-auto max-w-[92vw] p-2.5 rounded-2xl bg-zinc-950/90 border border-zinc-800 backdrop-blur-md shadow-xl flex flex-wrap items-center gap-2">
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
                    <div className="inline-flex items-center gap-1 bg-zinc-900 px-1.5 py-1 rounded-xl">
                      <Gauge className="w-3.5 h-3.5 text-zinc-400 mx-1" />
                      {SPEEDS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setPlaybackRate(s)}
                          className={`min-h-[28px] px-2 rounded-lg text-[11px] font-mono font-semibold tabular-nums transition-colors ${
                            playbackRate === s
                              ? 'bg-[#E11D48] text-white'
                              : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
                          }`}
                        >
                          {s}x
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Floating Skip HUD Feedback */}
            {skipHud && !showEmbedIframe && !playerError && (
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
          </div>

          {/* Docked Collapsible Playback Controls Strip (attached below player, zero video distraction) */}
          {activePlayback && (
            <div className="space-y-3">
              <div className="rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 overflow-hidden">
                <div className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleToggleControlsDrawer}
                    aria-expanded={controlsOpen}
                    className="min-h-[36px] px-2 py-1 rounded-lg hover:bg-zinc-200/70 dark:hover:bg-zinc-800 inline-flex items-center gap-2 text-xs font-medium text-[#09090B] dark:text-zinc-200 transition-colors whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#E11D48] shrink-0" />
                    <span>{t('ផ្ទាំងបញ្ជាការចាក់', 'Playback Controls')}</span>
                    {!showEmbedIframe && (
                      <span className="text-[11px] font-mono tabular-nums text-[#52525B] dark:text-zinc-400">
                        {playbackRate}x
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleControlsDrawer}
                    aria-expanded={controlsOpen}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg hover:bg-zinc-200/70 dark:hover:bg-zinc-800 text-xs font-medium text-[#52525B] dark:text-zinc-300 hover:text-[#09090B] dark:hover:text-white inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>
                      {controlsOpen ? t('បិទផ្ទាំង', 'Hide') : t('បើកផ្ទាំង', 'Open')}
                    </span>
                    {controlsOpen ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {controlsOpen && (
                  <div className="px-3 pb-3 pt-2 border-t border-[#E4E4E7] dark:border-zinc-800 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        className="min-h-[36px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-200 inline-flex items-center gap-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                      >
                        {isFullscreen ? (
                          <Minimize2 className="w-3.5 h-3.5 text-[#E11D48]" />
                        ) : (
                          <Maximize2 className="w-3.5 h-3.5 text-[#E11D48]" />
                        )}
                        <span>{isFullscreen ? t('បង្រួម', 'Exit') : t('ពេញអេក្រង់', 'Fullscreen')}</span>
                      </button>

                      {!showEmbedIframe && !playerError && activePlayback.src && (
                        <div
                          role="group"
                          aria-label={t('រំលង 10 វិនាទី', 'Skip 10 seconds')}
                          className="inline-flex items-center gap-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => handleSkipSeconds(-10)}
                            aria-label={t('ថយក្រោយ 10 វិនាទី', 'Rewind 10 seconds')}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-200 inline-flex items-center gap-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-[#E11D48]" />
                            <span className="font-mono font-semibold tabular-nums">-10s</span>
                            <span>{t('ថយក្រោយ', 'Back')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSkipSeconds(10)}
                            aria-label={t('រំលងទៅមុខ 10 វិនាទី', 'Forward 10 seconds')}
                            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-200 inline-flex items-center gap-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                          >
                            <span>{t('ទៅមុខ', 'Forward')}</span>
                            <span className="font-mono font-semibold tabular-nums">+10s</span>
                            <RotateCw className="w-3.5 h-3.5 text-[#E11D48]" />
                          </button>
                        </div>
                      )}
                    </div>

                    {!showEmbedIframe && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-200/70 dark:border-zinc-800/80">
                        <span className="text-xs font-medium text-[#52525B] dark:text-zinc-400 inline-flex items-center gap-1.5">
                          <Gauge className="w-3.5 h-3.5" />
                          <span>{t('ល្បឿនចាក់វីដេអូ៖', 'Playback speed:')}</span>
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {SPEEDS.map((s) => (
                            <button
                              key={s}
                              type="button"
                              onClick={() => setPlaybackRate(s)}
                              className={`min-h-[30px] px-2.5 rounded-lg text-xs font-mono font-semibold tabular-nums transition-colors ${
                                playbackRate === s
                                  ? 'bg-[#E11D48] text-white'
                                  : 'bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#52525B] dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                              }`}
                            >
                              {s}x
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#09090B] dark:text-white truncate">
                    {activePlayback.title}
                  </p>
                  <p className="text-xs text-[#52525B] dark:text-zinc-400 truncate">
                    {activePlayback.subtitle}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {activePlayback.canDownload && (
                    <button
                      type="button"
                      disabled={downloading}
                      onClick={() => void handleDownloadActive()}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      {downloading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span className="tabular-nums">
                        {downloading ? `${downloadProgress}%` : t('ទាញយក', 'Download')}
                      </span>
                    </button>
                  )}

                  {activePlayback.canSaveLink && (
                    <button
                      type="button"
                      disabled={savingToLibrary}
                      onClick={() => void handleSaveLinkToLibrary()}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      <span>
                        {savingToLibrary
                          ? t('កំពុងរក្សាទុក...', 'Saving...')
                          : t('រក្សាទុកចូលបណ្ណាល័យ', 'Save to Library')}
                      </span>
                    </button>
                  )}

                  {tab === 'library' && activeLibraryVideo && (
                    <button
                      type="button"
                      onClick={() => onOpenFullPlayer(activeLibraryVideo)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>{t('បើកផ្ទាំងមតិ និងចំណាំ', 'Comments & Notes')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Right Column: Instant Library Playlist */}
      <aside className="lg:col-span-4">
        <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E4E4E7] dark:border-zinc-800 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#09090B] dark:text-white">
              {t('ចាក់ពីបណ្ណាល័យ', 'Library Playlist')} ({videos.length})
            </h3>
            <span className="text-xs text-[#52525B] dark:text-zinc-400">
              {t('ចុចដើម្បីចាក់ផ្ទាល់', 'Tap to play')}
            </span>
          </div>

          {videos.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Film className="w-7 h-7 text-zinc-400 mx-auto" strokeWidth={1.5} />
              <p className="text-xs text-[#52525B] dark:text-zinc-400">
                {t('មិនទាន់មានវីដេអូក្នុងបណ្ណាល័យទេ។', 'No videos in the library yet.')}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-[540px] overflow-y-auto">
              {videos.map((v) => {
                const isSelected = tab === 'library' && activeLibraryVideo?.id === v.id;
                const duration = formatDuration(v.durationSeconds);
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setSelectedLibraryVideoId(v.id);
                      setTab('library');
                    }}
                    className={`w-full px-4 py-3 text-left flex items-center gap-3 transition-colors ${
                      isSelected
                        ? 'bg-rose-50/80 dark:bg-rose-950/30'
                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    <div className="w-20 aspect-video rounded-lg bg-zinc-900 overflow-hidden shrink-0 relative flex items-center justify-center">
                      {v.thumbnailUrl ? (
                        <img
                          src={v.thumbnailUrl}
                          alt={v.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-4 h-4 text-zinc-400" />
                      )}
                      {duration && (
                        <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-white leading-none">
                          {duration}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs sm:text-sm font-medium line-clamp-2 leading-snug ${
                          isSelected
                            ? 'text-[#E11D48] dark:text-rose-400'
                            : 'text-[#09090B] dark:text-white'
                        }`}
                      >
                        {v.title}
                      </p>
                      <p className="text-[11px] text-[#52525B] dark:text-zinc-400 mt-0.5 truncate">
                        {v.authorName} · {categoryLabel(v.category)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
}
