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
   `https://discord.com/oauth2/authorize?client_id=TON_CLIENT_ID&scope=bot%20applications.commands&permissions=17448414224`
   (Voir les salons + Envoyer des messages + Gérer les messages + Lire l'historique + Gérer les fils
   + Gérer les salons et Joindre des fichiers pour les stats + Gérer les rôles pour le rôle « Membre actif »)
   Dans l'onglet **Bot** du Developer Portal, active aussi **Server Members Intent** (arrivées / départs).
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

## Stats (`/stats`)

Le bot compte les messages (sans lire leur contenu), le temps passé en vocal et les arrivées / départs.
Les données sont dans `stats.db` (sur le volume `/data` sur Railway) et démarrent à la mise en place du bot.
Le temps vocal ne compte que quand on est au moins 2 humains dans un salon (hors salon AFK).

| Commande | Qui | Effet |
|---|---|---|
| `/stats moi` | tout le monde | Sa propre fiche |
| `/stats membre @x` | admins | Fiche d'un membre : messages, vocal, rang, salon préféré, dernière activité |
| `/stats top type periode` | admins | Top 10 messages ou vocal (jour, 7 j, 30 j, total) |
| `/stats salons periode` | admins | Salons les plus actifs, heures et jours de pointe |
| `/stats arrivees periode` | admins | Arrivées, départs, solde, % restés plus de 7 jours |
| `/stats serveur` | admins | Résumé + graphique des 30 derniers jours |
| `/stats compteurs installer` / `supprimer` | admins | Salons compteurs Membres / Boosts / En vocal (quasi en direct, limite Discord : 2 renommages / 10 min) |
| `/stats config` | admins | Salon du Top 10 hebdo, salon admin du rapport + graphique, rôle « Membre actif » et son seuil de points |
| `/stats hebdo` | admins | Poster le classement et mettre à jour le rôle tout de suite |

Chaque lundi à minuit (heure de Paris), le bot poste le Top 10 des membres de la semaine écoulée (lundi → dimanche)
dans le salon public, et le rapport + graphique dans le salon admin.

Rôle « Membre actif » : donné en direct (vérifié toutes les 10 min) dès qu'un membre atteint le seuil de points
(`threshold`, 50 par défaut) sur les 7 derniers jours, et retiré quand il repasse en dessous.
1 point par message + 1 point par 5 min de vocal. Le rôle du bot doit être placé au-dessus de ce rôle. Les noms des compteurs se changent dans `statsCounters.names` (`{n}` = la valeur).

## Limites

- Les membres qui ont rendu muet le salon ou la catégorie ne verront pas la pastille.
- Le bot doit tourner en continu (PC allumé ou hébergement).
