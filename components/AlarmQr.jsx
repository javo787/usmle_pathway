'use client';
import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { AlarmClock } from 'lucide-react';

// Статик QR: будильник приложениесига (масалан Alarmy) бир марта шу кодни
// рўйхатдан ўтказасиз — кейин будильник фақат шу QR скан қилинганда ўчади.
export const ALARM_QR_VALUE = 'USMLE-PATHWAY-WAKEUP';

export default function AlarmQr({ onClose }) {
  return (
    <div
      className="fixed inset-0 bg-black/85 backdrop-blur-sm z-[110] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Будильник QR"
    >
      <div className="bg-slate-900 border border-slate-700 p-6 rounded-2xl w-full max-w-sm text-center shadow-2xl">
        <div className="w-14 h-14 bg-indigo-500/20 rounded-full flex items-center justify-center mx-auto mb-3 border border-indigo-500/50">
          <AlarmClock size={28} className="text-indigo-400" />
        </div>
        <h2 className="text-xl font-bold text-white mb-1">Будильник QR</h2>
        <p className="text-xs text-slate-400 mb-5">Будильникни ўчириш учун шу кодни скан қилинг</p>

        <div className="bg-white rounded-2xl p-3 inline-block mb-5">
          <QRCodeSVG value={ALARM_QR_VALUE} size={220} level="M" bgColor="#ffffff" fgColor="#000000" marginSize={1} />
        </div>

        <button
          onClick={onClose}
          className="w-full bg-emerald-600 text-white py-3 rounded-xl font-bold active:scale-95 transition-all"
        >
          Тайёр ✓
        </button>
      </div>
    </div>
  );
}
