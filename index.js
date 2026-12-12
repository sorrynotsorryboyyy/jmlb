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

// En local : config.json du projet. Sur Railway : DATA_DIR=/data (volume), copié depuis config.json au 1er lancement.
const DEFAULT_CONFIG = path.join(__dirname, 'config.json');
const CONFIG_PATH = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'config.json') : DEFAULT_CONFIG;
if (!fs.existsSync(CONFIG_PATH)) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.copyFileSync(DEFAULT_CONFIG, CONFIG_PATH);
  console.log(`Configuration initialisée dans ${CONFIG_PATH}`);
}
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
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
  console.log(`  https://discord.com/oauth2/authorize?client_id=${CLIENT_ID}&scope=bot%20applications.commands&permissions=17179880448${isSet(GUILD_ID) ? `&guild_id=${GUILD_ID}&disable_guild_select=true` : ''}`);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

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
    .setDescription('Lancer un passage maintenant sur tous les salons'));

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
}

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'salons') return;
  if (isSet(GUILD_ID) && interaction.guildId !== GUILD_ID) return;
  try {
    await handleSalons(interaction);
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

// ───────────── Rappel de bump ─────────────

let lastBumpReminder = null;

async function sendBumpReminder() {
  const bump = config.bumpReminder;
  if (!bump?.enabled || !isSnowflake(bump.channelId)) return;
  try {
    const channel = await client.channels.fetch(bump.channelId);
    if (isSet(GUILD_ID) && channel.guildId !== GUILD_ID) throw new Error("salon hors du serveur GUILD_ID");
    if (lastBumpReminder) await lastBumpReminder.delete().catch(() => {}); // évite d'empiler les rappels
    const role = isSnowflake(bump.roleId) ? `<@&${bump.roleId}> ` : '';
    lastBumpReminder = await channel.send({
      content: role + bump.message,
      allowedMentions: { roles: role ? [bump.roleId] : [] },
    });
    console.log(`[${now()}] Rappel de bump envoyé dans ${bump.channelId}`);
  } catch (err) {
    console.error(`  ✘ Rappel de bump : ${err.message}`);
  }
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
  console.log(`Connecté en tant que ${client.user.tag}`);

  try {
    const guild = isSet(GUILD_ID) ? client.guilds.cache.get(GUILD_ID) : null;
    if (isSet(GUILD_ID) && !guild) {
      console.warn(`⚠ Le bot n'est pas (encore) sur le serveur ${GUILD_ID}. Invite-le avec le lien ci-dessus puis relance.`);
    } else if (guild) {
      await guild.commands.set([salonsCommand.toJSON()]); // instantané sur ce serveur
      console.log(`Serveur cible : ${guild.name} — commande /salons enregistrée.`);
    } else {
      await client.application.commands.set([salonsCommand.toJSON()]); // global (peut prendre un peu de temps)
      console.log('Commande /salons enregistrée globalement.');
    }
  } catch (err) {
    console.error('Impossible d\'enregistrer /salons :', err.message);
  }

  console.log(`${config.channelIds.length} salon(s) configuré(s), passages toutes les ${config.intervalMinutes} minute(s).`);

  if (config.runOnStart && config.channelIds.length) pulseAll();
  setInterval(() => { if (config.channelIds.length) pulseAll(); }, config.intervalMinutes * 60 * 1000);

  if (config.bumpReminder?.enabled) {
    console.log(`Rappel de bump toutes les ${config.bumpReminder.intervalMinutes} minute(s).`);
    sendBumpReminder();
    setInterval(sendBumpReminder, config.bumpReminder.intervalMinutes * 60 * 1000);
  }
});

client.login(process.env.DISCORD_TOKEN);
