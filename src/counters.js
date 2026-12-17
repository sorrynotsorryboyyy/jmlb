// Salons vocaux verrouillés qui affichent « 👥・Membres : 311 », etc.
const { ChannelType, PermissionFlagsBits } = require('discord.js');

const COUNTERS = {
  members: (g) => g.memberCount,
  boosts: (g) => g.premiumSubscriptionCount ?? 0,
  voice: (g) => g.voiceStates.cache.filter((vs) => vs.channelId && !vs.member?.user.bot).size,
};

const render = (template, n) => template.replace('{n}', n.toLocaleString('fr-FR'));

async function installCounters(guild, ctx) {
  const cfg = ctx.config.statsCounters;
  await removeCounters(guild, ctx);
  const locked = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.Connect] },
    { id: guild.members.me.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] },
  ];
  const category = await guild.channels.create({
    name: cfg.categoryName, type: ChannelType.GuildCategory, position: 0, permissionOverwrites: locked,
  });
  cfg.categoryId = category.id;
  cfg.channels = {};
  for (const key of Object.keys(COUNTERS)) {
    const value = COUNTERS[key](guild);
    const ch = await guild.channels.create({
      name: render(cfg.names[key], value), type: ChannelType.GuildVoice, parent: category.id, permissionOverwrites: locked,
    });
    cfg.channels[key] = ch.id;
  }
  ctx.saveConfig();
}

async function removeCounters(guild, ctx) {
  const cfg = ctx.config.statsCounters;
  for (const id of [...Object.values(cfg.channels || {}), cfg.categoryId]) {
    if (id) await guild.channels.delete(id).catch(() => {});
  }
  cfg.channels = {};
  cfg.categoryId = '';
  ctx.saveConfig();
}

/** Renomme les salons dont la valeur a changé (Discord limite à 2 renommages / 10 min par salon). */
async function updateCounters(guild, ctx) {
  const cfg = ctx.config.statsCounters;
  // Ancien nom anglais enregistré sur le volume Railway → traduit
  if (cfg.categoryName === '📊 SERVER STATS 📊') { cfg.categoryName = '📊 STATISTIQUES 📊'; ctx.saveConfig(); }
  const category = cfg.categoryId && guild.channels.cache.get(cfg.categoryId);
  if (category && category.name !== cfg.categoryName) {
    await category.setName(cfg.categoryName).catch((err) => console.error(`  ✘ Catégorie stats : ${err.message}`));
  }
  for (const [key, id] of Object.entries(cfg.channels || {})) {
    const ch = guild.channels.cache.get(id);
    if (!ch || !COUNTERS[key]) continue;
    const name = render(cfg.names[key], COUNTERS[key](guild));
    if (ch.name !== name) await ch.setName(name).catch((err) => console.error(`  ✘ Compteur ${key} : ${err.message}`));
  }
}

function setupCounters(client, ctx, getGuild) {
  client.once('clientReady', () => {
    const tick = () => { const g = getGuild(); if (g) updateCounters(g, ctx); };
    tick();
    setInterval(tick, 10 * 60 * 1000);
  });
}

module.exports = { installCounters, removeCounters, updateCounters, setupCounters };
