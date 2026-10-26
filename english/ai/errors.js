// english/ai/errors.js — ошибка разбора с кодом, по которому решаем: повторять запрос или нет.
// Коды: no_key, blocked, truncated, invalid_json, uzbek_script, api.
class AnalyzeError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'AnalyzeError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

module.exports = { AnalyzeError };
