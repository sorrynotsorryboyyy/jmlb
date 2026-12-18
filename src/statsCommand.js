// Commande /stats : fiches, classements, salons, arrivées, graphique, compteurs, config.
const {
  SlashCommandBuilder, EmbedBuilder, AttachmentBuilder, MessageFlags, PermissionFlagsBits, ChannelType,
} = require('discord.js');
const db = require('./db');
const { activityChart } = require('./chart');
const { fmtDuration, rankLines, sparkline, frDate } = require('./format');
const { installCounters, removeCounters } = require('./counters');
const { runWeekly, updateActiveRole } = require('./weekly');
const { flushVoice } = require('./tracking');

const COLOR = 0x5865f2;
const DAYS_FR = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

const periodOption = (o) => o.setName('periode').setDescription('Période (7 derniers jours par défaut)')
  .addChoices(
    { name: "Aujourd'hui", value: 'jour' },
    { name: '7 derniers jours', value: 'semaine' },
    { name: '30 derniers jours', value: 'mois' },
    { name: 'Depuis le début', value: 'total' },
  );

// Pas de permission par défaut : /stats moi est ouverte à tous, le reste est vérifié dans le code.
const statsCommand = new SlashCommandBuilder()
  .setName('stats')
  .setDescription("Statistiques d'activité du serveur")
  .setDMPermission(false)
  .addSubcommand((s) => s.setName('moi').setDescription('Voir tes propres stats'))
  .addSubcommand((s) => s.setName('membre').setDescription('[Admin] Fiche d\'un membre')
    .addUserOption((o) => o.setName('membre').setDescription('Le membre').setRequired(true)))
  .addSubcommand((s) => s.setName('top').setDescription('[Admin] Membres les plus actifs')
    .addStringOption((o) => o.setName('type').setDescription('Messages ou vocal').setRequired(true)
      .addChoices({ name: 'Messages', value: 'messages' }, { name: 'Vocal', value: 'vocal' }))
    .addStringOption(periodOption))
  .addSubcommand((s) => s.setName('salons').setDescription('[Admin] Salons les plus actifs et heures de pointe')
    .addStringOption(periodOption))
  .addSubcommand((s) => s.setName('arrivees').setDescription('[Admin] Arrivées, départs et rétention')
    .addStringOption(periodOption))
  .addSubcommand((s) => s.setName('serveur').setDescription('[Admin] Résumé + graphique des 30 derniers jours'))
  .addSubcommand((s) => s.setName('hebdo').setDescription('[Admin] Poster le classement hebdo et mettre à jour le rôle maintenant'))
  .addSubcommand((s) => s.setName('config').setDescription('[Admin] Régler le classement hebdo et le rôle « Membre actif »')
    .addChannelOption((o) => o.setName('salon_hebdo').setDescription('Salon où poster le classement chaque lundi')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addChannelOption((o) => o.setName('salon_graphique').setDescription('Salon admin où poster le rapport + graphique chaque lundi')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addRoleOption((o) => o.setName('role_actif').setDescription('Rôle donné aux plus actifs de la semaine'))
    .addIntegerOption((o) => o.setName('seuil').setDescription('Points sur 7 jours pour avoir le rôle (1 pt / message, 1 pt / 5 min de vocal)').setMinValue(1).setMaxValue(100000))
    .addBooleanOption((o) => o.setName('desactiver').setDescription('Retirer le salon hebdo, le salon du graphique et le rôle actif')))
  .addSubcommandGroup((g) => g.setName('compteurs').setDescription('[Admin] Salons compteurs (Membres, Boosts, En vocal)')
    .addSubcommand((s) => s.setName('installer').setDescription('Créer (ou recréer) les salons compteurs'))
    .addSubcommand((s) => s.setName('supprimer').setDescription('Supprimer les salons compteurs')));

// ───────────── Fiche membre ─────────────

function activeLine(ctx, score) {
  const { roleId, threshold } = ctx.config.activeRole;
  if (!roleId) return `**${score} pts**`;
  const t = threshold || 50;
  return score >= t
    ? `**${score} pts** — <@&${roleId}> ✅`
    : `**${score} / ${t} pts** — encore ${t - score} pts pour <@&${roleId}>`;
}

async function memberEmbed(guild, user, ctx) {
  const s = db.userStats(user.id);
  const member = await guild.members.fetch(user.id).catch(() => null);
  const rank = (r) => (r ? `#${r.rank} / ${r.total}` : '—');
  return new EmbedBuilder()
    .setColor(member?.displayColor || COLOR)
    .setAuthor({ name: member?.displayName ?? user.username, iconURL: user.displayAvatarURL() })
    .setTitle('📊 Statistiques')
    .addFields(
      { name: '💬 Messages', value: `**${s.messages.toLocaleString('fr-FR')}**\n7 j : ${s.messagesWeek}`, inline: true },
      { name: '🔊 Vocal', value: `**${fmtDuration(s.voice)}**\n7 j : ${fmtDuration(s.voiceWeek)}`, inline: true },
      { name: '🏆 Classement', value: `Messages : ${rank(s.rankMessages)}\nVocal : ${rank(s.rankVoice)}`, inline: true },
      { name: '⭐ Points (7 jours)', value: activeLine(ctx, db.userScore(user.id, db.dayMinus(6))) },
      { name: '📌 Salon préféré', value: s.favText ? `<#${s.favText.channel_id}>` : '—', inline: true },
      { name: '🎧 Vocal préféré', value: s.favVoice ? `<#${s.favVoice.channel_id}>` : '—', inline: true },
      { name: '🕒 Dernière activité', value: frDate(s.lastDay), inline: true },
    )
    .setFooter({ text: member?.joinedAt ? `Sur le serveur depuis le ${member.joinedAt.toLocaleDateString('fr-FR')}` : 'N\'est plus sur le serveur' });
}

// ───────────── Sous-commandes ─────────────

const handlers = {
  async moi(i, ctx) {
    return i.reply({ embeds: [await memberEmbed(i.guild, i.user, ctx)], flags: MessageFlags.Ephemeral });
  },

  async membre(i, ctx) {
    return i.reply({ embeds: [await memberEmbed(i.guild, i.options.getUser('membre'), ctx)], flags: MessageFlags.Ephemeral });
  },

  async top(i) {
    const type = i.options.getString('type');
    const period = db.PERIODS[i.options.getString('periode') ?? 'semaine'];
    const rows = db.top(type, period.since());
    const embed = new EmbedBuilder().setColor(COLOR)
      .setTitle(`${type === 'vocal' ? '🔊 Top vocal' : '💬 Top messages'} — ${period.label}`)
      .setDescription(rankLines(rows, type === 'vocal' ? fmtDuration : (n) => `${n.toLocaleString('fr-FR')} messages`));
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async salons(i) {
    const period = db.PERIODS[i.options.getString('periode') ?? 'semaine'];
    const since = period.since();
    const ch = db.channels(since, 8);
    const { hours, weekdays } = db.peaks(since);
    const bestHours = hours.map((n, h) => ({ h, n })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 3)
      .map((x) => `${x.h} h – ${(x.h + 1) % 24} h`).join(', ') || '—';
    const days = weekdays.map((n, d) => ({ d, n })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)
      .map((x, k) => `${k + 1}. ${DAYS_FR[x.d]}`).join('\n') || '—';
    const chan = (id) => `<#${id}>`;
    const embed = new EmbedBuilder().setColor(COLOR)
      .setTitle(`📍 Salons & heures de pointe — ${period.label}`)
      .addFields(
        { name: '💬 Salons textuels', value: rankLines(ch.text, (n) => `${n} msg`, 'channel_id', chan), inline: true },
        { name: '🔊 Salons vocaux', value: rankLines(ch.voice, fmtDuration, 'channel_id', chan), inline: true },
        { name: '⏰ Activité par heure (0 h → 23 h)', value: `\`${sparkline(hours)}\`\nHeures de pointe : **${bestHours}**` },
        { name: '📅 Jours les plus actifs', value: days },
      );
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async arrivees(i) {
    const period = db.PERIODS[i.options.getString('periode') ?? 'semaine'];
    const f = db.memberFlow(period.since());
    const solde = f.joins - f.leaves;
    const retention = f.retention === null ? 'pas encore assez de recul'
      : `**${Math.round(f.retention * 100)} %** (sur ${f.retentionBase} arrivée(s) de plus de 7 jours)`;
    const recent = f.byDay.slice(-7).map((d) => `\`${frDate(d.day)}\` +${d.joins} / −${d.leaves}`).join('\n') || '—';
    const embed = new EmbedBuilder().setColor(COLOR)
      .setTitle(`👋 Arrivées & départs — ${period.label}`)
      .addFields(
        { name: '📥 Arrivées', value: `**${f.joins}**`, inline: true },
        { name: '📤 Départs', value: `**${f.leaves}**`, inline: true },
        { name: '⚖️ Solde', value: `**${solde >= 0 ? '+' : ''}${solde}**`, inline: true },
        { name: '🔁 Restés plus de 7 jours', value: retention },
        { name: 'Derniers jours', value: recent },
      )
      .setFooter({ text: `Membres actuels : ${i.guild.memberCount}` });
    return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },

  async serveur(i) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const month = db.totals(db.PERIODS.mois.since());
    const today = db.totals(db.PERIODS.jour.since());
    const chart = new AttachmentBuilder(activityChart(db.dailySeries(30), 'Activité — 30 derniers jours'), { name: 'activite.png' });
    const embed = new EmbedBuilder().setColor(COLOR)
      .setTitle(`📈 ${i.guild.name}`)
      .addFields(
        { name: 'Membres', value: `**${i.guild.memberCount}**`, inline: true },
        { name: 'Boosts', value: `**${i.guild.premiumSubscriptionCount ?? 0}**`, inline: true },
        { name: "Aujourd'hui", value: `${today.messages} msg · ${fmtDuration(today.voice)} vocal · ${today.activeUsers} actifs`, inline: true },
        { name: '30 derniers jours', value: `${month.messages.toLocaleString('fr-FR')} msg · ${fmtDuration(month.voice)} vocal · ${month.activeUsers} membres actifs` },
      )
      .setImage('attachment://activite.png');
    return i.editReply({ embeds: [embed], files: [chart] });
  },

  async hebdo(i, ctx) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await runWeekly(i.guild, ctx, true);
    return i.editReply(res.join('\n') || 'Rien à faire : configure d\'abord un salon ou un rôle avec `/stats config`.');
  },

  async config(i, ctx) {
    const { weekly, activeRole } = ctx.config;
    const warns = [];
    if (i.options.getBoolean('desactiver')) {
      weekly.channelId = '';
      weekly.chartChannelId = '';
      activeRole.roleId = '';
    }
    const channel = i.options.getChannel('salon_hebdo');
    if (channel) weekly.channelId = channel.id;
    const chartChannel = i.options.getChannel('salon_graphique');
    if (chartChannel) weekly.chartChannelId = chartChannel.id;
    const role = i.options.getRole('role_actif');
    if (role) {
      const me = i.guild.members.me;
      if (role.managed || role.id === i.guild.id) return i.reply({ content: 'Ce rôle ne peut pas être attribué.', flags: MessageFlags.Ephemeral });
      if (role.position >= me.roles.highest.position) warns.push(`⚠ Mets mon rôle **au-dessus** de ${role} dans les paramètres du serveur, sinon je ne pourrai pas le donner.`);
      if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) warns.push('⚠ Il me manque la permission **Gérer les rôles**.');
      activeRole.roleId = role.id;
    }
    const threshold = i.options.getInteger('seuil');
    if (threshold) activeRole.threshold = threshold;
    ctx.saveConfig();
    updateActiveRole(i.guild, ctx).catch((err) => console.error('  ✘ Rôle actif :', err.message)); // applique tout de suite
    const lines = [
      `**Classement hebdo** (lundi ${weekly.hour ?? 0} h) : ${weekly.channelId ? `<#${weekly.channelId}>` : 'désactivé'}`,
      `**Rapport + graphique admin** (lundi ${weekly.hour ?? 0} h) : ${weekly.chartChannelId ? `<#${weekly.chartChannelId}>` : 'désactivé'}`,
      `**Rôle « Membre actif »** : ${activeRole.roleId ? `<@&${activeRole.roleId}> dès **${activeRole.threshold} pts** sur 7 jours (vérifié toutes les 10 min)` : 'désactivé'}`,
      ...warns,
    ];
    return i.reply({ content: lines.join('\n'), allowedMentions: { parse: [] }, flags: MessageFlags.Ephemeral });
  },

  async 'compteurs/installer'(i, ctx) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    if (!i.guild.members.me.permissions.has(PermissionFlagsBits.ManageChannels)) {
      return i.editReply('⚠ Il me manque la permission **Gérer les salons**.');
    }
    await installCounters(i.guild, ctx);
    return i.editReply('✅ Salons compteurs créés en haut du serveur. Ils se mettent à jour toutes les 10 minutes.\nTu peux supprimer ceux de l\'ancien bot de stats.');
  },

  async 'compteurs/supprimer'(i, ctx) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    await removeCounters(i.guild, ctx);
    return i.editReply('🗑️ Salons compteurs supprimés.');
  },
};

async function handleStats(interaction, ctx) {
  flushVoice(); // compte aussi les sessions vocales en cours : stats en direct
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand();
  const key = group ? `${group}/${sub}` : sub;
  if (key !== 'moi' && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({
      content: 'Cette commande est réservée aux admins. Tu peux voir tes propres stats avec `/stats moi`.',
      flags: MessageFlags.Ephemeral,
    });
  }
  return handlers[key](interaction, ctx);
}

module.exports = { statsCommand, handleStats };
