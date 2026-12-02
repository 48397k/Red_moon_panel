
#!/usr/bin/env bash

set -Eeuo pipefail

APP_DIR="/opt/red-moon"
SERVICE_USER="redmoon"
PORT="2053"

if [[ "$EUID" -ne 0 ]]; then
    echo "Please run as root:"
    echo "sudo bash installer.sh"
    exit 1
fi

echo "=================================="
echo "     RED MOON VPN CONTROL"
echo "          VERSION 100.0.0.1"
echo "=================================="

read -rsp "Set RED MOON admin password: " ADMIN_PASSWORD
echo

if [[ ${#ADMIN_PASSWORD} -lt 12 ]]; then
    echo "Password must contain at least 12 characters."
    exit 1
fi

echo "[1/8] Installing dependencies..."

apt-get update

apt-get install -y \
    curl \
    ca-certificates \
    sqlite3 \
    golang-go \
    wireguard-tools \
    openvpn \
    ufw

echo "[2/8] Creating application user..."

if ! id "$SERVICE_USER" >/dev/null 2>&1; then
    useradd --system \
        --home "$APP_DIR" \
        --shell /usr/sbin/nologin \
        "$SERVICE_USER"
fi

echo "[3/8] Preparing directories..."

mkdir -p "$APP_DIR/web"
mkdir -p "$APP_DIR/data"

echo "[4/8] Building application..."

cd "$APP_DIR"

if [[ ! -f main.go || ! -f go.mod ]]; then
    echo "Missing main.go or go.mod"
    exit 1
fi

go mod tidy
go build -trimpath -ldflags="-s -w" -o red-moon .

chmod 750 red-moon

echo "[5/8] Configuring environment..."

cat > /etc/red-moon.env <<EOF
ADMIN_PASSWORD=$ADMIN_PASSWORD
PUBLIC_HOST=${PUBLIC_HOST:-$(hostname -I | awk '{print $1}')}
LISTEN_ADDR=0.0.0.0:$PORT
DB_PATH=$APP_DIR/data/redmoon.db
COOKIE_SECURE=false
EOF

chmod 600 /etc/red-moon.env

chown -R "$SERVICE_USER:$SERVICE_USER" "$APP_DIR"

echo "[6/8] Creating systemd service..."

cat > /etc/systemd/system/red-moon.service <<EOF
[Unit]
Description=RED MOON VPN CONTROL ULTRA
After=network.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=/etc/red-moon.env
ExecStart=$APP_DIR/red-moon
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$APP_DIR/data

[Install]
WantedBy=multi-user.target
EOF

echo "[7/8] Configuring firewall..."

ufw allow "$PORT/tcp"

echo "[8/8] Starting RED MOON..."

systemctl daemon-reload
systemctl enable red-moon
systemctl restart red-moon

sleep 2

if ! systemctl is-active --quiet red-moon; then
    echo "RED MOON failed to start."
    journalctl -u red-moon -n 40 --no-pager
    exit 1
fi

PUBLIC_IP="${PUBLIC_HOST:-$(hostname -I | awk '{print $1}')}"

echo
echo "=================================="
echo "       RED MOON IS ONLINE"
echo "=================================="
echo
echo "Version: 100.0.0.1"
echo "Port: $PORT"
echo "Bind: 0.0.0.0"
echo "Database: SQLite"
echo
echo "PANEL URL:"
echo "http://$PUBLIC_IP:$PORT"
echo
echo "Service:"
echo "systemctl status red-moon"
echo
echo "=================================="
echo "IMPORTANT: HTTP is not encrypted."
echo "Configure HTTPS before normal remote use."
echo "Also allow TCP 2053 in your VPS provider firewall."
echo "=================================="
