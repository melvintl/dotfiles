// Reconcile image-managed resources; never read or copy provider credentials.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

export function initialize(home, imageRoot = "/opt/pi-box") {
  const manifest = JSON.parse(fs.readFileSync(path.join(imageRoot, "package.json"), "utf8"));
  const names = Object.keys(manifest.dependencies);
  const sources = new Map(names.map((name) => [name, path.join(imageRoot, "node_modules", name)]));
  const clearSource = path.join(imageRoot, "extensions", "clear.ts");
  for (const source of sources.values()) fs.accessSync(path.join(source, "package.json"));
  fs.accessSync(clearSource);

  const agentDir = path.join(home, ".pi", "agent");
  const settingsPath = path.join(agentDir, "settings.json");
  const original = fs.existsSync(settingsPath) ? fs.readFileSync(settingsPath, "utf8") : null;
  const settings = original === null ? {} : JSON.parse(original);
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new Error("Pi settings must be a JSON object; left unchanged");
  }
  if (settings.packages !== undefined && !Array.isArray(settings.packages)) {
    throw new Error("Pi settings.packages must be an array; left unchanged");
  }

  const seen = new Map();
  const packages = [];
  for (const entry of settings.packages ?? []) {
    const source = typeof entry === "string" ? entry : entry?.source;
    const name = names.find((name) => source === sources.get(name)
      || source === `npm:${name}` || source?.startsWith?.(`npm:${name}@`));
    if (!name) {
      packages.push(entry);
    } else if (!seen.has(name)) {
      // Retain resource filters on an existing object-form declaration.
      seen.set(name, packages.length);
      packages.push(typeof entry === "string" ? sources.get(name) : { ...entry, source: sources.get(name) });
    } else if (typeof entry !== "string") {
      // An unfiltered duplicate must never discard a filtered declaration.
      const index = seen.get(name);
      const previous = packages[index];
      packages[index] = { ...(typeof previous === "object" ? previous : {}), ...entry, source: sources.get(name) };
    }
  }
  for (const name of names) if (!seen.has(name)) packages.push(sources.get(name));

  const backupDir = path.join(agentDir, "pi-box-backups");
  function backupPath(name) {
    fs.mkdirSync(backupDir, { recursive: true });
    return path.join(backupDir, `${name}.${randomUUID()}`);
  }

  const settingsChanged = JSON.stringify(settings.packages) !== JSON.stringify(packages);
  fs.mkdirSync(agentDir, { recursive: true });
  if (settingsChanged) {
    settings.packages = packages;
    if (original !== null) fs.copyFileSync(settingsPath, backupPath("settings.json"));
    const temporary = `${settingsPath}.${randomUUID()}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, settingsPath);
  }

  const extensionDir = path.join(agentDir, "extensions");
  const clearPath = path.join(extensionDir, "clear.ts");
  fs.mkdirSync(extensionDir, { recursive: true });
  let current;
  try {
    current = fs.lstatSync(clearPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const clearChanged = !current?.isSymbolicLink() || fs.readlinkSync(clearPath) !== clearSource;
  if (clearChanged) {
    if (current && !current.isFile() && !current.isSymbolicLink()) {
      throw new Error(`${clearPath} is not a file or symlink; left unchanged`);
    }
    if (current) fs.renameSync(clearPath, backupPath("clear.ts"));
    fs.symlinkSync(clearSource, clearPath);
  }
  return { settingsChanged, clearChanged };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    initialize(process.env.HOME);
  } catch (error) {
    console.error(`pi-box: cannot initialize image extensions: ${error.message}`);
    process.exitCode = 1;
  }
}
