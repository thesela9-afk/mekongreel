import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Heart,
  Link2,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquarePlus,
  Play,
  RefreshCw,
  Reply,
  Search,
  Send,
  Share2,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../lib/i18n';
import {
  copyTextToClipboard,
  downloadVideoWithProgress,
  formatDuration,
  getCreatorToken,
  getVideoShareUrl,
  getYoutubeThumbnail,
  parseVideoLinkInfo,
  VideoDownloadError,
} from '../lib/vault';
import { UserProfile, VideoMessage, VideoPost } from '../types';
import { useToast } from './ToastProvider';

type MessageFilter = 'all' | 'with_video' | 'mine';
type AttachMode = 'none' | 'library' | 'link';

interface VideoMessagesHubProps {
  videos: VideoPost[];
  messages: VideoMessage[];
  loadingMessages: boolean;
  messagesError: string;
  voterId: string;
  userProfile: UserProfile;
  prefillVideo?: VideoPost | null;
  onClearPrefillVideo?: () => void;
  onRefreshMessages: () => Promise<void> | void;
  onMessageCreated: (message: VideoMessage) => void;
  onMessageLiked: (messageId: string, likes: number, likedBy: string[]) => void;
  onMessageDeleted: (messageId: string) => void;
  onOpenVideo: (video: VideoPost) => void;
  onShareVideo: (video: VideoPost) => void;
  onOpenProfile: () => void;
  onOpenRecordOrUpload: (mode: 'record' | 'upload') => void;
}

function messageToPlayablePost(
  msg: VideoMessage,
  fallbackTitle: string
): VideoPost | null {
  if (!msg.videoUrl) return null;
  return {
    id: msg.videoId || msg.id,
    title: msg.videoTitle || fallbackTitle,
    description: msg.text || '',
    category: 'កម្សាន្ត',
    authorName: msg.senderName,
    sourceType: /^https?:\/\//i.test(msg.videoUrl) ? 'link' : 'upload',
    videoUrl: msg.videoUrl,
    embedUrl: msg.embedUrl,
    embedProvider: msg.embedProvider || 'direct',
    thumbnailUrl: msg.thumbnailUrl,
    views: 0,
    likes: msg.likes,
    likedBy: msg.likedBy,
    comments: [],
    createdAt: msg.createdAt,
    updatedAt: msg.createdAt,
  };
}

export function VideoMessagesHub({
  videos,
  messages,
  loadingMessages,
  messagesError,
  voterId,
  userProfile,
  prefillVideo = null,
  onClearPrefillVideo,
  onRefreshMessages,
  onMessageCreated,
  onMessageLiked,
  onMessageDeleted,
  onOpenVideo,
  onShareVideo,
  onOpenProfile,
  onOpenRecordOrUpload,
}: VideoMessagesHubProps) {
  const [recipientName, setRecipientName] = useState('');
  const [text, setText] = useState('');
  const [attachMode, setAttachMode] = useState<AttachMode>('none');
  const [selectedLibraryVideoId, setSelectedLibraryVideoId] = useState<string>('');
  const [attachedLinkUrl, setAttachedLinkUrl] = useState('');
  const [replyTo, setReplyTo] = useState<VideoMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState('');

  const [filter, setFilter] = useState<MessageFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [downloadingMsgId, setDownloadingMsgId] = useState<string | null>(null);

  const [quickShareVideoId, setQuickShareVideoId] = useState<string>(
    () => prefillVideo?.id || videos[0]?.id || ''
  );
  const [copiedQuickLink, setCopiedQuickLink] = useState(false);

  const { showToast } = useToast();
  const { t, categoryLabel, formatTime } = useLanguage();

  useEffect(() => {
    if (prefillVideo) {
      setAttachMode('library');
      setSelectedLibraryVideoId(prefillVideo.id);
      setQuickShareVideoId(prefillVideo.id);
    }
  }, [prefillVideo]);

  useEffect(() => {
    if (!quickShareVideoId && videos.length > 0) {
      setQuickShareVideoId(videos[0].id);
    }
  }, [quickShareVideoId, videos]);

  const selectedLibraryVideo = useMemo(
    () => videos.find((v) => v.id === selectedLibraryVideoId) || null,
    [videos, selectedLibraryVideoId]
  );

  const quickShareVideo = useMemo(
    () => videos.find((v) => v.id === quickShareVideoId) || videos[0] || null,
    [videos, quickShareVideoId]
  );

  const parsedAttachedLink = useMemo(
    () => parseVideoLinkInfo(attachedLinkUrl),
    [attachedLinkUrl]
  );

  const filteredMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      if (filter === 'with_video' && !m.videoUrl && !m.videoId) return false;
      if (filter === 'mine' && !m.isOwner) return false;
      if (q) {
        const hay = `${m.senderName} ${m.recipientName || ''} ${m.text} ${m.videoTitle || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [messages, filter, searchQuery]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');

    const trimmedText = text.trim();
    const hasLibraryVideo = attachMode === 'library' && Boolean(selectedLibraryVideo);
    const hasLinkVideo = attachMode === 'link' && parsedAttachedLink.valid;

    if (attachMode === 'link' && attachedLinkUrl.trim() && !parsedAttachedLink.valid) {
      setFormError(
        t(
          'សូមបញ្ចូលតំណភ្ជាប់វីដេអូត្រឹមត្រូវ (ចាប់ផ្តើមដោយ https:// ឬ http://)',
          'Please enter a valid video URL (starting with https:// or http://)'
        )
      );
      return;
    }

    if (!trimmedText && !hasLibraryVideo && !hasLinkVideo) {
      setFormError(
        t(
          'សូមសរសេរសារ ឬភ្ជាប់វីដេអូយ៉ាងតិចមួយមុនពេលផ្ញើ',
          'Please write a message or attach a video before sending'
        )
      );
      return;
    }

    setSending(true);
    try {
      const creatorToken = getCreatorToken();
      const res = await fetch('/api/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-creator-token': creatorToken,
        },
        body: JSON.stringify({
          text: trimmedText,
          senderName: userProfile.displayName || t('អ្នកប្រើប្រាស់', 'User'),
          senderAvatar: userProfile.avatarUrl || undefined,
          recipientName: recipientName.trim() || undefined,
          videoId: hasLibraryVideo ? selectedLibraryVideo!.id : undefined,
          videoUrl: hasLinkVideo ? attachedLinkUrl.trim() : undefined,
          replyToId: replyTo?.id,
          creatorToken,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.message) {
        throw new Error(
          data.error || t('មិនអាចផ្ញើសារវីដេអូបានទេ', 'Could not send video message')
        );
      }
      onMessageCreated(data.message as VideoMessage);
      setText('');
      setAttachedLinkUrl('');
      setSelectedLibraryVideoId('');
      setAttachMode('none');
      setReplyTo(null);
      onClearPrefillVideo?.();
      showToast({
        type: 'success',
        message: t('បានផ្ញើសារវីដេអូដោយជោគជ័យ', 'Video message sent'),
      });
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : t('មានបញ្ហាក្នុងការផ្ញើសារវីដេអូ', 'Failed to send video message')
      );
    } finally {
      setSending(false);
    }
  }

  async function handleToggleLike(msg: VideoMessage) {
    const alreadyLiked = msg.likedBy.includes(voterId);
    const optimisticLikedBy = alreadyLiked
      ? msg.likedBy.filter((id) => id !== voterId)
      : [...msg.likedBy, voterId];
    onMessageLiked(msg.id, optimisticLikedBy.length, optimisticLikedBy);

    try {
      const res = await fetch(`/api/messages/${encodeURIComponent(msg.id)}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voterId }),
      });
      if (res.ok) {
        const data = await res.json();
        onMessageLiked(msg.id, data.likes, data.likedBy);
      }
    } catch {
      // Keep optimistic update
    }
  }

  async function handleDelete(msgId: string) {
    setDeletingId(msgId);
    try {
      const res = await fetch(`/api/messages/${encodeURIComponent(msgId)}`, {
        method: 'DELETE',
        headers: { 'x-creator-token': getCreatorToken() },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('មិនអាចលុបសារបានទេ', 'Could not delete message'));
      }
      onMessageDeleted(msgId);
      showToast({ type: 'info', message: t('បានលុបសារវីដេអូ', 'Deleted video message') });
    } catch (err) {
      showToast({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : t('មានបញ្ហាក្នុងការលុបសារ', 'Error deleting message'),
      });
    } finally {
      setDeletingId(null);
    }
  }

  async function handleCopyQuickLink() {
    if (!quickShareVideo) return;
    const shareUrl = getVideoShareUrl(quickShareVideo.id);
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedQuickLink(true);
      showToast({
        type: 'success',
        message: t('បានចម្លងតំណចែករំលែកវីដេអូ', 'Copied video share link'),
      });
      window.setTimeout(() => setCopiedQuickLink(false), 2000);
    }
  }

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const quickShareUrl = quickShareVideo ? getVideoShareUrl(quickShareVideo.id) : '';
  const encodedQuickUrl = encodeURIComponent(quickShareUrl);
  const encodedQuickTitle = encodeURIComponent(quickShareVideo?.title || 'Cloud Video 2026');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main Column: Video Message Composer & Stream */}
      <div className="lg:col-span-8 space-y-6">
        {/* Composer Card */}
        <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 min-w-0">
              {userProfile.avatarUrl ? (
                <img
                  src={userProfile.avatarUrl}
                  alt={userProfile.displayName || t('ទម្រង់ខ្ញុំ', 'My Profile')}
                  className="w-10 h-10 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
                  <User className="w-5 h-5" />
                </div>
              )}
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#09090B] dark:text-white truncate">
                  {userProfile.displayName || t('អ្នកប្រើប្រាស់', 'User')}
                </h2>
                <p className="text-xs text-[#52525B] dark:text-zinc-400">
                  {t(
                    'ផ្ញើសារ ភ្ជាប់វីដេអូ ឬចែករំលែកតំណវីដេអូនៅទីនេះ',
                    'Send messages, attach videos, or share video links here'
                  )}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenProfile}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 text-xs font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              {t('ប្តូរឈ្មោះ / រូបភាព', 'Edit Name / Photo')}
            </button>
          </div>

          {replyTo && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-[#E4E4E7] dark:border-zinc-800">
              <div className="min-w-0 text-xs">
                <span className="font-semibold text-[#E11D48]">
                  {t('ឆ្លើយតបទៅ', 'Replying to')} {replyTo.senderName}
                </span>
                <span className="text-[#52525B] dark:text-zinc-400"> · </span>
                <span className="text-[#52525B] dark:text-zinc-400 truncate">
                  {replyTo.text || replyTo.videoTitle || t('វីដេអូ', 'Video')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                aria-label={t('បោះបង់ការឆ្លើយតប', 'Cancel reply')}
                className="w-7 h-7 rounded-lg text-zinc-500 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 inline-flex items-center justify-center shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-12">
                <label htmlFor="msg-recipient" className="sr-only">
                  {t('អ្នកទទួលសារ (ស្រេចចិត្ត)', 'Recipient (optional)')}
                </label>
                <input
                  id="msg-recipient"
                  type="text"
                  maxLength={60}
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder={t(
                    'ផ្ញើទៅកាន់ (ស្រេចចិត្ត)៖ ឧ. សាធារណៈ ឬឈ្មោះមិត្តភក្តិ...',
                    'To (optional): e.g. Everyone or a friend...'
                  )}
                  className="w-full min-h-[40px] px-3.5 py-2 text-xs sm:text-sm bg-zinc-50 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                />
              </div>

              <div className="sm:col-span-12">
                <label htmlFor="msg-body" className="sr-only">
                  {t('ខ្លឹមសារសារវីដេអូ', 'Message text')}
                </label>
                <textarea
                  id="msg-body"
                  rows={3}
                  maxLength={1500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={t(
                    'សរសេរសារ ឬពាក្យណែនាំអំពីវីដេអូ...',
                    'Write a message or note about the video...'
                  )}
                  className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48] resize-none"
                />
              </div>
            </div>

            {/* Video Attachment Picker Modes */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setAttachMode((prev) => (prev === 'library' ? 'none' : 'library'))
                }
                className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
                  attachMode === 'library'
                    ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] border-transparent'
                    : 'bg-white dark:bg-zinc-950 border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                <Film className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>{t('ភ្ជាប់វីដេអូក្នុងកម្មវិធី', 'Attach Library Video')}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setAttachMode((prev) => (prev === 'link' ? 'none' : 'link'))
                }
                className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 ${
                  attachMode === 'link'
                    ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] border-transparent'
                    : 'bg-white dark:bg-zinc-950 border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                <Link2 className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>{t('ភ្ជាប់តាមលីងវីដេអូ', 'Attach Video Link')}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenRecordOrUpload('upload')}
                className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-950 text-[#09090B] dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>{t('បង្ហោះវីដេអូថ្មី', 'Upload New Video')}</span>
              </button>
            </div>

            {attachMode === 'library' && (
              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-[#E4E4E7] dark:border-zinc-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="msg-library-video"
                    className="text-xs font-medium text-[#09090B] dark:text-zinc-200"
                  >
                    {t('ជ្រើសរើសវីដេអូដើម្បីផ្ញើក្នុងសារ៖', 'Choose a video to attach:')}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMode('none');
                      setSelectedLibraryVideoId('');
                      onClearPrefillVideo?.();
                    }}
                    className="text-xs text-zinc-500 hover:text-[#09090B] dark:hover:text-white"
                  >
                    {t('ដកចេញ', 'Remove')}
                  </button>
                </div>

                {videos.length === 0 ? (
                  <p className="text-xs text-[#52525B] dark:text-zinc-400">
                    {t('មិនទាន់មានវីដេអូក្នុងបណ្ណាល័យនៅឡើយទេ។', 'No videos in your library yet.')}
                  </p>
                ) : (
                  <select
                    id="msg-library-video"
                    value={selectedLibraryVideoId}
                    onChange={(e) => setSelectedLibraryVideoId(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                  >
                    <option value="">
                      {t(
                        `-- ជ្រើសវីដេអូពីបណ្ណាល័យ (${videos.length}) --`,
                        `-- Select video from library (${videos.length}) --`
                      )}
                    </option>
                    {videos.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title} ({v.authorName})
                      </option>
                    ))}
                  </select>
                )}

                {selectedLibraryVideo && (
                  <div className="flex items-center gap-3 pt-1">
                    <div className="w-16 aspect-video rounded-lg bg-zinc-900 overflow-hidden shrink-0 flex items-center justify-center">
                      {selectedLibraryVideo.thumbnailUrl ||
                      (selectedLibraryVideo.sourceType === 'link' &&
                        getYoutubeThumbnail(selectedLibraryVideo.videoUrl)) ? (
                        <img
                          src={
                            selectedLibraryVideo.thumbnailUrl ||
                            getYoutubeThumbnail(selectedLibraryVideo.videoUrl)
                          }
                          alt={selectedLibraryVideo.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-4 h-4 text-zinc-400" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#09090B] dark:text-white truncate">
                        {selectedLibraryVideo.title}
                      </p>
                      <p className="text-[11px] text-[#52525B] dark:text-zinc-400 truncate">
                        {selectedLibraryVideo.authorName} · {categoryLabel(selectedLibraryVideo.category)}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {attachMode === 'link' && (
              <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-[#E4E4E7] dark:border-zinc-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="msg-video-link"
                    className="text-xs font-medium text-[#09090B] dark:text-zinc-200"
                  >
                    {t(
                      'បិទភ្ជាប់តំណវីដេអូ (Pornhub, SpankBang, TikTok, YouTube, X, MP4)៖',
                      'Paste video URL (Pornhub, SpankBang, TikTok, YouTube, X, MP4):'
                    )}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachMode('none');
                      setAttachedLinkUrl('');
                    }}
                    className="text-xs text-zinc-500 hover:text-[#09090B] dark:hover:text-white"
                  >
                    {t('ដកចេញ', 'Remove')}
                  </button>
                </div>
                <input
                  id="msg-video-link"
                  type="url"
                  value={attachedLinkUrl}
                  onChange={(e) => setAttachedLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                />
                {attachedLinkUrl.trim() && (
                  <p className="text-[11px] text-[#52525B] dark:text-zinc-400">
                    {parsedAttachedLink.valid
                      ? `${t('ប្រភព៖', 'Source:')} ${parsedAttachedLink.label}`
                      : t(
                          'តំណមិនទាន់ត្រឹមត្រូវ (ត្រូវផ្តើមដោយ https:// ឬ http://)',
                          'Invalid URL (must start with https:// or http://)'
                        )}
                  </p>
                )}
              </div>
            )}

            {formError && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-end">
              <button
                type="submit"
                disabled={sending}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#E11D48] text-white text-sm font-medium inline-flex items-center gap-2 hover:bg-rose-700 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {sending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t('កំពុងផ្ញើ...', 'Sending...')}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>{t('ផ្ញើសារវីដេអូ', 'Send Video Message')}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        {/* Filter & Search Row */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(
              [
                {
                  key: 'all',
                  label: t(`សារទាំងអស់ (${messages.length})`, `All (${messages.length})`),
                },
                {
                  key: 'with_video',
                  label: t(
                    `មានភ្ជាប់វីដេអូ (${messages.filter((m) => Boolean(m.videoUrl || m.videoId)).length})`,
                    `With Video (${messages.filter((m) => Boolean(m.videoUrl || m.videoId)).length})`
                  ),
                },
                {
                  key: 'mine',
                  label: t(
                    `សាររបស់ខ្ញុំ (${messages.filter((m) => Boolean(m.isOwner)).length})`,
                    `My Messages (${messages.filter((m) => Boolean(m.isOwner)).length})`
                  ),
                },
              ] as Array<{ key: MessageFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  filter === tab.key
                    ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B]'
                    : 'bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('ស្វែងរកសារ...', 'Search messages...')}
                aria-label={t('ស្វែងរកក្នុងប្រអប់សារ', 'Search messages')}
                className="w-full min-h-[40px] pl-9 pr-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
            </div>
            <button
              type="button"
              onClick={() => void onRefreshMessages()}
              aria-label={t('ផ្ទុកសារឡើងវិញ', 'Refresh messages')}
              title={t('ផ្ទុកសារឡើងវិញ', 'Refresh messages')}
              className="w-10 h-10 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[#52525B] dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center justify-center shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </section>

        {/* Messages Stream */}
        <section className="space-y-4" aria-live="polite">
          {loadingMessages ? (
            <div className="space-y-3">
              {[1, 2].map((n) => (
                <div
                  key={n}
                  className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-5 animate-pulse space-y-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-zinc-200 dark:bg-zinc-800" />
                    <div className="h-3.5 w-36 bg-zinc-200 dark:bg-zinc-800 rounded" />
                  </div>
                  <div className="h-4 w-3/4 bg-zinc-200 dark:bg-zinc-800 rounded" />
                </div>
              ))}
            </div>
          ) : messagesError ? (
            <div className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-8 text-center space-y-3">
              <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
                {messagesError}
              </p>
              <button
                type="button"
                onClick={() => void onRefreshMessages()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t('ព្យាយាមម្តងទៀត', 'Try Again')}</span>
              </button>
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-8 sm:p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center mx-auto">
                <MessageSquarePlus className="w-6 h-6" />
              </div>
              <h3 className="text-base font-semibold text-[#09090B] dark:text-white">
                {messages.length === 0
                  ? t('មិនទាន់មានសារវីដេអូនៅឡើយទេ', 'No video messages yet')
                  : t('រកមិនឃើញសារតាមតម្រងនេះទេ', 'No messages match this filter')}
              </h3>
              <p className="text-xs sm:text-sm text-[#52525B] dark:text-zinc-400 max-w-md mx-auto leading-relaxed">
                {t(
                  'ចាប់ផ្តើមសរសេរសារ ភ្ជាប់វីដេអូពីបណ្ណាល័យ ឬផ្ញើតំណវីដេអូខាងលើ ដើម្បីចែករំលែកទៅកាន់អ្នកដទៃ។',
                  'Start writing a message, attach a library video, or paste a video link above to share.'
                )}
              </p>
            </div>
          ) : (
            filteredMessages.map((msg) => {
              const linkedLibraryVideo = msg.videoId
                ? videos.find((v) => v.id === msg.videoId) || null
                : null;
              const playable =
                linkedLibraryVideo ||
                messageToPlayablePost(msg, t('វីដេអូក្នុងសារ', 'Video in message'));
              const thumb =
                playable?.thumbnailUrl ||
                msg.thumbnailUrl ||
                (playable?.sourceType === 'link'
                  ? getYoutubeThumbnail(playable.videoUrl)
                  : undefined);
              const isLiked = msg.likedBy.includes(voterId);
              const isDownloadingThis = downloadingMsgId === msg.id;

              return (
                <article
                  key={msg.id}
                  className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-3.5"
                >
                  {/* Message Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {msg.senderAvatar ? (
                        <img
                          src={msg.senderAvatar}
                          alt={msg.senderName}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center shrink-0">
                          <User className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center flex-wrap gap-1.5 text-sm">
                          <span className="font-semibold text-[#09090B] dark:text-white truncate">
                            {msg.senderName}
                          </span>
                          {msg.recipientName && (
                            <>
                              <span className="text-xs text-zinc-400" aria-hidden="true">
                                →
                              </span>
                              <span className="text-xs font-medium text-[#E11D48] dark:text-rose-400 truncate">
                                {msg.recipientName}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-xs text-[#52525B] dark:text-zinc-400">
                          {formatTime(msg.createdAt)}
                        </p>
                      </div>
                    </div>

                    {msg.isOwner && (
                      <button
                        type="button"
                        disabled={deletingId === msg.id}
                        onClick={() => void handleDelete(msg.id)}
                        aria-label={t('លុបសារ', 'Delete message')}
                        title={t('លុបសារ', 'Delete message')}
                        className="w-9 h-9 rounded-lg text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center transition-colors shrink-0 disabled:opacity-50"
                      >
                        {deletingId === msg.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>

                  {/* Reply Context */}
                  {msg.replyToSender && (
                    <div className="px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-950/70 border border-[#E4E4E7] dark:border-zinc-800 text-xs text-[#52525B] dark:text-zinc-400">
                      <span className="font-semibold text-[#09090B] dark:text-zinc-200">
                        {t('ឆ្លើយតប', 'Reply to')} {msg.replyToSender}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="line-clamp-1">{msg.replyToText}</span>
                    </div>
                  )}

                  {/* Message Text */}
                  {msg.text && (
                    <p className="text-sm text-[#09090B] dark:text-zinc-100 leading-relaxed whitespace-pre-line break-words">
                      {msg.text}
                    </p>
                  )}

                  {/* Attached Video Card */}
                  {playable && (
                    <div className="rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 p-3 flex flex-col sm:flex-row sm:items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onOpenVideo(playable)}
                        className="relative w-full sm:w-36 aspect-video rounded-lg bg-zinc-900 overflow-hidden shrink-0 flex items-center justify-center group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
                      >
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={playable.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                        ) : (
                          <Film className="w-6 h-6 text-zinc-400" />
                        )}
                        <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                          <span className="w-9 h-9 rounded-full bg-white/95 text-[#09090B] flex items-center justify-center shadow">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </span>
                        </div>
                        {playable.durationSeconds && (
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-white leading-none">
                            {formatDuration(playable.durationSeconds)}
                          </span>
                        )}
                      </button>

                      <div className="min-w-0 flex-1 space-y-2">
                        <div>
                          <p className="text-sm font-semibold text-[#09090B] dark:text-white line-clamp-2 leading-snug">
                            {playable.title}
                          </p>
                          <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5 truncate">
                            {linkedLibraryVideo
                              ? `${linkedLibraryVideo.authorName} · ${categoryLabel(linkedLibraryVideo.category)}`
                              : playable.embedProvider && playable.embedProvider !== 'direct'
                                ? playable.embedProvider.toUpperCase()
                                : t('វីដេអូភ្ជាប់តាមតំណ', 'Linked Video')}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenVideo(playable)}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 transition-colors whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>{t('មើលវីដេអូ', 'Watch Video')}</span>
                          </button>

                          {linkedLibraryVideo && (
                            <button
                              type="button"
                              onClick={() => onShareVideo(linkedLibraryVideo)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-200 inline-flex items-center gap-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>{t('ចែករំលែក', 'Share')}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isDownloadingThis}
                            onClick={async () => {
                              setDownloadingMsgId(msg.id);
                              try {
                                await downloadVideoWithProgress({
                                  videoId: linkedLibraryVideo?.id || msg.id,
                                  sourceType: playable.sourceType,
                                  externalUrl: playable.videoUrl,
                                  title: playable.title,
                                  mimeType: playable.mimeType,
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
                                setDownloadingMsgId(null);
                              }
                            }}
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-[#09090B] dark:text-zinc-200 inline-flex items-center gap-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                          >
                            {isDownloadingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>{t('ទាញយក', 'Download')}</span>
                          </button>

                          {playable.sourceType === 'link' && (
                            <a
                              href={playable.videoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-[#52525B] dark:text-zinc-300 inline-flex items-center gap-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>{t('ប្រភព', 'Source')}</span>
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Message Actions */}
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleLike(msg)}
                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        isLiked
                          ? 'text-[#E11D48] bg-rose-50 dark:bg-rose-950/50'
                          : 'text-[#52525B] dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
                      <span className="tabular-nums">{msg.likes}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setReplyTo(msg);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Reply className="w-3.5 h-3.5" />
                      <span>{t('ឆ្លើយតប', 'Reply')}</span>
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </section>
      </div>

      {/* Right Column: Quick Share Video Panel */}
      <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-24">
        <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-[#09090B] dark:text-white">
                {t('ចែករំលែកវីដេអូរហ័ស', 'Quick Video Share')}
              </h2>
              <p className="text-xs text-[#52525B] dark:text-zinc-400">
                {t('ជ្រើសវីដេអូដើម្បីផ្ញើទៅបណ្តាញសង្គម ឬចម្លងតំណ', 'Select a video to share or copy link')}
              </p>
            </div>
          </div>

          {videos.length === 0 ? (
            <p className="text-xs text-[#52525B] dark:text-zinc-400 leading-relaxed">
              {t(
                'បង្ហោះវីដេអូជាមុនសិន ដើម្បីបង្កើតតំណចែករំលែកភ្លាមៗ។',
                'Upload a video first to generate share links instantly.'
              )}
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="quick-share-select"
                  className="block text-xs font-medium text-[#52525B] dark:text-zinc-400"
                >
                  {t('ជ្រើសរើសវីដេអូ៖', 'Select video:')}
                </label>
                <select
                  id="quick-share-select"
                  value={quickShareVideo?.id || ''}
                  onChange={(e) => setQuickShareVideoId(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm bg-zinc-50 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                >
                  {videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>

              {quickShareVideo && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      aria-label={t('តំណចែករំលែកវីដេអូ', 'Video share link')}
                      value={quickShareUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 min-w-0 min-h-[38px] px-3 py-1.5 text-xs font-mono bg-zinc-50 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-200 rounded-xl"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyQuickLink()}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        copiedQuickLink
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B]'
                      }`}
                    >
                      {copiedQuickLink ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedQuickLink ? t('បានចម្លង', 'Copied') : t('ចម្លង', 'Copy')}</span>
                    </button>
                  </div>

                  {canNativeShare && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator
                          .share({
                            title: quickShareVideo.title,
                            text: t(
                              `ទស្សនាវីដេអូ "${quickShareVideo.title}" នៅលើ Cloud Video 2026`,
                              `Watch "${quickShareVideo.title}" on Cloud Video 2026`
                            ),
                            url: quickShareUrl,
                          })
                          .catch(() => {});
                      }}
                      className="w-full min-h-[40px] px-3.5 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center justify-center gap-2 hover:bg-rose-700 transition-colors"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>{t('ចែករំលែកតាមទូរស័ព្ទ', 'Share via Device')}</span>
                    </button>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    {[
                      {
                        name: 'Telegram',
                        href: `https://t.me/share/url?url=${encodedQuickUrl}&text=${encodedQuickTitle}`,
                        icon: Send,
                      },
                      {
                        name: 'Facebook',
                        href: `https://www.facebook.com/sharer/sharer.php?u=${encodedQuickUrl}`,
                        icon: Share2,
                      },
                      {
                        name: 'WhatsApp',
                        href: `https://wa.me/?text=${encodedQuickTitle}%20${encodedQuickUrl}`,
                        icon: MessageCircle,
                      },
                      {
                        name: 'Email',
                        href: `mailto:?subject=${encodedQuickTitle}&body=${encodedQuickTitle}%0A${encodedQuickUrl}`,
                        icon: Mail,
                      },
                    ].map((p) => {
                      const Icon = p.icon;
                      return (
                        <a
                          key={p.name}
                          href={p.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] px-3 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium text-[#09090B] dark:text-zinc-200 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Icon className="w-3.5 h-3.5 text-[#E11D48]" />
                          <span>{p.name}</span>
                        </a>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setAttachMode('library');
                      setSelectedLibraryVideoId(quickShareVideo.id);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="w-full min-h-[40px] px-3.5 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs font-medium text-[#09090B] dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5 text-[#E11D48]" />
                    <span>{t('ភ្ជាប់វីដេអូនេះចូលប្រអប់សារ', 'Attach Video to Message')}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </aside>
    </div>
  );
}
