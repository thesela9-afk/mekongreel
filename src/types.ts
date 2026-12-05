export type VideoSourceType = 'upload' | 'record' | 'link';

export type VideoCategory =
  | 'ទាំងអស់'
  | 'វីដេអូខ្លី'
  | 'តន្ត្រី'
  | 'អប់រំ'
  | 'កម្សាន្ត'
  | 'បច្ចេកវិទ្យា'
  | 'ទេសចរណ៍';

export interface VideoComment {
  id: string;
  authorName: string;
  authorAvatar?: string;
  text: string;
  createdAt: string;
}

export interface UserProfile {
  displayName: string;
  avatarUrl: string;
  updatedAt?: string;
}

export interface VideoPost {
  id: string;
  title: string;
  description: string;
  category: Exclude<VideoCategory, 'ទាំងអស់'>;
  authorName: string;
  sourceType: VideoSourceType;
  videoUrl: string;
  embedUrl?: string;
  embedProvider?: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'spankbang' | 'pornhub' | 'direct';
  thumbnailUrl?: string;
  mimeType?: string;
  fileSize?: number;
  durationSeconds?: number;
  views: number;
  likes: number;
  likedBy: string[];
  comments: VideoComment[];
  createdAt: string;
  updatedAt: string;
  isOwner?: boolean;
  needsFileRestore?: boolean;
}

export interface LocalVaultEntry {
  id: string;
  title: string;
  description: string;
  category: Exclude<VideoCategory, 'ទាំងអស់'>;
  authorName: string;
  sourceType: VideoSourceType;
  videoUrl?: string;
  embedUrl?: string;
  embedProvider?: 'youtube' | 'vimeo' | 'google_drive' | 'x' | 'spankbang' | 'pornhub' | 'direct';
  thumbnailUrl?: string;
  durationSeconds?: number;
  mimeType?: string;
  fileSize?: number;
  videoBlob?: Blob;
  thumbnailBlob?: Blob;
  views?: number;
  likes?: number;
  likedBy?: string[];
  comments?: VideoPost['comments'];
  savedToVault?: boolean;
  createdAt: string;
  updatedAt?: string;
  creatorToken: string;
}

export interface VideoMessage {
  id: string;
  senderName: string;
  senderAvatar?: string;
  recipientName?: string;
  text: string;
  videoId?: string;
  videoTitle?: string;
  videoUrl?: string;
  thumbnailUrl?: string;
  embedUrl?: string;
  embedProvider?: VideoPost['embedProvider'];
  replyToId?: string;
  replyToSender?: string;
  replyToText?: string;
  likes: number;
  likedBy: string[];
  isOwner?: boolean;
  createdAt: string;
}

