<p align="center"><img src="assets/logo.png" alt="OneHub Logo" width="96" /></p>

# OneHub

> **Fork notice**: OneHub is a fork and independent branch of MCPHub, now maintained and developed separately. All subsequent project links below point to OneHub.

> Une passerelle et un plan de contrôle MCP open source et auto-hébergés pour connecter, contrôler et exploiter des serveurs MCP.

[![CI](https://github.com/ljq29/onehub/actions/workflows/ci.yml/badge.svg)](https://github.com/ljq29/onehub/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@ljq29/onehub)](https://www.npmjs.com/package/@ljq29/onehub)
[![GHCR](https://img.shields.io/badge/ghcr.io-ljq29%2Fonehub-blue)](https://github.com/ljq29/onehub/pkgs/container/onehub)
[![License](https://img.shields.io/github/license/ljq29/onehub)](LICENSE)
[![Discord](https://img.shields.io/badge/discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/2BJehJZVH5)
[![GitHub stars](https://img.shields.io/github/stars/ljq29/onehub?style=social)](https://github.com/ljq29/onehub/stargazers)

[English](README.md) | Français | [中文版](README.zh.md) | [日本語](README.ja.md) | [Русский](README.ru.md) | [Tiếng Việt](README.vi.md)

OneHub offre une manière unifiée de connecter et de gérer plusieurs serveurs MCP, de les organiser en groupes, de contrôler les accès et d'exposer des points de terminaison MCP stables aux clients tels que Claude Code, Cursor, Cherry Studio, OpenWebUI et autres applications compatibles MCP.

![Aperçu du tableau de bord](assets/dashboard.fr.png)

## 🌐 Démo en direct et Documentation

- **Site web** : [onehub.app](https://www.onehub.app/)
- **Documentation** : [docs.onehub.app](https://docs.onehub.app/)
- **Environnement de démo** : [demo.onehub.app](https://demo.onehub.app/)
- **Édition entreprise** : [OneHub Enterprise](https://www.onehub.app/pricing)

## 🚀 Fonctionnalités

### Connecter une fois, exposer partout

- **Routage intelligent** ⭐ - Découverte d'outils propulsée par IA utilisant la recherche sémantique vectorielle ([En savoir plus](https://docs.onehub.app/features/smart-routing))
- **Mode Code** - Option du routage intelligent : le modèle écrit un court script JavaScript qui recherche et appelle des outils dans un bac à sable et ne renvoie que le résultat final, réduisant les allers-retours et les tokens ([En savoir plus](https://docs.onehub.app/features/code-mode))
- **Passerelle MCP unifiée** - Exposez tous les serveurs connectés via des points de terminaison MCP stables, avec des routes pour les groupes et les serveurs individuels
- **Alias et routage des serveurs** - Définissez des alias et routez les clients vers tous les serveurs, des groupes, un serveur individuel ou le routage intelligent
- **Prise en charge SSE / Streamable HTTP / stdio** - Connectez des serveurs MCP locaux et distants via les transports pris en charge
- **Mise en attente de fichiers** - Permet aux outils stdio de recevoir une copie téléversée d'un fichier client ou d'écrire un résultat que le hub sert en téléchargement à usage unique ([En savoir plus](docs/features/file-staging.mdx))
- **Compétences via MCP** - Importez des compétences dans le tableau de bord et publiez-les pour les clients MCP compatibles ([En savoir plus](docs/features/skills.mdx))
- **Configuration à chaud** - Ajoutez, supprimez ou mettez à jour les serveurs sans temps d'arrêt

### Contrôler les accès et les identifiants

- **Identifiants personnels** ⭐ - Associez une clé par utilisateur à un serveur partagé, avec stockage chiffré et processus stdio isolés ([En savoir plus](docs/features/per-user-credentials.mdx))
- **Authentification et contrôle d'accès** - Utilisez OAuth 2.0, des bearer keys, des clés d'accès (passkeys) et la visibilité des serveurs ou groupes pour gérer les accès
- **Support OAuth 2.0** ⭐ - Modes client et serveur pour une authentification sécurisée ([En savoir plus](https://docs.onehub.app/features/oauth))
- **Connexion sociale** - Support de connexion GitHub et Google via Better Auth (nécessite le mode Base de données)
- **Gestion des serveurs et des groupes** - Organisez les serveurs en groupes, gérez leur visibilité et contrôlez l'exposition des Tools, Prompts et Resources

### Exploiter en confiance

- **Journaux et observabilité** - Consultez l'activité des appels d'outils, l'état des requêtes, la latence et les journaux des serveurs
- **Vérifications de santé** - Surveillez la santé des connexions et l'état des serveurs depuis un même endroit
- **Tableau de bord Web** - Gérez la configuration et le fonctionnement des serveurs depuis un navigateur
- **Compression des résultats d'outils** - Réduisez automatiquement les grands résultats texte avant qu'ils n'atteignent les clients
- **Mode Base de données** - Stockez la configuration dans PostgreSQL pour les environnements de production ([En savoir plus](https://docs.onehub.app/configuration/database-configuration))
- **Plusieurs réplicas** - Partagez la configuration PostgreSQL avec affinité des sessions et reconnexion après panne ([Guide](https://docs.onehub.app/configuration/replicas))
- **Prêt pour Docker** - Déployez instantanément avec la configuration conteneurisée

## 🔧 Démarrage rapide

### Prérequis

- **Docker** (recommandé) — le moyen le plus rapide d'exécuter OneHub ; toutes les commandes ci-dessous l'utilisent
- **Node.js** `>=22.0.0` et **pnpm** `10.34.9` — uniquement pour exécuter depuis les sources ou développer localement (voir [Développement local](#développement-local))

### Démarrer avec Docker

```bash
docker run -p 3000:3000 -v ./data:/app/data ghcr.io/ljq29/onehub
```

Ouvrez `http://localhost:3000` et connectez-vous avec le nom d'utilisateur `admin`. Au premier lancement, si la variable d'environnement `ADMIN_PASSWORD` n'est pas définie, un mot de passe aléatoire est généré et affiché dans les logs du serveur.

La configuration, les utilisateurs et les identifiants persistent dans `./data` par défaut.

Avec vos propres serveurs ? Avant le premier lancement, créez `data/mcp_settings.json` (voir [Configuration](#configuration)). Ensuite, ajoutez des serveurs dans le tableau de bord ou modifiez le fichier existant et redémarrez OneHub.

### Configuration

Avant le premier lancement, créez `data/mcp_settings.json` :

```json
{
  "mcpServers": {
    "time": {
      "command": "npx",
      "args": ["-y", "time-mcp"]
    },
    "fetch": {
      "command": "uvx",
      "args": ["mcp-server-fetch"]
    }
  }
}
```

📖 Consultez le [Guide de configuration](https://docs.onehub.app/configuration/mcp-settings) pour les options complètes incluant OAuth, les variables d'environnement, et plus.

### Déploiement avec Docker

Voir [Démarrer avec Docker](#démarrer-avec-docker) pour la commande prête à copier. Gardez `./data` monté pour conserver la configuration, les utilisateurs et les identifiants après la recréation du conteneur.

Deux variantes d'image sont publiées sous `ghcr.io/ljq29/onehub` :

- **`latest`** — l'image par défaut. Inclut Node.js/pnpm, Python, uv/uvx, Git et les outils de compilation. Couvre la plupart des serveurs MCP.
- **`latest-full`** — l'image étendue. Ajoute la chaîne d'outils Rust (Cargo/rustc), Docker Engine, et les navigateurs Playwright (Chrome + Firefox, amd64 uniquement). À utiliser pour les serveurs Rust ou les workflows conteneur-dans-conteneur. Téléchargement plus volumineux.

Voir [Configuration Docker](https://docs.onehub.app/configuration/docker-setup) pour les options de build et la configuration Docker-in-Docker.

### Accéder au tableau de bord

Ouvrez `http://localhost:3000` (voir [Démarrer avec Docker](#démarrer-avec-docker) pour la connexion). Vous pouvez également prédéfinir le mot de passe :

```bash
# Docker : définir le mot de passe admin via une variable d'environnement
docker run -p 3000:3000 -v ./data:/app/data -e ADMIN_PASSWORD=your-secure-password ghcr.io/ljq29/onehub
```

> **Conseil :** Changez le mot de passe admin après la première connexion pour plus de sécurité.

> **Mode headless :** définissez `DISABLE_WEB=true` pour ne plus servir l'interface web intégrée et exécuter OneHub uniquement avec le backend/API et les endpoints MCP. C'est utile si vous gérez directement les serveurs via `mcp_settings.json`.

### Connecter les clients IA

Connectez les clients IA (Claude Desktop, Cursor, etc.) via :

```
http://localhost:3000/mcp           # Tous les serveurs
http://localhost:3000/mcp/{group}   # Groupe spécifique
http://localhost:3000/mcp/{server}  # Serveur spécifique
http://localhost:3000/mcp/$smart    # Routage intelligent
http://localhost:3000/mcp/$smart/{group}  # Routage intelligent dans un groupe
```

Définissez `SMART_ROUTING_PATH=my_smart` pour utiliser `/mcp/my_smart` et `/mcp/my_smart/{group}` sans `$`. Redémarrez pour appliquer ; `/mcp/$smart` reste disponible. Ajoutez `BASE_PATH` avant `/mcp` si configuré. Le segment ne doit correspondre à aucun nom de serveur, nom de groupe ou identifiant de groupe existant.

> **Note de sécurité** : Les points de terminaison MCP nécessitent une authentification par défaut pour éviter toute exposition accidentelle. Pour autoriser l'accès MCP sans authentification, désactivez **Activer l'authentification Bearer** dans la section Clés. **Ignorer l'authentification** n'affecte que la connexion au tableau de bord. À utiliser uniquement dans des environnements de confiance.

📖 Consultez la [Référence API](https://docs.onehub.app/api-reference) pour la documentation détaillée des points de terminaison.

## 📚 Documentation

| Sujet                                                                                 | Description                                 |
| ------------------------------------------------------------------------------------- | ------------------------------------------- |
| [Démarrage rapide](https://docs.onehub.app/quickstart)                               | Commencez en 5 minutes                      |
| [Configuration](https://docs.onehub.app/configuration/mcp-settings)                  | Options de configuration du serveur MCP     |
| [Mode Base de données](https://docs.onehub.app/configuration/database-configuration) | Configuration PostgreSQL pour la production |
| [OAuth](https://docs.onehub.app/features/oauth)                                      | Configuration client et serveur OAuth 2.0   |
| [Routage intelligent](https://docs.onehub.app/features/smart-routing)                | Découverte d'outils propulsée par IA        |
| [Mode Code](https://docs.onehub.app/features/code-mode)                              | Orchestration d'outils en bac à sable JS    |
| [Guide CLI](https://docs.onehub.app/features/cli)                                 | Gérer et appeler le hub depuis un terminal  |
| [Configuration Docker](https://docs.onehub.app/configuration/docker-setup)           | Guide de déploiement Docker                 |

## 🧑‍💻 Développement local

```bash
git clone https://github.com/ljq29/onehub.git
cd onehub
pnpm install
pnpm dev
```

Le développement local utilise `admin` / `admin123` et stocke sa copie de configuration modifiable dans `data/mcp_settings.dev.json`, afin que le `mcp_settings.json` du dépôt reste sans identifiants par défaut.

> Pour les utilisateurs Windows, démarrez le backend et le frontend séparément : `pnpm backend:dev`, `pnpm frontend:dev`

📖 Consultez le [Guide de développement](https://docs.onehub.app/development) pour les instructions de configuration détaillées.

## 🔍 Stack technique

- **Backend** : Node.js, Express, TypeScript (ESM)
- **Frontend** : React, Vite, Tailwind CSS
- **Stockage** : `mcp_settings.json` (par défaut) ; PostgreSQL via TypeORM avec pgvector pour le Smart Routing
- **Authentification** : JWT + bcrypt pour les comptes locaux, avec clés d'accès (WebAuthn) optionnelles ; bearer keys ; serveur OAuth 2.0 intégré (`@node-oauth/oauth2-server`) ; Better Auth optionnel pour GitHub/Google
- **Protocole** : Model Context Protocol SDK

## 🏢 OneHub Enterprise

Vous pouvez déployer et utiliser librement la version open source de OneHub. OneHub Enterprise s’adresse aux équipes qui souhaitent affiner les droits d’administration ou intégrer leur fournisseur d’identité.

- **Contrôle d’accès par rôle (RBAC)** — Attribuez les droits d’administration selon les responsabilités de chaque membre.
- **Fédération d’identités** — Accédez aux services en aval au nom des utilisateurs grâce à l’échange de jetons.
- **Assistance commerciale** — Contactez le responsable du projet pour une assistance technique, des conseils de déploiement ou un devis distinct pour un développement sur mesure.

[Découvrir OneHub Enterprise →](https://www.onehub.app/pricing) · [Consulter la feuille de route →](https://www.onehub.app/roadmap)

## 👥 Contribuer

Les contributions sont les bienvenues ! Rejoignez notre [communauté Discord](https://discord.gg/2BJehJZVH5) pour des discussions et du support.

## ❤️ Sponsor

[![Sponsor ljq29](https://img.shields.io/badge/Sponsor-ljq29-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/ljq29)

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/ljq29)

Les utilisateurs en Chine peuvent aussi soutenir via WeChat Pay — voir [中文版](README.zh.md).

## Remerciements

- [AtomGit](https://atomgit.com/ljq29/onehub) : héberge OneHub en Chine et facilite l’accès au projet pour les utilisateurs en Chine continentale.

## 🌟 Historique des étoiles

[![Historique des étoiles](https://star-history.dera.page/svg?repos=ljq29/onehub&type=Date)](https://star-history.dera.page/#ljq29/onehub&Date)

## 📄 Licence

Sous licence [Apache 2.0 License](LICENSE).
