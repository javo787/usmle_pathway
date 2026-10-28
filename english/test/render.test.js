// english/test/render.test.js — карточки: экранирование, секции, лимиты длины, кнопки.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sampleAnalysis } = require('./helpers');

const { renderCard, renderReply, replyKeyboard, progressFooter, buildMessages } = require('../render');
const { normalizeAnalysis, LIMITS } = require('../ai/analyze');
const { stripTags } = require('../send');
const texts = require('../texts');

const ENTRY_ID = 'a'.repeat(24);

// длина текста так, как её считает Telegram: после разбора разметки
const parsedLength = (html) => Array.from(stripTags(html)).length;

test('карточка: все секции на месте и в правильном порядке', () => {
  const html = renderCard(sampleAnalysis());
  const c = texts.card;
  const at = (s) => html.indexOf(s);

  for (const heading of [c.heard, c.praise, c.fix, c.full, c.upgrades, c.vocab]) {
    assert.ok(at(heading) >= 0, `нет секции: ${heading}`);
  }
  assert.ok(at(c.heard) < at(c.praise));
  assert.ok(at(c.praise) < at(c.fix));
  assert.ok(at(c.fix) < at(c.full));
  assert.ok(at(c.full) < at(c.upgrades));
  assert.ok(at(c.upgrades) < at(c.vocab));
  assert.equal(at(c.pronunciation), -1, 'пустое произношение не показываем');

  assert.match(html, /1\. ❌ <s>I very like<\/s> → ✅ <b>I really like<\/b>/);
  assert.match(html, /2\. ❌ <s>I go to cinema<\/s> → ✅ <b>I went to the cinema<\/b>/);
  assert.match(html, /<b>topping<\/b> — устига/);
  assert.match(html, /<i>My favorite topping is mushrooms\.<\/i>/);
});

test('карточка: речь ученицы и ответы модели экранируются', () => {
  const html = renderCard(
    sampleAnalysis({
      transcript: '<script>alert(1)</script> & <b>bold</b>',
      mistakes: [{ wrong: 'a < b', right: 'a > b', category: 'other', why: '&amp; <i>x</i>' }],
    })
  );
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &lt;b&gt;bold&lt;\/b&gt;/);
  assert.match(html, /<s>a &lt; b<\/s> → ✅ <b>a &gt; b<\/b>/);
  assert.match(html, /&amp;amp; &lt;i&gt;x&lt;\/i&gt;/);
});

test('карточка: речь без ошибок — похвала вместо списка, полного варианта нет', () => {
  const html = renderCard(sampleAnalysis({ mistakes: [], upgrades: [], corrected: 'I really like pizza' }));
  assert.ok(html.includes(texts.card.noMistakes));
  assert.ok(!html.includes(texts.card.fix));
  assert.ok(!html.includes(texts.card.full));
});

test('карточка: «полный вариант» не показываем, если он совпадает с сказанным', () => {
  const same = sampleAnalysis({ corrected: 'I very like pizza and yesterday I go to cinema!' });
  assert.ok(!renderCard(same).includes(texts.card.full));
});

test('карточка: произношение показывается с подсказкой', () => {
  const html = renderCard(
    sampleAnalysis({ pronunciation: [{ word: 'sheep', heard: 'ship', target: 'shiip', tip: 'Чўзиқ «и»' }] })
  );
  assert.ok(html.includes(texts.card.pronunciation));
  assert.match(html, /<b>sheep<\/b>: «ship» → «shiip»\n   Чўзиқ «и»/);
});

test('карточка not_english: английский вариант и слова, без «Сен айтдинг»', () => {
  const a = normalizeAnalysis({
    status: 'not_english',
    transcript: 'Men pitstsa yaxshi koraman',
    bridge_en: 'I like pizza.',
    vocab: [{ word: 'to be fond of', uz: 'яхши кўрмоқ', example: 'I am fond of pizza.' }],
    reply_en: 'Nice!',
    reply_uz: 'Яхши!',
  });
  const html = renderCard(a);
  assert.ok(html.includes(texts.card.bridge));
  assert.ok(html.includes('<b>I like pizza.</b>'));
  assert.ok(html.includes('to be fond of'));
  assert.ok(!html.includes(texts.card.heard));
  assert.ok(!html.includes(texts.card.fix));
});

test('карточка: теги сбалансированы', () => {
  const html = renderCard(
    sampleAnalysis({ pronunciation: [{ word: 'w', heard: 'a', target: 'b', tip: 't' }] })
  );
  for (const tag of ['b', 'i', 's']) {
    const open = (html.match(new RegExp(`<${tag}>`, 'g')) || []).length;
    const close = (html.match(new RegExp(`</${tag}>`, 'g')) || []).length;
    assert.equal(open, close, `тег <${tag}>`);
  }
});

function maxedAnalysis(filler) {
  const long = (n) => filler.repeat(n);
  // Отличия (W0/R0…) стоят в начале: лимит длины режет хвост и не должен сделать «ошибку» пустой
  return normalizeAnalysis(
    {
      status: 'ok',
      transcript: long(900),
      corrected: long(600),
      praise_uz: long(300),
      mistakes: Array.from({ length: 3 }, (_, i) => ({
        wrong: `W${i} ` + long(150), right: `R${i} ` + long(150), category: 'tense', why_uz: long(300),
      })),
      upgrades: Array.from({ length: 2 }, (_, i) => ({ instead: `I${i} ` + long(150), say: `S${i} ` + long(150), why_uz: long(250) })),
      pronunciation: Array.from({ length: 2 }, (_, i) => ({ word: `P${i} ` + long(50), heard: `H${i} ` + long(70), target: `T${i} ` + long(70), tip_uz: long(250) })),
      vocab: Array.from({ length: 6 }, (_, i) => ({ word: `V${i} ` + long(80), uz: long(100), example: long(200) })),
      reply_en: long(500),
      reply_uz: long(600),
      level: 'B1',
    },
    { kind: 'voice' }
  );
}

test('карточка: при максимальных размерах всё равно укладывается в лимит Telegram', () => {
  for (const filler of ['слово ', 'word ', '& ', '<> ']) {
    const a = maxedAnalysis(filler);
    // тест осмысленный, только если после нормализации данных действительно максимум
    assert.deepEqual(
      [a.mistakes.length, a.upgrades.length, a.pronunciation.length, a.vocab.length],
      [3, 2, 2, 6],
      `нормализация съела данные для «${filler}»`
    );
    const html = renderCard(a);
    assert.ok(parsedLength(html) <= 4096, `длина ${parsedLength(html)} для «${filler}»`);
    assert.ok(html.includes(texts.card.heard) && html.includes(texts.card.fix), 'главное не потеряно');
  }
  // обычный максимум без раздувания от экранирования укладывается и по «сырой» длине
  assert.ok(renderCard(maxedAnalysis('слово ')).length <= 3800);
});

test('ответ собеседника: экранирован и с эмодзи', () => {
  assert.equal(renderReply({ reply: 'Hi <you> & me' }), '💬 Hi &lt;you&gt; &amp; me');
});

test('кнопки: перевод есть, если есть перевод; «Қайта айт» — только если были ошибки', () => {
  const both = replyKeyboard(ENTRY_ID, sampleAnalysis());
  assert.deepEqual(
    both.inline_keyboard[0].map((b) => b.callback_data),
    [`tr:${ENTRY_ID}`, `rt:${ENTRY_ID}`]
  );
  assert.deepEqual(both.inline_keyboard[0].map((b) => b.text), [texts.buttons.translate, texts.buttons.retry]);
  assert.ok(Buffer.byteLength(`tr:${ENTRY_ID}`) <= 64, 'лимит callback_data Telegram');

  const noMistakes = replyKeyboard(ENTRY_ID, sampleAnalysis({ mistakes: [] }));
  assert.deepEqual(noMistakes.inline_keyboard[0].map((b) => b.callback_data), [`tr:${ENTRY_ID}`]);

  assert.equal(replyKeyboard(ENTRY_ID, sampleAnalysis({ mistakes: [], replyUz: '' })), undefined);
});

test('buildMessages: карточка, затем ответ с кнопками', () => {
  const [card, reply, ...rest] = buildMessages(sampleAnalysis(), ENTRY_ID);
  assert.equal(rest.length, 0);
  assert.equal(card.html, true);
  assert.equal(card.markup, undefined);
  assert.equal(reply.html, true);
  assert.equal(reply.markup.inline_keyboard[0].length, 2);
  assert.match(reply.text, /^💬 Pizza is the best!/);
});

test('buildMessages: без id записи кнопок нет, без ответа остаётся одна карточка', () => {
  const noId = buildMessages(sampleAnalysis(), null);
  assert.equal(noId[1].markup, undefined);
  assert.equal(buildMessages(sampleAnalysis({ reply: '' }), ENTRY_ID).length, 1);
});

test('buildMessages: тишина и неразборчивое — одно простое сообщение без разметки', () => {
  const quiet = buildMessages(normalizeAnalysis({ status: 'no_speech', transcript: '' }), ENTRY_ID);
  assert.deepEqual(quiet, [{ text: texts.noSpeech }]);
  const unclear = buildMessages(normalizeAnalysis({ status: 'unclear', transcript: '[unclear]' }), ENTRY_ID);
  assert.deepEqual(unclear, [{ text: texts.unclear }]);
});

test('buildMessages: not_english без моста и слов превращается в «неразборчиво»', () => {
  const a = normalizeAnalysis({ status: 'not_english', transcript: 'Men', bridge_en: '', vocab: [] });
  assert.deepEqual(buildMessages(a, ENTRY_ID), [{ text: texts.unclear }]);
});

test('лимиты из ai/analyze согласованы с рендером (на случай будущих правок)', () => {
  assert.ok(LIMITS.mistakes <= 3 && LIMITS.vocab <= 6 && LIMITS.upgrades <= 2 && LIMITS.pronunciation <= 2);
});

// ── серия и XP под ответом ──────────────────────────────────────────────

const PROGRESS = {
  stats: { streak: 7, xp: 120, freezes: 1 },
  events: [{ type: 'milestone', days: 7 }, { type: 'freeze_earned' }],
  gainedXp: 10,
};

test('progressFooter: пусто без данных, иначе курсив с серией, XP и праздничными строками', () => {
  assert.equal(progressFooter(null), '');
  assert.equal(progressFooter({}), '');
  assert.equal(
    progressFooter(PROGRESS),
    '\n\n<i>🔥 7 кун · ⭐ 120 (+10) · ❄️ 1\n🎉 7 кун кетма-кет — зўр!\n❄️ +1 заморозка: бир кун қолдирсанг ҳам серия ўчмайди.</i>'
  );
});

test('buildMessages: серия дописывается только к последнему сообщению', () => {
  const [card, reply] = buildMessages(sampleAnalysis(), ENTRY_ID, PROGRESS);
  assert.ok(!card.text.includes('🔥'));
  assert.ok(reply.text.endsWith(progressFooter(PROGRESS)));
  assert.ok(reply.text.startsWith('💬 Pizza is the best!'));
  assert.equal(reply.markup.inline_keyboard[0].length, 2, 'кнопки на месте');
});

test('buildMessages: без ответа собеседника серия уходит под карточку', () => {
  const [card, ...rest] = buildMessages(sampleAnalysis({ reply: '' }), ENTRY_ID, PROGRESS);
  assert.equal(rest.length, 0);
  assert.ok(card.text.endsWith(progressFooter(PROGRESS)));
});

test('buildMessages: у тишины и неразборчивого серии нет, даже если её передали', () => {
  const quiet = buildMessages(normalizeAnalysis({ status: 'no_speech', transcript: '' }), ENTRY_ID, PROGRESS);
  assert.deepEqual(quiet, [{ text: texts.noSpeech }]);
});

test('последнее сообщение с максимальной карточкой и длинной серией остаётся в лимите Telegram', () => {
  const events = [{ type: 'milestone', days: 7 }, { type: 'freeze_earned' }, { type: 'freeze_used' }, { type: 'streak_lost', was: 12 }];
  const messages = buildMessages(maxedAnalysis('слово '), ENTRY_ID, { ...PROGRESS, events });
  for (const m of messages) assert.ok(parsedLength(m.text) <= 4096, `длина ${parsedLength(m.text)}`);
});
