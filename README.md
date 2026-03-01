# VoxelClient Badge API

Badge-Verwaltungssystem für VoxelClient mit Web-Admin-Panel.

---

## 🚀 Setup

### 1. Node.js installieren
https://nodejs.org → LTS Version herunterladen

### 2. Abhängigkeiten installieren
```bash
cd voxelclient-badge-api
npm install
```

### 3. Konfiguration
```bash
cp .env.example .env
# .env öffnen und Werte anpassen:
#   JWT_SECRET=langer-zufaelliger-schluessel
#   ADMIN_PASSWORD=sicheres-passwort
```

### 4. Server starten
```bash
npm start
# → http://localhost:3000
```

### 5. Admin-Panel öffnen
Browser: http://localhost:3000
Login: admin / admin123 (sofort ändern!)

---

## 📁 Dateien

```
server.js               ← Express API Server
public/index.html       ← Admin-Panel (SPA)
.env.example            ← Konfigurationsvorlage
BadgeApiClient.java     ← In den Minecraft-Mod einbauen
```

---

## 🔌 Mod-Integration

### 1. BadgeApiClient.java
```
src/client/java/de/voxellabs/voxelclient/client/badge/BadgeApiClient.java
```
API_BASE_URL anpassen:
```java
public static final String API_BASE_URL = "https://deine-domain.de";
```

### 2. BadgeRenderer.java anpassen
`getBadgeString()` durch API-Aufruf ersetzen:
```java
public static String getBadgeString(UUID uuid) {
    return BadgeApiClient.getBadgeString(uuid);
}
```

---

## 🌐 API Endpunkte

| Methode | Pfad | Auth | Beschreibung |
|---------|------|------|--------------|
| GET | /api/players/:uuid | ❌ | Badge eines Spielers |
| GET | /api/badges/public | ❌ | Alle Badges |
| POST | /api/auth/login | ❌ | Login |
| GET | /api/players | ✅ | Alle Spieler |
| POST | /api/players | ✅ | Spieler hinzufügen |
| PUT | /api/players/:uuid | ✅ | Spieler bearbeiten |
| DELETE | /api/players/:uuid | ✅ | Spieler entfernen |
| GET | /api/badges | ✅ | Badges verwalten |
| POST | /api/badges | ✅ | Badge erstellen |
| PUT | /api/badges/:id | ✅ | Badge bearbeiten |
| DELETE | /api/badges/:id | ✅ | Badge löschen |
| GET | /api/audit | ✅ | Audit Log |

---

## 🚢 Deployment (z.B. auf einem VPS)

```bash
# PM2 für dauerhaften Betrieb
npm install -g pm2
pm2 start server.js --name badge-api
pm2 save
pm2 startup
```

Nginx Reverse-Proxy:
```nginx
location /badges/ {
    proxy_pass http://localhost:3000/;
    proxy_set_header Host $host;
}
```
