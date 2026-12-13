// ai/groq.js — запасной провайдер на случай, когда не отвечает весь Gemini.
// Включается только если задан GROQ_API_KEY. Gemini слышит звук сам, а здесь два шага:
// Whisper расшифровывает голос, затем текстовая модель отвечает.

const BASE_URL = 'https://api.groq.com/openai/v1';
const STT_MODELS = ['whisper-large-v3', 'whisper-large-v3-turbo'];
const TEXT_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
const EXTENSIONS = { 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/m4a': 'm4a', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };
// Только термины: подсказка на конкретном языке сбивает распознавание остальных.
const STT_HINT = 'Anki, Nicos Weg, USMLE.';

function getTextModels(env = process.env) {
  const preferred = String(env.GROQ_MODEL || '').trim();
  return [...new Set([preferred, ...TEXT_MODELS].filter(Boolean))];
}

async function request(path, { apiKey, timeoutMs, fetchImpl, body, headers = {} }) {
  let res;
  let json;
  try {
    res = await fetchImpl(`${BASE_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, ...headers },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    json = await res.json();
  } catch (e) {
    throw new Error(`Groq: ${e.name === 'TimeoutError' ? 'тайм-аут' : e.message}`);
  }
  if (!res.ok || json.error) {
    const error = new Error(`Groq: ${res.status} ${(json.error && json.error.message) || ''}`.trim());
    error.status = res.status;
    throw error;
  }
  return json;
}

/** Пробует модели по очереди; при плохом ключе дальше не идёт. */
async function firstWorking(models, deadline, attempt) {
  let lastError;
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < 2000) break;
    try {
      return { model, value: await attempt(model, left) };
    } catch (e) {
      lastError = e;
      console.warn(`[groq] ${model}: ${e.message}`);
      if (e.status === 401 || e.status === 403) break;
    }
  }
  throw lastError || new Error('Groq: не хватило времени');
}

/** @returns {Promise<{ text: string, model: string }>} пустой text — речи нет. */
async function transcribeAudio({ data, mimeType, apiKey, deadline, fetchImpl = fetch }) {
  const { model, value } = await firstWorking(STT_MODELS, deadline, async (name, left) => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.from(data, 'base64')], { type: mimeType }), `voice.${EXTENSIONS[mimeType] || 'ogg'}`);
    form.append('model', name);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    form.append('prompt', STT_HINT);
    return request('/audio/transcriptions', { apiKey, timeoutMs: left, fetchImpl, body: form });
  });
  // На тишине Whisper придумывает фразы — такие отрезки отбрасываем.
  const segments = value.segments || [];
  const silent = segments.length > 0 && segments.every((s) => s.no_speech_prob > 0.6);
  return { text: silent ? '' : String(value.text || '').trim(), model };
}

// Схема Gemini → обычная JSON Schema: у Gemini типы пишутся заглавными и есть свои поля.
function toJsonSchema(schema) {
  if (!schema) return schema;
  const out = { type: String(schema.type).toLowerCase() };
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = schema.enum;
  if (schema.items) out.items = toJsonSchema(schema.items);
  if (schema.properties) {
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, toJsonSchema(v)]));
    out.required = schema.required;
  }
  return out;
}

async function chat({ system, user, schema, apiKey, deadline, fetchImpl = fetch, models = getTextModels() }) {
  const instruction = [
    system,
    schema && `Ответь только одним JSON-объектом по этой JSON Schema, без пояснений:\n${JSON.stringify(toJsonSchema(schema))}`,
  ].filter(Boolean).join('\n\n');

  const { model, value } = await firstWorking(models, deadline, async (name, left) => {
    const body = {
      model: name,
      messages: [...(instruction ? [{ role: 'system', content: instruction }] : []), { role: 'user', content: user }],
      // Бесплатный тариф считает этот запас в лимит токенов в минуту, поэтому без излишка.
      max_completion_tokens: 3000,
    };
    if (/gpt-oss/.test(name)) Object.assign(body, { reasoning_effort: 'low', include_reasoning: false });
    if (schema) body.response_format = { type: 'json_object' };
    const json = await request('/chat/completions', {
      apiKey, timeoutMs: left, fetchImpl, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
    });
    const text = String(json.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('Groq: пустой ответ');
    return text;
  });
  return { text: value, model };
}

/**
 * Принимает тот же запрос, что и Gemini (parts, system, schema).
 * rawTranscript: нужна только расшифровка — текстовую модель не вызываем.
 * @returns {Promise<{ text: string, model: string, transcript?: string }>}
 */
async function generate({ parts, system, schema, rawTranscript, apiKey, timeoutMs, fetchImpl = fetch }) {
  const deadline = Date.now() + timeoutMs;
  const audio = parts.find((p) => p.inlineData);
  let user = parts.filter((p) => p.text).map((p) => p.text).join('\n\n');

  let transcript;
  if (audio) {
    const heard = await transcribeAudio({ ...audio.inlineData, apiKey, deadline, fetchImpl });
    transcript = heard.text;
    if (rawTranscript || !transcript) return { text: transcript, model: heard.model, transcript };
    user = [user, `Расшифровка голосового (сам звук тебе недоступен, о произношении не суди):\n${transcript}`]
      .filter(Boolean).join('\n\n');
  }

  const answer = await chat({ system, user, schema, apiKey, deadline, fetchImpl });
  return { ...answer, ...(audio ? { transcript } : {}) };
}

/** Для проверки системы: какие из наших моделей доступны по этому ключу. */
async function listModels({ apiKey, timeoutMs = 15000, fetchImpl = fetch }) {
  const json = await request('/models', { apiKey, timeoutMs, fetchImpl });
  return (json.data || []).map((m) => m.id);
}

module.exports = { generate, chat, transcribeAudio, listModels, getTextModels, toJsonSchema, STT_MODELS, TEXT_MODELS };
