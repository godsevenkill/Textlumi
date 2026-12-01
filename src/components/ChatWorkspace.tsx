import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowDown,
  CornerDownRight,
  Download,
  Filter,
  History,
  Languages,
  Loader2,
  LogIn,
  LogOut,
  Reply,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  User,
  Users,
  X,
} from 'lucide-react';
import { checkAndFilterProfanity } from '../shared/profanity.ts';
import {
  SUPPORTED_LANGUAGES,
  type ActivityLogEntry,
  type ChatMessage,
  type ChatUser,
  type ProfanityMode,
  type RoomConfig,
} from '../shared/chatTypes.ts';
import { ModerationModal } from './ModerationModal.tsx';

interface ChatWorkspaceProps {
  connectionState: 'connected' | 'reconnecting' | 'disconnected';
  currentUser: ChatUser;
  users: ChatUser[];
  messages: ChatMessage[];
  activityLogs: ActivityLogEntry[];
  roomConfig: RoomConfig;
  serverError: string | null;
  onDismissServerError: () => void;
  onSendMessage: (content: string, translatedFrom?: string, replyToId?: string) => void;
  onSaveConfig: (profanityMode: ProfanityMode, customBannedWords: string[]) => void;
  onClearHistory: () => void;
  onLeave: () => void;
}

interface MessageTranslation {
  text: string;
  targetLang: string;
  targetLangLabel: string;
  detectedSource: string;
  visible: boolean;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function formatTimeWithSeconds(ts: number): string {
  return new Date(ts).toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatDateHeading(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  if (isToday) return 'วันนี้';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();
  if (isYesterday) return 'เมื่อวาน';

  return date.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function ChatWorkspace({
  connectionState,
  currentUser,
  users,
  messages,
  activityLogs,
  roomConfig,
  serverError,
  onDismissServerError,
  onSendMessage,
  onSaveConfig,
  onClearHistory,
  onLeave,
}: ChatWorkspaceProps) {
  const [draft, setDraft] = useState('');
  const [originalDraft, setOriginalDraft] = useState<string | null>(null);
  const [translatedFromLabel, setTranslatedFromLabel] = useState<string | undefined>(undefined);
  const [composeTargetLang, setComposeTargetLang] = useState('en');
  const [readTargetLang, setReadTargetLang] = useState('th');
  const [isTranslatingDraft, setIsTranslatingDraft] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);

  const [translations, setTranslations] = useState<Record<string, MessageTranslation>>({});
  const [translatingMsgIds, setTranslatingMsgIds] = useState<Record<string, boolean>>({});

  const [sidebarTab, setSidebarTab] = useState<'members' | 'activity'>('members');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [streamFilter, setStreamFilter] = useState<'all' | 'chat' | 'system'>('all');

  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const [modModalOpen, setModModalOpen] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const highlightTimerRef = useRef<number | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  // Auto-scroll when new messages arrive if near bottom
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 180) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 240);
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Filtered messages for display & search
  const visibleMessages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((msg) => {
      if (streamFilter !== 'all' && msg.type !== streamFilter) return false;
      if (!q) return true;
      return (
        msg.content.toLowerCase().includes(q) || msg.senderName.toLowerCase().includes(q)
      );
    });
  }, [messages, searchQuery, streamFilter]);

  const sortedUsers = useMemo(() => {
    return [...users].sort((a, b) => a.joinedAt - b.joinedAt);
  }, [users]);

  const draftProfanity = useMemo(() => {
    if (!draft.trim()) return { hasProfanity: false };
    return checkAndFilterProfanity(draft, roomConfig.customBannedWords);
  }, [draft, roomConfig.customBannedWords]);

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed, translatedFromLabel, replyingTo?.id);
    setDraft('');
    setOriginalDraft(null);
    setTranslatedFromLabel(undefined);
    setReplyingTo(null);
    setTranslateError(null);
  };

  const handleReplyToMessage = (msg: ChatMessage) => {
    setReplyingTo(msg);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  };

  const scrollToMessage = (targetId: string) => {
    const targetEl = messageRefs.current[targetId];
    if (!targetEl) return;
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMsgId(null);
      highlightTimerRef.current = null;
    }, 1600);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && replyingTo) {
      setReplyingTo(null);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleTranslateDraft = async () => {
    const sourceText = draft.trim();
    if (!sourceText || isTranslatingDraft) return;
    setIsTranslatingDraft(true);
    setTranslateError(null);

    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sourceText, targetLang: composeTargetLang }),
      });
      const data = (await res.json()) as {
        translatedText?: string;
        detectedSourceLanguage?: string;
        targetLangLabel?: string;
        error?: string;
      };

      if (!res.ok || !data.translatedText) {
        setTranslateError(data.error ?? 'ไม่สามารถแปลข้อความได้ในขณะนี้');
        return;
      }

      if (originalDraft === null) {
        setOriginalDraft(sourceText);
      }
      setDraft(data.translatedText);
      setTranslatedFromLabel(data.detectedSourceLanguage ?? 'ต้นฉบับ');
    } catch {
      setTranslateError('ไม่สามารถเชื่อมต่อบริการแปลภาษาได้');
    } finally {
      setIsTranslatingDraft(false);
    }
  };

  const handleRestoreDraft = () => {
    if (originalDraft !== null) {
      setDraft(originalDraft);
      setOriginalDraft(null);
      setTranslatedFromLabel(undefined);
    }
  };

  const handleTranslateMessage = async (msg: ChatMessage) => {
    const existing = translations[msg.id];
    if (existing && existing.targetLang === readTargetLang) {
      setTranslations((prev) => ({
        ...prev,
        [msg.id]: { ...existing, visible: !existing.visible },
      }));
      return;
    }

    setTranslatingMsgIds((prev) => ({ ...prev, [msg.id]: true }));
    setTranslateError(null);

    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: msg.content, targetLang: readTargetLang }),
      });
      const data = (await res.json()) as {
        translatedText?: string;
        detectedSourceLanguage?: string;
        targetLang?: string;
        targetLangLabel?: string;
        error?: string;
      };

      if (!res.ok || !data.translatedText) {
        setTranslateError(data.error ?? 'แปลข้อความไม่สำเร็จ');
        return;
      }

      setTranslations((prev) => ({
        ...prev,
        [msg.id]: {
          text: data.translatedText!,
          targetLang: data.targetLang ?? readTargetLang,
          targetLangLabel: data.targetLangLabel ?? readTargetLang,
          detectedSource: data.detectedSourceLanguage ?? 'ไม่ระบุ',
          visible: true,
        },
      }));
    } catch {
      setTranslateError('ไม่สามารถเชื่อมต่อบริการแปลภาษาได้');
    } finally {
      setTranslatingMsgIds((prev) => ({ ...prev, [msg.id]: false }));
    }
  };

  const handleExportHistory = () => {
    const lines = [
      `ประวัติการสนทนา — ห้องแชททีมเรียลไทม์`,
      `ส่งออกเมื่อ: ${new Date().toLocaleString('th-TH')}`,
      `จำนวนข้อความ: ${messages.length} รายการ`,
      `--------------------------------------------------`,
      ...messages.map((m) => {
        const ts = new Date(m.timestamp).toLocaleString('th-TH');
        if (m.type === 'system') {
          return `[${ts}] * ${m.content}`;
        }
        const replyPart = m.replyTo
          ? ` [ตอบกลับ ${m.replyTo.senderName}: "${m.replyTo.contentPreview}"]`
          : '';
        return `[${ts}] ${m.senderName}${replyPart}: ${m.content}`;
      }),
      '',
      `--------------------------------------------------`,
      `ประวัติการเข้า-ออก (${activityLogs.length} รายการ)`,
      ...activityLogs.map((a) => {
        const ts = new Date(a.timestamp).toLocaleString('th-TH');
        return `[${ts}] ${a.userName} — ${a.detail}`;
      }),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chat-history-${new Date().toISOString().slice(0, 10)}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const reversedActivityLogs = useMemo(() => [...activityLogs].reverse(), [activityLogs]);

  return (
    <div className="h-screen flex flex-col bg-slate-50 overflow-hidden">
      {/* Top Workspace Header */}
      <header className="h-14 bg-white border-b border-slate-200 px-3 sm:px-5 flex items-center justify-between gap-4 shrink-0">
        {/* Zone 1: Brand + Real-time Connection State */}
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            ห้องแชททีมเรียลไทม์
          </span>
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              connectionState === 'connected'
                ? 'text-emerald-700'
                : connectionState === 'reconnecting'
                  ? 'text-amber-700'
                  : 'text-red-700'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                connectionState === 'connected'
                  ? 'bg-emerald-500'
                  : connectionState === 'reconnecting'
                    ? 'bg-amber-500 animate-pulse'
                    : 'bg-red-500'
              }`}
              aria-hidden="true"
            />
            <span>
              {connectionState === 'connected'
                ? 'เชื่อมต่อเรียลไทม์'
                : connectionState === 'reconnecting'
                  ? 'กำลังเชื่อมต่อใหม่...'
                  : 'ขาดการเชื่อมต่อ'}
            </span>
          </span>
        </div>

        {/* Zone 2: Reading Translation Target & Utility Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg">
            <Languages className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <label htmlFor="read-lang-select" className="text-xs text-slate-600 whitespace-nowrap">
              แปลเป็น:
            </label>
            <select
              id="read-lang-select"
              value={readTargetLang}
              onChange={(e) => setReadTargetLang(e.target.value)}
              className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label} ({lang.nativeLabel})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setSearchOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              searchOpen
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
            title="ค้นหาข้อความในประวัติ"
          >
            <Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">ค้นหา</span>
          </button>

          <button
            type="button"
            onClick={handleExportHistory}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            title="ส่งออกประวัติการสนทนาเป็นไฟล์ .txt"
          >
            <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">บันทึกประวัติ</span>
          </button>

          <button
            type="button"
            onClick={() => setModModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            title="ตั้งค่ากรองคำหยาบและจัดการประวัติ"
          >
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">กรองคำหยาบ</span>
          </button>

          <div
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap shrink-0"
            title={`ชื่อของคุณ: ${currentUser.name}`}
          >
            <User className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            <span className="max-w-[96px] truncate">{currentUser.name}</span>
          </div>

          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="font-mono-tabular">
              {users.length}/{roomConfig.maxUsers}
            </span>
          </button>

          <button
            type="button"
            onClick={onLeave}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            title="ออกจากห้องแชท"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">ออก</span>
          </button>
        </div>
      </header>

      {/* Main Content Area: Chat + Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left/Center Chat Viewport */}
        <main className="flex-1 flex flex-col min-w-0 bg-white">
          {/* Optional Search & Filter Bar */}
          {searchOpen && (
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2.5 shrink-0">
              <div className="relative flex-1 min-w-[200px]">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหาข้อความหรือชื่อผู้ส่งในประวัติ..."
                  className="w-full h-9 pl-8 pr-8 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    aria-label="ล้างคำค้นหา"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg text-xs">
                <Filter className="w-3.5 h-3.5 text-slate-500 ml-1.5 mr-1" aria-hidden="true" />
                {(
                  [
                    { id: 'all', label: 'ทั้งหมด' },
                    { id: 'chat', label: 'เฉพาะแชท' },
                    { id: 'system', label: 'เข้า-ออก' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStreamFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                      streamFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Error / Alert Banner */}
          {(serverError || translateError) && (
            <div className="px-4 py-2 bg-red-50 border-b border-red-200 flex items-center justify-between gap-3 text-xs text-red-700 shrink-0">
              <span>{serverError || translateError}</span>
              <button
                type="button"
                onClick={() => {
                  onDismissServerError();
                  setTranslateError(null);
                }}
                className="p-1 text-red-500 hover:text-red-800"
                aria-label="ปิดการแจ้งเตือน"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Message Stream */}
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto custom-scrollbar px-4 sm:px-6 py-4 space-y-3 relative"
          >
            {visibleMessages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
                <Languages className="w-8 h-8 text-slate-300 mb-3" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-700">
                  {searchQuery ? 'ไม่พบข้อความที่ตรงกับคำค้นหา' : 'ยังไม่มีข้อความสนทนา'}
                </p>
                <p className="mt-1 text-xs text-slate-500 max-w-sm">
                  {searchQuery
                    ? 'ลองเปลี่ยนคำค้นหาหรือปรับตัวกรองข้อความด้านบน'
                    : 'พิมพ์ข้อความแรกเพื่อเริ่มพูดคุยกับทีม หรือใช้เครื่องมือแปลภาษาก่อนส่งด้านล่าง'}
                </p>
              </div>
            ) : (
              visibleMessages.map((msg, index) => {
                const prev = index > 0 ? visibleMessages[index - 1] : null;
                const currentDateLabel = formatDateHeading(msg.timestamp);
                const prevDateLabel = prev ? formatDateHeading(prev.timestamp) : null;
                const showDateDivider = currentDateLabel !== prevDateLabel;

                if (msg.type === 'system') {
                  return (
                    <div key={msg.id}>
                      {showDateDivider && (
                        <div className="my-4 flex items-center gap-3">
                          <div className="flex-1 h-px bg-slate-200" />
                          <span className="text-[11px] font-medium text-slate-400">
                            {currentDateLabel}
                          </span>
                          <div className="flex-1 h-px bg-slate-200" />
                        </div>
                      )}
                      <div className="flex items-center justify-center gap-2 py-1 text-xs text-slate-500">
                        <span className="font-mono-tabular text-[11px] text-slate-400">
                          {formatTime(msg.timestamp)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{msg.content}</span>
                      </div>
                    </div>
                  );
                }

                const isSelf = msg.senderId === currentUser.id;
                const translation = translations[msg.id];
                const isTranslating = Boolean(translatingMsgIds[msg.id]);

                return (
                  <div key={msg.id}>
                    {showDateDivider && (
                      <div className="my-4 flex items-center gap-3">
                        <div className="flex-1 h-px bg-slate-200" />
                        <span className="text-[11px] font-medium text-slate-400">
                          {currentDateLabel}
                        </span>
                        <div className="flex-1 h-px bg-slate-200" />
                      </div>
                    )}

                    <div
                      ref={(el) => {
                        messageRefs.current[msg.id] = el;
                      }}
                      className={`group flex items-start gap-3 py-2.5 px-3 rounded-lg transition-colors ${
                        highlightedMsgId === msg.id
                          ? 'bg-amber-50 ring-1 ring-amber-400'
                          : isSelf
                            ? 'bg-blue-50/50'
                            : 'hover:bg-slate-50'
                      }`}
                    >
                      {/* Avatar Initial */}
                      <div
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 mt-0.5"
                        style={{
                          backgroundColor:
                            users.find((u) => u.id === msg.senderId)?.avatarColor ?? '#334155',
                        }}
                        aria-hidden="true"
                      >
                        {msg.senderName.charAt(0).toUpperCase()}
                      </div>

                      {/* Message Content */}
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-semibold text-slate-900">
                            {msg.senderName}
                            {isSelf && (
                              <span className="ml-1 text-xs font-normal text-blue-700">(คุณ)</span>
                            )}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono-tabular text-[11px] text-slate-400">
                            {formatTime(msg.timestamp)}
                          </span>
                          {msg.wasFiltered && (
                            <span className="text-[11px] text-amber-700">
                              (คัดกรองคำไม่สุภาพ)
                            </span>
                          )}
                          {msg.translatedFrom && (
                            <span className="text-[11px] text-slate-400">
                              (แปลก่อนส่งจาก {msg.translatedFrom})
                            </span>
                          )}
                        </div>

                        {/* Quoted Reply Reference */}
                        {msg.replyTo && (
                          <button
                            type="button"
                            onClick={() => scrollToMessage(msg.replyTo!.id)}
                            className="mt-1.5 w-full text-left flex items-start gap-2 px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200/70 border border-slate-200 transition-colors"
                            title="คลิกเพื่อเลื่อนไปยังข้อความต้นฉบับ"
                          >
                            <Reply className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
                            <div className="min-w-0 flex-1 text-xs">
                              <span className="font-semibold text-slate-700">
                                ตอบกลับ {msg.replyTo.senderName}
                              </span>
                              <span className="text-slate-400 mx-1.5" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-slate-600 line-clamp-1">
                                {msg.replyTo.contentPreview}
                              </span>
                            </div>
                          </button>
                        )}

                        {/* Main Message Body */}
                        <p className="mt-1.5 text-[15px] text-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                          {msg.content}
                        </p>

                        {/* Translated Text Directly Underneath Main Message */}
                        {translation?.visible && (
                          <div className="mt-2 px-3 py-2 rounded-lg bg-blue-50/70 border border-blue-200 text-sm text-slate-800">
                            <div className="flex items-center justify-between gap-2 text-[11px] text-blue-800 mb-1">
                              <span className="inline-flex items-center gap-1 font-semibold">
                                <CornerDownRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>
                                  คำแปล ({translation.detectedSource} → {translation.targetLangLabel})
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setTranslations((prev) => ({
                                    ...prev,
                                    [msg.id]: { ...translation, visible: false },
                                  }))
                                }
                                className="text-blue-700 hover:text-blue-900 underline"
                              >
                                ซ่อนคำแปล
                              </button>
                            </div>
                            <p className="leading-relaxed whitespace-pre-wrap break-words text-slate-900">
                              {translation.text}
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Per-Message Actions: Reply & Translate */}
                      <div className="flex items-center gap-1.5 shrink-0 self-start mt-0.5">
                        <button
                          type="button"
                          onClick={() => handleReplyToMessage(msg)}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            replyingTo?.id === msg.id
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 border-slate-200 bg-white'
                          }`}
                          title="ตอบกลับข้อความนี้"
                        >
                          <Reply className="w-3 h-3" aria-hidden="true" />
                          <span>ตอบกลับ</span>
                        </button>

                        <button
                          type="button"
                          disabled={isTranslating}
                          onClick={() => handleTranslateMessage(msg)}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            translation?.visible && translation.targetLang === readTargetLang
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'text-slate-600 hover:text-blue-700 hover:bg-blue-50 border-slate-200 bg-white'
                          }`}
                          title={`แปลข้อความนี้เป็นภาษา${
                            SUPPORTED_LANGUAGES.find((l) => l.code === readTargetLang)?.label ?? 'ไทย'
                          }`}
                        >
                          {isTranslating ? (
                            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                          ) : (
                            <Languages className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>
                            {translation?.visible && translation.targetLang === readTargetLang
                              ? 'ซ่อนคำแปล'
                              : 'แปลภาษา'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {showScrollBottom && (
            <div className="relative">
              <button
                type="button"
                onClick={scrollToBottom}
                className="absolute bottom-3 right-6 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-sm transition-colors"
              >
                <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                <span>ข้อความล่าสุด</span>
              </button>
            </div>
          )}

          {/* Bottom Composer with Pre-Send Translator */}
          <div className="border-t border-slate-200 bg-slate-50 px-4 sm:px-6 py-3 shrink-0">
            {/* Pre-Send Translation Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-1">
                  <Languages className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
                  <label htmlFor="compose-lang" className="text-xs text-slate-600 whitespace-nowrap">
                    แปลก่อนส่งเป็น:
                  </label>
                  <select
                    id="compose-lang"
                    value={composeTargetLang}
                    onChange={(e) => setComposeTargetLang(e.target.value)}
                    className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.label} ({lang.nativeLabel})
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={!draft.trim() || isTranslatingDraft}
                  onClick={handleTranslateDraft}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 disabled:cursor-not-allowed border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {isTranslatingDraft ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Languages className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{isTranslatingDraft ? 'กำลังแปล...' : 'แปลข้อความก่อนส่ง'}</span>
                </button>

                {originalDraft !== null && (
                  <button
                    type="button"
                    onClick={handleRestoreDraft}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>คืนข้อความเดิม</span>
                  </button>
                )}
              </div>

              {/* Mobile reading language selector */}
              <div className="flex md:hidden items-center gap-1.5 text-xs">
                <span className="text-slate-500">แปลอ่าน:</span>
                <select
                  value={readTargetLang}
                  onChange={(e) => setReadTargetLang(e.target.value)}
                  className="font-semibold text-slate-800 bg-white border border-slate-200 rounded px-1.5 py-1"
                >
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Profanity warning preview */}
            {draftProfanity.hasProfanity && (
              <div className="mb-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                {roomConfig.profanityMode === 'block'
                  ? 'ตรวจพบคำไม่สุภาพ: ระบบตั้งค่าบล็อกการส่ง กรุณาแก้ไขข้อความก่อนส่ง'
                  : 'ตรวจพบคำไม่สุภาพ: ระบบจะเซ็นเซอร์เป็น *** อัตโนมัติเมื่อส่ง'}
              </div>
            )}

            {/* Replying-To Banner */}
            {replyingTo && (
              <div className="mb-2 px-3 py-2 bg-white border border-slate-300 rounded-lg flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  <Reply className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-slate-800 shrink-0">
                    กำลังตอบกลับ {replyingTo.senderName}:
                  </span>
                  <span className="text-slate-600 truncate">{replyingTo.content}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded shrink-0"
                  aria-label="ยกเลิกการตอบกลับ"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Textarea + Send CTA */}
            <div className="flex items-end gap-2.5">
              <textarea
                ref={textareaRef}
                rows={2}
                maxLength={2000}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (originalDraft !== null && e.target.value.trim() === '') {
                    setOriginalDraft(null);
                    setTranslatedFromLabel(undefined);
                  }
                }}
                onKeyDown={handleKeyDown}
                placeholder={
                  replyingTo
                    ? `พิมพ์ข้อความตอบกลับ ${replyingTo.senderName}... (กด Enter เพื่อส่ง)`
                    : 'พิมพ์ข้อความของคุณที่นี่... (กด Enter เพื่อส่ง, Shift+Enter เพื่อขึ้นบรรทัดใหม่)'
                }
                className="flex-1 resize-none px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 leading-relaxed"
              />
              <button
                type="button"
                disabled={!draft.trim() || connectionState !== 'connected'}
                onClick={handleSend}
                className="inline-flex items-center justify-center gap-2 h-11 px-4 sm:px-5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>ส่งข้อความ</span>
              </button>
            </div>
          </div>
        </main>

        {/* Right Sidebar (Desktop Fixed + Mobile Slide-over) */}
        <aside
          className={`${
            mobileDrawerOpen
              ? 'fixed inset-y-0 right-0 z-40 w-80 flex shadow-xl'
              : 'hidden lg:flex lg:w-80'
          } flex-col bg-slate-50 border-l border-slate-200 shrink-0`}
        >
          {/* Mobile Drawer Close Header */}
          {mobileDrawerOpen && (
            <div className="h-14 px-4 bg-white border-b border-slate-200 flex items-center justify-between lg:hidden">
              <span className="text-sm font-bold text-slate-900">ข้อมูลห้องแชท</span>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
                aria-label="ปิดแถบด้านข้าง"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Segmented Sidebar Tabs */}
          <div className="p-3 border-b border-slate-200 bg-white">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSidebarTab('members')}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  sidebarTab === 'members'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>ผู้ใช้ออนไลน์</span>
                <span className="font-mono-tabular text-[11px] text-slate-500">
                  {users.length}/{roomConfig.maxUsers}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('activity')}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  sidebarTab === 'activity'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>เข้า-ออก</span>
                <span className="font-mono-tabular text-[11px] text-slate-500">
                  {activityLogs.length}
                </span>
              </button>
            </div>
          </div>

          {/* Sidebar Body */}
          {sidebarTab === 'members' ? (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-2">
                <span>รายชื่อผู้ใช้งานขณะนี้</span>
                <span className="font-mono-tabular">
                  {sortedUsers.length}/{roomConfig.maxUsers}
                </span>
              </div>
              {sortedUsers.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center">ยังไม่มีผู้ใช้งานออนไลน์</p>
              ) : (
                <div className="space-y-1.5">
                  {sortedUsers.map((u) => (
                    <MemberRow key={u.id} user={u} isSelf={u.id === currentUser.id} />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4">
              {reversedActivityLogs.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-8">
                  ยังไม่มีประวัติการเข้า-ออก
                </p>
              ) : (
                <ul className="divide-y divide-slate-200">
                  {reversedActivityLogs.map((entry) => (
                    <li key={entry.id} className="py-2.5 flex items-start gap-2.5">
                      <span className="mt-0.5 shrink-0" aria-hidden="true">
                        {entry.action === 'join' ? (
                          <LogIn className="w-3.5 h-3.5 text-emerald-600" />
                        ) : entry.action === 'leave' ? (
                          <LogOut className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <Settings2 className="w-3.5 h-3.5 text-blue-600" />
                        )}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 truncate">
                            {entry.userName}
                          </span>
                          <span className="font-mono-tabular text-[11px] text-slate-400 shrink-0">
                            {formatTimeWithSeconds(entry.timestamp)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600 leading-snug">
                          {entry.detail}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Sidebar Footer Summary */}
          <div className="px-4 py-2.5 bg-white border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
            <span>
              กรองคำหยาบ: {roomConfig.profanityMode === 'block' ? 'บล็อกข้อความ' : 'เซ็นเซอร์ ***'}
            </span>
            <span className="font-mono-tabular">{messages.length} ข้อความ</span>
          </div>
        </aside>

        {/* Mobile drawer backdrop */}
        {mobileDrawerOpen && (
          <div
            className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
            onClick={() => setMobileDrawerOpen(false)}
            aria-hidden="true"
          />
        )}
      </div>

      {/* Moderation Modal */}
      <ModerationModal
        isOpen={modModalOpen}
        roomConfig={roomConfig}
        onClose={() => setModModalOpen(false)}
        onSaveConfig={onSaveConfig}
        onClearHistory={onClearHistory}
      />
    </div>
  );
}

function MemberRow({ user, isSelf }: { user: ChatUser; isSelf: boolean }) {
  return (
    <div
      className={`flex items-center gap-2.5 p-2 rounded-lg border ${
        isSelf ? 'bg-white border-blue-200' : 'bg-white border-slate-200'
      }`}
    >
      <div
        className="w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold text-white shrink-0"
        style={{ backgroundColor: user.avatarColor }}
        aria-hidden="true"
      >
        {user.name.charAt(0).toUpperCase()}
      </div>
      <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-900 truncate">
          {user.name}
          {isSelf && <span className="ml-1 font-normal text-blue-700">(คุณ)</span>}
        </span>
        <span className="text-[11px] text-emerald-700 font-medium shrink-0">ออนไลน์</span>
      </div>
    </div>
  );
}
