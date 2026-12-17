// Classement hebdomadaire automatique + rôle « Membre actif ».
const { EmbedBuilder, AttachmentBuilder } = require('discord.js');
const db = require('./db');
const { activityChart } = require('./chart');
const { fmtDuration, rankLines } = require('./format');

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

function weeklyEmbed(manual) {
  const { since, until } = lastWeek(manual);
  const t = db.totals(since, until);
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🏆 Classement de la semaine')
    .setDescription(`**${t.messages.toLocaleString('fr-FR')}** messages · **${fmtDuration(t.voice)}** de vocal · **${t.activeUsers}** membres actifs`)
    .addFields(
      { name: '💬 Messages', value: rankLines(db.top('messages', since, until), (n) => `${n} msg`), inline: true },
      { name: '🔊 Vocal', value: rankLines(db.top('vocal', since, until), fmtDuration), inline: true },
    )
    .setImage('attachment://activite.png')
    .setFooter({ text: 'Bravo à tous ! Nouveau classement lundi prochain.' });
}

async function runWeekly(guild, ctx, manual = false) {
  const results = [];
  const channelId = ctx.config.weekly.channelId;
  if (channelId) {
    const channel = await guild.channels.fetch(channelId);
    const chart = new AttachmentBuilder(activityChart(db.dailySeries(7), 'Activité de la semaine'), { name: 'activite.png' });
    await channel.send({ embeds: [weeklyEmbed(manual)], files: [chart], allowedMentions: { parse: [] } });
    results.push(`✔ Classement posté dans <#${channelId}>`);
  }
  const role = await updateActiveRole(guild, ctx, manual);
  if (role) results.push(`✔ ${role.role} : ${role.added} ajouté(s), ${role.removed} retiré(s), ${role.winners.length} membre(s) actif(s)`);
  return results;
}

function setupWeekly(client, ctx, getGuild) {
  client.once('clientReady', () => {
    setInterval(async () => {
      const w = ctx.config.weekly;
      const p = db.paris();
      if (!w.enabled || p.weekday !== 0 || p.hour < (w.hour ?? 9) || w.lastRun === p.day) return;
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
