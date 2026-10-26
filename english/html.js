// english/html.js — экранирование для parse_mode: 'HTML'.
// Речь ученицы и ответы модели содержат < > & и ломают разметку, поэтому всё идёт через esc().
function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

module.exports = { esc };
