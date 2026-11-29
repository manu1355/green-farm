const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const session = require("express-session");
const multer = require("multer");
const Database = require("better-sqlite3");
const layouts = require("express-ejs-layouts");
const path = require("path");
const fs = require("fs");

// ── Config ────────────────────────────────────────────────
const config = JSON.parse(fs.readFileSync("config.json", "utf8"));

// ── Sensor JSON  (stores live sensor value) ───────────────
const SENSOR_FILE = path.join("data", "sensor.json");//-----------------gas sensor ----
const SOLAR_FILE = path.join("data", "solar.json"); //-----------------soil nammed as solar pannel function ------
const PANNEL_FILE = path.join('data', 'pannel.json');//-----------------solar pannel function --------
fs.mkdirSync("data", { recursive: true });
if (!fs.existsSync(SENSOR_FILE)) {
    fs.writeFileSync(
        SENSOR_FILE,
        JSON.stringify({ value: 0, updated: new Date().toISOString() }),
    );
}

function getSensor() {                 //-----------------gas pannel function --------
    return JSON.parse(fs.readFileSync(SENSOR_FILE, "utf8"));
}

function setSensor(value) {           
    fs.writeFileSync(
        SENSOR_FILE,
        JSON.stringify({
            value: value,
            updated: new Date().toISOString(),
        }),
    );
}
function getSolar() {               //----------------- soil value nammed after soler function --------
    return JSON.parse(fs.readFileSync(SOLAR_FILE, "utf8"));
}

function setSolar(value) {
    fs.writeFileSync(
        SOLAR_FILE,
        JSON.stringify({
            value: value,
            unit: "watts",
            updated: new Date().toISOString(),
        }),
    );
}
function getPannel() {              //-----------------solar pannel function --------
    return JSON.parse(fs.readFileSync(PANNEL_FILE, 'utf8'));
}

function setPannel(value) {
    fs.writeFileSync(PANNEL_FILE, JSON.stringify({
        value: value,
        updated: new Date().toISOString()
    }));
}
// ── Uploads folder ────────────────────────────────────────
fs.mkdirSync(config.uploadFolder, { recursive: true });

// ── App + Socket.IO ───────────────────────────────────────
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

// ── Database helpers ──────────────────────────────────────
function getDb() {
    return new Database(config.dbFile);
}

function initDb() {
    const db = getDb();
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE,
            password TEXT,
            role     TEXT
        );
        CREATE TABLE IF NOT EXISTS submissions (
            id           INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id      INTEGER,
            sensor_score INTEGER,
            image_path   TEXT,
            status       TEXT,
            panel_status TEXT     
        );
    `);
    try {
        db.exec("ALTER TABLE submissions ADD COLUMN panel_status TEXT");
        console.log('✅ Added panel_status column');
    } catch (e) {
        // Column already exists — safe to ignore
    }
    const gov = db
        .prepare("SELECT * FROM users WHERE username=?")
        .get("govkisansuvidha");
    if (!gov) {
        db.prepare(
            "INSERT INTO users (username, password, role) VALUES (?, ?, ?)",
        ).run("govkisansuvidha", "gov1441@help", "government");
    }
    db.close();
}

initDb();

// ── Multer (file uploads) ─────────────────────────────────
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, config.uploadFolder),
    filename: (req, file, cb) => {
        const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
        cb(null, Date.now() + "-" + safe);
    },
});
const upload = multer({ storage });

// ── Express Middleware ────────────────────────────────────
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(layouts);
app.set("layout", "layout");

app.use(express.static(path.join(__dirname, "static"), { prefix: "/static" }));
app.use("/static", express.static(path.join(__dirname, "static")));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const sessionMiddleware = session({
    secret: config.secretKey,
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false, httpOnly: true },
});
app.use(sessionMiddleware);

// Share session with socket.io
io.use((socket, next) => {
    sessionMiddleware(socket.request, {}, next);
});

// Make session + sensor available in all EJS views
app.use((req, res, next) => {
    res.locals.session = req.session;
    res.locals.sensor_value = getSensor().value; //gas
    res.locals.solar_value = getSolar().value;   //soil named as solar 
    res.locals.pannel_value = getPannel().value;  //solar pannel
    next();
});

// Serve manifest.json
app.get("/manifest.json", (req, res) => {
    res.sendFile(path.join(__dirname, "manifest.json"));
});

// Serve data/sensor.json as API
app.get("/data/sensor.json", (req, res) => {
    res.json(getSensor());
});

// ── ROUTES ────────────────────────────────────────────────

// Home
app.get("/", (req, res) => res.redirect("/login"));

// ── gas SENSOR  ─────────────────────────
app.get("/sensor", (req, res) => {
    const value = req.query.value;
    if (value !== undefined) {
        setSensor(value);
        console.log("Received sensor:", value);
        // Instant push to all dashboards via Socket.IO
        io.emit("sensor_update", { value: value });
    }
    res.send("OK");
});
app.get("/solar", (req, res) => {         //_____soil sensor in the name of solar function
    const value = req.query.value;
    if (value !== undefined) {
        setSolar(value);
        console.log("Received solar:", value);
        io.emit("solar_update", { value: value });
    }
    res.send("OK");
});
app.get('/pannel', (req, res) => {         //_____solar pannel function
    const value = req.query.value;
    if (value !== undefined) {
        setPannel(value);
        console.log('Received pannel:', value);
        io.emit('pannel_update', { value: value });
    }
    res.send('OK');
});

// ── LOGIN ─────────────────────────────────────────────────
app.get("/login", (req, res) => {
    res.render("login", { error: null });
});

app.post("/login", (req, res) => {
    const { username, password } = req.body;
    const db = getDb();
    const user = db
        .prepare("SELECT * FROM users WHERE username=? AND password=?")
        .get(username, password);
    db.close();

    if (user) {
        req.session.user_id = user.id;
        req.session.username = user.username;
        req.session.role = user.role;
        return req.session.save(() => {
            res.redirect(
                user.role === "government" ? "/government" : "/farmer",
            );
        });
    }
    res.render("login", { error: "Invalid credentials. Please try again." });
});

// ── SIGNUP ────────────────────────────────────────────────
app.get("/signup", (req, res) => res.render("signup", { error: null }));

app.post("/signup", (req, res) => {
    const { username, password } = req.body;
    const db = getDb();
    try {
        db.prepare(
            "INSERT INTO users (username, password, role) VALUES (?, ?, ?)",
        ).run(username, password, "farmer");
    } catch (e) {
        db.close();
        return res.render("signup", { error: "Username already exists." });
    }
    db.close();
    res.redirect("/login");
});

// ── FARMER DASHBOARD ─────────────────────────────────────
app.get("/farmer", (req, res) => {
    if (req.session.role !== "farmer") return res.redirect("/login");
    const db = getDb();
    const submission = db
        .prepare(
            "SELECT id, status FROM submissions WHERE user_id=? ORDER BY id DESC LIMIT 1",
        )
        .get(req.session.user_id);
    db.close();
    res.render("farmer_dashboard", { submission: submission || null });
});

// ── SUBMIT  (AJAX – zero page reload) ────────────────────
app.post("/submit", upload.single("photo"), (req, res) => {
    if (!req.session.user_id) {
        return res.status(401).json({ error: "not_logged_in" });
    }
    if (!req.file) {
        return res.status(400).json({ error: "no_file" });
    }

    const sensorData = getSensor();
    const sensorVal = parseInt(sensorData.value) || 0;
    if (sensorVal < 50) { //if the value is low it meanse that the sensor is not connected
        return res.status(400).json({ error: "sensor_not_connected" });
    }
    const solarData = getSolar();//soil sensor data //
    const soilVal = parseInt(solarData.value) || 0;
    const pannelVal = getPannel().value || '';
    const imagePath = req.file.path; // e.g. "static/uploads/1234-file.jpg"

    const db = getDb();
    const result = db
        .prepare(
            "INSERT INTO submissions (user_id, sensor_score, soil_value, panel_status, image_path, status) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(req.session.user_id, sensorVal, soilVal, pannelVal, imagePath, "Pending");
    db.close();

    const newId = result.lastInsertRowid;

    // ── SOCKET.IO: instant push to government dashboard ──
    io.emit("new_submission", {
        id: newId,
        username: req.session.username,
        sensor_score: sensorVal,
        soil_value: soilVal,
        panel_status: pannelVal,
        image_path: imagePath,
        status: "Pending",
    });
    res.json({ success: true, submission_id: newId, status: "Pending" });
});

// ── GOVERNMENT DASHBOARD ──────────────────────────────────
app.get("/government", (req, res) => {
    if (req.session.role !== "government") return res.redirect("/login");
    const db = getDb();
    const data = db
        .prepare(
            `
        SELECT submissions.id, users.username, submissions.sensor_score, submissions.soil_value,
               submissions.panel_status, submissions.image_path, submissions.status
        FROM submissions
        JOIN users ON submissions.user_id = users.id
        ORDER BY submissions.id DESC
    `,
        )
        .all();
    db.close();
    res.render("government_dashboard", { data });
});

// ── API: all submissions JSON ──────────────────────────────
app.get("/api/submissions", (req, res) => {
    if (req.session.role !== "government")
        return res.status(403).json({ error: "unauthorized" });
    const db = getDb();
    const rows = db
        .prepare(
            `
        SELECT submissions.id, users.username, submissions.sensor_score,
               submissions.image_path, submissions.status
        FROM submissions
        JOIN users ON submissions.user_id = users.id
        ORDER BY submissions.id DESC
    `,
        )
        .all();
    db.close();
    res.json(rows);
});

// ── API: farmer's own status JSON ─────────────────────────
app.get("/api/my_status", (req, res) => {
    if (!req.session.user_id)
        return res.status(403).json({ error: "unauthorized" });
    const db = getDb();
    const row = db
        .prepare(
            "SELECT id, status FROM submissions WHERE user_id=? ORDER BY id DESC LIMIT 1",
        )
        .get(req.session.user_id);
    db.close();
    res.json(
        row ? { id: row.id, status: row.status } : { id: null, status: null },
    );
});

// ── API: live sensor JSON ──────────────────────────────────
app.get("/api/sensor", (req, res) => res.json(getSensor()));

// ── APPROVE ───────────────────────────────────────────────
app.get("/approve/:id", (req, res) => {
    const subId = parseInt(req.params.id);
    const db = getDb();
    db.prepare("UPDATE submissions SET status='Approved' WHERE id=?").run(
        subId,
    );
    const row = db
        .prepare("SELECT user_id FROM submissions WHERE id=?")
        .get(subId);
    db.close();

    // ── SOCKET.IO: instant push to farmer dashboard ──
    io.emit("status_update", {
        submission_id: subId,
        status: "Approved",
        user_id: row ? row.user_id : null,
    });

    if (req.headers["x-requested-with"] === "XMLHttpRequest") {
        return res.json({ success: true, status: "Approved" });
    }
    res.redirect("/government");
});

// ── REJECT ────────────────────────────────────────────────
app.get("/reject/:id", (req, res) => {
    const subId = parseInt(req.params.id);
    const db = getDb();
    db.prepare("UPDATE submissions SET status='Rejected' WHERE id=?").run(
        subId,
    );
    const row = db
        .prepare("SELECT user_id FROM submissions WHERE id=?")
        .get(subId);
    db.close();

    // ── SOCKET.IO: instant push to farmer dashboard ──
    io.emit("status_update", {
        submission_id: subId,
        status: "Rejected",
        user_id: row ? row.user_id : null,
    });

    if (req.headers["x-requested-with"] === "XMLHttpRequest") {
        return res.json({ success: true, status: "Rejected" });
    }
    res.redirect("/government");
});

// ── DELETE ────────────────────────────────────────────────
app.get("/delete/:id", (req, res) => {
    const subId = parseInt(req.params.id);
    const db = getDb();
    db.prepare("DELETE FROM submissions WHERE id=?").run(subId);
    db.close();

    if (req.headers["x-requested-with"] === "XMLHttpRequest") {
        return res.json({ success: true });
    }
    res.redirect("/government");
});

// ── CERTIFICATE PAGE II — SOLAR PANNEL CERTIFICATE ───────
app.get("/certificate2/:id", (req, res) => {
    const subId = parseInt(req.params.id);
    const db = getDb();

    const data = db
        .prepare(`
        SELECT submissions.id, users.username, submissions.panel_status
        FROM submissions
        JOIN users ON submissions.user_id = users.id
        WHERE submissions.id=? AND submissions.status='Approved'
    `)
        .get(subId);

    db.close();

    if (!data) return res.send("Solar Panel Certificate not available.");

    res.render("certificate2", { data });
});

// ── CERTIFICATE ───────────────────────────────────────────
app.get("/certificate/:id", (req, res) => {
    const subId = parseInt(req.params.id);
    const db = getDb();

    const data = db
        .prepare(`
        SELECT submissions.id, users.username, submissions.sensor_score, submissions.soil_value
        FROM submissions
        JOIN users ON submissions.user_id = users.id
        WHERE submissions.id=? AND submissions.status='Approved'
    `)
        .get(subId);

    db.close();

    if (!data) return res.send("Certificate not available.");

    const gas = data.sensor_score;
    const soil = data.soil_value;

    let result = "";
    let message = "";

    // 🎯 FINAL LOGIC (4 cases)

    if (gas < 250 && soil == 1) {
        result = "✅ Sustainable Farming";
        message = "You are eligible for reward.";
    } else if (gas >= 250 && soil == 0) {
        result = "❌ Not Sustainable Farming";
        message = "You will be penalized.";
    } else if (gas >= 250 && soil == 1) {
        result = "⚠️ Environment at Risk";
        message = "High greenhouse gases detected. Improve air quality.";
    } else {
        result = "⚠️ Soil Needs Improvement";
        message = "Soil is very wet — methane emission risk. Improve drainage.";
    }

    res.render("certificate", { data, result, message });
});

// ── WITHDRAW ──────────────────────────────────────────────
app.get("/withdraw/:id", (req, res) => {
    if (req.session.role !== "farmer") return res.redirect("/login");
    const subId = parseInt(req.params.id);
    const db = getDb();
    db.prepare("DELETE FROM submissions WHERE id=? AND user_id=?").run(
        subId,
        req.session.user_id,
    );
    db.close();
    res.redirect("/farmer");
});

// ── LOGOUT ───────────────────────────────────────────────
app.get("/logout", (req, res) => {
    req.session.destroy(() => res.redirect("/login"));
});

// ── SOCKET.IO CONNECTION ──────────────────────────────────
io.on("connection", (socket) => {
    console.log(`[Socket.IO] Client connected: ${socket.id}`);
    socket.on("disconnect", () => {
        console.log(`[Socket.IO] Client disconnected: ${socket.id}`);
    });
});

// ── START SERVER ──────────────────────────────────────────
const PORT = process.env.PORT || config.port;

server.listen(PORT, "0.0.0.0", () => {
    console.log(
        `\n🌱 GreenFarm Node.js server running on http://0.0.0.0:${PORT}`,
    );
    console.log(`   Socket.IO ready for real-time events`);
    console.log(`   Sensor data: data/sensor.json`);
    console.log(`   Config: config.json\n`);
});
