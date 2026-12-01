import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { checkAndFilterProfanity } from '../shared/profanity.ts';
import type {
  ActivityAction,
  ActivityLogEntry,
  ChatMessage,
  ChatUser,
  ProfanityMode,
  RoomConfig,
  RoomPublicStatus,
} from '../shared/chatTypes.ts';
import { db, handleFirestoreError, OperationType } from './firebase.ts';

export const MAIN_ROOM_ID = 'public-room';
const MAX_USERS = 40;
const PRESENCE_STALE_MS = 75_000;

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

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `id-${Date.now()}`;
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) {
    return val.toMillis();
  }
  if (typeof val === 'number') {
    return val;
  }
  return Date.now();
}

interface FirestoreMemberRecord extends ChatUser {
  isOnline: boolean;
  lastSeenAt: number;
}

function isMemberActive(member: FirestoreMemberRecord, now: number): boolean {
  return member.isOnline && now - member.lastSeenAt < PRESENCE_STALE_MS;
}

export async function fetchRoomPublicSummaryFromFirestore(): Promise<RoomPublicStatus> {
  const membersPath = `rooms/${MAIN_ROOM_ID}/members`;
  try {
    const membersSnap = await getDocs(
      query(collection(db, 'rooms', MAIN_ROOM_ID, 'members'), where('roomId', '==', MAIN_ROOM_ID))
    );
    const now = Date.now();
    let onlineCount = 0;
    membersSnap.forEach((docSnap) => {
      const data = docSnap.data();
      const online = Boolean(data.isOnline);
      const lastSeenAt = toMillis(data.lastSeenAt ?? data.updatedAt);
      if (online && now - lastSeenAt < PRESENCE_STALE_MS) {
        onlineCount += 1;
      }
    });
    return {
      onlineCount,
      maxUsers: MAX_USERS,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, membersPath);
  }
}

export async function joinFirestoreRoom(params: {
  clientId: string;
  name: string;
}): Promise<ChatUser> {
  const safeClientId = sanitizeId(params.clientId);
  const rawName = params.name.trim().slice(0, 28);
  if (!rawName) {
    throw new Error('กรุณาตั้งชื่อความยาว 1–28 ตัวอักษร');
  }

  const roomRef = doc(db, 'rooms', MAIN_ROOM_ID);
  const membersCol = collection(db, 'rooms', MAIN_ROOM_ID, 'members');
  const memberRef = doc(db, 'rooms', MAIN_ROOM_ID, 'members', safeClientId);

  let customBannedWords: string[] = [];
  let roomExists = false;

  try {
    const roomSnap = await getDoc(roomRef);
    if (roomSnap.exists()) {
      roomExists = true;
      const roomData = roomSnap.data();
      if (Array.isArray(roomData.customBannedWords)) {
        customBannedWords = roomData.customBannedWords.filter(
          (w): w is string => typeof w === 'string'
        );
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `rooms/${MAIN_ROOM_ID}`);
  }

  const nameCheck = checkAndFilterProfanity(rawName, customBannedWords);
  if (nameCheck.hasProfanity) {
    throw new Error('ชื่อที่ตั้งมีคำไม่สุภาพ กรุณาใช้ชื่ออื่นที่เหมาะสม');
  }

  let activeMembersCount = 0;
  let existingMemberDoc = false;
  let wasAlreadyActive = false;

  try {
    const membersSnap = await getDocs(
      query(membersCol, where('roomId', '==', MAIN_ROOM_ID))
    );
    const now = Date.now();
    membersSnap.forEach((d) => {
      const data = d.data();
      if (d.id === safeClientId) {
        existingMemberDoc = true;
        const lastSeen = toMillis(data.lastSeenAt ?? data.updatedAt);
        wasAlreadyActive = Boolean(data.isOnline) && now - lastSeen < PRESENCE_STALE_MS;
      } else {
        const lastSeen = toMillis(data.lastSeenAt ?? data.updatedAt);
        if (Boolean(data.isOnline) && now - lastSeen < PRESENCE_STALE_MS) {
          activeMembersCount += 1;
        }
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `rooms/${MAIN_ROOM_ID}/members`);
  }

  if (!wasAlreadyActive && activeMembersCount >= MAX_USERS) {
    throw new Error(`ห้องแชทเต็มแล้ว (รองรับสูงสุด ${MAX_USERS} คน)`);
  }

  const avatarColor = pickAvatarColor(safeClientId + rawName);
  const batch = writeBatch(db);

  if (!roomExists) {
    batch.set(roomRef, {
      roomId: MAIN_ROOM_ID,
      title: 'ห้องแชททีมเรียลไทม์',
      maxUsers: MAX_USERS,
      profanityMode: 'censor',
      customBannedWords: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (existingMemberDoc) {
    batch.update(memberRef, {
      name: rawName,
      avatarColor,
      isOnline: true,
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(memberRef, {
      clientId: safeClientId,
      roomId: MAIN_ROOM_ID,
      name: rawName,
      avatarColor,
      isOnline: true,
      joinedAt: serverTimestamp(),
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (!wasAlreadyActive) {
    const activityRef = doc(db, 'rooms', MAIN_ROOM_ID, 'activities', createId());
    batch.set(activityRef, {
      roomId: MAIN_ROOM_ID,
      action: 'join',
      actorId: safeClientId,
      userName: rawName,
      detail: 'เข้าร่วมห้องแชท',
      createdAt: serverTimestamp(),
    });

    const systemMsgRef = doc(db, 'rooms', MAIN_ROOM_ID, 'messages', createId());
    batch.set(systemMsgRef, {
      roomId: MAIN_ROOM_ID,
      type: 'system',
      senderId: 'system',
      senderName: 'ระบบ',
      content: `${rawName} เข้าร่วมห้องแชท`,
      wasFiltered: false,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `rooms/${MAIN_ROOM_ID}/members/${safeClientId}`);
  }

  return {
    id: safeClientId,
    name: rawName,
    avatarColor,
    joinedAt: Date.now(),
  };
}

export async function heartbeatFirestoreMember(clientId: string): Promise<void> {
  const safeClientId = sanitizeId(clientId);
  const memberRef = doc(db, 'rooms', MAIN_ROOM_ID, 'members', safeClientId);
  try {
    await updateDoc(memberRef, {
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rooms/${MAIN_ROOM_ID}/members/${safeClientId}`);
  }
}

export function subscribeFirestoreRoom(callbacks: {
  onConfig: (config: RoomConfig) => void;
  onUsers: (users: ChatUser[]) => void;
  onMessages: (messages: ChatMessage[]) => void;
  onActivities: (activities: ActivityLogEntry[]) => void;
}): () => void {
  const unsubs: Unsubscribe[] = [];
  let cachedMembers: FirestoreMemberRecord[] = [];

  const emitActiveUsers = () => {
    const now = Date.now();
    const active = cachedMembers
      .filter((m) => isMemberActive(m, now))
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map(({ id, name, avatarColor, joinedAt }) => ({ id, name, avatarColor, joinedAt }));
    callbacks.onUsers(active);
  };

  unsubs.push(
    onSnapshot(
      doc(db, 'rooms', MAIN_ROOM_ID),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        callbacks.onConfig({
          maxUsers: MAX_USERS,
          profanityMode: d.profanityMode === 'block' ? 'block' : 'censor',
          customBannedWords: Array.isArray(d.customBannedWords)
            ? d.customBannedWords.filter((w): w is string => typeof w === 'string')
            : [],
        });
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, `rooms/${MAIN_ROOM_ID}`);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'rooms', MAIN_ROOM_ID, 'members'), where('roomId', '==', MAIN_ROOM_ID)),
      (snap) => {
        const list: FirestoreMemberRecord[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({
            id: typeof data.clientId === 'string' ? data.clientId : d.id,
            name: typeof data.name === 'string' ? data.name : 'ผู้ใช้งาน',
            avatarColor: typeof data.avatarColor === 'string' ? data.avatarColor : '#334155',
            joinedAt: toMillis(data.joinedAt),
            isOnline: Boolean(data.isOnline),
            lastSeenAt: toMillis(data.lastSeenAt ?? data.updatedAt),
          });
        });
        cachedMembers = list;
        emitActiveUsers();
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `rooms/${MAIN_ROOM_ID}/members`);
      }
    )
  );

  const staleFilterTimer = window.setInterval(emitActiveUsers, 15_000);

  unsubs.push(
    onSnapshot(
      query(collection(db, 'rooms', MAIN_ROOM_ID, 'messages'), where('roomId', '==', MAIN_ROOM_ID)),
      (snap) => {
        const list: ChatMessage[] = [];
        snap.forEach((d) => {
          const data = d.data();
          const msg: ChatMessage = {
            id: d.id,
            type: data.type === 'system' ? 'system' : 'chat',
            senderId: typeof data.senderId === 'string' ? data.senderId : 'system',
            senderName: typeof data.senderName === 'string' ? data.senderName : 'ระบบ',
            content: typeof data.content === 'string' ? data.content : '',
            wasFiltered: Boolean(data.wasFiltered),
            translatedFrom:
              typeof data.translatedFrom === 'string' ? data.translatedFrom : undefined,
            replyTo:
              typeof data.replyToId === 'string' && typeof data.replyToSenderName === 'string'
                ? {
                    id: data.replyToId,
                    senderName: data.replyToSenderName,
                    contentPreview:
                      typeof data.replyToPreview === 'string' ? data.replyToPreview : '',
                  }
                : undefined,
            timestamp: toMillis(data.createdAt),
          };
          list.push(msg);
        });
        list.sort((a, b) => a.timestamp - b.timestamp);
        callbacks.onMessages(list.slice(-500));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `rooms/${MAIN_ROOM_ID}/messages`);
      }
    )
  );

  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'rooms', MAIN_ROOM_ID, 'activities'),
        where('roomId', '==', MAIN_ROOM_ID)
      ),
      (snap) => {
        const list: ActivityLogEntry[] = [];
        snap.forEach((d) => {
          const data = d.data();
          const action: ActivityAction =
            data.action === 'join' || data.action === 'leave' || data.action === 'moderation'
              ? data.action
              : 'join';
          list.push({
            id: d.id,
            action,
            userName: typeof data.userName === 'string' ? data.userName : 'ผู้ใช้งาน',
            detail: typeof data.detail === 'string' ? data.detail : '',
            timestamp: toMillis(data.createdAt),
          });
        });
        list.sort((a, b) => a.timestamp - b.timestamp);
        callbacks.onActivities(list.slice(-300));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `rooms/${MAIN_ROOM_ID}/activities`);
      }
    )
  );

  return () => {
    window.clearInterval(staleFilterTimer);
    unsubs.forEach((fn) => fn());
  };
}

export async function sendFirestoreMessage(params: {
  user: ChatUser;
  content: string;
  roomConfig: RoomConfig;
  translatedFrom?: string;
  replyTo?: ChatMessage | null;
}): Promise<void> {
  const trimmed = params.content.trim().slice(0, 2000);
  if (!trimmed) return;

  const result = checkAndFilterProfanity(trimmed, params.roomConfig.customBannedWords);
  if (result.hasProfanity && params.roomConfig.profanityMode === 'block') {
    throw new Error('ตรวจพบคำไม่สุภาพในข้อความ กรุณาปรับแก้ไขข้อความก่อนส่ง');
  }

  const msgId = createId();
  const msgPath = `rooms/${MAIN_ROOM_ID}/messages/${msgId}`;
  const payload: Record<string, unknown> = {
    roomId: MAIN_ROOM_ID,
    type: 'chat',
    senderId: sanitizeId(params.user.id),
    senderName: params.user.name.slice(0, 28),
    content: result.cleanedText.slice(0, 2000),
    wasFiltered: result.hasProfanity,
    createdAt: serverTimestamp(),
  };

  if (params.translatedFrom?.trim()) {
    payload.translatedFrom = params.translatedFrom.trim().slice(0, 24);
  }
  if (params.replyTo && params.replyTo.type === 'chat') {
    payload.replyToId = params.replyTo.id.slice(0, 128);
    payload.replyToSenderName = params.replyTo.senderName.slice(0, 28);
    payload.replyToPreview =
      params.replyTo.content.length > 120
        ? `${params.replyTo.content.slice(0, 120)}...`
        : params.replyTo.content;
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'rooms', MAIN_ROOM_ID, 'messages', msgId), payload);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, msgPath);
  }
}

export async function updateFirestoreRoomConfig(params: {
  user: ChatUser;
  profanityMode: ProfanityMode;
  customBannedWords: string[];
}): Promise<void> {
  const cleanWords = Array.from(
    new Set(
      params.customBannedWords
        .map((w) => w.trim())
        .filter((w) => w.length > 0 && w.length <= 40)
    )
  ).slice(0, 50);

  const batch = writeBatch(db);
  batch.update(doc(db, 'rooms', MAIN_ROOM_ID), {
    profanityMode: params.profanityMode,
    customBannedWords: cleanWords,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'rooms', MAIN_ROOM_ID, 'activities', createId()), {
    roomId: MAIN_ROOM_ID,
    action: 'moderation',
    actorId: sanitizeId(params.user.id),
    userName: params.user.name.slice(0, 28),
    detail: `อัปเดตระบบกรองคำหยาบ (${params.profanityMode === 'block' ? 'บล็อกข้อความ' : 'เซ็นเซอร์ ***'})`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rooms/${MAIN_ROOM_ID}`);
  }
}

export async function clearFirestoreHistory(user: ChatUser): Promise<void> {
  const messagesCol = collection(db, 'rooms', MAIN_ROOM_ID, 'messages');
  try {
    const snap = await getDocs(query(messagesCol, where('roomId', '==', MAIN_ROOM_ID)));
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = writeBatch(db);
      docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }

    const noticeBatch = writeBatch(db);
    noticeBatch.set(doc(db, 'rooms', MAIN_ROOM_ID, 'messages', createId()), {
      roomId: MAIN_ROOM_ID,
      type: 'system',
      senderId: 'system',
      senderName: 'ระบบ',
      content: `${user.name.slice(0, 28)} ได้ล้างประวัติการสนทนา`,
      wasFiltered: false,
      createdAt: serverTimestamp(),
    });
    noticeBatch.set(doc(db, 'rooms', MAIN_ROOM_ID, 'activities', createId()), {
      roomId: MAIN_ROOM_ID,
      action: 'moderation',
      actorId: sanitizeId(user.id),
      userName: user.name.slice(0, 28),
      detail: 'ล้างประวัติการสนทนาทั้งหมด',
      createdAt: serverTimestamp(),
    });
    await noticeBatch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `rooms/${MAIN_ROOM_ID}/messages`);
  }
}

export async function leaveFirestoreRoom(user: ChatUser): Promise<void> {
  const safeClientId = sanitizeId(user.id);
  const batch = writeBatch(db);
  batch.update(doc(db, 'rooms', MAIN_ROOM_ID, 'members', safeClientId), {
    isOnline: false,
    lastSeenAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'rooms', MAIN_ROOM_ID, 'activities', createId()), {
    roomId: MAIN_ROOM_ID,
    action: 'leave',
    actorId: safeClientId,
    userName: user.name.slice(0, 28),
    detail: 'ออกจากห้องแชท',
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'rooms', MAIN_ROOM_ID, 'messages', createId()), {
    roomId: MAIN_ROOM_ID,
    type: 'system',
    senderId: 'system',
    senderName: 'ระบบ',
    content: `${user.name.slice(0, 28)} ออกจากห้องแชท`,
    wasFiltered: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rooms/${MAIN_ROOM_ID}/members/${safeClientId}`);
  }
}
