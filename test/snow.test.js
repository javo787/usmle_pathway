// node --test: первый снег. Погода и юзербот подставные, база в памяти.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.TELEGRAM_USER_ID = '111';
process.env.TELEGRAM_BOT_TOKEN = 't';
console.log = console.warn = console.error = () => {};

const mongoose = require('mongoose');
const snow = require('../lib/snow');
const alert = require('../cron/snowAlert');
const handler = require('../handlers/commands/snow');

const TZ = 'Asia/Tashkent'; // UTC+5, как в Душанбе и Хўжанде
const at = (iso) => new Date(iso); // 12:00 по Душанбе = 07:00Z

test('зима: октябрь–апрель, летом выключено; год — год начала зимы', () => {
  assert.equal(snow.seasonKey(at('2026-12-15T07:00:00Z'), TZ), '2026');
  assert.equal(snow.seasonKey(at('2027-02-10T07:00:00Z'), TZ), '2026');
  assert.equal(snow.seasonKey(at('2026-10-01T00:00:00Z'), TZ), '2026');
  assert.equal(snow.seasonKey(at('2027-07-01T07:00:00Z'), TZ), null);
  // 31 декабря 20:00Z уже 1 января по местному времени — зима та же
  assert.equal(snow.seasonKey(at('2026-12-31T20:00:00Z'), TZ), '2026');
});

test('день: пишем с 5:00 до 23:00 по местному времени', () => {
  assert.equal(snow.isDaytime(at('2026-12-14T22:00:00Z'), TZ), false); // 03:00
  assert.equal(snow.isDaytime(at('2026-12-14T23:59:00Z'), TZ), false); // 04:59
  assert.equal(snow.isDaytime(at('2026-12-15T00:00:00Z'), TZ), true); // 05:00
  assert.equal(snow.isDaytime(at('2026-12-15T17:59:00Z'), TZ), true); // 22:59
  assert.equal(snow.isDaytime(at('2026-12-15T18:00:00Z'), TZ), false); // 23:00
});

test('погода: коды снега и выпавший снег, порядок городов сохраняется', () => {
  const json = [
    { current: { weather_code: 73, temperature_2m: -1.4, snowfall: 0.2 } },
    { current: { weather_code: 3, temperature_2m: 2, snowfall: 0 } },
  ];
  const [dushanbe, khujand] = snow.parseWeather(json);
  assert.deepEqual([dushanbe.city, dushanbe.snowing, khujand.city, khujand.snowing], ['Душанбе', true, 'Хўжанд', false]);
  assert.equal(snow.parseWeather([{ current: { weather_code: 61, snowfall: 0.3 } }, {}])[0].snowing, true);
  assert.equal(snow.parseWeather([{ current: { weather_code: 61, snowfall: 0.05 } }, {}])[0].snowing, false, 'следы снега не считаем');
  assert.equal(snow.parseWeather([{ current: { weather_code: 61, snowfall: 0 } }, {}])[0].snowing, false, 'дождь — не снег');
  assert.equal(snow.parseWeather([{}, {}])[1].snowing, false);
  assert.equal(snow.describe({ city: 'Душанбе', temp: -1.4 }), 'Душанбе (-1°C)');
});

test('запрос погоды: обе точки в одном обращении, ошибка сервера выбрасывается', async () => {
  let url;
  const ok = await snow.fetchWeather({ fetchImpl: async (u) => ((url = u), { ok: true, json: async () => [{ current: {} }, { current: {} }] }) });
  assert.match(url, /latitude=38\.5598,40\.2826&longitude=68\.787,69\.6222/);
  assert.equal(ok.length, 2);
  await assert.rejects(snow.fetchWeather({ fetchImpl: async () => ({ ok: false, status: 429 }) }), /429/);
});

// ── база в памяти ──
function fakeCollection() {
  const docs = new Map();
  const matches = (doc, filter) =>
    Object.entries(filter).every(([k, c]) => k === '_id' || (c && c.$ne !== undefined ? doc[k] !== c.$ne : doc[k] === c));
  return {
    docs,
    findOne: async ({ _id }) => (docs.has(_id) ? { ...docs.get(_id) } : null),
    deleteOne: async ({ _id }) => docs.delete(_id),
    updateOne: async (filter, update, options = {}) => {
      const doc = docs.get(filter._id);
      if (doc && matches(doc, filter)) return Object.assign(doc, update.$set), { modifiedCount: 1, upsertedCount: 0 };
      if (!doc && options.upsert) return docs.set(filter._id, { _id: filter._id, ...update.$set }), { modifiedCount: 0, upsertedCount: 1 };
      if (doc && options.upsert) throw Object.assign(new Error('duplicate key'), { code: 11000 });
      return { modifiedCount: 0, upsertedCount: 0 };
    },
  };
}

const store = fakeCollection();
Object.defineProperty(mongoose.connection, 'db', { value: { collection: () => store } });

function setup({ weather = [{ city: 'Душанбе', temp: -1, snowing: true }, { city: 'Хўжанд', snowing: false }], fail = false } = {}) {
  const sent = []; // что юзербот отправил
  const inbox = []; // что реально оказалось в чате (его можно «потерять»: state.lose)
  const told = [];
  const state = { weather, fail, lose: false, readFails: false, clock: 0 };
  const seen = { at: null };
  const userbot = {
    sendMessage: async (contact, { message }) => {
      if (state.fail) throw new Error('PEER_ID_INVALID');
      sent.push([contact, message]);
      if (!state.lose) inbox.push({ out: true, message, date: Math.floor(state.clock / 1000) });
    },
    getMessages: async () => {
      if (state.readFails) throw new Error('FLOOD_WAIT_30');
      return [...inbox].reverse();
    },
  };
  return {
    sent,
    inbox,
    told,
    state,
    run: (iso) => {
      state.clock = at(iso).getTime();
      return alert.tick({
        userbot,
        contacts: ['@friend'],
        now: at(iso),
        timeZone: TZ,
        seen,
        getWeather: async () => { if (state.weather instanceof Error) throw state.weather; return state.weather; },
        notify: async (text) => told.push(text),
      });
    },
  };
}

test('снег днём: сообщение уходит один раз за зиму, вы получаете отчёт', async () => {
  store.docs.clear();
  const t = setup();
  assert.equal(await t.run('2026-12-15T07:00:00Z'), 'confirming');
  assert.equal(t.sent.length, 0, 'с первого прохода не пишем');
  assert.equal(await t.run('2026-12-15T07:02:00Z'), 'sent');
  assert.deepEqual(t.sent, [['@friend', snow.DEFAULT_TEXT]]);
  assert.match(t.told[0], /Душанбе \(-1°C\)/);
  assert.match(t.told[0], /@friend/);
  assert.equal(await t.run('2026-12-15T07:04:00Z'), 'already');
  assert.equal(await t.run('2026-12-20T07:00:00Z'), 'already');
  assert.equal(t.sent.length, 1);
  // следующая зима — снова
  assert.equal(await t.run('2027-11-20T07:00:00Z'), 'confirming');
  assert.equal(await t.run('2027-11-20T07:02:00Z'), 'sent');
  assert.equal(t.sent.length, 2);
});

test('ночью, летом, без снега и без погоды не пишет и ничего не расходует', async () => {
  store.docs.clear();
  const t = setup();
  assert.equal(await t.run('2026-12-14T22:00:00Z'), 'quiet');
  assert.equal(await t.run('2027-07-10T07:00:00Z'), 'off-season');
  t.state.weather = [{ city: 'Душанбе', snowing: false }];
  assert.equal(await t.run('2026-12-15T07:00:00Z'), 'no-snow');
  t.state.weather = new Error('timeout');
  assert.equal(await t.run('2026-12-15T07:00:00Z'), 'no-weather');
  assert.equal(t.sent.length, 0);
  t.state.weather = [{ city: 'Хўжанд', snowing: true }];
  assert.equal(await t.run('2026-12-15T07:02:00Z'), 'confirming');
  assert.equal(await t.run('2026-12-15T07:04:00Z'), 'sent', 'после ночи и сбоев снег всё ещё засчитывается');
});

test('один «снежный» проход не считается: вспышка модели не тратит зиму', async () => {
  store.docs.clear();
  const t = setup();
  const noSnow = [{ city: 'Душанбе', snowing: false }];
  const snowing = [{ city: 'Душанбе', snowing: true }];
  assert.equal(await t.run('2026-12-15T07:00:00Z'), 'confirming');
  t.state.weather = noSnow;
  assert.equal(await t.run('2026-12-15T07:02:00Z'), 'no-snow');
  t.state.weather = snowing;
  assert.equal(await t.run('2026-12-15T07:04:00Z'), 'confirming', 'после пропуска счёт начинается заново');
  // два «снежных» прохода, между которыми больше 10 минут, — тоже заново
  assert.equal(await t.run('2026-12-15T07:20:00Z'), 'confirming');
  assert.equal(t.sent.length, 0);
  assert.equal(await t.run('2026-12-15T07:22:00Z'), 'sent');
});

test('ваш текст из /snowtext заменяет стандартный; reset возвращает его', async () => {
  store.docs.clear();
  const bot = { handlers: [], sent: [], onText(re, fn) { this.handlers.push([re, fn]); }, sendMessage: async (id, text) => { bot.sent.push(text); } };
  handler(bot);
  const say = (text) => {
    const [re, fn] = bot.handlers.find(([r]) => r.test(text));
    return fn({ from: { id: 111 } }, text.match(re));
  };
  await say('/snowtext Ҳаво яхши!\nСандалиро гарм созед');
  assert.match(bot.sent.at(-1), /Сақланди/);
  const t = setup();
  await t.run('2026-12-15T07:00:00Z');
  await t.run('2026-12-15T07:02:00Z');
  assert.equal(t.sent[0][1], 'Ҳаво яхши!\nСандалиро гарм созед');

  await say('/snowtext reset');
  assert.equal(await alert.getMessageText(), snow.DEFAULT_TEXT);
  await say('/snowtext ' + 'x'.repeat(alert.MAX_TEXT + 1));
  assert.match(bot.sent.at(-1), /узун/);
  assert.equal(await alert.getMessageText(), snow.DEFAULT_TEXT);

  await say('/snowtext');
  assert.match(bot.sent.at(-1), /Жорий матн/);
  const before = bot.sent.length;
  const handlerFor = (text) => bot.handlers.find(([r]) => r.test(text))[1];
  await handlerFor('/snow')({ from: { id: 999 } }); // чужой аккаунт
  await handlerFor('/snowtest')({ from: { id: 999 } });
  await handlerFor('/snowtext x')({ from: { id: 999 } }, ['', 'hack']);
  assert.equal(bot.sent.length, before);
  assert.equal(await alert.getMessageText(), snow.DEFAULT_TEXT);
});

test('юзербот не смог отправить: повторяет, вам пишет один раз, потом доставляет', async () => {
  store.docs.clear();
  const t = setup({ fail: true });
  assert.equal(await t.run('2026-12-15T07:00:00Z'), 'confirming');
  assert.equal(await t.run('2026-12-15T07:02:00Z'), 'failed');
  assert.equal(await t.run('2026-12-15T07:04:00Z'), 'failed');
  assert.equal(t.told.length, 1, 'об ошибке сообщаем один раз');
  assert.match(t.told[0], /PEER_ID_INVALID/);
  t.state.fail = false;
  assert.equal(await t.run('2026-12-15T07:06:00Z'), 'sent');
  assert.equal(t.sent.length, 1);
  assert.equal(await t.run('2026-12-15T07:08:00Z'), 'already');
});

test('SNOW_CONTACTS: запятые и пробелы; пусто — никого', () => {
  assert.deepEqual(alert.parseContacts('@a, @b  @c,'), ['@a', '@b', '@c']);
  assert.deepEqual(alert.parseContacts(undefined), []);
});

test('/snowtest: юзербот пишет в «Избранное», получатели и зима не затрагиваются', async () => {
  store.docs.clear();
  const bot = { handlers: [], sent: [], onText(re, fn) { this.handlers.push([re, fn]); }, sendMessage: async (id, text) => { bot.sent.push(text); } };
  handler(bot);
  const run = () => bot.handlers.find(([r]) => r.test('/snowtest'))[1]({ from: { id: 111 } });

  alert(null, null);
  await run();
  assert.match(bot.sent.at(-1), /уланмаган/);

  const written = [];
  alert(null, { sendMessage: async (to, { message }) => written.push([to, message]) });
  await run();
  assert.equal(written.length, 1);
  assert.equal(written[0][0], 'me');
  assert.ok(written[0][1].includes(snow.DEFAULT_TEXT));
  assert.match(bot.sent.at(-1), /Олувчиларга ҳеч нарса кетмади/);
  assert.equal(await alert.getSeasonState(), null, 'тест не расходует зиму');

  alert(null, { sendMessage: async () => { throw new Error('AUTH_KEY_UNREGISTERED'); } });
  await run();
  assert.match(bot.sent.at(-1), /AUTH_KEY_UNREGISTERED/);
});

test('через 5 минут после отправки проверяет, что сообщение в чате, и сообщает один раз', async () => {
  store.docs.clear();
  const t = setup();
  await t.run('2026-12-15T07:00:00Z');
  assert.equal(await t.run('2026-12-15T07:02:00Z'), 'sent'); // проверка в 07:07
  assert.match(t.told[0], /5 дақиқадан кейин/);
  await t.run('2026-12-15T07:04:00Z');
  await t.run('2026-12-15T07:06:00Z');
  assert.equal(t.told.length, 1, 'раньше срока не проверяет');
  await t.run('2026-12-15T07:08:00Z');
  assert.equal(t.told.length, 2);
  assert.match(t.told[1], /✅.*текширилди.*@friend/);
  await t.run('2026-12-15T07:10:00Z');
  await t.run('2026-12-15T07:30:00Z');
  assert.equal(t.told.length, 2, 'проверка одноразовая');
  assert.equal(t.sent.length, 1);
});

test('сообщения нет в чате: отправляет ещё раз, один раз', async () => {
  store.docs.clear();
  const t = setup();
  t.state.lose = true; // sendMessage «успешен», но в чате ничего нет
  await t.run('2026-12-15T07:00:00Z');
  assert.equal(await t.run('2026-12-15T07:02:00Z'), 'sent');
  t.state.lose = false;
  await t.run('2026-12-15T07:08:00Z');
  assert.equal(t.sent.length, 2, 'повторная отправка');
  assert.match(t.told.at(-1), /қайта юбордим.*@friend/);
  await t.run('2026-12-15T07:20:00Z');
  await t.run('2026-12-15T07:40:00Z');
  assert.equal(t.sent.length, 2, 'дальше не повторяет');
});

test('не смогли прочитать чат: не дублирует, только сообщает', async () => {
  store.docs.clear();
  const t = setup();
  await t.run('2026-12-15T07:00:00Z');
  await t.run('2026-12-15T07:02:00Z');
  t.state.readFails = true;
  await t.run('2026-12-15T07:08:00Z');
  assert.equal(t.sent.length, 1);
  assert.match(t.told.at(-1), /Текшириб бўлмади.*FLOOD_WAIT_30/);
});

test('проверка срабатывает и ночью: отправили в 22:58, срок в 23:03', async () => {
  store.docs.clear();
  const t = setup();
  await t.run('2026-12-15T17:56:00Z'); // 22:56
  assert.equal(await t.run('2026-12-15T17:58:00Z'), 'sent'); // 22:58
  assert.equal(await t.run('2026-12-15T18:04:00Z'), 'quiet'); // 23:04
  assert.match(t.told.at(-1), /✅/);
});
