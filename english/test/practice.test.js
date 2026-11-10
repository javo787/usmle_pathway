// english/test/practice.test.js — сценарии чата: голос и текст, лимиты, блокировка, сбои, кнопки, /talk.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDS, msg, voice, callbackQuery, sampleAnalysis, fakeStore, boot, sentTexts } = require('./helpers');

const texts = require('../texts');
const prompts = require('../content/prompts');
const { createPicker } = require('../handlers/talk');
const { normalizeAnalysis } = require('../ai/analyze');
const { AnalyzeError } = require('../ai/errors');

const ok = (analysis) => ({ analysis, meta: { attempts: 1, ms: 1, warnings: [] } });
const callbackData = (bot) => bot.sent.at(-1).options.reply_markup.inline_keyboard[0].map((b) => b.callback_data);

// ── голос ───────────────────────────────────────────────────────────────

test('голосовое: карточка, затем ответ с кнопками; разбор сохранён', async () => {
  const { bot, store, analyzeCalls, fetchCalls } = boot();
  await bot.receive(voice(IDS.allowed, 5));

  assert.equal(bot.sent.length, 2);
  const [card, reply] = bot.sent;
  assert.equal(card.options.parse_mode, 'HTML');
  assert.ok(card.text.includes(texts.card.heard));
  assert.ok(card.text.includes('<s>I very like</s>'));
  assert.equal(card.options.reply_markup, undefined);

  assert.equal(reply.options.parse_mode, 'HTML');
  assert.deepEqual(
    reply.options.reply_markup.inline_keyboard[0].map((b) => b.text),
    [texts.buttons.translate, texts.buttons.retry]
  );
  assert.match(reply.options.reply_markup.inline_keyboard[0][0].callback_data, /^tr:[a-f0-9]{24}$/);

  assert.deepEqual(fetchCalls, ['voice-file']);
  assert.equal(analyzeCalls.length, 1);
  assert.equal(analyzeCalls[0].kind, 'voice');
  assert.deepEqual(analyzeCalls[0].audio, { base64: 'AAAA', mimeType: 'audio/ogg' });
  assert.equal(analyzeCalls[0].level, 'A2-B1');

  assert.equal(store.calls.saved.length, 1);
  assert.equal(store.calls.saved[0].tgId, String(IDS.allowed));
  assert.equal(store.calls.saved[0].kind, 'voice');
  assert.equal(store.calls.saved[0].durationSec, 5);
  assert.ok(bot.actions.length >= 1 && bot.actions[0].action === 'typing');
});

test('текст: разбор без загрузки аудио', async () => {
  const { bot, analyzeCalls, fetchCalls, store } = boot();
  await bot.receive(msg(IDS.allowed, 'I very like pizza'));
  assert.equal(bot.sent.length, 2);
  assert.equal(analyzeCalls[0].kind, 'text');
  assert.equal(analyzeCalls[0].text, 'I very like pizza');
  assert.equal(analyzeCalls[0].audio, null);
  assert.equal(fetchCalls.length, 0);
  assert.equal(store.calls.saved[0].durationSec, 0);
});

test('история диалога передаётся в разбор', async () => {
  const history = [{ learner: 'Hello', buddy: 'Hi! How are you?' }];
  const { bot, analyzeCalls } = boot({}, { store: fakeStore({ recentContext: async () => history }) });
  await bot.receive(msg(IDS.allowed, 'I am fine'));
  assert.deepEqual(analyzeCalls[0].history, history);
});

// ── ограничения ─────────────────────────────────────────────────────────

test('слишком короткое и слишком длинное голосовое не доходят до разбора', async () => {
  const { bot, analyzeCalls, fetchCalls } = boot({ ENGLISH_MAX_VOICE_SEC: '30' });
  await bot.receive(voice(IDS.allowed, 0));
  await bot.receive(voice(IDS.allowed, 31));
  await bot.receive(voice(IDS.allowed, 10, { voice: { file_id: 'big', duration: 10, file_size: 9 * 1024 * 1024 } }));
  assert.deepEqual(sentTexts(bot), [texts.tooShort, texts.tooLong(30), texts.tooLong(30)]);
  assert.equal(analyzeCalls.length, 0);
  assert.equal(fetchCalls.length, 0);
});

test('слишком длинный текст отклоняется', async () => {
  const { bot, analyzeCalls } = boot();
  await bot.receive(msg(IDS.allowed, 'a'.repeat(1501)));
  assert.deepEqual(sentTexts(bot), [texts.tooLongText]);
  assert.equal(analyzeCalls.length, 0);
});

test('дневной лимит: при достижении разбор не запускается', async () => {
  const { bot, analyzeCalls } = boot(
    { ENGLISH_DAILY_LIMIT: '3' },
    { store: fakeStore({ countSince: async () => 3 }) }
  );
  await bot.receive(msg(IDS.allowed, 'hello'));
  assert.deepEqual(sentTexts(bot), [texts.dailyLimit]);
  assert.equal(analyzeCalls.length, 0);

  const under = boot({ ENGLISH_DAILY_LIMIT: '3' }, { store: fakeStore({ countSince: async () => 2 }) });
  await under.bot.receive(msg(IDS.allowed, 'hello'));
  assert.equal(under.analyzeCalls.length, 1);
});

test('не больше одного разбора на человека за раз', async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let calls = 0;
  const { bot } = boot({}, {
    analyze: async () => {
      calls += 1;
      await gate;
      return ok(sampleAnalysis());
    },
  });

  const first = bot.receive(msg(IDS.allowed, 'one'));
  await new Promise((resolve) => setImmediate(resolve)); // дать первому дойти до ожидания
  await bot.receive(msg(IDS.allowed, 'two'));
  assert.deepEqual(sentTexts(bot), [texts.busy]);

  release();
  await first;
  assert.equal(calls, 1);
  assert.equal(bot.sent.length, 3); // busy + карточка + ответ

  await bot.receive(msg(IDS.allowed, 'three'));
  assert.equal(calls, 2, 'после завершения блокировка снята');
});

// ── сбои ────────────────────────────────────────────────────────────────

test('сбой разбора: понятное сообщение, блокировка снимается', async () => {
  let fail = true;
  const { bot } = boot({}, {
    analyze: async () => {
      if (fail) throw new Error('boom');
      return ok(sampleAnalysis());
    },
  });
  await bot.receive(msg(IDS.allowed, 'hello'));
  assert.deepEqual(sentTexts(bot), [texts.analyzeFailed]);

  fail = false;
  await bot.receive(msg(IDS.allowed, 'hello again'));
  assert.equal(bot.sent.length, 3);
});

test('сбой загрузки голосового: понятное сообщение', async () => {
  const { bot } = boot({}, {
    fetchAudio: async () => {
      throw new Error('getaddrinfo ENOTFOUND api.telegram.org');
    },
  });
  await bot.receive(voice(IDS.allowed));
  assert.deepEqual(sentTexts(bot), [texts.analyzeFailed]);
});

test('блокировка по безопасности: отдельный текст', async () => {
  const { bot } = boot({}, {
    analyze: async () => {
      throw new AnalyzeError('blocked', 'prompt blocked: SAFETY');
    },
  });
  await bot.receive(msg(IDS.allowed, 'hello'));
  assert.deepEqual(sentTexts(bot), [texts.blocked]);
});

test('сбой хранилища не мешает ответу, но кнопок нет', async () => {
  const failing = async () => {
    throw new Error('mongo down');
  };
  const { bot } = boot({}, {
    store: fakeStore({ countSince: failing, recentContext: failing, saveAnalysis: failing }),
  });
  await bot.receive(msg(IDS.allowed, 'hello'));
  assert.equal(bot.sent.length, 2);
  assert.equal(bot.sent[1].options.reply_markup, undefined);
});

test('Telegram отклонил HTML — отправляем тем же текстом без тегов', async () => {
  const { bot } = boot();
  bot.failHtml = true;
  await bot.receive(msg(IDS.allowed, 'hello'));
  assert.equal(bot.sent.length, 2);
  for (const m of bot.sent) {
    assert.equal(m.options.parse_mode, undefined);
    assert.doesNotMatch(m.text, /<\/?[bis]>/);
  }
  assert.ok(bot.sent[0].text.includes('I very like'));
  assert.ok(bot.sent[1].options.reply_markup, 'кнопки сохраняются');
});

// ── статусы разбора ─────────────────────────────────────────────────────

test('тишина и неразборчивое: одно простое сообщение, запись всё равно сохраняется (лимит)', async () => {
  for (const [status, text] of [['no_speech', texts.noSpeech], ['unclear', texts.unclear]]) {
    const analysis = normalizeAnalysis({ status, transcript: status === 'unclear' ? '[unclear]' : '' });
    const { bot, store } = boot({}, { analyze: async () => ok(analysis) });
    await bot.receive(voice(IDS.allowed));
    assert.deepEqual(sentTexts(bot), [text]);
    assert.equal(bot.sent[0].options.parse_mode, undefined);
    assert.equal(store.calls.saved.length, 1);
  }
});

test('не английский: карточка с английским вариантом и ответ', async () => {
  const analysis = normalizeAnalysis({
    status: 'not_english',
    transcript: 'Men pitstsa yaxshi koraman',
    bridge_en: 'I like pizza.',
    vocab: [{ word: 'to be fond of', uz: 'яхши кўрмоқ', example: 'I am fond of pizza.' }],
    reply_en: 'Try it in English! What do you like?',
    reply_uz: 'Инглизчада айтиб кўр! Нимани яхши кўрасан?',
  });
  const { bot } = boot({}, { analyze: async () => ok(analysis) });
  await bot.receive(voice(IDS.allowed));
  assert.equal(bot.sent.length, 2);
  assert.ok(bot.sent[0].text.includes('<b>I like pizza.</b>'));
  assert.deepEqual(callbackData(bot).map((d) => d.slice(0, 2)), ['tr']);
});

// ── кнопки ──────────────────────────────────────────────────────────────

async function sendAndGetButtons(bot) {
  await bot.receive(msg(IDS.allowed, 'I very like pizza'));
  const [tr, rt] = callbackData(bot);
  bot.sent.length = 0;
  return { tr, rt };
}

test('кнопка «Таржима» показывает перевод ответа', async () => {
  const { bot } = boot();
  const { tr } = await sendAndGetButtons(bot);
  await bot.callback(callbackQuery(IDS.allowed, tr));
  assert.deepEqual(bot.answered, ['cb-1']);
  assert.deepEqual(sentTexts(bot), [texts.translation(sampleAnalysis().replyUz)]);
});

test('кнопка «Қайта айт» просит повторить исправленную фразу', async () => {
  const { bot } = boot();
  const { rt } = await sendAndGetButtons(bot);
  await bot.callback(callbackQuery(IDS.allowed, rt));
  assert.deepEqual(sentTexts(bot), [texts.retryPrompt(sampleAnalysis().corrected)]);
});

test('чужую кнопку открыть нельзя: запись ищется по владельцу', async () => {
  const { bot } = boot({ ENGLISH_ALLOWED_TG_IDS: `${IDS.allowed},222` });
  const { tr } = await sendAndGetButtons(bot);
  await bot.callback(callbackQuery(222, tr));
  assert.deepEqual(sentTexts(bot), [texts.expired]);
});

test('кнопки: чужой, группа, мусорные данные и сбой хранилища — без ответа и без падений', async () => {
  const { bot, store } = boot();
  const { tr } = await sendAndGetButtons(bot);

  await bot.callback(callbackQuery(IDS.stranger, tr)); // чужой
  await bot.callback(callbackQuery(IDS.allowed, tr, 'group')); // не личный чат
  await bot.callback(callbackQuery(IDS.allowed, 'tr:not-an-id'));
  await bot.callback(callbackQuery(IDS.allowed, 'hack:' + 'a'.repeat(24)));
  store.getEntry = async () => {
    throw new Error('mongo down');
  };
  await bot.callback(callbackQuery(IDS.allowed, tr));

  assert.equal(bot.sent.length, 0);
  assert.equal(bot.answered.length, 5, 'на каждую кнопку отвечаем, чтобы не крутился индикатор');
});

// ── /talk ───────────────────────────────────────────────────────────────

test('/talk: вопрос и две фразы, сообщение в HTML', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.allowed, '/talk'));
  assert.equal(bot.sent.length, 1);
  const { text, options } = bot.sent[0];
  assert.equal(options.parse_mode, 'HTML');
  assert.ok(text.includes('<b>Янги савол:</b>'));
  assert.ok(prompts.some((p) => text.includes(p.q.replace(/'/g, "'"))));
  assert.equal((text.match(/^• /gm) || []).length, 2);
});

test('/talk чужому: отказ', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.stranger, '/talk'));
  assert.deepEqual(sentTexts(bot), [texts.refusal]);
});

test('выбор вопроса: никогда не один и тот же подряд', () => {
  const pick = createPicker([{ id: 'a' }, { id: 'b' }, { id: 'c' }], () => 0); // «случайность» всегда выбирает первый
  assert.deepEqual([pick('1').id, pick('1').id, pick('1').id, pick('1').id], ['a', 'b', 'a', 'b']);
  assert.equal(pick('2').id, 'a', 'у каждого своя история');

  const single = createPicker([{ id: 'only' }], () => 0);
  assert.equal(single('1').id, 'only');
  assert.equal(single('1').id, 'only');
});

// ── память о ней ────────────────────────────────────────────────────────

const { localDate } = require('../progress');

test('известные факты и сегодняшняя дата уходят в разбор', async () => {
  const { bot, store, analyzeCalls } = boot();
  store.addUser(IDS.allowed, { facts: [{ _id: 'c'.repeat(24), text: 'Likes K-pop', kind: 'interest' }] });
  await bot.receive(msg(IDS.allowed, 'hello'));
  assert.deepEqual(analyzeCalls[0].facts, ['Likes K-pop']);
  assert.equal(analyzeCalls[0].today, localDate(new Date(), 'Asia/Dushanbe'));
});

test('новые факты из разбора сохраняются', async () => {
  const facts = [{ text: 'Plays volleyball', kind: 'interest', followUpDate: '' }];
  const { bot, store } = boot({}, { analysis: { facts } });
  await bot.receive(msg(IDS.allowed, 'I play volleyball'));
  assert.deepEqual(store.calls.facts, [{ tgId: String(IDS.allowed), facts }]);
  assert.deepEqual(await store.recentFacts(IDS.allowed), ['Plays volleyball']);
});

test('нет новых фактов — в хранилище не пишем; тишина и неразборчивое фактов не дают', async () => {
  const quiet = boot();
  await quiet.bot.receive(msg(IDS.allowed, 'hello'));
  assert.deepEqual(quiet.store.calls.facts, []);

  const analysis = normalizeAnalysis({ status: 'no_speech', transcript: '', facts: [{ text: 'Likes K-pop', kind: 'interest' }] });
  const silent = boot({}, { analyze: async () => ok(analysis) });
  await silent.bot.receive(voice(IDS.allowed));
  assert.deepEqual(silent.store.calls.facts, []);
});

test('сбой памяти не мешает разбору', async () => {
  const failing = async () => {
    throw new Error('mongo down');
  };
  const store = fakeStore({ recentFacts: failing, addFacts: failing });
  const { bot, analyzeCalls } = boot({}, { store, analysis: { facts: [{ text: 'Plays volleyball', kind: 'interest', followUpDate: '' }] } });
  await bot.receive(msg(IDS.allowed, 'hello'));
  assert.equal(bot.sent.length, 2);
  assert.deepEqual(analyzeCalls[0].facts, []);
});
