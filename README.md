# La fête — site d'anniversaire

Site de fête synchronisé pour le bar, les arrivées, le jeu musical et le vote des prochaines activités. Les données restent dans `data.json` sur le serveur.

## Démarrer

Prérequis : Node.js 18 ou plus récent.

Dans PowerShell, choisis le PIN à 4 chiffres du compte ADMIN puis démarre le site :

```powershell
$env:ADMIN_PIN = "1357"
npm.cmd start
```

Remplace `1357` par ton PIN à 4 chiffres. Sans configuration, le PIN ADMIN est `2468`. L'ancien paramètre `HOST_PIN` reste accepté en remplacement de `ADMIN_PIN`. Change le PIN avant de rendre le site accessible à d'autres personnes.

Le site sera disponible sur `http://localhost:3000`. Pour rejoindre depuis un téléphone connecté au même Wi-Fi, ouvre `http://ADRESSE-IP-DE-L-ORDINATEUR:3000` (autorise Node.js dans le pare-feu Windows si demandé).

## Comptes

- À l'ouverture, chaque personne choisit « Créer un compte » ou « Se connecter », puis saisit son nom et un PIN à 4 chiffres.
- Le nom `ADMIN` est réservé à l'organisateur. Connecte-toi avec ce nom et le PIN configuré ci-dessus.
- Dans « Comptes », ADMIN peut vérifier les comptes ou supprimer ceux qui ne sont pas reconnus. Le PIN des invités est stocké sous forme de hachage et n'est jamais affiché.
- Dans « Les arrivées », ADMIN ajoute les personnes à la liste et les réordonne avec les flèches. « Comptes » permet aussi de trier la liste selon cet ordre.

## Bar, jeu et activités

- ADMIN peut ajouter des boissons avec un nom, une description et un emoji, puis les mettre en stock ou en rupture depuis la carte du bar. Les nouvelles boissons sont immédiatement disponibles. Les invités voient les boissons en rupture, sans pouvoir les commander; le serveur vérifie aussi le stock au moment de la commande.
- Les invités commandent au bar. ADMIN voit et met à jour toutes les commandes.
- ADMIN lance la chanson mystère et révèle les réponses quand tout le monde a deviné.
- ADMIN ajoute des activités dans « Activités ». Chaque compte peut voter pour une activité à la fois et déplacer son vote. ADMIN voit les résultats et peut désigner la prochaine activité.

Le serveur doit rester démarré et accessible pendant la fête. Après un redémarrage du serveur, les invités devront se reconnecter. Pour des invités hors du réseau Wi-Fi, héberge le serveur sur un service acceptant Node.js et configure `ADMIN_PIN`.
