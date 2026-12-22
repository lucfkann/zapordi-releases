# Zapordi

*La télécommande de ton ordi, sur ton téléphone.*

Mets une vidéo en pause, règle le volume, change de fenêtre, vois l'écran du PC et envoie des fichiers, depuis un téléphone Android ou un iPhone.

## Sur le PC

**[Télécharger l'installateur pour Windows](https://github.com/lucfkann/zapordi-releases/releases/latest/download/Installer-Zapordi.exe)**

1. Ouvre `Installer-Zapordi.exe`. Si Windows affiche un avertissement, choisis « Informations complémentaires », puis « Exécuter quand même ».
2. Clique sur « Installer ». Zapordi télécharge et installe aussi [Tailscale](https://tailscale.com), la liaison privée et chiffrée entre le PC et le téléphone. Accepte la demande d'autorisation de Windows.
3. Connecte-toi à Tailscale (gratuit) dans la page qui s'ouvre. Le QR code apparaît ensuite.

## Sur le téléphone

1. Installe Tailscale ([Android](https://play.google.com/store/apps/details?id=com.tailscale.ipn), [iPhone](https://apps.apple.com/app/tailscale/id1470499037)) et connecte-toi avec le même compte que sur le PC.
2. Android (7 ou plus récent) : **[télécharge Zapordi.apk](https://github.com/lucfkann/zapordi-releases/releases/latest/download/Zapordi.apk)**, ouvre-le, autorise l'installation, puis scanne le QR code depuis l'application.
3. iPhone : scanne le QR code avec l'appareil photo, puis ajoute la page à l'écran d'accueil.

La télécommande marche ensuite partout, en Wi-Fi comme en 4G/5G.

Pour le retirer : Paramètres de Windows, Applications, Zapordi, Désinstaller.

Une [version sans installation](https://github.com/lucfkann/zapordi-releases/releases/latest/download/Zapordi.zip) existe aussi : extrais le zip, puis ouvre `Zapordi.exe`. Zapordi peut alors s'afficher dans le navigateur plutôt que dans sa fenêtre.

Tailscale est un logiciel indépendant, qui se retire séparément.

Ensuite, Zapordi propose lui-même ses mises à jour, et ne télécharge que ce qui a changé.

La police Rubik est sous licence SIL Open Font License 1.1. La lecture du QR code sur Android utilise ZXing, sous licence Apache 2.0. Les licences des bibliothèques utilisées sont dans `_internal/licences`.
