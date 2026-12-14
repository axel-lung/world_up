# Les histoires de monuments

Des vidéos verticales d'un peu plus d'une minute (la durée minimale pour que TikTok paie), publiées à l'identique sur TikTok, Instagram et YouTube. Chacune raconte un monument choisi par la Mission Patrimoine, la série « Patrimoine en péril » du jeu.

## Fabriquer un épisode

1. Le texte, les plans et les sources sont dans `<épisode>/story.md`, les images dans `<épisode>/images/`.
2. `node marketing/stories/render.mjs 01-la-punta --stills` : une image par plan, pour vérifier les cadrages.
3. `node marketing/stories/render.mjs 01-la-punta` : la vidéo, dans `<épisode>/out/`, avec les sous-titres et la musique en fond. Il faut ffmpeg (`winget install Gyan.FFmpeg`, ou son chemin dans la variable `FFMPEG`).
4. Enregistrer la voix par-dessus, dans CapCut ou TikTok, en lisant le texte de `story.md`. Si un plan est trop court, changer sa durée et refaire la vidéo.

La musique, `marketing/tiktok-music/world-up-histoire-voix-off.wav`, est calée sur l'épisode 1 (86 s). Un épisode d'une autre durée demande sa propre version, dans `generate.mjs`.

## Règles

- **« Choisi par la Mission Patrimoine » ne veut pas dire « en ruine »** : notre liste va de 2018 à 2026, et certains monuments sont déjà sauvés. Vérifier l'état actuel avant d'écrire « menacé ».
- **Deux sources** pour chaque fait fort. Quand elles se contredisent, ne pas citer le chiffre.
- **Images** : domaine public, CC0 ou CC BY (auteur cité à l'image et dans la publication), ou les nôtres. Pas de CC BY-SA sans avis juridique.
- **Une vraie voix et un vrai montage par épisode** : YouTube ne paie pas les diaporamas fabriqués à la chaîne.
- **Finir par une question**, pas par une publicité. Le jeu n'apparaît que par son logo.

## Les dix premiers

| N° | Monument | L'histoire | État |
| --- | --- | --- | --- |
| 1 | Château de la Punta (Corse-du-Sud) | Un morceau du palais des Tuileries, acheté par la famille de l'ennemi de Napoléon | Vidéo faite, voix à enregistrer |
| 2 | Fosse Dionne (Yonne) | Une source en ville dont personne ne connaît le bout | Script prêt |
| 3 | Fort Boyard (Charente-Maritime) | Un fort dépassé dès sa construction, que la mer ronge | Script prêt |
| 4 | Caves des Mousseaux (Maine-et-Loire) | Trois cents personnages sculptés sous terre, par on ne sait qui | À écrire |
| 5 | Habitation Zévallos (Guadeloupe) | Une maison en kit arrivée par accident | À écrire |
| 6 | Maternité suisse d'Elne (Pyrénées-Orientales) | Près de 600 bébés sauvés des camps | À écrire |
| 7 | Fort du Portalet (Pyrénées-Atlantiques) | Vichy y enferme Blum et Daladier, puis Pétain y est enfermé à son tour | À écrire |
| 8 | Abbaye d'Aubazine (Corrèze) | L'orphelinat de Coco Chanel, et les vitraux qui auraient inspiré son logo | À écrire |
| 9 | Marégraphe de Marseille (Bouches-du-Rhône) | La maison qui fixe l'altitude zéro de la France | À écrire |
| 10 | Viaduc des Fades (Puy-de-Dôme) | Un géant de fer sans trains | À écrire |
