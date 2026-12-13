// POST /api/system/check — живой запрос к каждой модели Gemini (тратит квоту, только по кнопке).
import { NextResponse } from 'next/server';
import { generate, getModels, describeError } from '@/ai/core';
import { redact } from '@/lib/syslog';
import { hasAccess } from '@/lib/systemAccess';

export const maxDuration = 60;

export async function POST(req) {
  if (!(await hasAccess(req))) return NextResponse.json({ locked: true }, { status: 401 });

  const results = await Promise.all(
    getModels().map(async (model) => {
      const started = Date.now();
      try {
        await generate({ parts: [{ text: 'Reply with the single word: ok' }], models: [model], timeoutMs: 20000 });
        return { model, ok: true, ms: Date.now() - started };
      } catch (e) {
        return { model, ok: false, ms: Date.now() - started, error: describeError(e), detail: redact(e.message).slice(0, 300) };
      }
    })
  );
  return NextResponse.json({ results });
}
