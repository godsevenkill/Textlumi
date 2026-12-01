import type { IncomingMessage, ServerResponse } from 'http';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

interface LanguageOption {
  code: string;
  label: string;
  nativeLabel: string;
}

const SUPPORTED_LANGUAGES: LanguageOption[] = [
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

interface CachedTranslation {
  translatedText: string;
  detectedSourceLanguage: string;
}

const translationCache = new Map<string, CachedTranslation>();
const MAX_TRANSLATION_CACHE = 500;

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
      message: 'API Key สำหรับแปลภาษาไม่ถูกต้องหรือไม่มีสิทธิ์ กรุณาตรวจสอบ GEMINI_API_KEY ใน Environment Variables',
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

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function parseJsonBody(
  req: IncomingMessage & { body?: unknown }
): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === 'string') {
    return JSON.parse(req.body) as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = await parseJsonBody(req);
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    const targetLangCode =
      typeof body.targetLang === 'string' ? body.targetLang.trim().toLowerCase() : 'th';

    if (!rawText) {
      sendJson(res, 400, { error: 'กรุณาระบุข้อความที่ต้องการแปล' });
      return;
    }
    if (rawText.length > 2000) {
      sendJson(res, 400, { error: 'ข้อความยาวเกิน 2,000 ตัวอักษร' });
      return;
    }

    const langObj = SUPPORTED_LANGUAGES.find((l) => l.code === targetLangCode);
    if (!langObj) {
      sendJson(res, 400, { error: 'ไม่รองรับภาษาเป้าหมายที่เลือก' });
      return;
    }

    const cacheKey = `${langObj.code}:${rawText}`;
    const cached = translationCache.get(cacheKey);
    if (cached) {
      sendJson(res, 200, {
        translatedText: cached.translatedText,
        detectedSourceLanguage: cached.detectedSourceLanguage,
        targetLang: langObj.code,
        targetLangLabel: langObj.label,
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      sendJson(res, 503, {
        error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Vercel Environment Variables',
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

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
        if (!isTransientApiError(err)) {
          break;
        }
      }
    }

    if (!parsedResult) {
      if (lastError) {
        const friendly = formatFriendlyTranslateError(lastError);
        sendJson(res, friendly.status, { error: friendly.message });
        return;
      }
      sendJson(res, 502, { error: 'ไม่สามารถแปลข้อความได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' });
      return;
    }

    if (translationCache.size >= MAX_TRANSLATION_CACHE) {
      const oldestKey = translationCache.keys().next().value;
      if (oldestKey) translationCache.delete(oldestKey);
    }
    translationCache.set(cacheKey, parsedResult);

    sendJson(res, 200, {
      translatedText: parsedResult.translatedText,
      detectedSourceLanguage: parsedResult.detectedSourceLanguage,
      targetLang: langObj.code,
      targetLangLabel: langObj.label,
    });
  } catch (err) {
    const friendly = formatFriendlyTranslateError(err);
    sendJson(res, friendly.status, { error: friendly.message });
  }
}
