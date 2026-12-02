
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const VERSION = "100.0.0.1"

type App struct {
	db *sql.DB
}

type Client struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Protocol string `json:"protocol"`
	UUID     string `json:"uuid"`
	Password string `json:"password"`
	Port     int    `json:"port"`
	Enabled  bool   `json:"enabled"`
	Created  string `json:"created"`
	Link     string `json:"link"`
}

func env(key, fallback string) string {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	return value
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func newUUID() string {
	h := randomHex(16)
	return h[:8] + "-" + h[8:12] + "-4" +
		h[13:16] + "-a" + h[17:20] + "-" + h[20:]
}

func hashPassword(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func respond(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func (a *App) initialize() error {
	queries := []string{
		`CREATE TABLE IF NOT EXISTS clients (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			protocol TEXT NOT NULL,
			uuid TEXT NOT NULL,
			password TEXT NOT NULL,
			port INTEGER NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			created TEXT NOT NULL
		)`,
		`CREATE TABLE IF NOT EXISTS logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			message TEXT NOT NULL,
			created TEXT NOT NULL
		)`,
	}

	for _, q := range queries {
		if _, err := a.db.Exec(q); err != nil {
			return err
		}
	}
	return nil
}

func (a *App) logEvent(message string) {
	_, _ = a.db.Exec(
		"INSERT INTO logs(message,created) VALUES(?,?)",
		message,
		time.Now().UTC().Format(time.RFC3339),
	)
}

func (a *App) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie("rm_session")

		if err != nil ||
			cookie.Value != hashPassword(env("ADMIN_PASSWORD", "")) {
			respond(w, 401, map[string]string{
				"error": "لطفاً وارد پنل شوید",
			})
			return
		}

		next(w, r)
	}
}

func (a *App) login(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", 405)
		return
	}

	var input struct {
		Password string `json:"password"`
	}

	if json.NewDecoder(r.Body).Decode(&input) != nil {
		respond(w, 400, map[string]string{"error": "درخواست نامعتبر"})
		return
	}

	admin := env("ADMIN_PASSWORD", "")

	if admin == "" || hashPassword(input.Password) != hashPassword(admin) {
		respond(w, 401, map[string]string{"error": "رمز اشتباه است"})
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     "rm_session",
		Value:    hashPassword(admin),
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		Secure:   env("COOKIE_SECURE", "false") == "true",
		MaxAge:   86400,
	})

	respond(w, 200, map[string]bool{"ok": true})
}

func (a *App) logout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     "rm_session",
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		MaxAge:   -1,
	})

	respond(w, 200, map[string]bool{"ok": true})
}

func makeLink(c Client, host string) string {
	switch c.Protocol {
	case "vless":
		return fmt.Sprintf(
			"vless://%s@%s:%d?encryption=none&security=none&type=tcp#%s",
			c.UUID, host, c.Port, c.Name,
		)

	case "trojan":
		return fmt.Sprintf(
			"trojan://%s@%s:%d?security=none&type=tcp#%s",
			c.Password, host, c.Port, c.Name,
		)

	case "vmess":
		return "VMess profile requires a configured transport and security profile"

	case "shadowsocks":
		return "Shadowsocks profile requires configured method and server parameters"

	case "wireguard":
		return "WireGuard peer has not been provisioned"

	case "openvpn":
		return "OpenVPN profile has not been provisioned"
	}

	return ""
}

func (a *App) clients(w http.ResponseWriter, r *http.Request) {
	switch r.Method {

	case http.MethodGet:
		rows, err := a.db.Query(`
			SELECT id,name,protocol,uuid,password,port,enabled,created
			FROM clients ORDER BY id DESC
		`)

		if err != nil {
			respond(w, 500, map[string]string{"error": err.Error()})
			return
		}
		defer rows.Close()

		result := []Client{}
		host := env("PUBLIC_HOST", "YOUR_VPS_IP")

		for rows.Next() {
			var c Client
			var enabled int

			err := rows.Scan(
				&c.ID,
				&c.Name,
				&c.Protocol,
				&c.UUID,
				&c.Password,
				&c.Port,
				&enabled,
				&c.Created,
			)

			if err != nil {
				continue
			}

			c.Enabled = enabled == 1
			c.Link = makeLink(c, host)
			result = append(result, c)
		}

		respond(w, 200, result)

	case http.MethodPost:
		var input struct {
			Name     string `json:"name"`
			Protocol string `json:"protocol"`
			Port     int    `json:"port"`
		}

		if json.NewDecoder(r.Body).Decode(&input) != nil {
			respond(w, 400, map[string]string{"error": "JSON نامعتبر"})
			return
		}

		input.Name = strings.TrimSpace(input.Name)
		input.Protocol = strings.ToLower(strings.TrimSpace(input.Protocol))

		allowed := map[string]bool{
			"vless": true,
			"vmess": true,
			"trojan": true,
			"shadowsocks": true,
			"wireguard": true,
			"openvpn": true,
		}

		if input.Name == "" || len(input.Name) > 60 || !allowed[input.Protocol] {
			respond(w, 400, map[string]string{"error": "اطلاعات نامعتبر"})
			return
		}

		if input.Port == 0 {
			input.Port = 443
		}

		if input.Port < 1 || input.Port > 65535 {
			respond(w, 400, map[string]string{"error": "پورت نامعتبر"})
			return
		}

		id := newUUID()
		password := randomHex(18)

		_, err := a.db.Exec(`
			INSERT INTO clients
			(name,protocol,uuid,password,port,enabled,created)
			VALUES(?,?,?,?,?,1,?)
		`,
			input.Name,
			input.Protocol,
			id,
			password,
			input.Port,
			time.Now().UTC().Format(time.RFC3339),
		)

		if err != nil {
			respond(w, 500, map[string]string{"error": err.Error()})
			return
		}

		a.logEvent("Created client: " + input.Name)

		respond(w, 201, map[string]any{
			"ok":       true,
			"uuid":     id,
			"password": password,
		})

	default:
		http.Error(w, "Method not allowed", 405)
	}
}

func (a *App) clientAction(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete &&
		r.Method != http.MethodPatch {
		http.Error(w, "Method not allowed", 405)
		return
	}

	idText := strings.TrimPrefix(r.URL.Path, "/api/clients/")
	id, err := strconv.ParseInt(idText, 10, 64)

	if err != nil || id < 1 {
		respond(w, 400, map[string]string{"error": "شناسه نامعتبر"})
		return
	}

	if r.Method == http.MethodDelete {
		_, err = a.db.Exec("DELETE FROM clients WHERE id=?", id)
	} else {
		_, err = a.db.Exec(`
			UPDATE clients
			SET enabled=CASE enabled WHEN 1 THEN 0 ELSE 1 END
			WHERE id=?
		`, id)
	}

	if err != nil {
		respond(w, 500, map[string]string{"error": err.Error()})
		return
	}

	a.logEvent(fmt.Sprintf("Updated client #%d", id))
	respond(w, 200, map[string]bool{"ok": true})
}

func serviceStatus(name string) string {
	out, err := exec.Command("systemctl", "is-active", name).Output()
	if err != nil {
		return "inactive"
	}
	return strings.TrimSpace(string(out))
}

func (a *App) status(w http.ResponseWriter, r *http.Request) {
	var count int

	_ = a.db.QueryRow("SELECT COUNT(*) FROM clients").Scan(&count)

	hostname, _ := os.Hostname()

	respond(w, 200, map[string]any{
		"version":  VERSION,
		"hostname": hostname,
		"clients":  count,
		"xray":     serviceStatus("xray"),
		"wireguard": serviceStatus("wg-quick@wg0"),
		"openvpn":  serviceStatus("openvpn-server@server"),
	})
}

func (a *App) logs(w http.ResponseWriter, r *http.Request) {
	rows, err := a.db.Query(
		"SELECT message,created FROM logs ORDER BY id DESC LIMIT 50",
	)
	if err != nil {
		respond(w, 500, map[string]string{"error": err.Error()})
		return
	}
	defer rows.Close()

	result := []map[string]string{}

	for rows.Next() {
		var message, created string
		if rows.Scan(&message, &created) == nil {
			result = append(result, map[string]string{
				"message": message,
				"created": created,
			})
		}
	}

	respond(w, 200, result)
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func main() {
	admin := os.Getenv("ADMIN_PASSWORD")
	if admin == "" {
		log.Fatal("ADMIN_PASSWORD is required")
	}

	dbPath := env("DB_PATH", "./data/redmoon.db")

	if err := os.MkdirAll(filepath.Dir(dbPath), 0750); err != nil {
		log.Fatal(err)
	}

	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	db.SetMaxOpenConns(1)

	if err := db.Ping(); err != nil {
		log.Fatal(err)
	}

	app := &App{db: db}

	if err := app.initialize(); err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()

	mux.HandleFunc("/api/login", app.login)
	mux.HandleFunc("/api/logout", app.requireAuth(app.logout))
	mux.HandleFunc("/api/clients", app.requireAuth(app.clients))
	mux.HandleFunc("/api/clients/", app.requireAuth(app.clientAction))
	mux.HandleFunc("/api/status", app.requireAuth(app.status))
	mux.HandleFunc("/api/logs", app.requireAuth(app.logs))

	mux.Handle("/", http.FileServer(http.Dir("./web")))

	address := env("LISTEN_ADDR", "0.0.0.0:2053")

	log.Printf("RED MOON %s listening on %s", VERSION, address)

	server := &http.Server{
		Addr:              address,
		Handler:           securityHeaders(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}

	log.Fatal(server.ListenAndServe())
}
