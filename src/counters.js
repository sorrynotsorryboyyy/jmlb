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

// ───────────── Mise à jour quasi en direct ─────────────
// Discord n'autorise que 2 renommages par salon toutes les 10 minutes. Le bot réagit à chaque
// changement, utilise ses 2 renommages dès qu'ils sont libres, et programme le suivant sinon :
// jamais bloqué par Discord, et le compteur finit toujours sur la bonne valeur.

const WINDOW = 10 * 60 * 1000 + 15 * 1000; // 10 min + marge
const state = new Map(); // channelId → { renames: [timestamps], timer, busy }

function refreshChannel(guild, ctx, key, id) {
  const st = state.get(id) ?? state.set(id, { renames: [], timer: null, busy: false }).get(id);
  if (st.busy || st.timer) return; // un renommage est en cours ou déjà programmé (il relira la valeur)
  const ch = guild.channels.cache.get(id);
  if (!ch || !COUNTERS[key]) return;
  const name = render(ctx.config.statsCounters.names[key], COUNTERS[key](guild));
  if (ch.name === name) return;
  const t = Date.now();
  st.renames = st.renames.filter((x) => t - x < WINDOW);
  if (st.renames.length < 2) {
    st.busy = true;
    st.renames.push(t);
    ch.setName(name)
      .catch((err) => console.error(`  ✘ Compteur ${key} : ${err.message}`))
      .finally(() => { st.busy = false; refreshChannel(guild, ctx, key, id); }); // la valeur a pu changer entre-temps
  } else {
    st.timer = setTimeout(() => { st.timer = null; refreshChannel(guild, ctx, key, id); }, st.renames[0] + WINDOW - t);
  }
}

async function updateCounters(guild, ctx) {
  const cfg = ctx.config.statsCounters;
  // Ancien nom anglais enregistré sur le volume Railway → traduit
  if (cfg.categoryName === '📊 SERVER STATS 📊') { cfg.categoryName = '📊 STATISTIQUES 📊'; ctx.saveConfig(); }
  const category = cfg.categoryId && guild.channels.cache.get(cfg.categoryId);
  if (category && category.name !== cfg.categoryName) {
    await category.setName(cfg.categoryName).catch((err) => console.error(`  ✘ Catégorie stats : ${err.message}`));
  }
  for (const [key, id] of Object.entries(cfg.channels || {})) refreshChannel(guild, ctx, key, id);
}

function setupCounters(client, ctx, getGuild) {
  let debounce = null;
  // Petit délai de 3 s pour regrouper les changements rapprochés (plusieurs personnes qui arrivent ensemble)
  const request = () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { const g = getGuild(); if (g) updateCounters(g, ctx); }, 3000);
  };
  client.on('voiceStateUpdate', (o, n) => { if (o.channelId !== n.channelId) request(); });
  client.on('guildMemberAdd', request);
  client.on('guildMemberRemove', request);
  client.on('guildUpdate', request); // boosts
  client.once('clientReady', () => {
    request();
    setInterval(request, 5 * 60 * 1000); // filet de sécurité
  });
}

module.exports = { installCounters, removeCounters, updateCounters, setupCounters };
