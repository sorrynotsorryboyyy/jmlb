// Suivi de l'activité : messages, temps vocal, arrivées / départs. Aucun contenu de message n'est lu.
const db = require('./db');

const sessions = new Map(); // userId → { channelId, since }

/**
 * Recalcule qui « compte » en vocal : pas un bot, pas dans le salon AFK,
 * et au moins 2 humains dans le salon (anti-farm en restant seul).
 */
function syncVoice(guild) {
  const humans = new Map(); // channelId → [userId]
  for (const vs of guild.voiceStates.cache.values()) {
    if (!vs.channelId || vs.channelId === guild.afkChannelId || vs.member?.user.bot) continue;
    if (!humans.has(vs.channelId)) humans.set(vs.channelId, []);
    humans.get(vs.channelId).push(vs.id);
  }
  const eligible = new Map();
  for (const [channelId, users] of humans) {
    if (users.length >= 2) for (const u of users) eligible.set(u, channelId);
  }

  const t = Date.now();
  for (const [userId, s] of sessions) {
    if (eligible.get(userId) !== s.channelId) {
      db.addVoice(userId, s.channelId, s.since, t);
      sessions.delete(userId);
    }
  }
  for (const [userId, channelId] of eligible) {
    if (!sessions.has(userId)) sessions.set(userId, { channelId, since: t });
  }
}

/** Écrit en base les sessions en cours (appelé régulièrement et à l'arrêt). */
function flushVoice() {
  const t = Date.now();
  for (const [userId, s] of sessions) {
    db.addVoice(userId, s.channelId, s.since, t);
    s.since = t;
  }
}

function setupTracking(client, guildId) {
  const ours = (guild) => guild && (!guildId || guild.id === guildId);

  client.on('messageCreate', (msg) => {
    if (!ours(msg.guild) || msg.author.bot || msg.system || msg.webhookId) return;
    // Un message dans un fil compte pour le salon parent (plus lisible dans les classements)
    const channelId = msg.channel.isThread() ? msg.channel.parentId : msg.channelId;
    db.addMessage(msg.author.id, channelId, msg.createdTimestamp);
  });

  client.on('voiceStateUpdate', (_old, now) => { if (ours(now.guild)) syncVoice(now.guild); });

  client.on('guildMemberAdd', (m) => { if (ours(m.guild) && !m.user.bot) db.addMemberEvent(m.id, 'join'); });
  client.on('guildMemberRemove', (m) => { if (ours(m.guild) && !m.user.bot) db.addMemberEvent(m.id, 'leave'); });

  client.once('clientReady', () => {
    for (const g of client.guilds.cache.values()) if (ours(g)) syncVoice(g); // reprend ceux déjà en vocal
    setInterval(flushVoice, 5 * 60 * 1000);
  });

  const stop = () => { flushVoice(); process.exit(0); };
  process.once('SIGTERM', stop); // Railway envoie SIGTERM avant un redéploiement
  process.once('SIGINT', stop);
}

module.exports = { setupTracking, flushVoice };
