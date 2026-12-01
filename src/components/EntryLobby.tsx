import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  History,
  Languages,
  MessageSquare,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { fetchRoomPublicSummaryFromFirestore } from '../lib/firestoreChat.ts';
import { checkAndFilterProfanity } from '../shared/profanity.ts';
import type { RoomPublicStatus } from '../shared/chatTypes.ts';

interface EntryLobbyProps {
  initialName: string;
  externalError: string | null;
  isJoining: boolean;
  onJoin: (name: string) => void;
}

export function EntryLobby({
  initialName,
  externalError,
  isJoining,
  onJoin,
}: EntryLobbyProps) {
  const [name, setName] = useState(initialName);
  const [localError, setLocalError] = useState<string | null>(null);
  const [roomStatus, setRoomStatus] = useState<RoomPublicStatus | null>(null);

  useEffect(() => {
    let active = true;
    const fetchStatus = async () => {
      try {
        const data = await fetchRoomPublicSummaryFromFirestore();
        if (active) {
          setRoomStatus(data);
        }
      } catch {
        // Ignore silent status polling failure
      }
    };

    void fetchStatus();
    const timer = setInterval(() => void fetchStatus(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setLocalError('กรุณากรอกชื่อที่ต้องการแสดงในห้องแชท');
      return;
    }
    if (trimmedName.length > 28) {
      setLocalError('ชื่อต้องมีความยาวไม่เกิน 28 ตัวอักษร');
      return;
    }
    const check = checkAndFilterProfanity(trimmedName);
    if (check.hasProfanity) {
      setLocalError('ชื่อที่ตั้งมีคำไม่สุภาพ กรุณาเปลี่ยนเป็นชื่อที่เหมาะสม');
      return;
    }
    setLocalError(null);
    onJoin(trimmedName);
  };

  const roomFull = roomStatus ? roomStatus.onlineCount >= roomStatus.maxUsers : false;
  const displayError = localError || externalError;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-8 sm:px-6 lg:px-8">
      <div className="w-full max-w-4xl mx-auto bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Left Overview Column */}
        <div className="lg:col-span-5 bg-slate-900 text-slate-100 p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 text-slate-100">
              <MessageSquare className="w-5 h-5 text-blue-400 shrink-0" aria-hidden="true" />
              <span className="text-lg font-bold tracking-tight">ห้องแชททีมเรียลไทม์</span>
            </div>

            <h1 className="mt-6 text-2xl sm:text-3xl font-bold tracking-tight text-white leading-snug text-balance">
              ตั้งชื่อแล้วเข้าห้องแชทได้ทันที
            </h1>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              ไม่ต้องสมัครสมาชิก ไม่ต้องล็อกอิน และไม่ต้องเลือกตำแหน่ง พิมพ์ชื่อแล้วคุยข้ามเครื่องกันได้ทันทีแบบเรียลไทม์
            </p>

            {/* Live Room Availability Summary */}
            <div className="mt-6 pt-6 border-t border-slate-800 space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">ผู้ใช้ออนไลน์ขณะนี้</span>
                <span className="font-mono-tabular font-semibold text-white">
                  {roomStatus ? `${roomStatus.onlineCount} / ${roomStatus.maxUsers} คน` : 'กำลังตรวจสอบ...'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">การเข้าใช้งาน</span>
                <span className="font-medium text-emerald-400">ไม่ต้องล็อกอิน</span>
              </div>
            </div>
          </div>

          <ul className="mt-8 pt-6 border-t border-slate-800 space-y-2.5 text-xs text-slate-300">
            <li className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>ระบบคัดกรองคำหยาบอัตโนมัติทั้งไทยและอังกฤษ</span>
            </li>
            <li className="flex items-center gap-2.5">
              <History className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span>บันทึกประวัติการสนทนาและแจ้งเตือนคนเข้า-ออก</span>
            </li>
            <li className="flex items-center gap-2.5">
              <Languages className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span>แปลภาษาข้อความและแปลร่างข้อความก่อนกดส่ง</span>
            </li>
          </ul>
        </div>

        {/* Right Join Form Column */}
        <form onSubmit={handleSubmit} className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between">
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-slate-900">ตั้งชื่อเพื่อเข้าห้องสนทนา</h2>
              <p className="mt-1 text-sm text-slate-500">
                กรอกชื่อที่ต้องการแสดง แล้วกดปุ่มเข้าสู่ห้องแชทได้ทันที
              </p>
            </div>

            {displayError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700"
              >
                {displayError}
              </div>
            )}

            {/* Name Field */}
            <div>
              <label htmlFor="display-name" className="block text-sm font-semibold text-slate-800">
                ชื่อที่แสดงในห้องแชท
              </label>
              <input
                id="display-name"
                type="text"
                maxLength={28}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (localError) setLocalError(null);
                }}
                placeholder="เช่น ต้นกล้า, แนน, Alex"
                className="mt-2 w-full h-12 px-4 text-base text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
                autoFocus
              />
              <div className="mt-1.5 flex justify-between text-xs text-slate-400">
                <span>ตั้งชื่อความยาวไม่เกิน 28 ตัวอักษร</span>
                <span className="font-mono-tabular">{name.trim().length}/28</span>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-5 border-t border-slate-200 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Users className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <span>รองรับสูงสุด 40 คนพร้อมกัน</span>
            </div>
            <button
              type="submit"
              disabled={isJoining || roomFull}
              className="inline-flex items-center justify-center gap-2 h-11 px-6 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>{roomFull ? 'ห้องแชทเต็มแล้ว' : isJoining ? 'กำลังเข้าห้อง...' : 'เข้าสู่ห้องแชท'}</span>
              {!isJoining && !roomFull && <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
