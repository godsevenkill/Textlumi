/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatWorkspace } from './components/ChatWorkspace.tsx';
import { EntryLobby } from './components/EntryLobby.tsx';
import {
  clearFirestoreHistory,
  heartbeatFirestoreMember,
  joinFirestoreRoom,
  leaveFirestoreRoom,
  sendFirestoreMessage,
  subscribeFirestoreRoom,
  updateFirestoreRoomConfig,
} from './lib/firestoreChat.ts';
import type {
  ActivityLogEntry,
  ChatMessage,
  ChatUser,
  ProfanityMode,
  RoomConfig,
} from './shared/chatTypes.ts';

interface SavedSession {
  clientId: string;
  name: string;
}

const SESSION_KEY = 'teampulse_chat_session_v3';

const DEFAULT_ROOM_CONFIG: RoomConfig = {
  maxUsers: 40,
  profanityMode: 'censor',
  customBannedWords: [],
};

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `u-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function getOrCreateClientId(): string {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedSession>;
      if (parsed.clientId) return parsed.clientId;
    }
  } catch {
    // ignore
  }
  return createId();
}

function loadSavedSession(): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedSession>;
    if (!parsed.name || !parsed.clientId) return null;
    return {
      clientId: parsed.clientId,
      name: parsed.name,
    };
  } catch {
    return null;
  }
}

export default function App() {
  const initialSession = useRef<SavedSession | null>(loadSavedSession());

  const [currentUser, setCurrentUser] = useState<ChatUser | null>(null);
  const [users, setUsers] = useState<ChatUser[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [roomConfig, setRoomConfig] = useState<RoomConfig>({ ...DEFAULT_ROOM_CONFIG });

  const [connectionState, setConnectionState] = useState<
    'connected' | 'reconnecting' | 'disconnected'
  >('disconnected');
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const firestoreUnsubRef = useRef<(() => void) | null>(null);

  const cleanupListeners = useCallback(() => {
    if (firestoreUnsubRef.current) {
      firestoreUnsubRef.current();
      firestoreUnsubRef.current = null;
    }
  }, []);

  const enterCloudRoom = useCallback(
    async (creds: SavedSession) => {
      cleanupListeners();
      setIsJoining(true);
      setJoinError(null);
      setConnectionState('reconnecting');

      try {
        const joinedUser = await joinFirestoreRoom({
          clientId: creds.clientId,
          name: creds.name,
        });

        setCurrentUser(joinedUser);
        setConnectionState('connected');
        setIsJoining(false);

        const saved: SavedSession = {
          clientId: joinedUser.id,
          name: joinedUser.name,
        };
        try {
          sessionStorage.setItem(SESSION_KEY, JSON.stringify(saved));
        } catch {
          // ignore
        }

        firestoreUnsubRef.current = subscribeFirestoreRoom({
          onConfig: setRoomConfig,
          onUsers: setUsers,
          onMessages: setMessages,
          onActivities: setActivityLogs,
        });
      } catch (err) {
        setIsJoining(false);
        setConnectionState('disconnected');
        setJoinError(
          err instanceof Error ? err.message : 'ไม่สามารถเชื่อมต่อห้องแชทได้ในขณะนี้'
        );
      }
    },
    [cleanupListeners]
  );

  // Restore saved session on mount
  useEffect(() => {
    const saved = initialSession.current;
    if (!saved) return;
    initialSession.current = null;
    void enterCloudRoom(saved);
  }, [enterCloudRoom]);

  // Keep presence alive while user is in the room
  useEffect(() => {
    if (!currentUser) return;
    const timer = window.setInterval(() => {
      void heartbeatFirestoreMember(currentUser.id).catch(() => {
        // Silent heartbeat retry
      });
    }, 25_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [currentUser]);

  // Cleanup listeners on unmount
  useEffect(() => {
    return () => {
      cleanupListeners();
    };
  }, [cleanupListeners]);

  const handleJoin = (name: string) => {
    void enterCloudRoom({
      clientId: getOrCreateClientId(),
      name,
    });
  };

  const handleSendMessage = async (
    content: string,
    translatedFrom?: string,
    replyToId?: string
  ) => {
    if (!currentUser) return;
    try {
      const replyTarget = replyToId ? messages.find((m) => m.id === replyToId) ?? null : null;
      await sendFirestoreMessage({
        user: currentUser,
        content,
        roomConfig,
        translatedFrom,
        replyTo: replyTarget,
      });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'ส่งข้อความไม่สำเร็จ');
    }
  };

  const handleSaveConfig = async (profanityMode: ProfanityMode, customBannedWords: string[]) => {
    if (!currentUser) return;
    try {
      await updateFirestoreRoomConfig({
        user: currentUser,
        profanityMode,
        customBannedWords,
      });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'บันทึกการตั้งค่าไม่สำเร็จ');
    }
  };

  const handleClearHistory = async () => {
    if (!currentUser) return;
    try {
      await clearFirestoreHistory(currentUser);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'ล้างประวัติไม่สำเร็จ');
    }
  };

  const handleLeave = async () => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }

    cleanupListeners();
    if (currentUser) {
      try {
        await leaveFirestoreRoom(currentUser);
      } catch {
        // ignore leave error
      }
    }

    setCurrentUser(null);
    setUsers([]);
    setConnectionState('disconnected');
    setJoinError(null);
    setServerError(null);
  };

  if (!currentUser) {
    return (
      <EntryLobby
        initialName={initialSession.current?.name ?? ''}
        externalError={joinError}
        isJoining={isJoining}
        onJoin={handleJoin}
      />
    );
  }

  return (
    <ChatWorkspace
      connectionState={connectionState}
      currentUser={currentUser}
      users={users}
      messages={messages}
      activityLogs={activityLogs}
      roomConfig={roomConfig}
      serverError={serverError}
      onDismissServerError={() => setServerError(null)}
      onSendMessage={(content, translatedFrom, replyToId) =>
        void handleSendMessage(content, translatedFrom, replyToId)
      }
      onSaveConfig={(mode, words) => void handleSaveConfig(mode, words)}
      onClearHistory={() => void handleClearHistory()}
      onLeave={() => void handleLeave()}
    />
  );
}
