# Bot « salon actif »

Toutes les heures, le bot envoie un message invisible dans les salons choisis puis le supprime aussitôt.
Les salons apparaissent alors en blanc (non lus) chez les membres, **sans aucun ping ni notification**.

## Installation

1. Sur https://discord.com/developers/applications : **New Application** → onglet **Bot** → **Reset Token** et copie le token.
2. Copie `.env.example` en `.env` et remplis :
   - `DISCORD_TOKEN` : le token du bot
   - `CLIENT_ID` : l'Application ID (onglet General Information)
   - `GUILD_ID` : l'ID du serveur (clic droit sur l'icône du serveur → Copier l'identifiant).
     Le bot n'agira que sur les salons de ce serveur, et le lien d'invitation affiché au démarrage le présélectionne.
3. Invite le bot sur ton serveur (remplace `TON_CLIENT_ID` par l'Application ID) :
   `https://discord.com/oauth2/authorize?client_id=TON_CLIENT_ID&scope=bot%20applications.commands&permissions=17179945984`
   (Voir les salons + Envoyer des messages + Gérer les messages + Lire l'historique + Gérer les fils, pour les forums)
4. `npm install` puis `npm start`.
5. Sur le serveur, configure les salons avec la commande `/salons` (réservée à ceux qui ont « Gérer le serveur ») :
   - `/salons ajouter salon:#general` : ajoute un salon
   - `/salons retirer salon:#general` : le retire
   - `/salons liste` : affiche les salons configurés
   - `/salons tester` : lance un passage tout de suite
   - `/salons bump` : affiche le dernier bump et l'heure du prochain rappel

   La liste est enregistrée dans `config.json` et conservée au redémarrage.

## Réglages (`config.json`)

| Clé | Rôle |
|---|---|
| `intervalMinutes` | Fréquence des passages (60 = toutes les heures) |
| `deleteDelayMs` | Délai avant suppression du message |
| `delayBetweenChannelsMs` | Pause entre deux salons (anti rate-limit) |
| `runOnStart` | Faire un passage dès le démarrage |
| `channelIds` | Liste des salons à « activer » |

## Forums

Les salons forum marchent aussi : le bot crée un post (titre `forumPostTitle`) puis le supprime.
Si le forum oblige à mettre un tag, le premier tag disponible est utilisé.

## Rappel de bump (`bumpReminder`)

Un bot ne peut pas lancer la commande `/bump` d'un autre bot. Celui-ci repère donc chaque `/bump` réussi
(réponse publique de Disboard) et cale le rappel sur le dernier bump :

1. Quelqu'un fait `/bump` → le bot remercie la personne (sans ping) et indique quand le prochain bump sera possible.
2. `cooldownMinutes` (120) après ce bump → le bot poste le rappel (`message`, avec le rôle `roleId` s'il est rempli).
3. Si personne ne bump, il relance toutes les `repeatMinutes` (60, `0` = jamais), en supprimant l'ancien rappel.

Au démarrage, il relit les 50 derniers messages du salon pour retrouver le dernier bump.
Pour couper le rappel, mets `enabled` à `false`.

## Limites

- Les membres qui ont rendu muet le salon ou la catégorie ne verront pas la pastille.
- Le bot doit tourner en continu (PC allumé ou hébergement).
