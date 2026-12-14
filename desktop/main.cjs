const { app, BrowserWindow, shell } = require("electron");

const APP_URL = "https://meu-caderno-app-fb5f2.web.app/";
const APP_ORIGIN = new URL(APP_URL).origin;

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#f3f0e8",
    title: "Meu Caderno",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });

  win.once("ready-to-show", () => win.show());

  // Mantém a janela principal no domínio oficial do Meu Caderno.
  win.webContents.on("will-navigate", (event, targetUrl) => {
    try {
      if (new URL(targetUrl).origin !== APP_ORIGIN) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });

  win.loadURL(APP_URL);
}

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// Links externos são abertos pelo navegador padrão do Windows.
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-redirect", (event, targetUrl) => {
    try {
      const target = new URL(targetUrl);
      if (target.protocol !== "https:" && target.protocol !== "http:") {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });
});
