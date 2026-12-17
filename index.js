require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const {
  Client,
  GatewayIntentBits,
  MessageFlags,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  ChannelFlags,
} = require('discord.js');
const { setupTracking } = require('./src/tracking');
const { setupCounters } = require('./src/counters');
const { setupWeekly } = require('./src/weekly');
const { statsCommand, handleStats } = require('./src/statsCommand');

// En local : config.json du projet. Sur Railway : DATA_DIR=/data (volume), copié depuis config.json au 1er lancement.
const DEFAULT_CONFIG = path.join(__dirname, 'config.json');
const CONFIG_PATH = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'config.json') : DEFAULT_CONFIG;
if (!fs.existsSync(CONFIG_PATH)) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.copyFileSync(DEFAULT_CONFIG, CONFIG_PATH);
  console.log(`Configuration initialisée dans ${CONFIG_PATH}`);
}
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
// Ajoute les nouveaux réglages de config.json (après une mise à jour) sans écraser ceux déjà enregistrés
if (CONFIG_PATH !== DEFAULT_CONFIG) {
  const defaults = JSON.parse(fs.readFileSync(DEFAULT_CONFIG, 'utf8'));
  for (const [key, value] of Object.entries(defaults)) {
    if (!(key in config)) config[key] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value)) if (!(k in config[key])) config[key][k] = v;
    }
  }
}
const isSnowflake = (v) => /^\d{17,20}$/.test(v);
config.channelIds = (config.channelIds || []).filter(isSnowflake); // retire les exemples

const saveConfig = () => fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toLocaleString('fr-FR');

if (!process.env.DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN manquant : crée un fichier .env (voir .env.example).');
  process.exit(1);
}

const { CLIENT_ID, GUILD_ID } = process.env;
const isSet = (v) => v && !v.startsWith('colle_');

if (isSet(CLIENT_ID)) {
  console.log('Lien d\'invitation du bot :');
  console.log(`  https://discord.com/oauth2/authorize?client_id=${CLIENT_ID}&scope=bot%20applications.commands&permissions=17448414224${isSet(GUILD_ID) ? `&guild_id=${GUILD_ID}&disable_guild_select=true` : ''}`);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers, // privilégié : « Server Members Intent » sur le Developer Portal
  ],
});

// ───────────── Stats ─────────────

const getGuild = () => (isSet(GUILD_ID) ? client.guilds.cache.get(GUILD_ID) : client.guilds.cache.first());
const ctx = { client, config, saveConfig, getGuild };
setupTracking(client, isSet(GUILD_ID) ? GUILD_ID : null);
setupCounters(client, ctx, getGuild);
setupWeekly(client, ctx, getGuild);

// ───────────── Commande /salons ─────────────

const FORUM_TYPES = [ChannelType.GuildForum, ChannelType.GuildMedia];
const TEXT_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ...FORUM_TYPES];

const salonsCommand = new SlashCommandBuilder()
  .setName('salons')
  .setDescription('Configurer les salons à rendre « actifs »')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild) // réservé aux admins
  .setDMPermission(false)
  .addSubcommand((sub) => sub
    .setName('ajouter')
    .setDescription('Ajouter un salon à la liste')
    .addChannelOption((o) => o.setName('salon').setDescription('Le salon').addChannelTypes(...TEXT_TYPES).setRequired(true)))
  .addSubcommand((sub) => sub
    .setName('retirer')
    .setDescription('Retirer un salon de la liste')
    .addChannelOption((o) => o.setName('salon').setDescription('Le salon').addChannelTypes(...TEXT_TYPES).setRequired(true)))
  .addSubcommand((sub) => sub
    .setName('liste')
    .setDescription('Voir les salons configurés'))
  .addSubcommand((sub) => sub
    .setName('tester')
    .setDescription('Lancer un passage maintenant sur tous les salons'))
  .addSubcommand((sub) => sub
    .setName('bump')
    .setDescription('Voir le dernier bump et le prochain rappel'));

async function handleSalons(interaction) {
  const ephemeral = { flags: MessageFlags.Ephemeral };
  const sub = interaction.options.getSubcommand();

  if (sub === 'ajouter') {
    const channel = interaction.options.getChannel('salon');
    if (config.channelIds.includes(channel.id)) {
      return interaction.reply({ content: `${channel} est déjà dans la liste.`, ...ephemeral });
    }
    const perms = channel.permissionsFor(interaction.guild.members.me);
    const needed = FORUM_TYPES.includes(channel.type)
      ? ['ViewChannel', 'SendMessages', 'ManageThreads']
      : ['ViewChannel', 'SendMessages', 'ManageMessages'];
    const missing = needed.filter((p) => !perms?.has(p));
    config.channelIds.push(channel.id);
    saveConfig();
    const warn = missing.length ? `\n⚠ Il me manque des permissions dans ce salon : ${missing.join(', ')}` : '';
    return interaction.reply({ content: `✅ ${channel} ajouté (${config.channelIds.length} salon(s) au total).${warn}`, ...ephemeral });
  }

  if (sub === 'retirer') {
    const channel = interaction.options.getChannel('salon');
    if (!config.channelIds.includes(channel.id)) {
      return interaction.reply({ content: `${channel} n'est pas dans la liste.`, ...ephemeral });
    }
    config.channelIds = config.channelIds.filter((id) => id !== channel.id);
    saveConfig();
    return interaction.reply({ content: `🗑️ ${channel} retiré (${config.channelIds.length} salon(s) restant(s)).`, ...ephemeral });
  }

  if (sub === 'liste') {
    const list = config.channelIds.length
      ? config.channelIds.map((id) => `• <#${id}>`).join('\n')
      : 'Aucun salon configuré. Utilise `/salons ajouter`.';
    return interaction.reply({ content: `**Salons activés toutes les ${config.intervalMinutes} min :**\n${list}`, ...ephemeral });
  }

  if (sub === 'tester') {
    if (running) return interaction.reply({ content: 'Un passage est déjà en cours.', ...ephemeral });
    if (!config.channelIds.length) return interaction.reply({ content: 'Aucun salon configuré.', ...ephemeral });
    await interaction.deferReply(ephemeral);
    const results = await pulseAll();
    return interaction.editReply(results.join('\n') || 'Terminé.');
  }

  if (sub === 'bump') {
    const bump = bumpCfg();
    if (!bump.enabled) return interaction.reply({ content: 'Le rappel de bump est désactivé.', ...ephemeral });
    const last = bump.lastBumpAt
      ? `${ts(bump.lastBumpAt)} (${ts(bump.lastBumpAt, 'f')})${bump.lastBumpBy ? ` par <@${bump.lastBumpBy}>` : ''}`
      : 'inconnu';
    const next = nextReminderAt ? `${ts(nextReminderAt)} (${ts(nextReminderAt, 't')})` : 'aucun';
    return interaction.reply({
      content: `**Salon de bump :** <#${bump.channelId}>\n**Dernier bump :** ${last}\n**Prochain rappel :** ${next}`,
      allowedMentions: { parse: [] },
      ...ephemeral,
    });
  }
}

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand() || !['salons', 'stats'].includes(interaction.commandName)) return;
  if (isSet(GUILD_ID) && interaction.guildId !== GUILD_ID) return;
  try {
    if (interaction.commandName === 'stats') await handleStats(interaction, ctx);
    else await handleSalons(interaction);
  } catch (err) {
    console.error('Erreur commande :', err);
    const msg = { content: `Erreur : ${err.message}`, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.editReply(msg).catch(() => {});
    else await interaction.reply(msg).catch(() => {});
  }
});

// ───────────── Envoi + suppression ─────────────

let running = false;

async function pulseChannel(channelId) {
  const channel = await client.channels.fetch(channelId);
  if (!channel) throw new Error('salon introuvable');
  if (isSet(GUILD_ID) && channel.guildId !== GUILD_ID) {
    throw new Error("ce salon n'appartient pas au serveur GUILD_ID, ignoré");
  }

  const message = {
    content: config.messageContent || '​',
    allowedMentions: { parse: [] },              // aucune mention possible
    flags: MessageFlags.SuppressNotifications,   // message silencieux
  };

  // Forum : on crée un post puis on le supprime
  if (FORUM_TYPES.includes(channel.type)) {
    const requireTag = channel.flags?.has(ChannelFlags.RequireTag);
    const thread = await channel.threads.create({
      name: config.forumPostTitle || '📢',
      message,
      appliedTags: requireTag && channel.availableTags.length ? [channel.availableTags[0].id] : [],
    });
    await sleep(config.deleteDelayMs ?? 1000);
    await thread.delete();
    return;
  }

  if (!channel.isTextBased() || typeof channel.send !== 'function') {
    throw new Error("ce n'est pas un salon textuel ni un forum");
  }
  const msg = await channel.send(message);
  await sleep(config.deleteDelayMs ?? 1000);
  await msg.delete();
}

// ───────────── Rappel de bump intelligent ─────────────
// Le bot repère les réponses publiques de Disboard à /bump et programme le rappel
// pile à la fin du délai (2 h par défaut) après le dernier bump réussi.

const DISBOARD_ID = '302050872383242240';
const bumpCfg = () => config.bumpReminder || {};
const cooldownMs = () => (bumpCfg().cooldownMinutes ?? 120) * 60 * 1000;
const ts = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

let reminderTimer = null;
let nextReminderAt = null;
const seenBumpMessages = new Set();

function isBumpMessage(msg) {
  const bump = bumpCfg();
  if (msg.author?.id !== DISBOARD_ID || msg.channelId !== bump.channelId) return false;
  if (!msg.interaction && !msg.interactionMetadata) return false;          // pas une réponse à une commande
  if (msg.interaction && msg.interaction.commandName !== 'bump') return false;
  const text = msg.embeds?.map((e) => `${e.title ?? ''} ${e.description ?? ''}`).join(' ').trim();
  if (text && !/bump (done|effectu)/i.test(text)) return false;          // si l'embed est lisible, on vérifie
  return true;
}

const bumpUserId = (msg) => msg.interactionMetadata?.user?.id ?? msg.interaction?.user?.id ?? null;

async function getBumpChannel() {
  const channel = await client.channels.fetch(bumpCfg().channelId);
  if (isSet(GUILD_ID) && channel.guildId !== GUILD_ID) throw new Error('salon hors du serveur GUILD_ID');
  return channel;
}

async function deleteOldBotMessage(key) {
  const id = bumpCfg()[key];
  if (!id) return;
  try {
    const channel = await getBumpChannel();
    await channel.messages.delete(id);
  } catch { /* déjà supprimé */ }
  delete config.bumpReminder[key];
}

function planReminder(at) {
  clearTimeout(reminderTimer);
  nextReminderAt = at;
  reminderTimer = setTimeout(fireReminder, Math.max(0, at - Date.now()));
  console.log(`[${now()}] Prochain rappel de bump : ${new Date(at).toLocaleString('fr-FR')}`);
}

async function fireReminder() {
  const bump = bumpCfg();
  try {
    const channel = await getBumpChannel();
    await deleteOldBotMessage('lastReminderId');                           // évite d'empiler les rappels
    await deleteOldBotMessage('lastThankId');
    const role = isSnowflake(bump.roleId) ? `<@&${bump.roleId}> ` : '';
    const msg = await channel.send({
      content: role + bump.message,
      allowedMentions: { roles: role ? [bump.roleId] : [] },
    });
    config.bumpReminder.lastReminderId = msg.id;
    saveConfig();
    console.log(`[${now()}] Rappel de bump envoyé`);
  } catch (err) {
    console.error(`  ✘ Rappel de bump : ${err.message}`);
  }
  const repeat = bump.repeatMinutes ?? 60;                                  // personne n'a bump → on relance
  if (repeat > 0) planReminder(Date.now() + repeat * 60 * 1000);
  else { clearTimeout(reminderTimer); nextReminderAt = null; }
}

async function onBump(msg) {
  if (seenBumpMessages.has(msg.id)) return;
  seenBumpMessages.add(msg.id);
  const bump = config.bumpReminder;
  bump.lastBumpAt = msg.createdTimestamp;
  bump.lastBumpBy = bumpUserId(msg);
  console.log(`[${now()}] Bump détecté${bump.lastBumpBy ? ` (par ${bump.lastBumpBy})` : ''}`);

  await deleteOldBotMessage('lastReminderId');                             // le rappel n'a plus lieu d'être
  await deleteOldBotMessage('lastThankId');
  if (bump.thankMessage !== false) {
    try {
      const who = bump.lastBumpBy ? ` <@${bump.lastBumpBy}>` : '';
      const thank = await msg.channel.send({
        content: `✅ Merci${who} pour le bump ! Prochain bump possible ${ts(bump.lastBumpAt + cooldownMs())}.`,
        allowedMentions: { parse: [] },                                     // pas de ping
        flags: MessageFlags.SuppressNotifications,
      });
      bump.lastThankId = thank.id;
    } catch (err) {
      console.error(`  ✘ Message de remerciement : ${err.message}`);
    }
  }
  saveConfig();
  planReminder(bump.lastBumpAt + cooldownMs());
}

client.on('messageCreate', (msg) => { if (bumpCfg().enabled && isBumpMessage(msg)) onBump(msg); });
client.on('messageUpdate', (_old, msg) => { if (bumpCfg().enabled && isBumpMessage(msg)) onBump(msg); });

async function startBumpReminder() {
  const bump = bumpCfg();
  if (!bump.enabled || !isSnowflake(bump.channelId)) return;
  // Retrouve le dernier bump dans l'historique (utile au 1er lancement ou après une coupure)
  try {
    const channel = await getBumpChannel();
    const messages = await channel.messages.fetch({ limit: 50 });
    const last = messages.filter(isBumpMessage).first();
    if (last && last.createdTimestamp > (bump.lastBumpAt ?? 0)) {
      config.bumpReminder.lastBumpAt = last.createdTimestamp;
      config.bumpReminder.lastBumpBy = bumpUserId(last);
      saveConfig();
    }
    for (const m of messages.filter(isBumpMessage).values()) seenBumpMessages.add(m.id);
  } catch (err) {
    console.error(`  ✘ Lecture de l'historique du salon de bump : ${err.message}`);
  }
  const lastAt = config.bumpReminder.lastBumpAt;
  console.log(lastAt
    ? `Dernier bump : ${new Date(lastAt).toLocaleString('fr-FR')}`
    : 'Aucun bump trouvé dans l\'historique.');
  planReminder(lastAt ? lastAt + cooldownMs() : Date.now());
}

async function pulseAll() {
  if (running) return [];
  running = true;
  const results = [];
  console.log(`[${now()}] Activation de ${config.channelIds.length} salon(s)...`);

  for (const id of [...config.channelIds]) {
    try {
      await pulseChannel(id);
      results.push(`✔ <#${id}>`);
      console.log(`  ✔ ${id} : message envoyé puis supprimé`);
    } catch (err) {
      results.push(`✘ <#${id}> : ${err.message}`);
      console.error(`  ✘ Salon ${id} : ${err.message}`);
    }
    await sleep(config.delayBetweenChannelsMs ?? 1500);
  }

  running = false;
  return results;
}

// ───────────── Démarrage ─────────────

client.once('clientReady', async () => {
  const commands = [salonsCommand.toJSON(), statsCommand.toJSON()];
  console.log(`Connecté en tant que ${client.user.tag}`);

  try {
    const guild = isSet(GUILD_ID) ? client.guilds.cache.get(GUILD_ID) : null;
    if (isSet(GUILD_ID) && !guild) {
      console.warn(`⚠ Le bot n'est pas (encore) sur le serveur ${GUILD_ID}. Invite-le avec le lien ci-dessus puis relance.`);
    } else if (guild) {
      await guild.commands.set(commands); // instantané sur ce serveur
      console.log(`Serveur cible : ${guild.name} — commandes /salons et /stats enregistrées.`);
    } else {
      await client.application.commands.set(commands); // global (peut prendre un peu de temps)
      console.log('Commandes /salons et /stats enregistrées globalement.');
    }
  } catch (err) {
    console.error('Impossible d\'enregistrer les commandes :', err.message);
  }

  console.log(`${config.channelIds.length} salon(s) configuré(s), passages toutes les ${config.intervalMinutes} minute(s).`);

  if (config.runOnStart && config.channelIds.length) pulseAll();
  setInterval(() => { if (config.channelIds.length) pulseAll(); }, config.intervalMinutes * 60 * 1000);

  startBumpReminder();
});

client.login(process.env.DISCORD_TOKEN);
