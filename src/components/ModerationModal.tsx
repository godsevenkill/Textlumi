import { useEffect, useState, type FormEvent } from 'react';
import { Plus, ShieldAlert, Trash2, X } from 'lucide-react';
import type { ProfanityMode, RoomConfig } from '../shared/chatTypes.ts';

interface ModerationModalProps {
  isOpen: boolean;
  roomConfig: RoomConfig;
  onClose: () => void;
  onSaveConfig: (profanityMode: ProfanityMode, customBannedWords: string[]) => void;
  onClearHistory: () => void;
}

export function ModerationModal({
  isOpen,
  roomConfig,
  onClose,
  onSaveConfig,
  onClearHistory,
}: ModerationModalProps) {
  const [mode, setMode] = useState<ProfanityMode>(roomConfig.profanityMode);
  const [words, setWords] = useState<string[]>(roomConfig.customBannedWords);
  const [newWord, setNewWord] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setMode(roomConfig.profanityMode);
      setWords(roomConfig.customBannedWords);
      setConfirmClear(false);
    }
  }, [isOpen, roomConfig.profanityMode, roomConfig.customBannedWords]);

  if (!isOpen) return null;

  const handleAddWord = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newWord.trim();
    if (!cleaned || words.includes(cleaned) || words.length >= 50) return;
    setWords((prev) => [...prev, cleaned]);
    setNewWord('');
  };

  const handleRemoveWord = (word: string) => {
    setWords((prev) => prev.filter((w) => w !== word));
  };

  const handleSave = () => {
    onSaveConfig(mode, words);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mod-modal-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-blue-700" aria-hidden="true" />
            <h2 id="mod-modal-title" className="text-base font-bold text-slate-900">
              ตั้งค่าระบบคัดกรองคำหยาบและประวัติแชท
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Profanity Mode */}
          <div>
            <span className="block text-sm font-semibold text-slate-800 mb-2">
              รูปแบบการคัดกรองคำไม่สุภาพ
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setMode('censor')}
                className={`p-3 rounded-lg border text-left transition-colors hover:bg-slate-50 ${
                  mode === 'censor'
                    ? 'bg-blue-50 border-blue-600 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                <div className="text-sm font-semibold">เซ็นเซอร์เป็น ***</div>
                <div className="mt-1 text-xs text-slate-500">
                  ส่งข้อความได้ แต่คำหยาบจะถูกแทนที่ด้วย *** อัตโนมัติ
                </div>
              </button>

              <button
                type="button"
                onClick={() => setMode('block')}
                className={`p-3 rounded-lg border text-left transition-colors hover:bg-slate-50 ${
                  mode === 'block'
                    ? 'bg-blue-50 border-blue-600 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                <div className="text-sm font-semibold">บล็อกไม่ให้ส่ง</div>
                <div className="mt-1 text-xs text-slate-500">
                  ปฏิเสธการส่งและแจ้งเตือนให้ผู้ใช้แก้ไขคำก่อนส่ง
                </div>
              </button>
            </div>
          </div>

          {/* Custom Banned Words */}
          <div className="pt-4 border-t border-slate-200">
            <label htmlFor="custom-banned-word" className="block text-sm font-semibold text-slate-800">
              คำต้องห้ามเพิ่มเติมเฉพาะห้อง ({words.length}/50)
            </label>
            <p className="mt-0.5 text-xs text-slate-500">
              ระบบมีพจนานุกรมคำหยาบภาษาไทยและอังกฤษพื้นฐานให้อยู่แล้ว สามารถเพิ่มคำเฉพาะได้
            </p>

            <form onSubmit={handleAddWord} className="mt-2.5 flex gap-2">
              <input
                id="custom-banned-word"
                type="text"
                maxLength={40}
                value={newWord}
                onChange={(e) => setNewWord(e.target.value)}
                placeholder="เพิ่มคำที่ต้องการกรอง..."
                className="flex-1 h-9 px-3 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>เพิ่มคำ</span>
              </button>
            </form>

            <div className="mt-3 max-h-28 overflow-y-auto custom-scrollbar">
              {words.length === 0 ? (
                <p className="text-xs text-slate-400">ยังไม่มีคำต้องห้ามเพิ่มเติม</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {words.map((word) => (
                    <span
                      key={word}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-slate-100 border border-slate-200 text-slate-700 rounded-md"
                    >
                      <span>{word}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveWord(word)}
                        className="text-slate-400 hover:text-red-600"
                        aria-label={`ลบคำ ${word}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Clear History */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-800">ล้างประวัติการสนทนา</div>
              <div className="text-xs text-slate-500">ลบข้อความสนทนาทั้งหมดในห้องนี้</div>
            </div>
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>ล้างประวัติแชท</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-2.5 py-1.5 text-xs text-slate-600 bg-slate-100 rounded-md"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                    onClose();
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md"
                >
                  ยืนยันการลบ
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors"
          >
            ปิด
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
          >
            บันทึกการตั้งค่า
          </button>
        </div>
      </div>
    </div>
  );
}
