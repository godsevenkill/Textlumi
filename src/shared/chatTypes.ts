export type ProfanityMode = 'censor' | 'block';

export interface ChatUser {
  id: string;
  name: string;
  avatarColor: string;
  joinedAt: number;
}

export interface ReplyReference {
  id: string;
  senderName: string;
  contentPreview: string;
}

export interface ChatMessage {
  id: string;
  type: 'chat' | 'system';
  senderId: string;
  senderName: string;
  content: string;
  wasFiltered: boolean;
  translatedFrom?: string;
  replyTo?: ReplyReference;
  timestamp: number;
}

export type ActivityAction = 'join' | 'leave' | 'moderation';

export interface ActivityLogEntry {
  id: string;
  action: ActivityAction;
  userName: string;
  detail: string;
  timestamp: number;
}

export interface RoomConfig {
  maxUsers: number;
  profanityMode: ProfanityMode;
  customBannedWords: string[];
}

export interface RoomPublicStatus {
  onlineCount: number;
  maxUsers: number;
}

export interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'th', label: 'ไทย', nativeLabel: 'ภาษาไทย' },
  { code: 'en', label: 'อังกฤษ', nativeLabel: 'English' },
  { code: 'ja', label: 'ญี่ปุ่น', nativeLabel: '日本語' },
  { code: 'zh', label: 'จีน', nativeLabel: '中文' },
  { code: 'ko', label: 'เกาหลี', nativeLabel: '한국어' },
  { code: 'vi', label: 'เวียดนาม', nativeLabel: 'Tiếng Việt' },
  { code: 'lo', label: 'ลาว', nativeLabel: 'ພາສາລາວ' },
  { code: 'my', label: 'พม่า', nativeLabel: 'မြန်မာဘာသာ' },
  { code: 'fr', label: 'ฝรั่งเศส', nativeLabel: 'Français' },
  { code: 'es', label: 'สเปน', nativeLabel: 'Español' },
  { code: 'de', label: 'เยอรมัน', nativeLabel: 'Deutsch' },
];
