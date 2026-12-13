// POST /api/voice — голосовой ввод сайта: запись с микрофона → текст или список задач.
import { NextResponse } from 'next/server';
import { getSessionEmail } from '@/lib/apiAuth';
import { analyzeVoice, transcribe } from '@/ai/voice';
import { describeError } from '@/ai/core';
import { logSite } from '@/lib/siteLog';

export const maxDuration = 60;

const MAX_AUDIO_CHARS = 4_000_000; // base64; у Vercel лимит тела запроса 4.5 МБ

export async function POST(req) {
  if (!(await getSessionEmail())) {
    return NextResponse.json({ error: 'Аввал тизимга киринг.' }, { status: 401 });
  }

  const { audio, mimeType, mode } = await req.json().catch(() => ({}));
  if (typeof audio !== 'string' || !audio || audio.length > MAX_AUDIO_CHARS) {
    return NextResponse.json({ error: 'Ёзув бўш ёки жуда узун.' }, { status: 400 });
  }

  try {
    const options = { audio, mimeType, timeoutMs: 18000, deadlineMs: 55000 };
    if (mode === 'plan') {
      const { tasks, planDay, transcript } = await analyzeVoice({ ...options, mode: 'plan' });
      return NextResponse.json({ tasks, planDay, text: transcript });
    }
    return NextResponse.json({ text: await transcribe(options) });
  } catch (e) {
    await logSite('error', `voice: ${e.code || ''} ${e.message}`);
    return NextResponse.json({ error: e.name === 'AIError' ? describeError(e) : 'Сервер хатоси.' }, { status: 502 });
  }
}
