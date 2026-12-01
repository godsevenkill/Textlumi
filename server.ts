import 'dotenv/config';
import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { checkAndFilterProfanity } from './src/shared/profanity.ts';
import {
  SUPPORTED_LANGUAGES,
  type ActivityLogEntry,
  type ChatMessage,
  type ChatUser,
  type ProfanityMode,
  type RoomConfig,
  type RoomPublicStatus,
} from './src/shared/chatTypes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_USERS = 40;
const MAX_MESSAGES_STORED = 500;
const MAX_ACTIVITIES_STORED = 300;

const DATA_DIR = path.join(__dirname, 'data');
const STORE_FILE = path.join(DATA_DIR, 'chat-store.json');

interface PersistedStore {
  messages: ChatMessage[];
  activityLogs: ActivityLogEntry[];
  roomConfig: RoomConfig;
}

const DEFAULT_STORE: PersistedStore = {
  messages: [],
  activityLogs: [],
  roomConfig: {
    maxUsers: MAX_USERS,
    profanityMode: 'censor',
    customBannedWords: [],
  },
};

function loadStore(): PersistedStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_FILE)) {
      return structuredClone(DEFAULT_STORE);
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    return {
      messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-MAX_MESSAGES_STORED) : [],
      activityLogs: Array.isArray(parsed.activityLogs)
        ? parsed.activityLogs.slice(-MAX_ACTIVITIES_STORED)
        : [],
      roomConfig: {
        maxUsers: MAX_USERS,
        profanityMode: parsed.roomConfig?.profanityMode === 'block' ? 'block' : 'censor',
        customBannedWords: Array.isArray(parsed.roomConfig?.customBannedWords)
          ? parsed.roomConfig.customBannedWords.filter((w): w is string => typeof w === 'string')
          : [],
      },
    };
  } catch (err) {
    console.error('Failed to load chat store, using defaults:', err);
    return structuredClone(DEFAULT_STORE);
  }
}

const store: PersistedStore = loadStore();
let saveTimer: NodeJS.Timeout | null = null;

function scheduleSave(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    writeStoreAtomic();
  }, 250);
}

function writeStoreAtomic(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tempFile = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tempFile, STORE_FILE);
  } catch (err) {
    console.error('Failed to persist chat store:', err);
  }
}

const AVATAR_PALETTE = [
  '#1D4ED8',
  '#0F766E',
  '#B45309',
  '#4338CA',
  '#0369A1',
  '#15803D',
  '#9A3412',
  '#334155',
];

function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

interface ClientSession {
  ws: WebSocket;
  user: ChatUser | null;
  isAlive: boolean;
}

const sessions = new Map<WebSocket, ClientSession>();

function getOnlineUsers(): ChatUser[] {
  const list: ChatUser[] = [];
  for (const session of sessions.values()) {
    if (session.user && session.ws.readyState === WebSocket.OPEN) {
      list.push(session.user);
    }
  }
  return list.sort((a, b) => a.joinedAt - b.joinedAt);
}

function getRoomPublicStatus(): RoomPublicStatus {
  const users = getOnlineUsers();
  return {
    onlineCount: users.length,
    maxUsers: MAX_USERS,
  };
}

function broadcast(payload: unknown, excludeWs?: WebSocket): void {
  const serialized = JSON.stringify(payload);
  for (const [clientWs, session] of sessions.entries()) {
    if (clientWs !== excludeWs && session.user && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(serialized);
    }
  }
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function recordMessage(msg: ChatMessage): void {
  store.messages.push(msg);
  if (store.messages.length > MAX_MESSAGES_STORED) {
    store.messages = store.messages.slice(-MAX_MESSAGES_STORED);
  }
  scheduleSave();
  broadcast({ type: 'message:new', message: msg });
}

function recordActivity(entry: ActivityLogEntry): void {
  store.activityLogs.push(entry);
  if (store.activityLogs.length > MAX_ACTIVITIES_STORED) {
    store.activityLogs = store.activityLogs.slice(-MAX_ACTIVITIES_STORED);
  }
  scheduleSave();
  broadcast({ type: 'activity:new', activity: entry });
}

function removeUserSession(ws: WebSocket, reasonLabel = 'ออกจากห้องแชท'): void {
  const session = sessions.get(ws);
  if (!session) return;
  const leavingUser = session.user;
  session.user = null;
  sessions.delete(ws);

  if (leavingUser) {
    const now = Date.now();
    recordActivity({
      id: crypto.randomUUID(),
      action: 'leave',
      userName: leavingUser.name,
      detail: reasonLabel,
      timestamp: now,
    });
    recordMessage({
      id: crypto.randomUUID(),
      type: 'system',
      senderId: 'system',
      senderName: 'ระบบ',
      content: `${leavingUser.name} ${reasonLabel}`,
      wasFiltered: false,
      timestamp: now,
    });
    broadcast({ type: 'presence:update', users: getOnlineUsers() });
  }
}

const app = express();
app.use(express.json({ limit: '64kb' }));

// Initialize Gemini client only when API key is configured
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    mode: 'node-ws',
    websocket: true,
    onlineCount: getOnlineUsers().length,
    maxUsers: MAX_USERS,
  });
});

app.get('/api/room-status', (_req, res) => {
  res.json(getRoomPublicStatus());
});

interface CachedTranslation {
  translatedText: string;
  detectedSourceLanguage: string;
}

const translationCache = new Map<string, CachedTranslation>();
const MAX_TRANSLATION_CACHE = 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientApiError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT')
  );
}

function formatFriendlyTranslateError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'API Key สำหรับแปลภาษาไม่ถูกต้องหรือไม่มีสิทธิ์ กรุณาตรวจสอบใน Settings > Secrets',
    };
  }
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return {
      status: 503,
      message: 'เซิร์ฟเวอร์แปลภาษากำลังมีผู้ใช้งานหนาแน่นชั่วคราว กรุณากดแปลใหม่อีกครั้งในอีกสักครู่',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'มีการใช้งานแปลภาษาถี่เกินกำหนดชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง',
    };
  }
  return {
    status: 500,
    message: 'ไม่สามารถเชื่อมต่อบริการแปลภาษาได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
  };
}

app.post('/api/translate', async (req, res) => {
  try {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const targetLangCode =
      typeof req.body?.targetLang === 'string' ? req.body.targetLang.trim().toLowerCase() : 'th';

    if (!rawText) {
      res.status(400).json({ error: 'กรุณาระบุข้อความที่ต้องการแปล' });
      return;
    }
    if (rawText.length > 2000) {
      res.status(400).json({ error: 'ข้อความยาวเกิน 2,000 ตัวอักษร' });
      return;
    }

    const langObj = SUPPORTED_LANGUAGES.find((l) => l.code === targetLangCode);
    if (!langObj) {
      res.status(400).json({ error: 'ไม่รองรับภาษาเป้าหมายที่เลือก' });
      return;
    }

    const cacheKey = `${langObj.code}:${rawText}`;
    const cached = translationCache.get(cacheKey);
    if (cached) {
      res.json({
        translatedText: cached.translatedText,
        detectedSourceLanguage: cached.detectedSourceLanguage,
        targetLang: langObj.code,
        targetLangLabel: langObj.label,
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY สำหรับบริการแปลภาษา กรุณาตรวจสอบใน Settings > Secrets',
      });
      return;
    }

    const attempts: Array<{ model: string; thinkingLevel: ThinkingLevel; delayMs: number }> = [
      { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 0 },
      { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 150 },
      { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 500 },
      { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 900 },
    ];

    let lastError: unknown = null;
    let parsedResult: CachedTranslation | null = null;

    for (const attempt of attempts) {
      if (attempt.delayMs > 0) {
        await sleep(attempt.delayMs);
      }
      try {
        const response = await ai.models.generateContent({
          model: attempt.model,
          contents: `Translate the following chat message accurately and naturally into ${langObj.nativeLabel} (${langObj.code}). Preserve tone, names, and formatting. If it is already in the target language, polish it naturally in that language.\n\nMessage:\n${rawText}`,
          config: {
            thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
            systemInstruction:
              'You are a fast, accurate real-time chat translator. Return only valid JSON with the translated text and detected source language name in Thai.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                translatedText: {
                  type: Type.STRING,
                  description: 'The translated message in the target language.',
                },
                detectedSourceLanguage: {
                  type: Type.STRING,
                  description:
                    'The detected source language name in Thai (e.g., ไทย, อังกฤษ, ญี่ปุ่น).',
                },
              },
              required: ['translatedText', 'detectedSourceLanguage'],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim()) as {
          translatedText?: string;
          detectedSourceLanguage?: string;
        };

        if (parsed.translatedText?.trim()) {
          parsedResult = {
            translatedText: parsed.translatedText.trim(),
            detectedSourceLanguage: parsed.detectedSourceLanguage?.trim() || 'ไม่ระบุ',
          };
          break;
        }
      } catch (err) {
        lastError = err;
        console.warn(`Translation attempt with ${attempt.model} failed:`, err);
        if (!isTransientApiError(err)) {
          break;
        }
      }
    }

    if (!parsedResult) {
      if (lastError) {
        const friendly = formatFriendlyTranslateError(lastError);
        res.status(friendly.status).json({ error: friendly.message });
        return;
      }
      res.status(502).json({ error: 'ไม่สามารถแปลข้อความได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' });
      return;
    }

    if (translationCache.size >= MAX_TRANSLATION_CACHE) {
      const oldestKey = translationCache.keys().next().value;
      if (oldestKey) translationCache.delete(oldestKey);
    }
    translationCache.set(cacheKey, parsedResult);

    res.json({
      translatedText: parsedResult.translatedText,
      detectedSourceLanguage: parsedResult.detectedSourceLanguage,
      targetLang: langObj.code,
      targetLangLabel: langObj.label,
    });
  } catch (err) {
    console.error('Translation API error:', err);
    const friendly = formatFriendlyTranslateError(err);
    res.status(friendly.status).json({ error: friendly.message });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const session: ClientSession = {
    ws,
    user: null,
    isAlive: true,
  };
  sessions.set(ws, session);

  ws.on('pong', () => {
    session.isAlive = true;
  });

  ws.on('message', (data) => {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(data.toString());
    } catch {
      sendJson(ws, { type: 'error', message: 'รูปแบบข้อมูลไม่ถูกต้อง' });
      return;
    }

    const eventType = payload.type;

    if (eventType === 'join') {
      const clientId =
        typeof payload.clientId === 'string' && payload.clientId.trim()
          ? payload.clientId.trim().slice(0, 64)
          : crypto.randomUUID();
      const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';

      if (!rawName || rawName.length > 28) {
        sendJson(ws, {
          type: 'error',
          code: 'INVALID_NAME',
          message: 'กรุณาตั้งชื่อความยาว 1–28 ตัวอักษร',
        });
        return;
      }

      const nameCheck = checkAndFilterProfanity(rawName, store.roomConfig.customBannedWords);
      if (nameCheck.hasProfanity) {
        sendJson(ws, {
          type: 'error',
          code: 'PROFANE_NAME',
          message: 'ชื่อที่ตั้งมีคำไม่สุภาพ กรุณาใช้ชื่ออื่นที่เหมาะสม',
        });
        return;
      }

      // Close any existing socket with the same clientId seamlessly (e.g. quick reload)
      let replacedExisting = false;
      for (const [otherWs, otherSession] of sessions.entries()) {
        if (otherWs !== ws && otherSession.user?.id === clientId) {
          otherSession.user = null;
          sessions.delete(otherWs);
          otherWs.terminate();
          replacedExisting = true;
        }
      }

      const currentUsers = getOnlineUsers();
      if (!replacedExisting && currentUsers.length >= MAX_USERS) {
        sendJson(ws, {
          type: 'error',
          code: 'ROOM_FULL',
          message: `ห้องแชทเต็มแล้ว (รองรับสูงสุด ${MAX_USERS} คน)`,
        });
        return;
      }

      const newUser: ChatUser = {
        id: clientId,
        name: rawName,
        avatarColor: pickAvatarColor(clientId + rawName),
        joinedAt: Date.now(),
      };

      session.user = newUser;

      sendJson(ws, {
        type: 'init',
        self: newUser,
        users: getOnlineUsers(),
        messages: store.messages,
        activityLogs: store.activityLogs,
        roomConfig: store.roomConfig,
      });

      if (!replacedExisting) {
        const now = Date.now();
        recordActivity({
          id: crypto.randomUUID(),
          action: 'join',
          userName: newUser.name,
          detail: 'เข้าร่วมห้องแชท',
          timestamp: now,
        });
        recordMessage({
          id: crypto.randomUUID(),
          type: 'system',
          senderId: 'system',
          senderName: 'ระบบ',
          content: `${newUser.name} เข้าร่วมห้องแชท`,
          wasFiltered: false,
          timestamp: now,
        });
      }

      broadcast({ type: 'presence:update', users: getOnlineUsers() });
      return;
    }

    if (!session.user) {
      sendJson(ws, { type: 'error', message: 'กรุณาตั้งชื่อและเข้าห้องแชทก่อนส่งข้อมูล' });
      return;
    }

    if (eventType === 'chat:send') {
      const rawContent = typeof payload.content === 'string' ? payload.content.trim() : '';
      const translatedFrom =
        typeof payload.translatedFrom === 'string' ? payload.translatedFrom.trim().slice(0, 24) : undefined;
      const replyToId =
        typeof payload.replyToId === 'string' ? payload.replyToId.trim().slice(0, 64) : undefined;

      if (!rawContent) return;
      if (rawContent.length > 2000) {
        sendJson(ws, { type: 'error', message: 'ข้อความยาวเกิน 2,000 ตัวอักษร' });
        return;
      }

      const result = checkAndFilterProfanity(rawContent, store.roomConfig.customBannedWords);
      if (result.hasProfanity && store.roomConfig.profanityMode === 'block') {
        sendJson(ws, {
          type: 'error',
          code: 'PROFANITY_BLOCKED',
          message: 'ตรวจพบคำไม่สุภาพในข้อความ กรุณาปรับแก้ไขข้อความก่อนส่ง',
        });
        return;
      }

      let replyTo: ChatMessage['replyTo'];
      if (replyToId) {
        const targetMsg = store.messages.find((m) => m.id === replyToId && m.type === 'chat');
        if (targetMsg) {
          replyTo = {
            id: targetMsg.id,
            senderName: targetMsg.senderName,
            contentPreview:
              targetMsg.content.length > 120
                ? `${targetMsg.content.slice(0, 120)}...`
                : targetMsg.content,
          };
        }
      }

      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        type: 'chat',
        senderId: session.user.id,
        senderName: session.user.name,
        content: result.cleanedText,
        wasFiltered: result.hasProfanity,
        translatedFrom,
        replyTo,
        timestamp: Date.now(),
      };
      recordMessage(msg);
      return;
    }

    if (eventType === 'config:update') {
      const mode: ProfanityMode = payload.profanityMode === 'block' ? 'block' : 'censor';
      const customWords = Array.isArray(payload.customBannedWords)
        ? Array.from(
            new Set(
              payload.customBannedWords
                .filter((w): w is string => typeof w === 'string')
                .map((w) => w.trim())
                .filter((w) => w.length > 0 && w.length <= 40)
            )
          ).slice(0, 50)
        : store.roomConfig.customBannedWords;

      store.roomConfig.profanityMode = mode;
      store.roomConfig.customBannedWords = customWords;
      scheduleSave();

      recordActivity({
        id: crypto.randomUUID(),
        action: 'moderation',
        userName: session.user.name,
        detail: `อัปเดตระบบกรองคำหยาบ (${mode === 'block' ? 'บล็อกข้อความ' : 'เซ็นเซอร์ ***'})`,
        timestamp: Date.now(),
      });
      broadcast({ type: 'config:update', roomConfig: store.roomConfig });
      return;
    }

    if (eventType === 'history:clear') {
      const now = Date.now();
      store.messages = [
        {
          id: crypto.randomUUID(),
          type: 'system',
          senderId: 'system',
          senderName: 'ระบบ',
          content: `${session.user.name} ได้ล้างประวัติการสนทนา`,
          wasFiltered: false,
          timestamp: now,
        },
      ];
      recordActivity({
        id: crypto.randomUUID(),
        action: 'moderation',
        userName: session.user.name,
        detail: 'ล้างประวัติการสนทนาทั้งหมด',
        timestamp: now,
      });
      scheduleSave();
      broadcast({ type: 'history:cleared', messages: store.messages });
      return;
    }

    if (eventType === 'leave') {
      removeUserSession(ws, 'ออกจากห้องแชท');
      ws.close();
    }
  });

  ws.on('close', () => {
    removeUserSession(ws, 'ออกจากห้องแชท');
  });

  ws.on('error', () => {
    removeUserSession(ws, 'ขาดการเชื่อมต่อ');
  });
});

// Heartbeat interval to purge stale connections promptly
const heartbeatInterval = setInterval(() => {
  for (const [ws, session] of sessions.entries()) {
    if (!session.isAlive) {
      removeUserSession(ws, 'ขาดการเชื่อมต่อ');
      ws.terminate();
      continue;
    }
    session.isAlive = false;
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    }
  }
}, 25000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TeamPulse Chat server listening on http://0.0.0.0:${PORT}`);
  });
}

function handleShutdown(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    writeStoreAtomic();
  }
  process.exit(0);
}

process.on('SIGINT', handleShutdown);
process.on('SIGTERM', handleShutdown);

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
