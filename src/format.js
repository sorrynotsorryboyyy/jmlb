// Petits utilitaires d'affichage pour les embeds.

function fmtDuration(seconds) {
  const min = Math.floor(seconds / 60);
  const h = Math.floor(min / 60);
  if (h === 0) return `${min} min`;
  return min % 60 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${h} h`;
}

const MEDALS = ['🥇', '🥈', '🥉'];

/** Lignes « 🥇 @membre — 123 msg » ; `fmt` met en forme la valeur. */
function rankLines(rows, fmt, key = 'user_id', mention = (id) => `<@${id}>`) {
  if (!rows.length) return '*Aucune donnée pour le moment.*';
  return rows.map((r, i) => `${MEDALS[i] ?? `\`${i + 1}.\``} ${mention(r[key])} — ${fmt(r.n)}`).join('\n');
}

/** Mini-graphique en barres de texte : ▁▂▃▄▅▆▇█ */
function sparkline(values) {
  const bars = '▁▂▃▄▅▆▇█';
  const max = Math.max(...values, 1);
  return values.map((v) => bars[Math.min(7, Math.floor((v / max) * 7.999))]).join('');
}

const frDate = (day) => (day ? day.split('-').reverse().join('/') : 'jamais');

module.exports = { fmtDuration, rankLines, sparkline, frDate };
