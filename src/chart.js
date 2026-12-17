// Graphique d'activité (PNG) : messages et heures de vocal par jour.
const path = require('node:path');
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas');

// Police embarquée : les serveurs Railway n'ont pas de polices système.
const fontDir = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
GlobalFonts.registerFromPath(path.join(fontDir, 'DejaVuSans.ttf'), 'DejaVu');
GlobalFonts.registerFromPath(path.join(fontDir, 'DejaVuSans-Bold.ttf'), 'DejaVu Bold');

const W = 1000, H = 460;
const PAD = { top: 70, right: 70, bottom: 50, left: 70 };
const BG = '#2b2d31', GRID = '#3f4147', TEXT = '#b5bac1', TITLE = '#f2f3f5';
const C_MSG = '#5865f2', C_VOICE = '#23a55a';

const niceMax = (v) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 6, 8, 10].map((m) => m * p).find((m) => m >= v); // divisibles par 4 (grille)
};
const fmtNum = (n) => (n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : `${+n.toFixed(1)}`);

/** series : [{ day: 'YYYY-MM-DD', messages, voiceHours }] */
function activityChart(series, title) {
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = TITLE;
  ctx.font = '22px "DejaVu Bold"';
  ctx.fillText(title, PAD.left, 38);

  // Légende
  ctx.font = '15px DejaVu';
  const legend = [[C_MSG, 'Messages (axe gauche)'], [C_VOICE, 'Heures de vocal (axe droit)']];
  let lx = W - PAD.right;
  for (const [color, label] of legend.reverse()) {
    lx -= ctx.measureText(label).width;
    ctx.fillStyle = TEXT; ctx.fillText(label, lx, 38);
    lx -= 22; ctx.fillStyle = color; ctx.fillRect(lx, 27, 14, 14);
    lx -= 24;
  }

  const plotW = W - PAD.left - PAD.right, plotH = H - PAD.top - PAD.bottom;
  const maxMsg = niceMax(Math.max(...series.map((s) => s.messages)));
  const maxVoice = niceMax(Math.max(...series.map((s) => s.voiceHours)));
  const x = (i) => PAD.left + (series.length === 1 ? plotW / 2 : (i * plotW) / (series.length - 1));
  const yMsg = (v) => PAD.top + plotH - (v / maxMsg) * plotH;
  const yVoice = (v) => PAD.top + plotH - (v / maxVoice) * plotH;

  // Grille + axes
  ctx.font = '13px DejaVu';
  for (let i = 0; i <= 4; i++) {
    const y = PAD.top + (plotH * i) / 4;
    ctx.strokeStyle = GRID; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(PAD.left, y); ctx.lineTo(W - PAD.right, y); ctx.stroke();
    ctx.fillStyle = C_MSG; ctx.textAlign = 'right';
    ctx.fillText(fmtNum(maxMsg * (1 - i / 4)), PAD.left - 10, y + 4);
    ctx.fillStyle = C_VOICE; ctx.textAlign = 'left';
    ctx.fillText(`${fmtNum(maxVoice * (1 - i / 4))} h`, W - PAD.right + 10, y + 4);
  }

  // Dates (toutes sur 7 jours, une sur cinq sur 30 jours)
  ctx.fillStyle = TEXT; ctx.textAlign = 'center';
  series.forEach((s, i) => {
    const step = series.length <= 10 ? 1 : 5; // toutes les dates sur une semaine
    if (i % step === (series.length - 1) % step) {
      const [, m, d] = s.day.split('-');
      ctx.fillText(`${d}/${m}`, x(i), H - PAD.bottom + 22);
    }
  });
  ctx.textAlign = 'left';

  // Courbes avec aire légère
  const line = (color, y, key) => {
    ctx.beginPath();
    series.forEach((s, i) => (i ? ctx.lineTo(x(i), y(s[key])) : ctx.moveTo(x(i), y(s[key]))));
    ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.lineTo(x(series.length - 1), PAD.top + plotH); ctx.lineTo(x(0), PAD.top + plotH); ctx.closePath();
    ctx.globalAlpha = 0.12; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
  };
  line(C_VOICE, yVoice, 'voiceHours');
  line(C_MSG, yMsg, 'messages');

  return canvas.toBuffer('image/png');
}

module.exports = { activityChart };
