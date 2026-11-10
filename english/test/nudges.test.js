// english/test/nudges.test.js — когда и о чём напоминать (чистые функции, время задаётся вручную).
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers'); // глушит логи

const {
  SLOTS,
  ALL_SLOTS,
  QUIET,
  CATCH_UP_MIN,
  planNudge,
  pickType,
  planWeekly,
  pickTemplate,
  buildNudge,
  nextNudgeState,
} = require('../nudges');
const texts = require('../texts');
const prompts = require('../content/prompts');

const TZ = 'Asia/Dushanbe'; // UTC+5
const TODAY = '2026-10-28'; // среда
const SUNDAY = '2026-10-25';

// Местное время (Душанбе) → Date
const at = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00Z`) - 5 * 3600 * 1000);
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

const user = (over = {}) => ({
  tgId: '111',
  createdAt: new Date('2026-10-01T00:00:00Z'),
  stats: { streak: 3, lastPracticeDate: shift(TODAY, -1) },
  ...over,
});
const plan = (u, date, hhmm) => planNudge({ user: u, now: at(date, hhmm), tz: TZ });

// ── расписание ──────────────────────────────────────────────────────────

test('слоты: все в пределах дня без тихих часов, даже с опозданием; не больше трёх в день', () => {
  for (const [perDay, slots] of Object.entries(SLOTS)) {
    assert.ok(slots.length <= 3 && slots.length === Number(perDay));
    for (const slot of slots) {
      assert.ok(toMin(slot) >= QUIET.from, `${slot} раньше начала дня`);
      assert.ok(toMin(slot) + CATCH_UP_MIN <= QUIET.to, `${slot} с опозданием уходит в тихие часы`);
    }
  }
  assert.deepEqual([...ALL_SLOTS].sort(), ['11:00', '15:30', '19:00', '19:30', '20:00']);
});

test('выключенные напоминания и пауза: ничего не планируется', () => {
  assert.equal(plan(user({ settings: { nudges: false } }), TODAY, '11:00'), null);
  assert.equal(plan(user({ settings: { mutedUntil: at(TODAY, '23:00') } }), TODAY, '11:00'), null);
  const expired = plan(user({ settings: { mutedUntil: at(TODAY, '10:00') } }), TODAY, '11:00');
  assert.equal(expired.slot, '11:00', 'пауза закончилась');
});

test('слот наступает вовремя и держится 90 минут (на случай перезапуска), потом пропадает', () => {
  const u = user();
  assert.equal(plan(u, TODAY, '10:59'), null);
  assert.deepEqual(plan(u, TODAY, '11:00'), { date: TODAY, slot: '11:00', silence: 1, isLastSlot: false });
  assert.equal(plan(u, TODAY, '12:29').slot, '11:00');
  assert.equal(plan(u, TODAY, '12:30'), null);
  assert.equal(plan(u, TODAY, '19:29'), null);
  assert.deepEqual(plan(u, TODAY, '19:30'), { date: TODAY, slot: '19:30', silence: 1, isLastSlot: true });
  assert.equal(plan(u, TODAY, '20:59').slot, '19:30');
  assert.equal(plan(u, TODAY, '21:00'), null);
});

test('тихие часы: ночью и рано утром ничего, даже если слот «просрочен»', () => {
  const u = user({ nudge: { date: TODAY, sentSlots: [] } });
  for (const t of ['00:00', '03:00', '08:59', '22:00', '23:59']) assert.equal(plan(u, TODAY, t), null, t);
});

test('отправленный слот не повторяется, слоты другой даты не мешают', () => {
  const sentMorning = user({ nudge: { date: TODAY, sentSlots: ['11:00'] } });
  assert.equal(plan(sentMorning, TODAY, '11:30'), null);
  assert.equal(plan(sentMorning, TODAY, '19:30').slot, '19:30');

  const yesterdayLog = user({ nudge: { date: shift(TODAY, -1), sentSlots: ['11:00', '19:30'] } });
  assert.equal(plan(yesterdayLog, TODAY, '11:30').slot, '11:00');
});

test('сегодня уже занималась — не мешаем', () => {
  assert.equal(plan(user({ stats: { streak: 5, lastPracticeDate: TODAY } }), TODAY, '11:00'), null);
  assert.equal(plan(user({ stats: { streak: 5, lastPracticeDate: TODAY } }), TODAY, '19:30'), null);
});

test('в день знакомства не пишем, со следующего дня пишем', () => {
  const fresh = user({ stats: {}, createdAt: at(TODAY, '10:00') });
  assert.equal(plan(fresh, TODAY, '11:00'), null);
  assert.equal(plan(fresh, TODAY, '19:30'), null);
  const next = plan(fresh, shift(TODAY, 1), '11:00');
  assert.equal(next.slot, '11:00');
  assert.equal(next.silence, 1);
});

test('сколько напоминаний в день: 1, 2 или 3; странное значение — 2', () => {
  assert.deepEqual(plan(user({ settings: { perDay: 1 } }), TODAY, '19:00'), { date: TODAY, slot: '19:00', silence: 1, isLastSlot: true });
  assert.equal(plan(user({ settings: { perDay: 1 } }), TODAY, '11:00'), null);

  const three = user({ settings: { perDay: 3 } });
  assert.equal(plan(three, TODAY, '15:30').slot, '15:30');
  assert.equal(plan(three, TODAY, '15:30').isLastSlot, false);
  assert.equal(plan(three, TODAY, '20:00').isLastSlot, true);

  assert.equal(plan(user({ settings: { perDay: 7 } }), TODAY, '19:30').slot, '19:30');
});

test('чем дольше молчит, тем реже: после 3 дней раз в день, после недели раз в ~3 дня, после двух — раз в неделю', () => {
  const silent = (days, extra = {}) => user({ stats: { streak: 0, lastPracticeDate: shift(TODAY, -days) }, ...extra });

  // 2 дня: обычный режим, оба слота
  assert.equal(plan(silent(2), TODAY, '11:00').slot, '11:00');
  assert.equal(plan(silent(2), TODAY, '19:30').slot, '19:30');

  // 3–6 дней: только первый слот дня
  for (const days of [3, 6]) {
    assert.equal(plan(silent(days), TODAY, '11:00').slot, '11:00', `${days} дн.: утро`);
    assert.equal(plan(silent(days), TODAY, '19:30'), null, `${days} дн.: вечером уже нет`);
  }

  // 7–13 дней: раз в ~3 дня
  const lastAt = (daysAgo) => ({ nudge: { date: shift(TODAY, -daysAgo), sentSlots: ['11:00'], lastAt: at(shift(TODAY, -daysAgo), '11:00') } });
  assert.equal(plan(silent(9, lastAt(1)), TODAY, '11:00'), null);
  assert.equal(plan(silent(9, lastAt(2)), TODAY, '11:00'), null);
  assert.equal(plan(silent(9, lastAt(3)), TODAY, '11:00').slot, '11:00');

  // 14+ дней: раз в неделю
  assert.equal(plan(silent(20, lastAt(4)), TODAY, '11:00'), null);
  assert.equal(plan(silent(20, lastAt(6)), TODAY, '11:00'), null);
  assert.equal(plan(silent(20, lastAt(7)), TODAY, '11:00').slot, '11:00');
});

test('если практики не было вообще, молчание считается от знакомства', () => {
  const p = plan(user({ stats: {}, createdAt: at(shift(TODAY, -5), '10:00') }), TODAY, '11:00');
  assert.equal(p.silence, 5);
});

// ── тип напоминания ─────────────────────────────────────────────────────

test('тип: после паузы «скучаю», вечером при живой серии — спасти серию, иначе слово или вопрос', () => {
  const first = { silence: 1, isLastSlot: false };
  const last = { silence: 1, isLastSlot: true };

  assert.equal(pickType({ silence: 3, isLastSlot: false }, { dueCount: 9, streak: 5 }), 'comeback');
  assert.equal(pickType({ silence: 3, isLastSlot: true }, { dueCount: 0, streak: 5 }), 'comeback');
  assert.equal(pickType(last, { dueCount: 4, streak: 2 }), 'streak', 'вечером серия важнее слов');
  assert.equal(pickType(last, { dueCount: 4, streak: 1 }), 'review');
  assert.equal(pickType(last, { dueCount: 0, streak: 0 }), 'talk');
  assert.equal(pickType(first, { dueCount: 4, streak: 9 }), 'review', 'утром серию не пугаем');
  assert.equal(pickType(first, { dueCount: 0, streak: 9 }), 'talk');
  assert.equal(pickType(first), 'talk');
});

// ── недельный отчёт ─────────────────────────────────────────────────────

test('недельный отчёт: воскресенье 18:00–19:29, один раз, только если за неделю была практика', () => {
  const u = user({ stats: { streak: 2, lastPracticeDate: shift(SUNDAY, -1) } });
  const weekly = (usr, date, hhmm) => planWeekly({ user: usr, now: at(date, hhmm), tz: TZ });

  assert.equal(weekly(u, SUNDAY, '17:59'), null);
  assert.deepEqual(weekly(u, SUNDAY, '18:00'), { date: SUNDAY });
  assert.deepEqual(weekly(u, SUNDAY, '19:29'), { date: SUNDAY });
  assert.equal(weekly(u, SUNDAY, '19:30'), null);
  assert.equal(weekly(u, shift(SUNDAY, 1), '18:00'), null, 'понедельник');
  assert.equal(weekly(u, shift(SUNDAY, 3), '18:00'), null, 'среда');

  assert.equal(weekly({ ...u, weekly: { lastDate: SUNDAY } }, SUNDAY, '18:30'), null, 'уже отправлен');
  assert.deepEqual(weekly({ ...u, weekly: { lastDate: shift(SUNDAY, -7) } }, SUNDAY, '18:30'), { date: SUNDAY });

  // 6 дней назад — ещё «за неделю», 7 — уже нет; без практики вообще — молчим
  assert.ok(weekly(user({ stats: { lastPracticeDate: shift(SUNDAY, -6) } }), SUNDAY, '18:00'));
  assert.equal(weekly(user({ stats: { lastPracticeDate: shift(SUNDAY, -7) } }), SUNDAY, '18:00'), null);
  assert.equal(weekly(user({ stats: {} }), SUNDAY, '18:00'), null);

  assert.equal(weekly({ ...u, settings: { nudges: false } }, SUNDAY, '18:00'), null);
  assert.equal(weekly({ ...u, settings: { mutedUntil: at(SUNDAY, '23:00') } }, SUNDAY, '18:00'), null);
});

// ── тексты ──────────────────────────────────────────────────────────────

test('вариант текста: не равен предыдущему того же типа, перебирает все', () => {
  assert.equal(pickTemplate('review', 'review:0', () => 0), 'review:1');
  assert.equal(pickTemplate('review', 'review:1', () => 0), 'review:0');
  assert.equal(pickTemplate('review', 'talk:0', () => 0), 'review:0', 'ключ другого типа не мешает');
  assert.equal(pickTemplate('review', undefined, () => 0.99), 'review:2');

  for (const type of Object.keys(texts.nudge)) {
    const seen = new Set();
    let last;
    for (let i = 0; i < 60; i++) {
      const key = pickTemplate(type, last, Math.random);
      assert.notEqual(key, last, 'два одинаковых текста подряд');
      seen.add(key);
      last = key;
    }
    assert.equal(seen.size, texts.nudge[type].length, `${type}: не все варианты используются`);
  }
});

const datas = (markup) => markup.inline_keyboard.flat().map((b) => b.callback_data);

test('напоминание «слово»: вопрос с подсказкой и кнопки «показать» и «бугун бас»', () => {
  const card = { id: 'b'.repeat(24), word: 'topping', uz: 'устига қўшимча' };
  const { text, markup } = buildNudge({ type: 'review', key: 'review:1', card });
  assert.ok(text.startsWith(texts.nudge.review[1]()));
  assert.ok(text.includes('«устига қўшимча»') && text.includes('t······') && text.includes('(1/5)'));
  assert.ok(!text.includes('topping'), 'ответ не показываем');
  assert.deepEqual(datas(markup), [`rv:sh:${'b'.repeat(24)}:0`, 'nd:snooze']);
});

test('напоминание «вопрос»: вопрос с фразами и кнопка «бугун бас»', () => {
  const { text, markup } = buildNudge({ type: 'talk', key: 'talk:0', prompt: prompts[0] });
  assert.ok(text.startsWith(texts.nudge.talk[0]()));
  assert.ok(text.includes(prompts[0].q));
  assert.deepEqual(datas(markup), ['nd:snooze']);
});

test('напоминание «серия»: число дней и кнопки «савол бер», «бугун бас»', () => {
  const { text, markup } = buildNudge({ type: 'streak', key: 'streak:0', streak: 5 });
  assert.ok(text.includes('🔥 5 кун'));
  assert.deepEqual(datas(markup), ['nd:talk', 'nd:snooze']);
});

test('напоминание «скучаю»: без упрёков, с кнопкой паузы', () => {
  for (let i = 0; i < texts.nudge.comeback.length; i++) {
    const { text, markup } = buildNudge({ type: 'comeback', key: `comeback:${i}` });
    assert.equal(text, texts.nudge.comeback[i]());
    assert.deepEqual(datas(markup), ['nd:talk', 'nd:mute3']);
  }
});

test('кнопки напоминаний укладываются в лимит callback_data', () => {
  const card = { id: 'b'.repeat(24), word: 'w', uz: 'u' };
  for (const type of Object.keys(texts.nudge)) {
    const { markup } = buildNudge({ type, key: `${type}:0`, streak: 3, card, prompt: prompts[0] });
    for (const data of datas(markup)) assert.ok(Buffer.byteLength(data) <= 64, data);
  }
});

test('состояние после отправки: слоты накапливаются в течение дня и сбрасываются на следующий', () => {
  const now = at(TODAY, '11:00');
  const first = nextNudgeState(user(), { date: TODAY, slot: '11:00' }, 'talk', 'talk:1', now);
  assert.deepEqual(first, { date: TODAY, sentSlots: ['11:00'], lastAt: now, lastType: 'talk', lastTemplate: 'talk:1' });

  const second = nextNudgeState(user({ nudge: first }), { date: TODAY, slot: '19:30' }, 'streak', 'streak:0', at(TODAY, '19:30'));
  assert.deepEqual(second.sentSlots, ['11:00', '19:30']);

  const nextDay = nextNudgeState(user({ nudge: second }), { date: shift(TODAY, 1), slot: '11:00' }, 'review', 'review:2', now);
  assert.deepEqual(nextDay.sentSlots, ['11:00']);
  assert.equal(nextDay.date, shift(TODAY, 1));
});

// ── «как прошло?» ───────────────────────────────────────────────────────

test('тип: «как прошло?» после слов и вопросов, но не вместо «скучаю» и не вместо горящей серии вечером', () => {
  const followUp = { id: 'f1', text: 'Has an English exam on Friday' };
  const first = { silence: 1, isLastSlot: false };
  const last = { silence: 1, isLastSlot: true };

  assert.equal(pickType(first, { dueCount: 5, streak: 3, followUp }), 'followup', 'утром личное важнее слов');
  assert.equal(pickType(last, { dueCount: 0, streak: 0, followUp }), 'followup');
  assert.equal(pickType(last, { dueCount: 5, streak: 3, followUp }), 'streak', 'серия горит сегодня, вопрос подождёт до завтра');
  assert.equal(pickType({ silence: 4, isLastSlot: false }, { followUp }), 'comeback');
  assert.equal(pickType(first, { dueCount: 5 }), 'review');
});

test('напоминание «как прошло?»: факт в кавычках и экранирован, кнопка «бугун бас»', () => {
  for (let i = 0; i < texts.nudge.followup.length; i++) {
    const { text, markup } = buildNudge({ type: 'followup', key: `followup:${i}`, fact: 'Has an <b>exam</b> & a test' });
    assert.equal(text, texts.nudge.followup[i]({ fact: 'Has an <b>exam</b> & a test' }));
    assert.ok(text.includes('«Has an &lt;b&gt;exam&lt;/b&gt; &amp; a test»'));
    assert.deepEqual(markup.inline_keyboard.flat().map((b) => b.callback_data), ['nd:snooze']);
  }
});
