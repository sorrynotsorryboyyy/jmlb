// Classement hebdomadaire automatique + rôle « Membre actif ».
const { EmbedBuilder, AttachmentBuilder } = require('discord.js');
const db = require('./db');
const { activityChart } = require('./chart');
const { frDate, fmtDuration, rankLines } = require('./format');

const MEDALS = ['🥇', '🥈', '🥉'];

/** Auto (lundi) : les 7 jours avant aujourd'hui. Manuel (/stats hebdo) : les 7 derniers jours, aujourd'hui compris. */
const lastWeek = (manual) => (manual
  ? { since: db.dayMinus(6), until: '9999-99-99' }
  : { since: db.dayMinus(7), until: db.dayMinus(0) });

async function updateActiveRole(guild, ctx, manual) {
  const { roleId, count } = ctx.config.activeRole;
  const role = roleId && guild.roles.cache.get(roleId);
  if (!role) return null;
  const { since, until } = lastWeek(manual);
  const winners = new Set(db.topScore(since, until, count || 10).map((r) => r.user_id));
  await guild.members.fetch();
  let added = 0, removed = 0;
  for (const m of role.members.values()) {
    if (!winners.has(m.id)) { await m.roles.remove(role, 'Membre actif : plus dans le top de la semaine'); removed++; }
  }
  for (const id of winners) {
    const m = guild.members.cache.get(id);
    if (m && !m.roles.cache.has(role.id)) { await m.roles.add(role, 'Membre actif de la semaine'); added++; }
  }
  return { role, winners: [...winners], added, removed };
}

/** Post public : uniquement le Top 10 au score. Le détail reste pour les admins (/stats). */
function weeklyEmbed(manual) {
  const { since, until } = lastWeek(manual);
  const top10 = db.topScore(since, until, 10)
    .map((r, i) => `${MEDALS[i] ?? `\`${i + 1}.\``} <@${r.user_id}> — **${r.n} pts**`)
    .join('\n') || '*Aucune activité cette semaine.*';
  const last = manual ? db.dayMinus(0) : db.dayMinus(1);
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🏆 Top 10 des membres de la semaine')
    .setDescription(`Du ${frDate(since)} au ${frDate(last)}\n\n${top10}`)
    .setFooter({ text: '1 pt par message + 1 pt par 5 min de vocal · Nouveau classement lundi prochain' });
}

/** Rapport admin : totaux, tops détaillés et graphique de la semaine. */
function adminReport(manual) {
  const { since, until } = lastWeek(manual);
  const last = manual ? db.dayMinus(0) : db.dayMinus(1);
  const t = db.totals(since, until);
  const chart = activityChart(db.dailySeries(7, manual ? 0 : 1), 'Activité de la semaine');
  const embed = new EmbedBuilder()
    .setColor(0x23a55a)
    .setTitle('📈 Rapport de la semaine')
    .setDescription(`Du ${frDate(since)} au ${frDate(last)}\n\n`
      + `**${t.messages.toLocaleString('fr-FR')}** messages · **${fmtDuration(t.voice)}** de vocal · **${t.activeUsers}** membres actifs`)
    .addFields(
      { name: '💬 Top messages', value: rankLines(db.top('messages', since, until), (n) => `${n} msg`), inline: true },
      { name: '🔊 Top vocal', value: rankLines(db.top('vocal', since, until), fmtDuration), inline: true },
    )
    .setImage('attachment://activite.png');
  return { embeds: [embed], files: [new AttachmentBuilder(chart, { name: 'activite.png' })], allowedMentions: { parse: [] } };
}

async function runWeekly(guild, ctx, manual = false) {
  const results = [];
  const channelId = ctx.config.weekly.channelId;
  if (channelId) {
    const channel = await guild.channels.fetch(channelId);
    await channel.send({ embeds: [weeklyEmbed(manual)], allowedMentions: { parse: [] } });
    results.push(`✔ Top 10 posté dans <#${channelId}>`);
  }
  const chartChannelId = ctx.config.weekly.chartChannelId;
  if (chartChannelId) {
    const channel = await guild.channels.fetch(chartChannelId);
    await channel.send(adminReport(manual));
    results.push(`✔ Rapport + graphique posté dans <#${chartChannelId}>`);
  }
  const role = await updateActiveRole(guild, ctx, manual);
  if (role) results.push(`✔ ${role.role} : ${role.added} ajouté(s), ${role.removed} retiré(s), ${role.winners.length} membre(s) actif(s)`);
  return results;
}

function setupWeekly(client, ctx, getGuild) {
  client.once('clientReady', () => {
    // Passage de 9 h à minuit (dimanche → lundi) pour les configs déjà enregistrées
    if (!ctx.config.weekly.midnight) { ctx.config.weekly.hour = 0; ctx.config.weekly.midnight = true; ctx.saveConfig(); }
    setInterval(async () => {
      const w = ctx.config.weekly;
      const p = db.paris();
      if (!w.enabled || p.weekday !== 0 || p.hour < (w.hour ?? 0) || w.lastRun === p.day) return;
      w.lastRun = p.day; // avant l'envoi : jamais deux fois le même lundi
      ctx.saveConfig();
      const guild = getGuild();
      if (!guild) return;
      try {
        const res = await runWeekly(guild, ctx);
        console.log(`[${p.day}] Classement hebdo :`, res.join(' | ') || 'rien à faire (aucun salon ni rôle configuré)');
      } catch (err) {
        console.error('  ✘ Classement hebdo :', err.message);
      }
    }, 60 * 1000);
  });
}

module.exports = { runWeekly, setupWeekly };
