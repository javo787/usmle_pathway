// english/test/habit.test.js — сценарии привычки: /words, /progress, /forget, серия и XP под ответом.
const test = require('node:test');
const assert = require('node:assert/strict');
const { IDS, msg, voice, callbackQuery, sampleAnalysis, fakeStore, boot, sentTexts } = require('./helpers');

const texts = require('../texts');
const { normalizeAnalysis } = require('../ai/analyze');
const { localDate } = require('../progress');

const TZ = 'Asia/Dushanbe';
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n) => localDate(new Date(Date.now() - n * DAY), TZ);
const ok = (analysis) => ({ analysis, meta: { attempts: 1, ms: 1, warnings: [] } });

const buttons = (m) => m.options.reply_markup.inline_keyboard.flat();
const dataOf = (m, i = 0) => buttons(m)[i].callback_data;
const lastSent = (bot) => bot.sent.at(-1);
const click = (bot, data, from = IDS.allowed) => bot.callback(callbackQuery(from, data));

// ── /words ──────────────────────────────────────────────────────────────

test('/words без слов и со словами, которым ещё не пора', async () => {
  const empty = boot();
  await empty.bot.receive(msg(IDS.allowed, '/words'));
  assert.deepEqual(sentTexts(empty.bot), [texts.noWords(0)]);

  const later = boot();
  later.store.addWord(IDS.allowed, { dueAt: new Date(Date.now() + DAY) });
  await later.bot.receive(msg(IDS.allowed, '/words'));
  assert.deepEqual(sentTexts(later.bot), [texts.noWords(1)]);
});

test('/words: карточка с вопросом, подсказкой и кнопкой «Жавобни кўрсат»', async () => {
  const { bot, store } = boot();
  const w = store.addWord(IDS.allowed, { word: 'topping', uz: 'устига қўшимча' });
  await bot.receive(msg(IDS.allowed, '/words'));

  const card = bot.sent[0];
  assert.equal(card.options.parse_mode, 'HTML');
  assert.ok(card.text.includes('(1/5)'));
  assert.ok(card.text.includes('«устига қўшимча»'));
  assert.ok(card.text.includes('t······'));
  assert.ok(!card.text.includes('topping'), 'ответ в вопросе не показываем');
  assert.deepEqual(buttons(card).map((b) => b.callback_data), [`rv:sh:${w.id}:0`]);
});

test('«Жавобни кўрсат»: правим сообщение, показываем ответ и кнопки «Билдим / Билмадим»', async () => {
  const { bot, store } = boot();
  const w = store.addWord(IDS.allowed, { word: 'topping', uz: 'устига қўшимча', example: 'My topping is corn.' });
  await click(bot, `rv:sh:${w.id}:0`);

  assert.equal(bot.edits.length, 1);
  const { text, options } = bot.edits[0];
  assert.ok(text.includes('<b>topping</b>') && text.includes('<i>My topping is corn.</i>'));
  assert.equal(options.chat_id, IDS.allowed);
  assert.equal(options.message_id, 1);
  assert.deepEqual(options.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [
    `rv:ok:${w.id}:0`,
    `rv:no:${w.id}:0`,
  ]);
});

test('«Билдим»: слово уходит в ящик 1 (повтор через 3 дня), +2 XP, следом следующая карточка', async () => {
  const { bot, store } = boot();
  const a = store.addWord(IDS.allowed, { word: 'topping', uz: 'устига қўшимча', dueAt: new Date(1) });
  const b = store.addWord(IDS.allowed, { word: 'crust', uz: 'хамир', dueAt: new Date(2) });

  await click(bot, `rv:ok:${a.id}:0`);

  assert.equal(store.words.get(a.id).box, 1);
  assert.ok(Math.abs(store.words.get(a.id).dueAt - Date.now() - 3 * DAY) < 5000);
  assert.deepEqual(store.calls.practice.map((p) => [p.xp, p.today]), [[2, daysAgo(0)]]);

  assert.ok(bot.edits[0].text.includes('<b>topping</b> — аъло! (+2 XP)'));
  assert.deepEqual(bot.edits[0].options.reply_markup, { inline_keyboard: [] }, 'кнопки убраны');

  const next = lastSent(bot);
  assert.ok(next.text.includes('(2/5)') && next.text.includes('«хамир»'));
  assert.equal(dataOf(next), `rv:sh:${b.id}:1`);
});

test('«Билмадим»: слово возвращается в ящик 0, повтор завтра, +1 XP', async () => {
  const { bot, store } = boot();
  const w = store.addWord(IDS.allowed, { word: 'topping', box: 3 });
  await click(bot, `rv:no:${w.id}:0`);

  assert.equal(store.words.get(w.id).box, 0);
  assert.ok(Math.abs(store.words.get(w.id).dueAt - Date.now() - DAY) < 5000);
  assert.equal(store.calls.practice[0].xp, 1);
  assert.ok(bot.edits[0].text.includes('эртага яна такрорлаймиз (+1 XP)'));
});

test('последнее слово: итог сеанса и серия под ним', async () => {
  const { bot, store } = boot();
  const w = store.addWord(IDS.allowed, {});
  await click(bot, `rv:ok:${w.id}:0`);

  const done = lastSent(bot);
  assert.ok(done.text.startsWith(texts.reviewFinished(1)));
  assert.ok(done.text.includes('🔥 1 кун · ⭐ 2 (+2)'));
});

test('сеанс: не больше 5 слов, остальные ждут следующего раза', async () => {
  const { bot, store } = boot();
  const ws = Array.from({ length: 7 }, (_, i) =>
    store.addWord(IDS.allowed, { word: `w${i}`, uz: `сўз${i}`, dueAt: new Date(1000 + i) })
  );

  await bot.receive(msg(IDS.allowed, '/words'));
  for (let n = 0; n < 5; n++) {
    const card = lastSent(bot);
    assert.ok(card.text.includes(`(${n + 1}/5)`), `карточка ${n + 1}`);
    await click(bot, `rv:ok:${ws[n].id}:${n}`);
  }

  assert.ok(lastSent(bot).text.startsWith(texts.reviewFinished(5)));
  assert.equal(store.calls.graded.length, 5);
  assert.equal(store.words.get(ws[5].id).box, 0);
  assert.equal(store.words.get(ws[6].id).dueAt.getTime(), 1006);
});

test('двойной тап по «Билдим» засчитывается один раз', async () => {
  const { bot, store } = boot();
  const w = store.addWord(IDS.allowed, {});
  await click(bot, `rv:ok:${w.id}:0`);
  await click(bot, `rv:ok:${w.id}:0`);

  assert.equal(lastSent(bot).text, texts.alreadyDone);
  assert.equal(store.calls.graded.length, 1);
  assert.equal(store.calls.practice.length, 1);
  assert.equal(store.words.get(w.id).box, 1);
});

test('чужое слово открыть и оценить нельзя', async () => {
  const { bot, store } = boot({ ENGLISH_ALLOWED_TG_IDS: `${IDS.allowed},222` });
  const w = store.addWord(IDS.allowed, {});

  await click(bot, `rv:sh:${w.id}:0`, 222);
  assert.equal(lastSent(bot).text, texts.expired);
  await click(bot, `rv:ok:${w.id}:0`, 222);
  assert.equal(lastSent(bot).text, texts.alreadyDone);
  assert.equal(store.words.get(w.id).box, 0);
  assert.equal(store.calls.practice.length, 0);
});

test('кнопки слов: чужой, мусор и неизвестное действие — без последствий', async () => {
  const { bot, store } = boot();
  const w = store.addWord(IDS.allowed, {});

  await click(bot, `rv:ok:${w.id}:0`, IDS.stranger);
  await click(bot, 'rv:ok:not-an-id:0');
  await click(bot, `rv:hack:${w.id}:0`);
  await click(bot, 'rv');

  assert.equal(bot.sent.length, 0);
  assert.equal(bot.edits.length, 0);
  assert.equal(store.words.get(w.id).box, 0);
});

test('сбой хранилища серии не мешает повторению; сообщение нельзя править — отправляем новое', async () => {
  const { bot, store } = boot({}, { store: fakeStore({ recordPractice: async () => { throw new Error('mongo down'); } }) });
  bot.failEdit = true;
  const w = store.addWord(IDS.allowed, { word: 'topping' });
  await click(bot, `rv:ok:${w.id}:0`);

  assert.equal(store.words.get(w.id).box, 1);
  assert.ok(bot.sent[0].text.includes('<b>topping</b> — аъло!'), 'ответ дошёл новым сообщением');
  assert.ok(lastSent(bot).text.startsWith(texts.reviewFinished(1)));
  assert.ok(!lastSent(bot).text.includes('🔥'), 'без хранилища серии строки серии нет');
});

test('/words чужому — отказ', async () => {
  const { bot } = boot();
  await bot.receive(msg(IDS.stranger, '/words'));
  assert.deepEqual(sentTexts(bot), [texts.refusal]);
});

// ── /progress ───────────────────────────────────────────────────────────

test('/progress: серия, XP, неделя, словарь и слабые места', async () => {
  const store = fakeStore({
    progressSummary: async () => ({
      stats: { streak: 4, bestStreak: 9, freezes: 1, xp: 245, lastPracticeDate: daysAgo(0) },
      weekMessages: 6,
      vocab: { total: 38, learned: 12, due: 5 },
      topMistakes: [{ category: 'article', count: 6 }, { category: 'tense', count: 3 }],
    }),
  });
  const { bot } = boot({}, { store });
  await bot.receive(msg(IDS.allowed, '/progress'));

  const { text, options } = bot.sent[0];
  assert.equal(options.parse_mode, 'HTML');
  assert.ok(text.includes('🔥 Серия: 4 кун (энг яхши: 9) · ❄️ 1'));
  assert.ok(text.includes('⭐ XP: 245'));
  assert.ok(text.includes('Бу ҳафта: 6 та хабар'));
  assert.ok(text.includes('38 та сўз · 12 тасини билиб олдинг · 5 таси такрорга тайёр'));
  assert.ok(text.includes('артикллар (a / the) — 6 марта; замонлар — 3 марта'));
});

test('/progress: оборвавшаяся серия показывается как 0, рекорд остаётся', async () => {
  const store = fakeStore({
    progressSummary: async () => ({
      stats: { streak: 5, bestStreak: 5, freezes: 0, xp: 50, lastPracticeDate: daysAgo(4) },
      weekMessages: 0,
      vocab: { total: 0, learned: 0, due: 0 },
      topMistakes: [],
    }),
  });
  const { bot } = boot({}, { store });
  await bot.receive(msg(IDS.allowed, '/progress'));
  assert.ok(bot.sent[0].text.includes('🔥 Серия: 0 кун (энг яхши: 5)'));
  assert.ok(!bot.sent[0].text.includes('Энг кўп хато'));
});

// ── /forget ─────────────────────────────────────────────────────────────

test('/forget: сначала подтверждение, ничего не удаляется до нажатия', async () => {
  const { bot, store } = boot();
  await bot.receive(msg(IDS.allowed, '/forget'));
  assert.equal(bot.sent[0].text, texts.forgetAsk);
  assert.deepEqual(buttons(bot.sent[0]).map((b) => b.callback_data), ['fg:y', 'fg:n']);
  assert.deepEqual(store.calls.forgot, []);
});

test('/forget: «Ҳа» удаляет всё, «Йўқ» — ничего', async () => {
  const yes = boot();
  await click(yes.bot, 'fg:y');
  assert.deepEqual(yes.store.calls.forgot, [String(IDS.allowed)]);
  assert.equal(yes.bot.edits[0].text, texts.forgetDone);
  assert.deepEqual(yes.bot.edits[0].options.reply_markup, { inline_keyboard: [] });

  const no = boot();
  await click(no.bot, 'fg:n');
  assert.deepEqual(no.store.calls.forgot, []);
  assert.equal(no.bot.edits[0].text, texts.forgetCancelled);
});

test('/forget: чужой не может ни спросить, ни удалить', async () => {
  const { bot, store } = boot();
  await bot.receive(msg(IDS.stranger, '/forget'));
  await click(bot, 'fg:y', IDS.stranger);
  assert.deepEqual(sentTexts(bot), [texts.refusal]);
  assert.deepEqual(store.calls.forgot, []);
});

// ── серия и XP под ответом ──────────────────────────────────────────────

const footerOf = (bot) => lastSent(bot).text;

test('разбор: под ответом серия и XP; второй разбор в тот же день серию не меняет', async () => {
  const { bot, store } = boot();
  await bot.receive(voice(IDS.allowed));
  assert.ok(footerOf(bot).includes('<i>🔥 1 кун · ⭐ 10 (+10)</i>'));
  assert.equal(store.calls.practice[0].today, daysAgo(0));

  await bot.receive(voice(IDS.allowed));
  assert.ok(footerOf(bot).includes('🔥 1 кун · ⭐ 20 (+10)'));
  assert.equal(bot.sent[0].text.includes('🔥'), false, 'в карточке разбора серии нет — только под ответом');
});

test('XP: текст дешевле голоса, безошибочная речь даёт бонус', async () => {
  const text = boot();
  await text.bot.receive(msg(IDS.allowed, 'I like pizza'));
  assert.ok(footerOf(text.bot).includes('(+5)'));

  const perfect = boot({}, { analysis: { mistakes: [] } });
  await perfect.bot.receive(voice(IDS.allowed));
  assert.ok(footerOf(perfect.bot).includes('(+15)'));
});

test('третий день подряд: праздничная строка', async () => {
  const { bot, store } = boot();
  store.stats.set(String(IDS.allowed), { streak: 2, bestStreak: 2, freezes: 0, xp: 40, lastPracticeDate: daysAgo(1) });
  await bot.receive(voice(IDS.allowed));
  assert.ok(footerOf(bot).includes('🔥 3 кун · ⭐ 50 (+10)'));
  assert.ok(footerOf(bot).includes('🎉 3 кун кетма-кет — зўр!'));
});

test('пропущенный день спасён заморозкой — об этом сказано', async () => {
  const { bot, store } = boot();
  store.stats.set(String(IDS.allowed), { streak: 4, bestStreak: 4, freezes: 1, xp: 0, lastPracticeDate: daysAgo(2) });
  await bot.receive(voice(IDS.allowed));
  const text = footerOf(bot);
  assert.ok(text.includes('🔥 5 кун'));
  assert.ok(text.includes(texts.event({ type: 'freeze_used' })));
  assert.ok(!text.includes('❄️ 1'), 'заморозка потрачена — в счётчике её нет');
});

test('серия оборвалась: мягкое сообщение вместо упрёка', async () => {
  const { bot, store } = boot();
  store.stats.set(String(IDS.allowed), { streak: 6, bestStreak: 6, freezes: 0, xp: 0, lastPracticeDate: daysAgo(5) });
  await bot.receive(voice(IDS.allowed));
  assert.ok(footerOf(bot).includes('🔥 1 кун'));
  assert.ok(footerOf(bot).includes(texts.event({ type: 'streak_lost', was: 6 })));
});

test('«не английский» — практика (серия идёт), тишина и неразборчивое — нет', async () => {
  const notEnglish = normalizeAnalysis({
    status: 'not_english',
    transcript: 'Men pitstsa yaxshi koraman',
    bridge_en: 'I like pizza.',
    vocab: [{ word: 'to be fond of', uz: 'яхши кўрмоқ', example: 'I am fond of pizza.' }],
    reply_en: 'Try in English!',
    reply_uz: 'Инглизчада айтиб кўр!',
  });
  const a = boot({}, { analyze: async () => ok(notEnglish) });
  await a.bot.receive(voice(IDS.allowed));
  assert.equal(a.store.calls.practice.length, 1);
  assert.ok(footerOf(a.bot).includes('🔥 1 кун'));

  for (const status of ['no_speech', 'unclear']) {
    const analysis = normalizeAnalysis({ status, transcript: status === 'unclear' ? '[unclear]' : '' });
    const b = boot({}, { analyze: async () => ok(analysis) });
    await b.bot.receive(voice(IDS.allowed));
    assert.equal(b.store.calls.practice.length, 0, `${status}: серия не засчитывается`);
    assert.ok(!sentTexts(b.bot).join('').includes('🔥'));
  }
});

test('сбой хранилища серии не мешает разбору: ответ без строки серии', async () => {
  const store = fakeStore({ recordPractice: async () => { throw new Error('mongo down'); } });
  const { bot } = boot({}, { store });
  await bot.receive(voice(IDS.allowed));
  assert.equal(bot.sent.length, 2);
  assert.ok(!footerOf(bot).includes('🔥'));
});
