
const APP_NAME = "RED MOON";
const VERSION = "2.0.0";

const CORS_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
};

export default {
  async fetch(request, env) {
    try {
      if (!env.DB || !env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
        return json({
          error: "Cloudflare configuration is incomplete. Check DB, ADMIN_PASSWORD and SESSION_SECRET."
        }, 500);
      }

      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      // Public subscription endpoint
      if (path.startsWith("/sub/") && method === "GET") {
        return await subscription(path.split("/").pop(), env);
      }

      // Login
      if (path === "/api/login" && method === "POST") {
        return await login(request, env);
      }

      // Logout
      if (path === "/api/logout" && method === "POST") {
        return json({ success: true });
      }

      // Frontend
      if (path === "/" && method === "GET") {
        return new Response(HTML, {
          headers: {
            "Content-Type": "text/html;charset=UTF-8",
            "Cache-Control": "no-store"
          }
        });
      }

      // All remaining API routes require authentication
      if (path.startsWith("/api/")) {
        const user = await authenticate(request, env);

        if (!user) {
          return json({ error: "Unauthorized" }, 401);
        }

        if (path === "/api/me" && method === "GET") {
          return json({
            success: true,
            username: user.username,
            role: user.role,
            app: APP_NAME,
            version: VERSION
          });
        }

        if (path === "/api/configs" && method === "GET") {
          const configs = await getConfigs(env);
          return json({ success: true, configs });
        }

        if (path === "/api/configs" && method === "POST") {
          return await createConfig(request, env, user);
        }

        if (path.startsWith("/api/configs/") && method === "DELETE") {
          const id = path.split("/").pop();
          return await deleteConfig(id, env, user);
        }

        if (path === "/api/backup" && method === "GET") {
          const configs = await getConfigs(env);
          const admins = await env.DB.get("admins", "json") || [];

          return json({
            app: APP_NAME,
            version: VERSION,
            createdAt: new Date().toISOString(),
            configs,
            admins
          });
        }

        if (path === "/api/import" && method === "POST") {
          return await importBackup(request, env, user);
        }

        if (path === "/api/logs" && method === "GET") {
          const logs = await env.DB.get("logs", "json") || [];
          return json({ success: true, logs });
        }

        if (path === "/api/admins" && method === "GET") {
          if (user.role !== "owner") {
            return json({ error: "Owner access required" }, 403);
          }

          const admins = await env.DB.get("admins", "json") || [];
          return json({
            success: true,
            admins: admins.map(a => ({
              username: a.username,
              createdAt: a.createdAt
            }))
          });
        }

        if (path === "/api/admins" && method === "POST") {
          if (user.role !== "owner") {
            return json({ error: "Owner access required" }, 403);
          }

          return await createAdmin(request, env);
        }

        return json({ error: "API endpoint not found" }, 404);
      }

      return new Response("RED MOON - Not Found", { status: 404 });

    } catch (error) {
      console.error(error);
      return json({ error: "Internal server error" }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const configs = await getConfigs(env);

    const backup = {
      app: APP_NAME,
      version: VERSION,
      createdAt: new Date().toISOString(),
      configs
    };

    const id = `backup:${Date.now()}`;

    ctx.waitUntil(
      env.DB.put(id, JSON.stringify(backup), {
        expirationTtl: 60 * 60 * 24 * 30
      })
    );
  }
};

// -------------------------
// Utilities
// -------------------------

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS_HEADERS
  });
}

function randomId(length = 16) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function uuid() {
  return crypto.randomUUID();
}

function safeString(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

function validPort(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

async function log(env, action, username = "system") {
  const logs = await env.DB.get("logs", "json") || [];

  logs.unshift({
    id: randomId(8),
    action: safeString(action, 300),
    username: safeString(username, 80),
    time: new Date().toISOString()
  });

  await env.DB.put("logs", JSON.stringify(logs.slice(0, 500)));
}

async function getConfigs(env) {
  return await env.DB.get("configs", "json") || [];
}

// -------------------------
// Password hashing
// -------------------------

async function hashPassword(password, salt) {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt: encoder.encode(salt),
    iterations: 150000,
    hash: "SHA-256"
  }, key, 256);

  return Array.from(new Uint8Array(bits))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifyPassword(password, salt, expected) {
  const actual = await hashPassword(password, salt);

  if (actual.length !== expected.length) return false;

  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  }

  return diff === 0;
}

// -------------------------
// Session authentication
// -------------------------

async function sign(value, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(value)
  );

  return btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function createSession(username, role, env) {
  const payload = {
    username,
    role,
    exp: Date.now() + 1000 * 60 * 60 * 12
  };

  const data = btoa(JSON.stringify(payload))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const signature = await sign(data, env.SESSION_SECRET);

  return `${data}.${signature}`;
}

async function authenticate(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  if (!token.includes(".")) return null;

  const [data, signature] = token.split(".");
  const expected = await sign(data, env.SESSION_SECRET);

  if (signature !== expected) return null;

  try {
    const payload = JSON.parse(
      atob(data.replace(/-/g, "+").replace(/_/g, "/"))
    );

    if (!payload.exp || payload.exp < Date.now()) return null;

    if (payload.role === "owner" && payload.username === "admin") {
      return payload;
    }

    const admins = await env.DB.get("admins", "json") || [];
    const exists = admins.some(a => a.username === payload.username);

    return exists ? payload : null;
  } catch {
    return null;
  }
}

// -------------------------
// Login
// -------------------------

async function login(request, env) {
  const body = await request.json();

  const username = safeString(body.username, 80);
  const password = String(body.password || "");

  if (!username || !password) {
    return json({ error: "Username and password required" }, 400);
  }

  let role = null;

  if (username === "admin" && password === env.ADMIN_PASSWORD) {
    role = "owner";
  } else {
    const admins = await env.DB.get("admins", "json") || [];
    const account = admins.find(a => a.username === username);

    if (account && await verifyPassword(
      password,
      account.salt,
      account.passwordHash
    )) {
      role = "admin";
    }
  }

  if (!role) {
    await log(env, "Failed login attempt", username);
    return json({ error: "Invalid username or password" }, 401);
  }

  const token = await createSession(username, role, env);

  await log(env, "Successful login", username);

  return json({
    success: true,
    token,
    username,
    role
  });
}

// -------------------------
// Config generation
// -------------------------

function encodeBase64(value) {
  return btoa(unescape(encodeURIComponent(value)));
}

function makeVless(config) {
  const params = new URLSearchParams();

  params.set("encryption", "none");
  params.set("type", config.network || "ws");

  if (config.security) {
    params.set("security", config.security);
  }

  if (config.network === "ws") {
    params.set("path", config.path || "/");
    if (config.host) params.set("host", config.host);
  }

  if (config.security === "tls" && config.sni) {
    params.set("sni", config.sni);
  }

  if (config.security === "tls" && config.fingerprint) {
    params.set("fp", config.fingerprint);
  }

  const label = encodeURIComponent(config.name || "RED-MOON");

  return `vless://${config.uuid}@${config.address}:${config.port}?${params.toString()}#${label}`;
}

function makeVMess(config) {
  const data = {
    v: "2",
    ps: config.name,
    add: config.address,
    port: String(config.port),
    id: config.uuid,
    aid: "0",
    scy: "auto",
    net: config.network || "ws",
    type: "none",
    host: config.host || "",
    path: config.path || "/",
    tls: config.security === "tls" ? "tls" : "",
    sni: config.sni || ""
  };

  return "vmess://" + encodeBase64(JSON.stringify(data));
}

function makeTrojan(config) {
  const params = new URLSearchParams();

  params.set("type", config.network || "tcp");

  if (config.security === "tls") {
    params.set("security", "tls");
  }

  if (config.sni) params.set("sni", config.sni);

  if (config.network === "ws") {
    params.set("path", config.path || "/");
    if (config.host) params.set("host", config.host);
  }

  return `trojan://${encodeURIComponent(config.password)}@${config.address}:${config.port}?${params.toString()}#${encodeURIComponent(config.name)}`;
}

function makeShadowsocks(config) {
  const userInfo = encodeBase64(
    `${config.method}:${config.password}`
  );

  return `ss://${userInfo}@${config.address}:${config.port}#${encodeURIComponent(config.name)}`;
}

function buildLink(config) {
  switch (config.protocol) {
    case "vless":
      return makeVless(config);
    case "vmess":
      return makeVMess(config);
    case "trojan":
      return makeTrojan(config);
    case "shadowsocks":
      return makeShadowsocks(config);
    default:
      throw new Error("Unsupported protocol");
  }
}

function validateConfig(c) {
  const protocols = ["vless", "vmess", "trojan", "shadowsocks"];
  const networks = ["tcp", "ws", "grpc"];
  const securities = ["none", "tls"];

  if (!protocols.includes(c.protocol)) {
    throw new Error("Invalid protocol");
  }

  if (!c.name || !c.address || !validPort(c.port)) {
    throw new Error("Name, server address and valid port are required");
  }

  if (c.protocol !== "shadowsocks" && !c.uuid) {
    throw new Error("UUID is required");
  }

  if (c.protocol === "shadowsocks" && (!c.method || !c.password)) {
    throw new Error("Shadowsocks method and password are required");
  }

  if (c.protocol === "trojan" && !c.password) {
    throw new Error("Trojan password is required");
  }

  if (!networks.includes(c.network || "tcp")) {
    throw new Error("Invalid network");
  }

  if (!securities.includes(c.security || "none")) {
    throw new Error("Invalid security");
  }

  return true;
}

async function createConfig(request, env, user) {
  const body = await request.json();

  const config = {
    id: randomId(8),
    name: safeString(body.name, 80),
    protocol: safeString(body.protocol, 30).toLowerCase(),
    address: safeString(body.address, 255),
    port: Number(body.port),
    uuid: safeString(body.uuid, 100) || uuid(),
    password: safeString(body.password, 200),
    method: safeString(body.method, 80),
    network: safeString(body.network || "tcp", 20),
    security: safeString(body.security || "none", 20),
    host: safeString(body.host, 255),
    path: safeString(body.path || "/", 500),
    sni: safeString(body.sni, 255),
    fingerprint: safeString(body.fingerprint, 50),
    createdAt: new Date().toISOString(),
    createdBy: user.username,
    expiresAt: body.expiresAt || null,
    subscriptionToken: randomId(32)
  };

  try {
    validateConfig(config);
  } catch (error) {
    return json({ error: error.message }, 400);
  }

  const configs = await getConfigs(env);

  configs.unshift(config);

  await env.DB.put("configs", JSON.stringify(configs));

  await log(env, `Created ${config.protocol} configuration: ${config.name}`, user.username);

  return json({
    success: true,
    config: {
      ...config,
      link: buildLink(config)
    }
  });
}

// -------------------------
// Delete config
// -------------------------

async function deleteConfig(id, env, user) {
  const configs = await getConfigs(env);
  const updated = configs.filter(c => c.id !== id);

  if (updated.length === configs.length) {
    return json({ error: "Configuration not found" }, 404);
  }

  await env.DB.put("configs", JSON.stringify(updated));

  await log(env, `Deleted configuration ${id}`, user.username);

  return json({ success: true });
}

// -------------------------
// Subscription
// -------------------------

async function subscription(token, env) {
  if (!token || token.length < 20) {
    return new Response("Invalid subscription token", { status: 404 });
  }

  const configs = await getConfigs(env);

  const active = configs.filter(c =>
    c.subscriptionToken === token &&
    (!c.expiresAt || new Date(c.expiresAt).getTime() > Date.now())
  );

  if (!active.length) {
    return new Response("Subscription not found", { status: 404 });
  }

  const links = active.map(c => buildLink(c)).join("\n");

  return new Response(encodeBase64(links), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Profile-Title": "RED MOON",
      "Cache-Control": "no-store"
    }
  });
}

// -------------------------
// Admin accounts
// -------------------------

async function createAdmin(request, env) {
  const body = await request.json();

  const username = safeString(body.username, 40);
  const password = String(body.password || "");

  if (!/^[a-zA-Z0-9_-]{3,40}$/.test(username)) {
    return json({ error: "Username must be 3-40 characters" }, 400);
  }

  if (password.length < 10 || password.length > 200) {
    return json({ error: "Password must be at least 10 characters" }, 400);
  }

  if (username === "admin") {
    return json({ error: "This username is reserved" }, 400);
  }

  const admins = await env.DB.get("admins", "json") || [];

  if (admins.some(a => a.username === username)) {
    return json({ error: "Username already exists" }, 409);
  }

  const salt = randomId(16);
  const passwordHash = await hashPassword(password, salt);

  admins.push({
    username,
    salt,
    passwordHash,
    createdAt: new Date().toISOString()
  });

  await env.DB.put("admins", JSON.stringify(admins));

  await log(env, `Created administrator ${username}`, "admin");

  return json({ success: true });
}

// -------------------------
// Import backup
// -------------------------

async function importBackup(request, env, user) {
  if (user.role !== "owner") {
    return json({ error: "Owner access required" }, 403);
  }

  const body = await request.json();

  if (!body || !Array.isArray(body.configs)) {
    return json({ error: "Invalid backup file" }, 400);
  }

  if (body.configs.length > 1000) {
    return json({ error: "Backup contains too many configurations" }, 400);
  }

  const configs = [];

  try {
    for (const item of body.configs) {
      const c = {
        ...item,
        id: randomId(8),
        name: safeString(item.name, 80),
        address: safeString(item.address, 255),
        port: Number(item.port),
        protocol: safeString(item.protocol, 30).toLowerCase(),
        network: safeString(item.network || "tcp", 20),
        security: safeString(item.security || "none", 20),
        subscriptionToken: randomId(32)
      };

      validateConfig(c);
      configs.push(c);
    }
  } catch (error) {
    return json({ error: `Invalid configuration: ${error.message}` }, 400);
  }

  await env.DB.put("configs", JSON.stringify(configs));

  await log(env, `Imported ${configs.length} configurations`, user.username);

  return json({
    success: true,
    imported: configs.length
  });
}

// -------------------------
// Frontend
// -------------------------

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>RED MOON CONTROL PANEL</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:dark}
body{
 margin:0;background:#09090d;color:#f5f5f7;
 font-family:Inter,Segoe UI,Arial,sans-serif;
 min-height:100vh;
 background-image:radial-gradient(circle at 20% 0%,#52101e55,transparent 35%),
 radial-gradient(circle at 90% 80%,#33101d44,transparent 35%);
}
button,input,select{font:inherit}
button{cursor:pointer}
.hidden{display:none!important}
.wrap{max-width:1200px;margin:auto;padding:25px}
header{display:flex;align-items:center;justify-content:space-between;margin-bottom:28px}
.logo{display:flex;align-items:center;gap:12px}
.moon{
 width:44px;height:44px;border-radius:50%;
 background:linear-gradient(135deg,#ff526b,#8d1028);
 box-shadow:0 0 30px #d21d4255;
}
h1{font-size:21px;letter-spacing:3px;margin:0}
.sub{font-size:11px;color:#a3a3ad;letter-spacing:2px;margin-top:5px}
.panel{
 background:#17171ee8;border:1px solid #ffffff12;
 border-radius:17px;padding:22px;
 box-shadow:0 18px 60px #0005;
}
.login{max-width:420px;margin:12vh auto}
input,select{
 width:100%;padding:12px 13px;border-radius:10px;
 background:#0d0d13;border:1px solid #34343e;color:white;
 outline:none;margin:7px 0 14px;
}
input:focus,select:focus{border-color:#e33c59}
label{font-size:12px;color:#aaa}
.btn{
 border:0;border-radius:10px;padding:11px 16px;
 background:#d92b4b;color:white;font-weight:700;
}
.btn:hover{background:#f13e5f}
.btn.secondary{background:#292932;color:#ddd}
.btn.danger{background:#7c1d32}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:18px}
.stat{background:#191920;border:1px solid #ffffff12;padding:18px;border-radius:14px}
.stat small{color:#999}
.stat strong{display:block;font-size:27px;margin-top:8px}
.toolbar{display:flex;gap:9px;flex-wrap:wrap;margin:15px 0}
.formgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:0 14px}
.config{
 background:#101016;border:1px solid #ffffff12;
 border-radius:13px;padding:16px;margin-top:12px;
}
.confighead{display:flex;justify-content:space-between;gap:10px;align-items:center}
.tag{font-size:10px;background:#401421;color:#ff8295;padding:5px 8px;border-radius:20px}
.link{font-size:11px;color:#b8b8c5;overflow-wrap:anywhere;background:#08080c;padding:10px;border-radius:8px;margin:12px 0}
.muted{color:#92929d;font-size:12px}
.section-title{font-size:16px;margin:0 0 12px}
#message{margin:12px 0;color:#ff8798;font-size:13px}
@media(max-width:750px){
 .grid{grid-template-columns:repeat(2,1fr)}
 .formgrid{grid-template-columns:1fr}
 header{align-items:flex-start}
 .wrap{padding:14px}
}
</style>
</head>
<body>
<div class="wrap">
<header>
 <div class="logo"><div class="moon"></div><div>
  <h1>RED MOON</h1><div class="sub">CONTROL PANEL · V2.0</div>
 </div></div>
 <button id="logout" class="btn secondary hidden" onclick="logout()">Logout</button>
</header>

<section id="loginBox" class="panel login">
 <h2>Administrator Login</h2>
 <p class="muted">Sign in to RED MOON CONTROL PANEL</p>
 <label>Username</label><input id="username" value="admin" autocomplete="username">
 <label>Password</label><input id="password" type="password" autocomplete="current-password">
 <button class="btn" style="width:100%" onclick="login()">Sign In</button>
 <div id="loginMessage"></div>
</section>

<main id="dashboard" class="hidden">
 <div class="grid">
  <div class="stat"><small>Total Configurations</small><strong id="total">0</strong></div>
  <div class="stat"><small>VLESS</small><strong id="vless">0</strong></div>
  <div class="stat"><small>VMess</small><strong id="vmess">0</strong></div>
  <div class="stat"><small>Other Protocols</small><strong id="other">0</strong></div>
 </div>

 <section class="panel">
  <h2 class="section-title">Create Configuration</h2>
  <div class="formgrid">
   <div><label>Configuration Name</label><input id="c_name" placeholder="My Server"></div>
   <div><label>Protocol</label>
    <select id="c_protocol" onchange="protocolChanged()">
     <option value="vless">VLESS</option>
     <option value="vmess">VMess</option>
     <option value="trojan">Trojan</option>
     <option value="shadowsocks">Shadowsocks</option>
    </select>
   </div>
   <div><label>Server Address / Domain</label><input id="c_address" placeholder="example.com"></div>
   <div><label>Port</label><input id="c_port" type="number" value="443"></div>
   <div id="uuidField"><label>UUID (auto-generated if empty)</label><input id="c_uuid" placeholder="Leave empty to generate"></div>
   <div id="passwordField"><label>Password</label><input id="c_password" placeholder="Password"></div>
   <div id="methodField" class="hidden"><label>Shadowsocks Method</label>
    <select id="c_method">
     <option value="aes-128-gcm">aes-128-gcm</option>
     <option value="aes-256-gcm">aes-256-gcm</option>
     <option value="chacha20-ietf-poly1305">chacha20-ietf-poly1305</option>
    </select>
   </div>
   <div><label>Network</label>
    <select id="c_network">
     <option value="tcp">TCP</option>
     <option value="ws">WebSocket</option>
     <option value="grpc">gRPC</option>
    </select>
   </div>
   <div><label>Security</label>
    <select id="c_security">
     <option value="tls">TLS</option>
     <option value="none">None</option>
    </select>
   </div>
   <div><label>Host</label><input id="c_host" placeholder="cdn.example.com"></div>
   <div><label>Path</label><input id="c_path" value="/"></div>
   <div><label>SNI</label><input id="c_sni" placeholder="example.com"></div>
   <div><label>Fingerprint</label>
    <select id="c_fp">
     <option value="">Default</option>
     <option value="chrome">Chrome</option>
     <option value="firefox">Firefox</option>
     <option value="safari">Safari</option>
    </select>
   </div>
   <div><label>Expiration (optional)</label><input id="c_expiry" type="date"></div>
  </div>
  <button class="btn" onclick="createConfig()">+ Create Configuration</button>
  <div id="message"></div>
 </section>

 <section class="panel" style="margin-top:18px">
  <h2 class="section-title">Configurations</h2>
  <div class="toolbar">
   <button class="btn secondary" onclick="loadConfigs()">Refresh</button>
   <button class="btn secondary" onclick="exportBackup()">Export Backup</button>
   <button class="btn secondary" onclick="document.getElementById('importFile').click()">Import Backup</button>
   <input id="importFile" type="file" accept=".json,application/json" class="hidden" onchange="importBackup(event)">
  </div>
  <div id="configs"></div>
 </section>

 <section class="panel" style="margin-top:18px">
  <h2 class="section-title">Activity Logs</h2>
  <button class="btn secondary" onclick="loadLogs()">Refresh Logs</button>
  <div id="logs" class="muted" style="margin-top:12px"></div>
 </section>

 <section id="adminSection" class="panel hidden" style="margin-top:18px">
  <h2 class="section-title">Administrator Accounts</h2>
  <div class="formgrid">
   <div><label>New Username</label><input id="newAdmin"></div>
   <div><label>New Password</label><input id="newAdminPass" type="password"></div>
  </div>
  <button class="btn" onclick="addAdmin()">Create Administrator</button>
  <div id="adminMessage" class="muted"></div>
  <div id="admins" class="muted" style="margin-top:12px"></div>
 </section>
</main>
<p class="muted" style="text-align:center;margin:30px 0">RED MOON CONTROL PANEL · Developed by PAYA</p>
</div>

<script>
let token = sessionStorage.getItem("redmoon_token") || "";
let configs = [];
let currentRole = "";

async function api(path, options = {}) {
 const headers = {
  "Content-Type":"application/json",
  ...(token ? {"Authorization":"Bearer "+token} : {}),
  ...(options.headers || {})
 };
 const response = await fetch(path,{...options,headers});
 const data = await response.json().catch(()=>({error:"Invalid server response"}));
 if(response.status === 401){
  logout();
 }
 if(!response.ok) throw new Error(data.error || "Request failed");
 return data;
}

async function login(){
 const username = document.getElementById("username").value;
 const password = document.getElementById("password").value;
 const message = document.getElementById("loginMessage");
 message.textContent = "Signing in...";
 try{
  const result = await api("/api/login",{
   method:"POST",
   body:JSON.stringify({username,password})
  });
  token = result.token;
  currentRole = result.role;
  sessionStorage.setItem("redmoon_token",token);
  showDashboard();
 }catch(e){message.textContent=e.message}
}

function logout(){
 token="";
 currentRole="";
 sessionStorage.removeItem("redmoon_token");
 document.getElementById("dashboard").classList.add("hidden");
 document.getElementById("loginBox").classList.remove("hidden");
 document.getElementById("logout").classList.add("hidden");
}

async function showDashboard(){
 try{
  const me = await api("/api/me");
  currentRole = me.role;
  document.getElementById("loginBox").classList.add("hidden");
  document.getElementById("dashboard").classList.remove("hidden");
  document.getElementById("logout").classList.remove("hidden");
  if(currentRole==="owner"){
   document.getElementById("adminSection").classList.remove("hidden");
   loadAdmins();
  }
  await loadConfigs();
 }catch(e){logout()}
}

function protocolChanged(){
 const protocol = document.getElementById("c_protocol").value;
 document.getElementById("uuidField").classList.toggle("hidden",protocol==="shadowsocks");
 document.getElementById("passwordField").classList.toggle("hidden",protocol==="vless" || protocol==="vmess");
 document.getElementById("methodField").classList.toggle("hidden",protocol!=="shadowsocks");
}

async function createConfig(){
 const message = document.getElementById("message");
 message.textContent = "Creating...";
 const value = id => document.getElementById(id).value;
 const payload = {
  name:value("c_name"),
  protocol:value("c_protocol"),
  address:value("c_address"),
  port:Number(value("c_port")),
  uuid:value("c_uuid"),
  password:value("c_password"),
  method:value("c_method"),
  network:value("c_network"),
  security:value("c_security"),
  host:value("c_host"),
  path:value("c_path"),
  sni:value("c_sni"),
  fingerprint:value("c_fp"),
  expiresAt:value("c_expiry") || null
 };
 try{
  await api("/api/configs",{method:"POST",body:JSON.stringify(payload)});
  message.textContent="Configuration created successfully.";
  document.getElementById("c_name").value="";
  document.getElementById("c_uuid").value="";
  document.getElementById("c_password").value="";
  await loadConfigs();
 }catch(e){message.textContent=e.message}
}

async function loadConfigs(){
 try{
  const data = await api("/api/configs");
  configs = data.configs || [];
  const count = configs.length;
  document.getElementById("total").textContent=count;
  document.getElementById("vless").textContent=configs.filter(c=>c.protocol==="vless").length;
  document.getElementById("vmess").textContent=configs.filter(c=>c.protocol==="vmess").length;
  document.getElementById("other").textContent=count-configs.filter(c=>["vless","vmess"].includes(c.protocol)).length;

  const container = document.getElementById("configs");
  container.innerHTML="";
  if(!count){
   container.innerHTML='<p class="muted">No configurations yet.</p>';
   return;
  }

  configs.forEach(c=>{
   const el=document.createElement("div");
   el.className="config";

   const head=document.createElement("div");
   head.className="confighead";

   const title=document.createElement("strong");
   title.textContent=c.name;

   const tag=document.createElement("span");
   tag.className="tag";
   tag.textContent=c.protocol.toUpperCase();

   head.append(title,tag);

   const details=document.createElement("p");
   details.className="muted";
   details.textContent=c.address+":"+c.port+" · "+c.network+" · "+c.security;

   const link=document.createElement("div");
   link.className="link";
   link.textContent=makeLocalLink(c);

   const actions=document.createElement("div");
   actions.className="toolbar";

   const copy=document.createElement("button");
   copy.className="btn secondary";
   copy.textContent="Copy Link";
   copy.onclick=()=>navigator.clipboard.writeText(link.textContent);

   const sub=document.createElement("button");
   sub.className="btn secondary";
   sub.textContent="Subscription";
   sub.onclick=()=>navigator.clipboard.writeText(location.origin+"/sub/"+c.subscriptionToken);

   const qr=document.createElement("button");
   qr.className="btn secondary";
   qr.textContent="QR Code";
   qr.onclick=()=>window.open("https://api.qrserver.com/v1/create-qr-code/?size=250x250&data="+encodeURIComponent(link.textContent),"_blank");

   const del=document.createElement("button");
   del.className="btn danger";
   del.textContent="Delete";
   del.onclick=()=>deleteConfig(c.id);

   actions.append(copy,sub,qr,del);
   el.append(head,details,link,actions);
   container.append(el);
  });
 }catch(e){
  document.getElementById("configs").textContent=e.message;
 }
}

function encodeText(s){
 return btoa(unescape(encodeURIComponent(s)));
}

function makeLocalLink(c){
 const params=new URLSearchParams();
 params.set("encryption","none");
 params.set("type",c.network||"tcp");
 if(c.security)params.set("security",c.security);
 if(c.network==="ws"){
  params.set("path",c.path||"/");
  if(c.host)params.set("host",c.host);
 }
 if(c.sni)params.set("sni",c.sni);
 if(c.protocol==="vless"){
  return "vless://"+c.uuid+"@"+c.address+":"+c.port+"?"+params.toString()+"#"+encodeURIComponent(c.name);
 }
 if(c.protocol==="vmess"){
  return "vmess://"+encodeText(JSON.stringify({
   v:"2",ps:c.name,add:c.address,port:String(c.port),
   id:c.uuid,aid:"0",scy:"auto",net:c.network||"tcp",
   type:"none",host:c.host||"",path:c.path||"/",
   tls:c.security==="tls"?"tls":"",sni:c.sni||""
  }));
 }
 if(c.protocol==="trojan"){
  return "trojan://"+encodeURIComponent(c.password)+"@"+c.address+":"+c.port+"?"+params.toString()+"#"+encodeURIComponent(c.name);
 }
 if(c.protocol==="shadowsocks"){
  return "ss://"+encodeText(c.method+":"+c.password)+"@"+c.address+":"+c.port+"#"+encodeURIComponent(c.name);
 }
 return "";
}

async function deleteConfig(id){
 if(!confirm("Delete this configuration?"))return;
 try{
  await api("/api/configs/"+id,{method:"DELETE"});
  await loadConfigs();
 }catch(e){alert(e.message)}
}

async function exportBackup(){
 try{
  const data=await api("/api/backup");
  const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);
  a.download="red-moon-backup.json";
  a.click();
  URL.revokeObjectURL(a.href);
 }catch(e){alert(e.message)}
}

async function importBackup(event){
 const file=event.target.files[0];
 if(!file)return;
 try{
  const data=JSON.parse(await file.text());
  if(!confirm("Importing will replace your current configurations. Continue?"))return;
  const result=await api("/api/import",{method:"POST",body:JSON.stringify(data)});
  alert("Imported "+result.imported+" configurations.");
  await loadConfigs();
 }catch(e){alert(e.message)}
 event.target.value="";
}

async function loadLogs(){
 try{
  const data=await api("/api/logs");
  const box=document.getElementById("logs");
  box.innerHTML="";
  (data.logs||[]).slice(0,50).forEach(item=>{
   const row=document.createElement("div");
   row.style.padding="8px 0";
   row.style.borderBottom="1px solid #ffffff12";
   row.textContent=new Date(item.time).toLocaleString()+" · "+item.username+" · "+item.action;
   box.append(row);
  });
 }catch(e){document.getElementById("logs").textContent=e.message}
}

async function addAdmin(){
 const username=document.getElementById("newAdmin").value;
 const password=document.getElementById("newAdminPass").value;
 try{
  await api("/api/admins",{method:"POST",body:JSON.stringify({username,password})});
  document.getElementById("adminMessage").textContent="Administrator created.";
  document.getElementById("newAdmin").value="";
  document.getElementById("newAdminPass").value="";
  loadAdmins();
 }catch(e){document.getElementById("adminMessage").textContent=e.message}
}

async function loadAdmins(){
 try{
  const data=await api("/api/admins");
  const box=document.getElementById("admins");
  box.innerHTML="";
  (data.admins||[]).forEach(a=>{
   const row=document.createElement("div");
   row.textContent=a.username+" · Created "+new Date(a.createdAt).toLocaleDateString();
   row.style.padding="7px";
   box.append(row);
  });
 }catch(e){document.getElementById("admins").textContent=e.message}
}

document.getElementById("password").addEventListener("keydown",e=>{
 if(e.key==="Enter")login();
});

protocolChanged();

if(token)showDashboard();
</script>
</body>
</html>`;
