// english/test/doctor.test.js — диагностика перед запуском: на подставных сетевых вызовах.
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers'); // глушит логи

const { runDoctor, formatReport, redact } = require('../doctor');
const { createJsonGenerator } = require('../ai/gemini');
const { responseSchema } = require('../ai/schema');

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0';
const MAIN_TOKEN = '987654321:AAFkQwErTyUiOpAsDfGhJkLzXcVbNmQwErT';
const GEMINI_KEY = 'AIzaSyD-FAKE-KEY-FOR-TESTS-0123456789abc';
const MONGO = 'mongodb+srv://admin:SuperSecret123@cluster0.example.mongodb.net/db';

const goodEnv = () => ({
  ENGLISH_BOT_TOKEN: TOKEN,
  TELEGRAM_BOT_TOKEN: MAIN_TOKEN,
  ENGLISH_ALLOWED_TG_IDS: '111',
  TELEGRAM_USER_ID: '999',
  GEMINI_API_KEY: GEMINI_KEY,
  MONGODB_URI: MONGO,
});

const goodDeps = (over = {}) => ({
  telegram: {
    getMe: async () => ({ username: 'english_buddy_bot' }),
    getWebhookInfo: async () => ({ url: '' }),
  },
  mongo: { check: async () => ({ users: 1, entries: 12, ttl: 30 * 86400 }) },
  gemini: { check: async () => ({ ms: 1800, mode: 0, mistakes: 2 }) },
  ...over,
});

const find = (report, name) => report.results.find((r) => r.name === name);
const statuses = (report) => report.results.map((r) => r.status);

test('всё настроено: ни ошибок, ни предупреждений', async () => {
  const report = await runDoctor({ env: goodEnv(), deps: goodDeps() });
  assert.equal(report.failed, false);
  assert.deepEqual(statuses(report).filter((s) => s !== 'ok'), []);
  assert.match(find(report, 'Telegram').detail, /@english_buddy_bot/);
  assert.match(find(report, 'MongoDB').detail, /профилей: 1, разборов: 12/);
  assert.match(find(report, 'Gemini').detail, /1800 мс.*режим «полная схема»/);
  assert.match(formatReport(report), /Итог: всё готово к запуску\./);
});

test('пустое окружение: ошибки по токену, ключу и базе, сетевые проверки пропущены, сеть не трогаем', async () => {
  const touched = [];
  const deps = {
    telegram: { getMe: async () => touched.push('getMe'), getWebhookInfo: async () => touched.push('hook') },
    mongo: { check: async () => touched.push('mongo') },
    gemini: { check: async () => touched.push('gemini') },
  };
  const report = await runDoctor({ env: {}, deps });

  assert.equal(report.failed, true);
  for (const name of ['ENGLISH_BOT_TOKEN', 'GEMINI_API_KEY', 'MONGODB_URI']) assert.equal(find(report, name).status, 'fail', name);
  assert.equal(find(report, 'Telegram').status, 'warn');
  assert.match(find(report, 'MongoDB').detail, /пропущено/);
  assert.match(find(report, 'Gemini').detail, /пропущено/);
  assert.deepEqual(touched, []);
  assert.match(formatReport(report), /Итог: ошибок 3/);
});

test('токен английского бота равен токену основного — ошибка и без обращения к Telegram', async () => {
  const env = { ...goodEnv(), ENGLISH_BOT_TOKEN: MAIN_TOKEN };
  const calls = [];
  const report = await runDoctor({ env, deps: goodDeps({ telegram: { getMe: async () => calls.push(1), getWebhookInfo: async () => calls.push(2) } }) });
  assert.equal(find(report, 'ENGLISH_BOT_TOKEN').status, 'fail');
  assert.match(find(report, 'ENGLISH_BOT_TOKEN').detail, /совпадает/);
  assert.deepEqual(calls, []);
});

test('необычный формат токена — предупреждение, но проверка Telegram идёт', async () => {
  const report = await runDoctor({ env: { ...goodEnv(), ENGLISH_BOT_TOKEN: 'short-token' }, deps: goodDeps() });
  assert.equal(find(report, 'ENGLISH_BOT_TOKEN').status, 'warn');
  assert.equal(find(report, 'Telegram').status, 'ok');
});

test('пустой список доступа и нет админа — предупреждения с подсказкой', async () => {
  const env = goodEnv();
  delete env.ENGLISH_ALLOWED_TG_IDS;
  delete env.TELEGRAM_USER_ID;
  const report = await runDoctor({ env, deps: goodDeps() });
  assert.equal(report.failed, false);
  assert.equal(find(report, 'Доступ').status, 'warn');
  assert.match(find(report, 'Доступ').hint, /\/id/);
  assert.equal(find(report, 'Админ').status, 'warn');
});

test('несуществующий часовой пояс — ошибка', async () => {
  const report = await runDoctor({ env: { ...goodEnv(), ENGLISH_TIMEZONE: 'Mars/Olympus' }, deps: goodDeps() });
  assert.equal(find(report, 'Часовой пояс').status, 'fail');
});

test('установленный webhook — ошибка: polling не получит сообщений', async () => {
  const deps = goodDeps({ telegram: { getMe: async () => ({ username: 'b' }), getWebhookInfo: async () => ({ url: 'https://example.com/hook' }) } });
  const report = await runDoctor({ env: goodEnv(), deps });
  assert.equal(find(report, 'Webhook').status, 'fail');
  assert.match(find(report, 'Webhook').hint, /deleteWebhook/);
  assert.equal(report.failed, true);
});

test('Telegram не принял токен: ошибка, а токен в отчёт не попадает', async () => {
  const deps = goodDeps({
    telegram: {
      getMe: async () => {
        throw new Error(`Request failed with status code 401 at https://api.telegram.org/bot${TOKEN}/getMe`);
      },
      getWebhookInfo: async () => ({}),
    },
  });
  const report = await runDoctor({ env: goodEnv(), deps });
  assert.equal(find(report, 'Telegram').status, 'fail');
  const text = JSON.stringify(report) + formatReport(report);
  assert.ok(!text.includes(TOKEN), 'токен просочился в отчёт');
  assert.ok(!text.includes(TOKEN.split(':')[1]));
});

test('MongoDB недоступна: ошибка без пароля из строки подключения', async () => {
  const deps = goodDeps({
    mongo: {
      check: async () => {
        throw new Error(`connection to ${MONGO} timed out`);
      },
    },
  });
  const report = await runDoctor({ env: goodEnv(), deps });
  assert.equal(find(report, 'MongoDB').status, 'fail');
  assert.ok(!JSON.stringify(report).includes('SuperSecret123'), 'пароль просочился в отчёт');
});

test('срок хранения в базе не совпадает с настройкой — предупреждение; если индекса ещё нет — тишина', async () => {
  const mismatch = await runDoctor({ env: goodEnv(), deps: goodDeps({ mongo: { check: async () => ({ users: 0, entries: 0, ttl: 7 * 86400 }) } }) });
  assert.equal(find(mismatch, 'TTL разборов').status, 'warn');
  assert.match(find(mismatch, 'TTL разборов').detail, /в базе 7 дн., в настройках 30/);

  const none = await runDoctor({ env: goodEnv(), deps: goodDeps({ mongo: { check: async () => ({ users: 0, entries: 0, ttl: null }) } }) });
  assert.equal(find(none, 'TTL разборов'), undefined);
});

test('Gemini: упрощённый режим схемы и «не нашёл ошибок» — предупреждения, сбой — ошибка без ключа в отчёте', async () => {
  const degraded = await runDoctor({ env: goodEnv(), deps: goodDeps({ gemini: { check: async () => ({ ms: 900, mode: 2, mistakes: 2 }) } }) });
  assert.equal(find(degraded, 'Gemini').status, 'warn');
  assert.match(find(degraded, 'Gemini').detail, /схема описана текстом/);
  assert.equal(degraded.failed, false);

  const lazy = await runDoctor({ env: goodEnv(), deps: goodDeps({ gemini: { check: async () => ({ ms: 900, mode: 0, mistakes: 0 }) } }) });
  assert.equal(find(lazy, 'Gemini').status, 'warn');
  assert.match(find(lazy, 'Gemini').detail, /не найдено ошибок/);

  const broken = await runDoctor({
    env: goodEnv(),
    deps: goodDeps({
      gemini: {
        check: async () => {
          throw Object.assign(new Error(`API key ${GEMINI_KEY} not valid`), { code: 'api' });
        },
      },
    }),
  });
  assert.equal(find(broken, 'Gemini').status, 'fail');
  assert.match(find(broken, 'Gemini').detail, /^разбор не удался: api: /);
  assert.ok(!JSON.stringify(broken).includes(GEMINI_KEY));
});

test('отчёт: значки, подсказки под строками и итог с числами', async () => {
  const report = await runDoctor({ env: {}, deps: goodDeps() });
  const text = formatReport(report);
  assert.match(text, /❌ ENGLISH_BOT_TOKEN: не задан\n   → Создай бота в @BotFather/);
  assert.match(text, /⚠️ Доступ:/);
  assert.match(text, /✅ Часовой пояс: Asia\/Dushanbe/);
  assert.match(text, /Итог: ошибок 3, предупреждений \d+\. Исправь ошибки и запусти снова\./);
});

test('redact: известные секреты, URI, токен в URL и ключ Google', () => {
  const text = `bad ${TOKEN} at /bot${TOKEN}/getMe, ${MONGO}, key ${GEMINI_KEY}`;
  const out = redact(text, [TOKEN, GEMINI_KEY]);
  for (const secret of [TOKEN, 'SuperSecret123', GEMINI_KEY, 'admin:']) assert.ok(!out.includes(secret), secret);
  assert.match(out, /mongodb\+srv:\/\/\*\*\*@cluster0/);
  assert.equal(redact(null), '');
});

// ── режим схемы для диагностики ─────────────────────────────────────────

test('генератор Gemini сообщает режим схемы: 0 сразу, 2 после двух отказов API', async () => {
  const ok = { response: { text: () => '{}', candidates: [{ finishReason: 'STOP' }] } };
  const clientFor = (handler) => ({ getGenerativeModel: () => ({ generateContent: handler }) });
  const request = { systemInstruction: 'S', parts: [], schema: responseSchema, temperature: 0.3 };

  const healthy = createJsonGenerator({ client: clientFor(async () => ok), model: 'gemini-2.5-flash' });
  assert.equal(healthy.getMode(), 0);
  await healthy(request);
  assert.equal(healthy.getMode(), 0);

  const strict = createJsonGenerator({
    model: 'gemini-2.5-flash',
    client: clientFor(async (req) => {
      if (req.generationConfig.responseSchema) throw Object.assign(new Error('response_schema is too complex'), { status: 400 });
      return ok;
    }),
  });
  await strict(request);
  assert.equal(strict.getMode(), 2);
});
