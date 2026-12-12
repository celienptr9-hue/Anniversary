# La fête — site d'anniversaire

Site de fête synchronisé pour le bar, les arrivées, le jeu musical et le vote des prochaines activités. Les données restent dans `data.json` sur le serveur.

## Démarrer

Prérequis : Node.js 18 ou plus récent.

```powershell
npm.cmd start
```

Le site sera disponible sur `http://localhost:3000`. Pour rejoindre depuis un téléphone connecté au même Wi-Fi, ouvre `http://ADRESSE-IP-DE-L-ORDINATEUR:3000` (autorise Node.js dans le pare-feu Windows si demandé).

## Comptes

- Chaque personne choisit « Nouveau compte » ou « Connexion », puis saisit son prénom et un code à 4 chiffres. Le code se change à tout moment dans le menu du compte (rond avec l'initiale, en haut à droite) → « Changer mon code ».
- Le nom `ADMIN` est réservé à l'organisateur. Code initial : `2468` (ou la valeur de `ADMIN_PIN` si elle est définie au premier démarrage). Change-le dans le menu du compte → « Changer mon code » (4 chiffres, comme pour les invités). Il est ensuite stocké haché dans `data.json`.
- Code ADMIN oublié : démarre une fois avec `$env:RESET_ADMIN_PASSWORD = "1234"` (4 chiffres) puis `npm.cmd start`, et retire la variable ensuite.
- Dans « Comptes », ADMIN peut vérifier les comptes ou supprimer ceux qui ne sont pas reconnus. Les codes sont stockés sous forme de hachage et jamais affichés.
- Dans « Les arrivées », ADMIN ajoute les personnes à la liste et les réordonne avec les flèches.

## Bar, jeu et activités

- ADMIN peut mettre chaque boisson en stock ou en rupture depuis la carte du bar. Le serveur vérifie aussi le stock au moment de la commande.
- Les invités commandent au bar. ADMIN voit et met à jour toutes les commandes.
- ADMIN lance la chanson mystère et révèle les réponses quand tout le monde a deviné.
- ADMIN ajoute des activités. Chaque compte vote pour une activité à la fois ; ADMIN voit les résultats et désigne la prochaine.

Le serveur doit rester démarré pendant la fête. Après un redémarrage, les invités devront se reconnecter.
