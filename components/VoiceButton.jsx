'use client';

// Голосовой ввод: запись через MediaRecorder и разбор Gemini на сервере.
// Работает и на Android-планшете, и на iPad (в отличие от встроенного распознавания браузера,
// которое плохо понимает узбекский и есть не везде).
import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Loader } from 'lucide-react';

const MAX_SECONDS = 120;
const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** mode: 'text' → onResult({ text }); 'plan' → onResult({ text, tasks, planDay }). */
export default function VoiceButton({ mode = 'text', label = '', onResult, className = '' }) {
  const [state, setState] = useState('idle'); // idle | recording | sending
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const recorderRef = useRef(null);
  const alive = useRef(true);
  const onResultRef = useRef(onResult);

  // Пока идёт запись, родитель перерисовывается — результат отдаём в самый свежий обработчик.
  useEffect(() => { onResultRef.current = onResult; });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
    };
  }, []);

  useEffect(() => {
    if (state !== 'recording') return;
    const timer = setInterval(() => {
      setSeconds((s) => {
        if (s + 1 >= MAX_SECONDS) recorderRef.current?.stop();
        return s + 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [state]);

  const send = async (blob) => {
    setState('sending');
    try {
      const res = await fetch('/api/voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio: await toBase64(blob), mimeType: blob.type, mode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Сервер: ${res.status}`);
      if (!data.text || (mode === 'plan' && !data.tasks?.length)) {
        throw new Error('Тушунмадим. Яқинроқдан, аниқроқ айтиб кўринг.');
      }
      if (alive.current) onResultRef.current(data);
    } catch (e) {
      if (alive.current) setError(e.message);
    } finally {
      if (alive.current) setState('idle');
    }
  };

  const start = async () => {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Бу браузерда ёзиб бўлмайди. Chrome ёки Safari янги версиясини ишлатинг.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 });
      const chunks = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (!alive.current) return;
        send(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
      };
      recorderRef.current = recorder;
      recorder.start();
      setSeconds(0);
      setState('recording');
    } catch (e) {
      setError(e.name === 'NotAllowedError' ? 'Микрофонга рухсат беринг (браузер созламаларида).' : 'Микрофон очилмади.');
    }
  };

  const recording = state === 'recording';
  return (
    <div className={label ? 'w-full' : 'flex flex-col items-end'}>
      <button
        type="button"
        onClick={recording ? () => recorderRef.current?.stop() : start}
        disabled={state === 'sending'}
        aria-label={recording ? 'Ёзишни тўхтатиш' : label || 'Овозли ёзиш'}
        className={`flex items-center justify-center gap-2 rounded-xl font-bold transition-all active:scale-95 ${
          label ? 'w-full py-3 text-sm' : 'min-w-10 h-10 px-3 text-xs'
        } ${recording ? 'bg-red-500 text-white animate-pulse' : 'bg-indigo-500 text-white hover:bg-indigo-600'} ${className}`}
      >
        {state === 'sending' ? <Loader size={18} className="animate-spin" /> : recording ? <Square size={16} /> : <Mic size={18} />}
        {recording
          ? `${label ? 'Тўхтатиш ' : ''}${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
          : state === 'sending'
            ? label && 'Эшитяпман...'
            : label}
      </button>
      {error && <p role="alert" className="text-xs text-red-500 mt-1">{error}</p>}
    </div>
  );
}
