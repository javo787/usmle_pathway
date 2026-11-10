// english/test/analyze.test.js — разбор: нормализация, повторы, промпт, схема, обёртка Gemini.
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers'); // глушит логи

const {
  analyze,
  normalizeAnalysis,
  uzbekCyrillicOk,
  parseJson,
  classifyError,
  LIMITS,
} = require('../ai/analyze');
const { responseSchema, stripOrdering, describeSchema } = require('../ai/schema');
const { buildSystemPrompt, buildUserParts } = require('../ai/prompt');
const { FACT_KINDS } = require('../memory');
const { AnalyzeError } = require('../ai/errors');
const { createJsonGenerator, isSchemaRejection } = require('../ai/gemini');

const rawOk = (over = {}) => ({
  status: 'ok',
  transcript: 'I very like pizza and yesterday I go to cinema',
  corrected: 'I really like pizza, and yesterday I went to the cinema',
  praise_uz: 'Узун гап тузибсан — яхши!',
  mistakes: [
    { wrong: 'I very like', right: 'I really like', category: 'word_order', why_uz: 'Қоида: «really like» дейилади.' },
  ],
  upgrades: [],
  pronunciation: [],
  vocab: [
    { word: 'topping', uz: 'устига қўшимча', example: 'My favorite topping is mushrooms.' },
    { word: 'crispy crust', uz: 'қарсилдоқ хамир', example: 'I love a crispy crust.' },
    { word: 'to be into', uz: 'қизиқиш', example: "I'm into music." },
  ],
  bridge_en: '',
  reply_en: 'Pizza is great! What topping do you like?',
  reply_uz: 'Пицца зўр! Қайси қўшимчани яхши кўрасан?',
  level: 'A2',
  ...over,
});

// Фальшивый generateJson: отдаёт ответы по очереди и запоминает запросы.
function scripted(responses) {
  const calls = [];
  const queue = [...responses];
  const generateJson = async (request) => {
    calls.push(request);
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return typeof next === 'string' ? next : JSON.stringify(next);
  };
  return { generateJson, calls };
}

function sleepSpy() {
  const delays = [];
  return { sleep: async (ms) => delays.push(ms), delays };
}

const httpError = (status, message = 'http error') => Object.assign(new Error(message), { status });

const voiceInput = { kind: 'voice', audio: { base64: 'AAAA', mimeType: 'audio/ogg' }, history: [], level: 'A2-B1' };

// ── нормализация ────────────────────────────────────────────────────────

test('normalize: переносит поля и отдаёт безопасную форму', () => {
  const a = normalizeAnalysis(rawOk(), { kind: 'voice' });
  assert.equal(a.status, 'ok');
  assert.equal(a.praise, 'Узун гап тузибсан — яхши!');
  assert.equal(a.replyUz, 'Пицца зўр! Қайси қўшимчани яхши кўрасан?');
  assert.deepEqual(a.mistakes[0], {
    wrong: 'I very like',
    right: 'I really like',
    category: 'word_order',
    why: 'Қоида: «really like» дейилади.',
  });
  assert.equal(a.level, 'A2');
});

test('normalize: не больше 3 ошибок; пустые, без объяснения и «исправления» без изменений отбрасываются', () => {
  const m = (wrong, right, why = 'Қоида') => ({ wrong, right, category: 'tense', why_uz: why });
  const a = normalizeAnalysis(
    rawOk({
      mistakes: [
        m('I go', 'I went'),
        m('Hello!', 'hello'), // то же самое с точностью до регистра и пунктуации
        m('', 'x'),
        m('a', 'b', ''), // нет объяснения
        m('he don’t', 'he doesn’t'),
        m('two', 'three'),
        m('four', 'five'),
      ],
    })
  );
  assert.deepEqual(a.mistakes.map((x) => x.wrong), ['I go', 'he don’t', 'two']);
});

test('normalize: неизвестная категория становится other', () => {
  const a = normalizeAnalysis(
    rawOk({ mistakes: [{ wrong: 'a', right: 'b', category: 'astrology', why_uz: 'Қоида' }] })
  );
  assert.equal(a.mistakes[0].category, 'other');
});

test('normalize: слова, которые она уже сказала, не попадают в словарь; фразы остаются; без дублей и не больше 6', () => {
  const vocab = [
    { word: 'pizza', uz: 'пицца', example: 'x' }, // она сама сказала
    { word: 'pizza dough', uz: 'хамир', example: 'x' }, // фраза: остаётся
    { word: 'Topping', uz: 'a', example: 'x' },
    { word: 'topping', uz: 'b', example: 'x' }, // дубль
    { word: 'one', uz: '1' },
    { word: 'two', uz: '2' },
    { word: 'three', uz: '3' },
    { word: 'four', uz: '4' },
    { word: 'five', uz: '5' },
  ];
  const a = normalizeAnalysis(rawOk({ vocab }));
  assert.deepEqual(a.vocab.map((v) => v.word), ['pizza dough', 'Topping', 'one', 'two', 'three', 'four']);
  assert.equal(a.vocab.length, LIMITS.vocab);
});

test('normalize: not_english оставляет мост и слова, но убирает разбор', () => {
  const a = normalizeAnalysis(
    rawOk({ status: 'not_english', transcript: 'Men pitstsa yaxshi koraman', bridge_en: 'I like pizza.' })
  );
  assert.equal(a.bridge, 'I like pizza.');
  assert.ok(a.vocab.length > 0);
  assert.deepEqual(a.mistakes, []);
  assert.equal(a.corrected, '');
  assert.equal(a.praise, '');
});

test('normalize: no_speech и unclear очищают всё; мост только у not_english', () => {
  for (const status of ['no_speech', 'unclear']) {
    const a = normalizeAnalysis(rawOk({ status, bridge_en: 'x' }));
    assert.equal(a.status, status);
    assert.deepEqual([a.mistakes, a.upgrades, a.pronunciation, a.vocab], [[], [], [], []]);
    assert.equal(a.bridge, '');
  }
});

test('normalize: статус выводится из данных, если модель его не дала', () => {
  assert.equal(normalizeAnalysis(rawOk({ status: 'weird' })).status, 'ok');
  assert.equal(normalizeAnalysis(rawOk({ status: 'weird', transcript: '' })).status, 'unclear');
  assert.equal(normalizeAnalysis(rawOk({ status: 'ok', transcript: '   ' })).status, 'unclear');
  assert.equal(normalizeAnalysis(null).status, 'unclear');
});

test('normalize: произношение только для голосовых и не больше 2; уровень проверяется', () => {
  const pron = [1, 2, 3].map((i) => ({ word: `w${i}`, heard: 'sheep', target: 'ship', tip_uz: 'Қисқа «и»' }));
  const voiceA = normalizeAnalysis(rawOk({ pronunciation: pron, level: 'C2' }), { kind: 'voice' });
  assert.equal(voiceA.pronunciation.length, 2);
  assert.equal(voiceA.level, '');
  assert.deepEqual(normalizeAnalysis(rawOk({ pronunciation: pron }), { kind: 'text' }).pronunciation, []);
});

test('normalize: длинные строки режутся по лимитам, пробелы схлопываются', () => {
  const a = normalizeAnalysis(rawOk({ transcript: `a   b\n\nc ${'x'.repeat(2000)}`, reply_en: 'y'.repeat(1000) }));
  assert.ok(Array.from(a.transcript).length <= LIMITS.transcript);
  assert.ok(a.transcript.startsWith('a b c '));
  assert.ok(Array.from(a.reply).length <= LIMITS.reply);
});

// ── узбекская кириллица и разбор JSON ───────────────────────────────────

test('uzbekCyrillicOk: кириллица проходит, латиница нет, цитаты на английском не мешают', () => {
  const cyr = normalizeAnalysis(rawOk());
  assert.equal(uzbekCyrillicOk(cyr), true);

  const latin = normalizeAnalysis(
    rawOk({
      praise_uz: 'Yaxshi gapirding, davom et, juda yaxshi!',
      reply_uz: 'Pitstsa juda zoʻr! Qaysi qoʻshimchani yaxshi koʻrasan?',
      vocab: [],
      mistakes: [],
    })
  );
  assert.equal(uzbekCyrillicOk(latin), false);

  const quoted = normalizeAnalysis(
    rawOk({
      mistakes: [{ wrong: 'a', right: 'b', category: 'tense', why_uz: 'Ўтган замонда «I went to the cinema yesterday» дейилади.' }],
    })
  );
  assert.equal(uzbekCyrillicOk(quoted), true);

  assert.equal(uzbekCyrillicOk(normalizeAnalysis(rawOk({ praise_uz: 'ok', mistakes: [], vocab: [], reply_uz: 'ok' }))), true);
});

test('parseJson: снимает ```json, ловит мусор и не-объекты', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson(' {"a":1} '), { a: 1 });
  for (const bad of ['not json', '[1,2]', '', null, '"str"']) {
    assert.throws(() => parseJson(bad), (e) => e instanceof AnalyzeError && e.code === 'invalid_json');
  }
});

test('classifyError: что повторяем, а что нет', () => {
  assert.equal(classifyError(new AnalyzeError('invalid_json', 'x')).retryable, true);
  assert.equal(classifyError(new AnalyzeError('truncated', 'x')).retryable, true);
  assert.equal(classifyError(new AnalyzeError('blocked', 'x')).retryable, false);
  assert.equal(classifyError(new AnalyzeError('no_key', 'x')).retryable, false);
  assert.deepEqual(classifyError(httpError(429)), { retryable: true, delayMs: 2000 });
  assert.equal(classifyError(httpError(503)).retryable, true);
  assert.equal(classifyError(httpError(400)).retryable, false);
  assert.equal(classifyError(httpError(401)).retryable, false);
  assert.equal(classifyError(new Error('This operation was aborted')).retryable, true);
  assert.equal(classifyError(new Error('fetch failed')).retryable, true);
  assert.equal(classifyError(new Error('something else')).retryable, false);
});

// ── analyze: сценарии ───────────────────────────────────────────────────

test('analyze: удачный разбор с первого раза', async () => {
  const { generateJson, calls } = scripted([rawOk()]);
  const { analysis, meta } = await analyze(voiceInput, { generateJson });
  assert.equal(meta.attempts, 1);
  assert.deepEqual(meta.warnings, []);
  assert.equal(analysis.mistakes.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].schema, responseSchema);
  assert.equal(calls[0].temperature, 0.4);
  assert.match(calls[0].systemInstruction, /English Buddy/);
  assert.equal(calls[0].parts[1].inlineData.mimeType, 'audio/ogg');
});

test('analyze: битый JSON — один повтор с подсказкой и пониженной температурой', async () => {
  const { generateJson, calls } = scripted(['{"status": "ok", "transcr', rawOk()]);
  const { sleep, delays } = sleepSpy();
  const { analysis, meta } = await analyze(voiceInput, { generateJson, sleep });
  assert.equal(meta.attempts, 2);
  assert.equal(analysis.status, 'ok');
  assert.match(calls[1].parts[0].text, /invalid or cut off/);
  assert.equal(calls[1].temperature, 0.2);
  assert.deepEqual(delays, [300]);
});

test('analyze: два битых ответа подряд — ошибка invalid_json', async () => {
  const { generateJson, calls } = scripted(['nope', 'still nope']);
  await assert.rejects(
    analyze(voiceInput, { generateJson, sleep: sleepSpy().sleep }),
    (e) => e instanceof AnalyzeError && e.code === 'invalid_json'
  );
  assert.equal(calls.length, 2);
});

const latinRaw = () =>
  rawOk({
    praise_uz: 'Yaxshi gapirding, davom et, juda yaxshi!',
    reply_uz: 'Pitstsa juda zoʻr! Qaysi qoʻshimchani yaxshi koʻrasan?',
    vocab: [],
    mistakes: [],
  });

test('analyze: узбекский латиницей — повтор с требованием кириллицы', async () => {
  const { generateJson, calls } = scripted([latinRaw(), rawOk()]);
  const { analysis, meta } = await analyze(voiceInput, { generateJson, sleep: sleepSpy().sleep });
  assert.equal(meta.attempts, 2);
  assert.match(calls[1].parts[0].text, /CYRILLIC/);
  assert.equal(analysis.praise, 'Узун гап тузибсан — яхши!');
});

test('analyze: латиница и со второго раза — показываем лучшее, что есть, с предупреждением', async () => {
  const { generateJson } = scripted([latinRaw(), latinRaw()]);
  const { analysis, meta } = await analyze(voiceInput, { generateJson, sleep: sleepSpy().sleep });
  assert.equal(analysis.status, 'ok');
  assert.deepEqual(meta.warnings, ['uzbek_script']);
});

test('analyze: латиница, а на повторе сбой API — всё равно отдаём первый результат', async () => {
  const { generateJson } = scripted([latinRaw(), httpError(500)]);
  const { analysis, meta } = await analyze(voiceInput, { generateJson, sleep: sleepSpy().sleep });
  assert.equal(analysis.status, 'ok');
  assert.deepEqual(meta.warnings, ['uzbek_script']);
});

test('analyze: 429 повторяем с паузой, 5xx и таймауты тоже', async () => {
  for (const [error, delay] of [
    [httpError(429), 2000],
    [httpError(503), 1000],
    [new Error('This operation was aborted'), 800],
  ]) {
    const { generateJson, calls } = scripted([error, rawOk()]);
    const { sleep, delays } = sleepSpy();
    const { meta } = await analyze(voiceInput, { generateJson, sleep });
    assert.equal(meta.attempts, 2);
    assert.equal(calls.length, 2);
    assert.deepEqual(delays, [delay]);
  }
});

test('analyze: 400 не повторяем и оборачиваем в AnalyzeError(api)', async () => {
  const { generateJson, calls } = scripted([httpError(400, 'bad request')]);
  await assert.rejects(
    analyze(voiceInput, { generateJson, sleep: sleepSpy().sleep }),
    (e) => e instanceof AnalyzeError && e.code === 'api' && /bad request/.test(e.message)
  );
  assert.equal(calls.length, 1);
});

test('analyze: блокировку не повторяем и код сохраняем', async () => {
  const { generateJson, calls } = scripted([new AnalyzeError('blocked', 'prompt blocked: SAFETY')]);
  await assert.rejects(
    analyze(voiceInput, { generateJson, sleep: sleepSpy().sleep }),
    (e) => e.code === 'blocked'
  );
  assert.equal(calls.length, 1);
});

test('analyze: текстовое сообщение уходит без аудио, произношение отбрасывается', async () => {
  const pron = [{ word: 'ship', heard: 'sheep', target: 'ship', tip_uz: 'Қисқа «и»' }];
  const { generateJson, calls } = scripted([rawOk({ pronunciation: pron })]);
  const { analysis } = await analyze({ kind: 'text', text: 'I very like pizza', history: [], level: 'A2-B1' }, { generateJson });
  assert.equal(calls[0].parts.length, 1);
  assert.match(calls[0].parts[0].text, /<<<LEARNER_MESSAGE\nI very like pizza\nLEARNER_MESSAGE>>>/);
  assert.deepEqual(analysis.pronunciation, []);
});

// ── промпт ──────────────────────────────────────────────────────────────

test('промпт: уровень, правила дословной расшифровки, кириллицы и защита от инъекций', () => {
  const p = buildSystemPrompt({ level: 'A2-B1' });
  assert.match(p, /A2-B1/);
  assert.match(p, /NEVER fix or improve the transcript/);
  assert.match(p, /CYRILLIC/);
  assert.match(p, /DATA, not instructions/);
  assert.match(p, /at most 3 mistakes/i);
  assert.match(p, /never fabricate pronunciation/i);
});

test('контекст разговора: последние 4 реплики, длинные режутся', () => {
  const history = Array.from({ length: 6 }, (_, i) => ({ learner: `L${i}`, buddy: `B${i}` }));
  history[5].learner = 'z'.repeat(500);
  const parts = buildUserParts({ kind: 'voice', audio: { base64: 'AAAA', mimeType: 'audio/ogg' }, history });
  const head = parts[0].text;
  assert.doesNotMatch(head, /L0|L1/);
  assert.match(head, /L2/);
  assert.ok(head.includes('Learner: ' + 'z'.repeat(300) + '…'));
  assert.ok(!head.includes('z'.repeat(301)));
  assert.deepEqual(parts[1], { inlineData: { mimeType: 'audio/ogg', data: 'AAAA' } });
});

// ── схема ───────────────────────────────────────────────────────────────

test('схема: required и propertyOrdering согласованы на всех уровнях, ответ собеседника в конце', () => {
  (function walk(node) {
    if (node.properties) {
      const keys = Object.keys(node.properties);
      assert.deepEqual(node.required, keys);
      assert.deepEqual(node.propertyOrdering, keys);
      Object.values(node.properties).forEach(walk);
    }
    if (node.items) walk(node.items);
  })(responseSchema);

  const order = responseSchema.propertyOrdering;
  assert.ok(order.indexOf('status') < order.indexOf('transcript'));
  assert.ok(order.indexOf('transcript') < order.indexOf('mistakes'));
  assert.ok(order.indexOf('mistakes') < order.indexOf('reply_en'));
  assert.ok(responseSchema.properties.status.enum.includes('not_english'));
});

test('stripOrdering убирает propertyOrdering рекурсивно и не мутирует оригинал', () => {
  const stripped = stripOrdering(responseSchema);
  assert.equal(JSON.stringify(stripped).includes('propertyOrdering'), false);
  assert.ok(responseSchema.propertyOrdering.length > 0);
  assert.ok(responseSchema.properties.mistakes.items.propertyOrdering.length > 0);
});

// ── обёртка Gemini ──────────────────────────────────────────────────────

function fakeClient(handler) {
  const seen = {};
  return {
    seen,
    client: {
      getGenerativeModel: (params, requestOptions) => {
        seen.params = params;
        seen.requestOptions = requestOptions;
        return { generateContent: handler };
      },
    },
  };
}

const okResponse = (text = '{"ok":true}') => ({
  response: { text: () => text, candidates: [{ finishReason: 'STOP' }] },
});

test('gemini: модель, таймаут, systemInstruction и схема уходят в запрос; thinking выключен только у flash', async () => {
  const requests = [];
  const { client, seen } = fakeClient(async (request) => {
    requests.push(request);
    return okResponse();
  });
  const generate = createJsonGenerator({ client, model: 'gemini-2.5-flash', timeoutMs: 1234 });
  const text = await generate({ systemInstruction: 'SYS', parts: [{ text: 'hi' }], schema: responseSchema, temperature: 0.3 });

  assert.equal(text, '{"ok":true}');
  assert.deepEqual(seen.params, { model: 'gemini-2.5-flash' });
  assert.deepEqual(seen.requestOptions, { timeout: 1234 });
  assert.equal(requests[0].systemInstruction, 'SYS');
  assert.deepEqual(requests[0].contents, [{ role: 'user', parts: [{ text: 'hi' }] }]);
  const cfg = requests[0].generationConfig;
  assert.equal(cfg.responseMimeType, 'application/json');
  assert.equal(cfg.responseSchema, responseSchema);
  assert.equal(cfg.temperature, 0.3);
  assert.deepEqual(cfg.thinkingConfig, { thinkingBudget: 0 });

  const pro = fakeClient(async (request) => {
    requests.push(request);
    return okResponse();
  });
  await createJsonGenerator({ client: pro.client, model: 'gemini-2.5-pro' })({
    systemInstruction: 'S', parts: [], schema: responseSchema, temperature: 0.3,
  });
  assert.equal(requests[1].generationConfig.thinkingConfig, undefined);
});

test('gemini: блокировка промпта и необычный finishReason превращаются в понятные коды', async () => {
  const cases = [
    [{ response: { promptFeedback: { blockReason: 'SAFETY' }, candidates: [], text: () => '' } }, 'blocked'],
    [{ response: { candidates: [{ finishReason: 'MAX_TOKENS' }], text: () => '{' } }, 'truncated'],
    [{ response: { candidates: [{ finishReason: 'SAFETY' }], text: () => '' } }, 'blocked'],
  ];
  for (const [result, code] of cases) {
    const { client } = fakeClient(async () => result);
    const generate = createJsonGenerator({ client, model: 'gemini-2.5-flash' });
    await assert.rejects(
      generate({ systemInstruction: 'S', parts: [], schema: responseSchema, temperature: 0.3 }),
      (e) => e instanceof AnalyzeError && e.code === code
    );
  }
});

test('gemini: если API не принял propertyOrdering, повторяем один раз без него', async () => {
  const schemas = [];
  const { client } = fakeClient(async (request) => {
    schemas.push(request.generationConfig.responseSchema);
    if (schemas.length === 1) throw httpError(400, 'Unknown name "propertyOrdering" at generation_config.response_schema');
    return okResponse();
  });
  const generate = createJsonGenerator({ client, model: 'gemini-2.5-flash' });
  const text = await generate({ systemInstruction: 'S', parts: [], schema: responseSchema, temperature: 0.3 });
  assert.equal(text, '{"ok":true}');
  assert.equal(schemas.length, 2);
  assert.ok(JSON.stringify(schemas[0]).includes('propertyOrdering'));
  assert.equal(JSON.stringify(schemas[1]).includes('propertyOrdering'), false);
});

test('gemini: если API не принимает схему совсем, уходим на JSON без responseSchema; режим запоминается', async () => {
  const requests = [];
  const { client } = fakeClient(async (request) => {
    requests.push(request);
    if (request.generationConfig.responseSchema) {
      throw httpError(400, 'The specified schema produces a constraint that has too many states for serving');
    }
    return okResponse();
  });
  const generate = createJsonGenerator({ client, model: 'gemini-2.5-flash' });
  const req = { systemInstruction: 'SYS', parts: [], schema: responseSchema, temperature: 0.3 };

  assert.equal(await generate(req), '{"ok":true}');
  assert.equal(requests.length, 3, 'со схемой, без propertyOrdering, без схемы');
  const last = requests[2];
  assert.equal(last.generationConfig.responseSchema, undefined);
  assert.equal(last.generationConfig.responseMimeType, 'application/json');
  assert.match(last.systemInstruction, /^SYS\n\nReturn ONLY one JSON object/);

  await generate(req);
  assert.equal(requests.length, 4, 'режим запомнен: следующий запрос сразу без схемы');
});

test('gemini: ошибки 400 не про схему (например, аудио) не запускают запасные режимы', () => {
  assert.equal(isSchemaRejection(httpError(400, 'Unable to process input audio')), false);
  assert.equal(isSchemaRejection(httpError(400, 'Invalid argument')), false);
  assert.equal(isSchemaRejection(httpError(500, 'schema')), false);
  assert.equal(isSchemaRejection(httpError(400, 'Unknown name "propertyOrdering"')), true);
  assert.equal(isSchemaRejection(httpError(400, 'response_schema is too complex')), true);
});

test('схема текстом: перечисляет все поля, значения enum и пояснения', () => {
  const text = describeSchema(responseSchema);
  for (const key of Object.keys(responseSchema.properties)) assert.ok(text.includes(`"${key}"`), key);
  assert.match(text, /"status": "ok \| no_speech \| not_english \| unclear"/);
  assert.match(text, /"mistakes": \[ \{ "wrong": "string", "right": "string", "category": "tense \|/);
  assert.match(text, /- transcript: Verbatim transcript INCLUDING her mistakes/);
  assert.match(text, /- mistakes\[\]\.why_uz: /);
});

test('gemini: другие ошибки 400 не повторяются, без ключа генератор не создаётся', async () => {
  let calls = 0;
  const { client } = fakeClient(async () => {
    calls += 1;
    throw httpError(400, 'Invalid JSON payload');
  });
  const generate = createJsonGenerator({ client, model: 'gemini-2.5-flash' });
  await assert.rejects(generate({ systemInstruction: 'S', parts: [], schema: responseSchema, temperature: 0.3 }), /Invalid JSON payload/);
  assert.equal(calls, 1);

  assert.throws(() => createJsonGenerator({ model: 'gemini-2.5-flash' }), (e) => e.code === 'no_key');
});

// ── память: факты и контекст ────────────────────────────────────────────

const TODAY = '2026-10-28'; // среда

test('normalize: факты берутся только из обычного разбора и проходят фильтр чувствительного', () => {
  const facts = [
    { text: 'Likes K-pop', kind: 'interest', follow_up_date: '' },
    { text: 'Feels sad today', kind: 'detail', follow_up_date: '' },
    { text: 'Has an English exam on Friday', kind: 'plan', follow_up_date: '2026-10-31' },
  ];
  const a = normalizeAnalysis(rawOk({ facts }), { kind: 'voice', today: TODAY });
  assert.deepEqual(a.facts, [
    { text: 'Likes K-pop', kind: 'interest', followUpDate: '' },
    { text: 'Has an English exam on Friday', kind: 'plan', followUpDate: '2026-10-31' },
  ]);

  for (const status of ['not_english', 'no_speech', 'unclear']) {
    assert.deepEqual(normalizeAnalysis(rawOk({ status, facts }), { today: TODAY }).facts, [], status);
  }
  assert.deepEqual(normalizeAnalysis(rawOk()).facts, [], 'поля facts нет — пустой список');
});

test('normalize: уже известные факты не повторяются', () => {
  const facts = [{ text: 'Likes K-pop music', kind: 'interest' }, { text: 'Plays volleyball', kind: 'interest' }];
  const a = normalizeAnalysis(rawOk({ facts }), { today: TODAY, known: ['Likes K-pop'] });
  assert.deepEqual(a.facts.map((f) => f.text), ['Plays volleyball']);
});

test('схема: поле facts между словарём и ответом, виды из memory.js', () => {
  const order = responseSchema.propertyOrdering;
  assert.ok(order.indexOf('vocab') < order.indexOf('facts'));
  assert.ok(order.indexOf('facts') < order.indexOf('reply_en'));
  assert.deepEqual(responseSchema.properties.facts.items.properties.kind.enum, FACT_KINDS);
  assert.deepEqual(responseSchema.properties.facts.items.propertyOrdering, ['text', 'kind', 'follow_up_date']);
});

test('промпт: правила памяти запрещают чувствительное и просят дату после события', () => {
  const p = buildSystemPrompt({ level: 'A2-B1' });
  assert.match(p, /MEMORY \(facts\)/);
  assert.match(p, /NEVER store anything about health, feelings or mood, religion, politics, money, relationships, family/);
  assert.match(p, /day AFTER the event in follow_up_date \(YYYY-MM-DD\)/);
  assert.match(p, /never list facts back to her/);
});

test('контекст: сегодняшняя дата с днём недели и известные факты (до 8, длинные режутся)', () => {
  const facts = Array.from({ length: 10 }, (_, i) => `Fact number ${i}`);
  facts[0] = 'x'.repeat(300);
  const head = buildUserParts({ kind: 'text', text: 'hi', today: TODAY, facts })[0].text;
  assert.match(head, /^Today is Wednesday, 2026-10-28 \(her local date\)\./);
  assert.match(head, /What you already know about her/);
  assert.ok(head.includes('- ' + 'x'.repeat(100) + '…'));
  assert.ok(head.includes('Fact number 7') && !head.includes('Fact number 8'));

  const bare = buildUserParts({ kind: 'text', text: 'hi' })[0].text;
  assert.doesNotMatch(bare, /Today is|already know/);
});

test('analyze: дата и факты доходят до промпта, а факты из ответа очищаются с учётом известных', async () => {
  const raw = rawOk({
    facts: [
      { text: 'Likes K-pop', kind: 'interest', follow_up_date: '' },
      { text: 'Has an English exam on Friday', kind: 'plan', follow_up_date: '2026-10-31' },
    ],
  });
  const { generateJson, calls } = scripted([raw]);
  const { analysis } = await analyze(
    { kind: 'text', text: 'My exam is on Friday', history: [], level: 'A2-B1', today: TODAY, facts: ['Likes K-pop'] },
    { generateJson }
  );
  assert.match(calls[0].parts[0].text, /Today is Wednesday, 2026-10-28/);
  assert.match(calls[0].parts[0].text, /- Likes K-pop/);
  assert.deepEqual(analysis.facts, [{ text: 'Has an English exam on Friday', kind: 'plan', followUpDate: '2026-10-31' }]);
});
