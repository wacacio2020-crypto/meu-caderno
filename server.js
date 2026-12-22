const path = require("path");
const express = require("express");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const publicDir = path.join(__dirname, "public");

const noCacheFiles = new Set([
  "/",
  "/index.html",
  "/version.json",
  "/sw.js",
  "/manifest.webmanifest",
  "/ponte.js",
  "/firebase-adapter.js",
  "/cloud-ui.js",
  "/firebase-config.js",
]);

app.use((req, res, next) => {
  if (noCacheFiles.has(req.path) || req.path.endsWith(".html")) {
    res.setHeader("Cache-Control", "no-cache");
  }
  next();
});

app.use(express.static(publicDir, { extensions: ["html"] }));

app.use((req, res) => {
  if (req.method === "GET" && !path.extname(req.path)) {
    res.setHeader("Cache-Control", "no-cache");
    return res.sendFile(path.join(publicDir, "index.html"));
  }
  res.status(404).send("Not found");
});

app.listen(PORT, HOST, () => {
  console.log(`Meu Caderno listening on http://${HOST}:${PORT}`);
});
