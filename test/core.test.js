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
  const env = { MONGODB_URI: true, GEMINI_API_KEY: true, GOOGLE_CLIENT_ID: true, GOOGLE_CLIENT_SECRET: true, NEXTAUTH_SECRET: true };
  const now = Date.now();
  const titles = (bot) => diagnose({ mongo: { ok: true }, siteEnv: env, bot, now }).map((p) => p.title);
  assert.match(titles(null)[0], /ни разу/);
  assert.match(titles({ seenAt: new Date(now - 600000), userbot: true })[0], /молчит 10 мин/);
  assert.deepEqual(titles({ seenAt: new Date(now), userbot: true, telegramOk: true }), []);
});

test('секреты вырезаются из журнала', () => {
  const s = redact('mongodb+srv://u:p@host/db AIzaSyA1234567890abcdefghijk 123456789:AAabcdefghijklmnopqrstuvwxyz012345 ?key=zzz');
  assert.ok(!/u:p@|SyA123|AAabc|zzz/.test(s), s);
});
