// ai/voice.js — разбор голосовых: одним запросом расшифровка, смысл, ответ и задачи.
const core = require('./core');

const INTENTS = ['plan', 'report', 'question', 'other', 'unclear'];

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    transcript: { type: 'STRING' },
    intent: { type: 'STRING', enum: INTENTS },
    planDay: { type: 'STRING', enum: ['today', 'tomorrow'] },
    tasks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { time: { type: 'STRING' }, text: { type: 'STRING' } },
        required: ['time', 'text'],
      },
    },
    reply: { type: 'STRING' },
  },
  required: ['transcript', 'intent', 'planDay', 'tasks', 'reply'],
  propertyOrdering: ['transcript', 'intent', 'planDay', 'tasks', 'reply'],
};

const TRANSCRIPT_RULES = `Говорящий использует узбекский, таджикский, русский язык или смесь, с медицинскими и немецкими терминами (Anki, Nicos Weg, USMLE, названия болезней).
- transcript: дословно то, что сказано, без перевода и пересказа. Узбекский и таджикский пиши кириллицей, немецкие и английские слова — латиницей.
- Если в записи тишина, шум или речь неразборчива: transcript = "", ничего не додумывай.`;

const TASK_RULES = `- tasks: только то, что человек реально назвал. Ничего не добавляй от себя.
  Каждая задача — короткая законченная фраза на языке говорящего (не меньше 15 символов), с количеством и темой, если они названы.
  time — "HH:MM" (24 часа), если время названо, иначе "".`;

const CHAT_SYSTEM = `Ты — личный AI-коуч Жавохира: студент-медик 4 курса, цель — нейрохирургия в Германии, мусульманин.
Он прислал голосовое сообщение в Telegram.
${TRANSCRIPT_RULES}
- intent: "plan" — перечисляет, что собирается сделать сегодня или завтра; "report" — рассказывает, что делает или сделал; "question" — спрашивает; "other" — остальное; "unclear" — не разобрать.
- planDay: "tomorrow", если он говорит о завтрашнем дне, а также если по справке уже позже 20:00 и он не сказал, что это на сегодня. Иначе "today".
${TASK_RULES}
  Если intent не "plan", tasks = [].
- reply: ответь именно на то, что сказано, на том же языке (узбекский — кириллицей), 2–5 предложений.
  На вопрос сначала дай прямой ответ. Если не знаешь или не уверен — скажи честно, не выдумывай.
  Если видишь лень — скажи прямо; если усталость — поддержи. Без длинных лекций и без разметки Markdown.`;

const PLAN_SYSTEM = `Пользователь диктует план дня для дневника студента-медика. Разбери диктовку на задачи.
${TRANSCRIPT_RULES}
- intent = "plan" (или "unclear", если не разобрать). planDay = "today", если не сказано про завтра. reply = "".
${TASK_RULES}`;

const TEXT_SYSTEM = `Расшифруй голосовую заметку.
${TRANSCRIPT_RULES}
Верни только расшифрованный текст, без кавычек и комментариев. Если разобрать нечего — верни ровно: [unclear]`;

// Gemini не знает тип "audio/mp4" (так пишет Safari) и параметры вроде ";codecs=opus".
function normalizeMime(mime) {
  const base = String(mime || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp4' || base === 'audio/x-m4a' || base === 'video/mp4') return 'audio/m4a';
  if (base === 'video/webm') return 'audio/webm';
  return base || 'audio/ogg';
}

const audioPart = (audio, mimeType) => ({ inlineData: { mimeType: normalizeMime(mimeType), data: audio } });

function parseResult(raw, heard) {
  let data;
  try {
    data = JSON.parse(raw.replace(/```json|```/g, '').trim());
  } catch {
    throw new core.AIError('empty', 'ответ не в формате JSON');
  }
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const transcript = str(heard ?? data.transcript);
  const tasks = (Array.isArray(data.tasks) ? data.tasks : [])
    .map((t) => ({ time: /^\d{1,2}:\d{2}$/.test(str(t && t.time)) ? str(t.time).padStart(5, '0') : '', text: str(t && t.text) }))
    .filter((t) => t.text)
    .slice(0, 12);
  const intent = !transcript ? 'unclear' : INTENTS.includes(data.intent) ? data.intent : 'other';
  return {
    transcript,
    intent,
    planDay: data.planDay === 'tomorrow' ? 'tomorrow' : 'today',
    tasks,
    reply: str(data.reply),
  };
}

/** mode: 'chat' (бот) или 'plan' (диктовка плана на сайте). context — текст о текущем дне. */
async function analyzeVoice({ audio, mimeType, mode = 'chat', context = '', ...options }) {
  const parts = [audioPart(audio, mimeType)];
  if (context) parts.unshift({ text: `Справка о дне (не часть голосового):\n${context}` });
  const res = await core.generate({
    ...options,
    system: mode === 'plan' ? PLAN_SYSTEM : CHAT_SYSTEM,
    schema: SCHEMA,
    parts,
  });
  const meta = { model: res.model, provider: res.provider };
  if (res.transcript === undefined) return { ...parseResult(res.text), ...meta };
  // Запасной путь: расшифровку берём у Whisper дословно, а не из пересказа текстовой модели.
  if (!res.transcript) return { ...parseResult('{}'), ...meta };
  return { ...parseResult(res.text, res.transcript), ...meta };
}

/** Только расшифровка. Пустая строка — разобрать нечего. */
async function transcribe({ audio, mimeType, ...options }) {
  const { text } = await core.generate({ ...options, rawTranscript: true, system: TEXT_SYSTEM, parts: [audioPart(audio, mimeType)] });
  return /^\[?unclear\]?\.?$/i.test(text.trim()) ? '' : text.trim();
}

module.exports = { analyzeVoice, transcribe, normalizeMime, parseResult };
