// node --test: замена моделей Gemini, разбор ответа, объединение плана, диагностика.
const test = require('node:test');
const assert = require('node:assert/strict');
const { generate, getModels, thinkingConfigFor } = require('../ai/core');
const { normalizeMime, parseResult } = require('../ai/voice');
const plan = require('../lib/plan');
const { diagnose } = require('../lib/diagnose');
const { redact } = require('../lib/syslog');

console.warn = () => {};
console.error = () => {};

const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const ok = (text) => reply(200, { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });

test('недоступная модель заменяется следующей, ключ идёт в заголовке', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return seen.length === 1 ? reply(404, { error: { message: 'not found' } }) : ok('салом');
  };
  const r = await generate({ apiKey: 'K', parts: [{ text: 'x' }], models: ['gemini-3.8-flash', 'gemini-3.6-flash'], fetchImpl });
  assert.equal(r.text, 'салом');
  assert.equal(r.model, 'gemini-3.6-flash');
  assert.ok(!seen[0].url.includes('K'));
  assert.equal(seen[0].init.headers['x-goog-api-key'], 'K');
  assert.deepEqual(JSON.parse(seen[0].init.body).generationConfig.thinkingConfig, { thinkingLevel: 'low' });
});

test('плохой ключ не перебирает модели', async () => {
  let calls = 0;
  const fetchImpl = async () => (calls++, reply(403, { error: { message: 'denied' } }));
  await assert.rejects(generate({ apiKey: 'K', parts: [], fetchImpl }), (e) => e.code === 'auth');
  assert.equal(calls, 1);
});

test('GEMINI_MODEL ставится первой без повторов', () => {
  assert.equal(getModels({ GEMINI_MODEL: 'gemini-3.5-flash-lite' })[0], 'gemini-3.5-flash-lite');
  assert.equal(new Set(getModels({ GEMINI_MODEL: 'gemini-3.5-flash-lite' })).size, getModels({}).length);
  assert.deepEqual(thinkingConfigFor('gemini-2.5-flash'), { thinkingBudget: 0 });
});

test('форматы аудио планшетов', () => {
  assert.equal(normalizeMime('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeMime('audio/mp4'), 'audio/m4a');
});

test('пустая расшифровка — unclear; кривое время отбрасывается', () => {
  assert.equal(parseResult('{"transcript":"","intent":"plan","tasks":[]}').intent, 'unclear');
  const r = parseResult('{"transcript":"a","intent":"plan","tasks":[{"time":"8:00","text":"Anki"},{"time":"эрта","text":"x"}]}');
  assert.deepEqual(r.tasks.map((t) => t.time), ['08:00', '']);
});

test('задачи дописываются, старые не теряются', () => {
  const r = plan.appendTasks({ schedule: '[x] Эски иш' }, [{ time: '08:00', text: 'Немис тили' }]);
  assert.equal(r.schedule, '[x] Эски иш\n[ ] 08:00 — Немис тили');
  assert.deepEqual(plan.fillTomorrow(['a', '', '', '', ''], [{ text: 'b' }]), ['a', 'b', '', '', '']);
});

test('сохранение с открытой вкладки не стирает задачи бота, а удалённые человеком не возвращает', () => {
  const bot = plan.appendTasks({}, [{ text: 'Из бота' }], { source: 'bot', now: 2000 });
  assert.equal(plan.keepBotTasks(bot, { scheduleTasks: [] }, 1000).scheduleTasks.length, 1);
  assert.equal(plan.keepBotTasks(bot, { scheduleTasks: [] }, 3000).scheduleTasks.length, 0);
});

test('диагностика называет причину', () => {
  const env = { MONGODB_URI: true, GEMINI_API_KEY: true, GROQ_API_KEY: true, GOOGLE_CLIENT_ID: true, GOOGLE_CLIENT_SECRET: true, NEXTAUTH_SECRET: true };
  const now = Date.now();
  const titles = (bot) => diagnose({ mongo: { ok: true }, siteEnv: env, bot, now }).map((p) => p.title);
  assert.match(titles(null)[0], /ни разу/);
  assert.match(titles({ seenAt: new Date(now - 600000), userbot: true })[0], /молчит 10 мин/);
  const healthy = { seenAt: new Date(now), userbot: true, telegramOk: true };
  assert.deepEqual(titles(healthy), []);
  assert.deepEqual(titles({ ...healthy, env: { GEMINI_API_KEY: true } }), ['Нет запасного провайдера ИИ']);
});

test('секреты вырезаются из журнала', () => {
  const s = redact('mongodb+srv://u:p@host/db AIzaSyA1234567890abcdefghijk 123456789:AAabcdefghijklmnopqrstuvwxyz012345 ?key=zzz gsk_abcdefghijklmnopqrstuvwx');
  assert.ok(!/u:p@|SyA123|AAabc|zzz|gsk_abc/.test(s), s);
});

// ── Запасной провайдер Groq ──
const { withFallback } = require('../english/ai/gemini');
const audio = { inlineData: { mimeType: 'audio/ogg', data: Buffer.from('x').toString('base64') } };

// Gemini отвечает ошибкой, Groq работает.
function providers({ gemini = reply(429, { error: { message: 'quota' } }), heard = 'Саккизда немис тили', segments = [], answer = 'жавоб' } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('googleapis')) return gemini;
    if (url.endsWith('/audio/transcriptions')) return reply(200, { text: heard, segments });
    return reply(200, { choices: [{ message: { content: answer } }] });
  };
  return { calls, fetchImpl, keys: { apiKey: 'G', groqKey: 'Q' } };
}

test('весь Gemini недоступен → отвечает Groq; без ключа Groq — прежняя ошибка', async () => {
  const p = providers();
  const r = await generate({ ...p.keys, parts: [{ text: 'x' }], models: ['a', 'b'], fetchImpl: p.fetchImpl });
  assert.deepEqual([r.text, r.provider, r.model], ['жавоб', 'groq', 'openai/gpt-oss-120b']);
  assert.equal(p.calls.length, 3);
  assert.equal(p.calls[2].init.headers.Authorization, 'Bearer Q');
  await assert.rejects(
    generate({ apiKey: 'G', groqKey: '', parts: [], models: ['a'], fetchImpl: p.fetchImpl }),
    (e) => e.code === 'quota'
  );
});

test('плохой ключ Gemini тоже уводит в Groq, а отказ по содержанию — нет', async () => {
  const bad = providers({ gemini: reply(403, { error: { message: 'denied' } }) });
  assert.equal((await generate({ ...bad.keys, parts: [{ text: 'x' }], fetchImpl: bad.fetchImpl })).provider, 'groq');
  const blocked = providers({ gemini: reply(200, { promptFeedback: { blockReason: 'SAFETY' } }) });
  await assert.rejects(generate({ ...blocked.keys, parts: [], fetchImpl: blocked.fetchImpl }), (e) => e.code === 'blocked');
  assert.equal(blocked.calls.length, 1);
});

test('голос через Groq: Whisper расшифровывает, тишина не превращается в выдуманный текст', async () => {
  const p = providers();
  const r = await generate({ ...p.keys, parts: [audio], rawTranscript: true, models: ['a'], fetchImpl: p.fetchImpl });
  assert.equal(r.text, 'Саккизда немис тили');
  assert.equal(p.calls.length, 2); // текстовая модель не нужна
  assert.equal(p.calls[1].init.body.get('file').name, 'voice.ogg');

  const quiet = providers({ heard: 'Thank you.', segments: [{ no_speech_prob: 0.93 }] });
  const s = await generate({ ...quiet.keys, parts: [audio], models: ['a'], fetchImpl: quiet.fetchImpl });
  assert.equal(s.text, '');
  assert.equal(quiet.calls.length, 2);
});

test('английский бот: при сбое своей модели берёт запасную и не судит о произношении по тексту', async () => {
  const primary = Object.assign(async () => { throw new Error('429'); }, { getMode: () => 0 });
  const generateJson = withFallback(primary, {
    model: 'm',
    generate: async () => ({ text: '{"status":"ok","transcript":"пересказ","pronunciation":[{"word":"x"}]}', transcript: 'I goes' }),
  });
  const out = JSON.parse(await generateJson({ parts: [], systemInstruction: 's', schema: null }));
  assert.equal(out.transcript, 'I goes');
  assert.deepEqual(out.pronunciation, []);

  const failing = withFallback(primary, { model: 'm', generate: async () => { throw new Error('другая'); } });
  await assert.rejects(failing({ parts: [] }), /429/);
});

// ── Keep-alive для Render ──
const { startKeepAlive } = require('../lib/keepAlive');

test('keep-alive: без адреса Render ничего не запускает, с адресом обращается к нему', async () => {
  assert.equal(startKeepAlive({ url: '' }), null);
  const urls = [];
  const timer = startKeepAlive({ url: 'https://bot.onrender.com', everyMs: 5, fetchImpl: async (u) => (urls.push(u), { ok: true }) });
  await new Promise((r) => setTimeout(r, 40));
  clearInterval(timer);
  assert.ok(urls.length >= 2 && urls.every((u) => u === 'https://bot.onrender.com'));
  // Сбой сети не роняет бота.
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (m) => warnings.push(m);
  const broken = startKeepAlive({ url: 'https://x.test', everyMs: 5, fetchImpl: async () => { throw new Error('boom'); } });
  await new Promise((r) => setTimeout(r, 30));
  clearInterval(broken);
  console.warn = realWarn;
  assert.match(warnings[0], /boom/);
});
