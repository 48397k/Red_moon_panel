
const $ = id => document.getElementById(id);

async function api(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        credentials: "same-origin",
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {})
        }
    });

    let data = {};

    try {
        data = await response.json();
    } catch {}

    if (response.status === 401) {
        showLogin();
    }

    if (!response.ok) {
        throw new Error(data.error || "Server error");
    }

    return data;
}

function showLogin() {
    $("dashboard").classList.add("hidden");
    $("loginPage").classList.remove("hidden");
}

function showDashboard() {
    $("loginPage").classList.add("hidden");
    $("dashboard").classList.remove("hidden");
    refreshAll();
}

$("loginButton").onclick = async () => {
    try {
        await api("/api/login", {
            method: "POST",
            body: JSON.stringify({
                password: $("adminPassword").value
            })
        });

        $("loginError").textContent = "";
        showDashboard();

    } catch (error) {
        $("loginError").textContent = error.message;
    }
};

$("adminPassword").addEventListener("keydown", event => {
    if (event.key === "Enter") {
        $("loginButton").click();
    }
});

$("logoutButton").onclick = async () => {
    try {
        await api("/api/logout", { method: "POST" });
    } finally {
        showLogin();
    }
};

$("createForm").onsubmit = async event => {
    event.preventDefault();

    try {
        const result = await api("/api/clients", {
            method: "POST",
            body: JSON.stringify({
                name: $("clientName").value,
                protocol: $("clientProtocol").value,
                port: Number($("clientPort").value)
            })
        });

        $("createMessage").textContent =
            "کاربر ساخته شد. شناسه: " + result.uuid;

        $("clientName").value = "";

        await refreshAll();

    } catch (error) {
        $("createMessage").textContent = error.message;
    }
};

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function renderClients(clients) {
    const body = $("clientTable");

    if (!clients.length) {
        body.innerHTML =
            '<tr><td colspan="6">هنوز کاربری وجود ندارد.</td></tr>';
        return;
    }

    body.innerHTML = clients.map(client => `
        <tr>
            <td>${escapeHTML(client.name)}</td>

            <td>
                <span class="pill">
                    ${escapeHTML(client.protocol.toUpperCase())}
                </span>
            </td>

            <td>${client.port}</td>

            <td>${client.enabled ? "فعال" : "غیرفعال"}</td>

            <td>
                <span class="info" title="${escapeHTML(client.link)}">
                    ${escapeHTML(client.uuid)}
                </span>
            </td>

            <td>
                <button class="action"
                    onclick="copyValue('${escapeHTML(client.uuid)}')">
                    کپی UUID
                </button>

                <button class="action"
                    onclick="toggleClient(${client.id})">
                    تغییر وضعیت
                </button>

                <button class="action danger"
                    onclick="deleteClient(${client.id})">
                    حذف
                </button>
            </td>
        </tr>
    `).join("");
}

async function copyValue(value) {
    try {
        await navigator.clipboard.writeText(value);
        alert("کپی شد");
    } catch {
        alert(value);
    }
}

async function toggleClient(id) {
    try {
        await api("/api/clients/" + id, {
            method: "PATCH"
        });

        await refreshAll();

    } catch (error) {
        alert(error.message);
    }
}

async function deleteClient(id) {
    if (!confirm("این کاربر حذف شود؟")) return;

    try {
        await api("/api/clients/" + id, {
            method: "DELETE"
        });

        await refreshAll();

    } catch (error) {
        alert(error.message);
    }
}

function updateStatus(id, value) {
    const element = $(id);

    element.textContent = value || "inactive";
    element.classList.toggle("up", value === "active");
}

async function refreshStatus() {
    const data = await api("/api/status");

    $("totalClients").textContent = data.clients;

    $("xrayStatus").textContent = data.xray;
    $("wgStatus").textContent = data.wireguard;
    $("ovpnStatus").textContent = data.openvpn;

    updateStatus("xrayBadge", data.xray);
    updateStatus("wgBadge", data.wireguard);
    updateStatus("ovpnBadge", data.openvpn);
}

async function refreshClients() {
    const clients = await api("/api/clients");
    renderClients(clients);
}

async function refreshLogs() {
    const logs = await api("/api/logs");

    $("logs").innerHTML = logs.length
        ? logs.map(log => `
            <div class="log-row">
                ${escapeHTML(log.created)}
                — ${escapeHTML(log.message)}
            </div>
        `).join("")
        : "هنوز گزارشی ثبت نشده است.";
}

async function refreshAll() {
    try {
        await Promise.all([
            refreshStatus(),
            refreshClients(),
            refreshLogs()
        ]);
    } catch (error) {
        console.error(error);
    }
}

$("refreshButton").onclick = refreshAll;

api("/api/status")
    .then(showDashboard)
    .catch(showLogin);
