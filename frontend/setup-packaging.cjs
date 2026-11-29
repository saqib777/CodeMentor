// Adds the electron-builder settings to package.json. Safe to run more than once.
// If frontend\build\icon.ico exists it is used automatically as the app icon.
const fs = require("fs");
const path = require("path");
const file = path.join(__dirname, "package.json");
const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
const hasIcon = fs.existsSync(path.join(__dirname, "build", "icon.ico"));

pkg.description = pkg.description || "CodeMentor - an AI-guided coding tutor IDE";
pkg.author = pkg.author || "CodeMentor";
pkg.scripts = pkg.scripts || {};
pkg.scripts.start = pkg.scripts.start || "electron .";
pkg.scripts.app = pkg.scripts.app || "npm run build && npm run start";
pkg.scripts["pack:win"] = "npm run build && electron-builder --win nsis";

pkg.build = {
  appId: "edu.ksou.codementor",
  productName: "CodeMentor",
  directories: { output: "release" },
  files: ["dist/**/*", "electron/**/*", "package.json"],
  extraResources: [{ from: "../backend/dist/codementor-backend", to: "backend" }],
  // With an icon the program file must be edited, which needs "Run as administrator" (or Windows Developer Mode).
  win: hasIcon ? { target: "nsis", icon: "build/icon.ico" } : { target: "nsis", signAndEditExecutable: false },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
  },
};

fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
console.log(hasIcon ? "package.json updated for packaging (custom icon found)." : "package.json updated for packaging (no build\\icon.ico, default icon).");
