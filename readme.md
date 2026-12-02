\# 🌑 RED MOON CONTROL PANEL



\### ECLIPSE EDITION — V2.0.0



\\<p align="center">   \\<strong>A Premium Cloudflare-Based VPN Configuration Manager\\</strong> \\</p>



\\<p align="center">   \\<img src="\[https://img.shields.io/badge/RED%20MOON-ECLIPSE%20EDITION-ff3157?style=for-the-badge](https://img.shields.io/badge/RED%20MOON-ECLIPSE%20EDITION-ff3157?style=for-the-badge)" />   \\<img src="\[https://img.shields.io/badge/VERSION-2.0.0-8b102e?style=for-the-badge](https://img.shields.io/badge/VERSION-2.0.0-8b102e?style=for-the-badge)" />   \\<img src="\[https://img.shields.io/badge/PLATFORM-CLOUDFLARE-f38020?style=for-the-badge\&logo=cloudflare\&logoColor=white](https://img.shields.io/badge/PLATFORM-CLOUDFLARE-f38020?style=for-the-badge\\\&logo=cloudflare\\\&logoColor=white)" /> \\</p>



\---



\## 🌌 About RED MOON



\*\*RED MOON\*\* is a modern, dark-themed VPN configuration management panel built with Cloudflare Workers and Cloudflare KV.



It provides a centralized dashboard for creating, organizing, exporting and managing connection profiles.



Designed with a premium Eclipse-inspired interface, RED MOON combines simplicity, performance and a futuristic visual experience.



\### ✨ Main Features



\- 🌑 Premium Eclipse-inspired dashboard

\- 🔐 Administrator authentication

\- 👥 Multiple administrator accounts

\- 🔴 VLESS configuration generator

\- 🔵 VMess configuration generator

\- 🟣 Trojan configuration generator

\- 🟠 Shadowsocks configuration generator

\- 🆔 Automatic UUID generation

\- 🔗 Connection URI generation

\- 📱 QR Code generation through an external QR service

\- 📡 Subscription links

\- 📦 JSON backup and restore

\- 📋 Copy configuration links

\- 🗑️ Delete configurations

\- 📊 Dashboard statistics

\- 📝 Activity logs

\- ⏳ Subscription expiration filtering

\- ☁️ Cloudflare KV storage

\- ⏰ Scheduled backup support



\---



\## 🛠️ Technology Stack



| Technology         | Purpose                         |

| ------------------ | ------------------------------- |

| Cloudflare Workers | Backend                         |

| Cloudflare KV      | Data storage                    |

| JavaScript         | Application logic               |

| HTML5              | Dashboard                       |

| CSS3               | UI and animations               |

| Web Crypto API     | Password hashing and signatures |

| JSON               | Backup and data format          |



\---



\## 📁 Project Structure



```text

RED-MOON/

│

├── worker.js

│

└── README.md

```



\---



\## 🚀 Installation Guide



\### 1. Create a Cloudflare Account



Visit:



\[https://dash.cloudflare.com/](https://dash.cloudflare.com/)



Sign in or create an account.



\### 2. Create a Worker



1\. Open Cloudflare Dashboard.

2\. Select Workers \& Pages.

3\. Create a Worker.

4\. Name it `red-moon`.

5\. Deploy the initial Worker.



\### 3. Upload the Source Code



Open the Worker editor.



Replace the default code with the contents of:



```text

worker.js

```



Save and deploy.



\### 4. Create a KV Namespace



Navigate to:



```text

Storage \& Databases → KV

```



Create a namespace named:



```text

RED\_MOON\_DB

```



\### 5. Configure KV Binding



Open:



```text

Workers \& Pages

→ red-moon

→ Settings

→ Bindings

```



Add a KV Namespace binding:



| Setting       | Value         |

| ------------- | ------------- |

| Variable name | `DB`          |

| Namespace     | `RED\_MOON\_DB` |



\### 6. Configure Secrets



Navigate to:



```text

Settings → Variables and Secrets

```



Create these two secrets:



| Name             | Description                 |

| ---------------- | --------------------------- |

| `ADMIN\_PASSWORD` | Administrator password      |

| `SESSION\_SECRET` | Private session signing key |



Use a long, unique random value for `SESSION\_SECRET`.



Never publish these secrets.



\### 7. Deploy



Click:



```text

Save and Deploy

```



Open your Worker URL.



\---



\## 🔐 Default Administrator



The initial administrator username is:



```text

admin

```



The password is the value configured in:



```text

ADMIN\_PASSWORD

```



There is no hardcoded default password.



\---



\## 📡 Supported Protocols



\### VLESS



```text

vless://UUID@SERVER:PORT?type=ws\&security=tls

```



\### VMess



```text

vmess://BASE64\_CONFIGURATION

```



\### Trojan



```text

trojan://PASSWORD@SERVER:PORT

```



\### Shadowsocks



```text

ss://BASE64\_METHOD\_AND\_PASSWORD@SERVER:PORT

```



Compatibility depends on the client and the actual server configuration.



\---



\## 🔗 Subscription System



Each configuration receives a subscription token.



Subscription endpoint:



```text

https://YOUR-WORKER.workers.dev/sub/TOKEN

```



The subscription response contains Base64-encoded connection links for the matching active configuration.



Treat subscription URLs as private credentials. Anyone possessing a valid token may access that subscription.



\---



\## 📦 Backup \& Restore



RED MOON supports JSON backup export and import.



Backup filename:



```text

red-moon-backup.json

```



To restore:



1\. Sign in as the owner.

2\. Open the dashboard.

3\. Select Import Backup.

4\. Choose a valid JSON backup.

5\. Confirm the replacement.



\*\*Warning:\*\* Import replaces the existing configuration collection.



\---



\## ⏰ Scheduled Backups



Configure a Cron Trigger:



```text

0 3 \* \* \*

```



This schedules a daily backup at 03:00 UTC.



Scheduled backups are stored in KV with a 30-day expiration.



\---



\## 🔒 Security Notes



\- Keep administrator credentials private.

\- Use a unique and long session secret.

\- Never expose your KV credentials.

\- Keep backup files private.

\- Subscription tokens should be treated as secrets.

\- Use HTTPS.

\- Restrict access to your Cloudflare account.

\- Review activity logs regularly.



Before production use, add rate limiting, CSRF protection, stricter input validation, and appropriate administrator permission controls.



\---



\## ⚠️ Important Architecture Notice



RED MOON is a \*\*configuration management panel\*\*, not a standalone VPN server.



Cloudflare Workers and KV do not run an Xray/VLESS server.



For real VPN connectivity, you need an independently running compatible server or service.



RED MOON generates and manages connection profiles; it does not automatically install server software, create real traffic limits, or enforce account expiration on an external server.



The expiration feature in this version filters subscription output only.



\---



\## 🗺️ Roadmap



\### V2.0 — ECLIPSE EDITION



\- \[x] Cloudflare Worker backend

\- \[x] KV storage

\- \[x] Admin login

\- \[x] Multiple protocols

\- \[x] Configuration management

\- \[x] Subscription endpoint

\- \[x] JSON backup and restore

\- \[x] Activity logs

\- \[x] Scheduled backups



\### Future Releases



\- \[ ] V3.0 — Advanced analytics

\- \[ ] Advanced role permissions

\- \[ ] Internal QR generation

\- \[ ] Subscription management improvements

\- \[ ] Enhanced security controls

\- \[ ] Mobile dashboard improvements

\- \[ ] External Xray server integration

\- \[ ] Real traffic statistics through server integration



\---



\## 👨‍💻 Developer



\*\*Project:\*\* RED MOON CONTROL PANEL



\*\*Edition:\*\* ECLIPSE



\*\*Version:\*\* 2.0.0



\*\*Developer:\*\* PAYA



\*\*Platform:\*\* Cloudflare Workers



\---



\\<p align="center">

\&#x20; \\<strong>🌑 RED MOON\\</strong>

\&#x20; \\<br/>

\&#x20; \\<em>Beyond the Dark. Beyond the Limits.\\</em>

\&#x20; \\<br/>\\<br/>

\&#x20; Made with ❤️ by PAYA

\\</p>



