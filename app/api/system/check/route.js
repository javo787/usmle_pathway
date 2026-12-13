// POST /api/system/check — живой запрос к каждой модели Gemini и Groq (тратит квоту, только по кнопке).
import { NextResponse } from 'next/server';
import { generate, getModels, describeError } from '@/ai/core';
import { chat, listModels, getTextModels, STT_MODELS } from '@/ai/groq';
import { redact } from '@/lib/syslog';
import { hasAccess } from '@/lib/systemAccess';

export const maxDuration = 60;

const PROMPT = 'Reply with the single word: ok';

async function probe(model, run, describe) {
  const started = Date.now();
  try {
    await run();
    return { model, ok: true, ms: Date.now() - started };
  } catch (e) {
    return { model, ok: false, ms: Date.now() - started, error: describe(e), detail: redact(e.message).slice(0, 300) };
  }
}

async function checkGroq() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return [];
  const describe = (e) => (e.status === 401 ? 'Groq не принял ключ' : e.status === 429 ? 'лимит Groq' : 'не отвечает');
  // Голос не отправляем: достаточно убедиться, что модель расшифровки есть у этого ключа.
  const voice = probe(`groq: ${STT_MODELS[0]} (голос)`, async () => {
    const ids = await listModels({ apiKey });
    if (!STT_MODELS.some((m) => ids.includes(m))) throw new Error('модели Whisper нет в списке');
  }, describe);
  const text = getTextModels().map((model) =>
    probe(`groq: ${model}`, () => chat({ user: PROMPT, apiKey, models: [model], deadline: Date.now() + 20000 }), describe)
  );
  return Promise.all([voice, ...text]);
}

export async function POST(req) {
  if (!(await hasAccess(req))) return NextResponse.json({ locked: true }, { status: 401 });

  const gemini = getModels().map((model) =>
    probe(model, () => generate({ parts: [{ text: PROMPT }], models: [model], timeoutMs: 20000, backup: false }), describeError)
  );
  const [first, second] = await Promise.all([Promise.all(gemini), checkGroq()]);
  return NextResponse.json({ results: [...first, ...second] });
}
