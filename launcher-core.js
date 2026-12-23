const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const { spawn, execFileSync } = require('child_process');
const extractZip = require('extract-zip');
const { Client, Authenticator } = require('minecraft-launcher-core');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function fetchJson(url, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'EagleHubClient/2.5' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
        const nextUrl = new URL(res.headers.location, url).toString();
        res.resume();
        return resolve(fetchJson(nextUrl, maxRedirects - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} fetching ${url}`));
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error(`Invalid JSON from ${url}: ${e.message}`));
        }
      });
    });
    req.on('error', reject);
  });
}

function downloadFile(url, destPath, onPercent, maxRedirects = 6) {
  return new Promise((resolve, reject) => {
    ensureDir(path.dirname(destPath));
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'EagleHubClient/2.5' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && maxRedirects > 0) {
        const nextUrl = new URL(res.headers.location, url).toString();
        res.resume();
        return resolve(downloadFile(nextUrl, destPath, onPercent, maxRedirects - 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} downloading ${url}`));
      }
      const total = parseInt(res.headers['content-length'] || '0', 10);
      let downloaded = 0;
      const out = fs.createWriteStream(destPath);
      res.on('data', (chunk) => {
        downloaded += chunk.length;
        if (total > 0 && onPercent) {
          onPercent(Math.min(100, Math.round((downloaded / total) * 100)));
        }
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve(destPath)));
      out.on('error', (err) => {
        fs.unlink(destPath, () => {});
        reject(err);
      });
    });
    req.on('error', reject);
  });
}

function parseMcVersion(v) {
  const parts = String(v).split('.').map((n) => parseInt(n, 10) || 0);
  return { major: parts[0] || 1, minor: parts[1] || 0, patch: parts[2] || 0 };
}

function getRequiredJavaMajor(mcVersion) {
  const { minor, patch } = parseMcVersion(mcVersion);
  if (minor > 20 || (minor === 20 && patch >= 5)) return 21;
  if (minor >= 17) return 17;
  return 8;
}

function findJavaBinary(dir) {
  if (!fs.existsSync(dir)) return null;
  const binName = process.platform === 'win32' ? 'java.exe' : 'java';
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === binName && path.basename(dir) === 'bin') {
      return full;
    }
    if (entry.isDirectory()) {
      const found = findJavaBinary(full);
      if (found) return found;
    }
  }
  return null;
}

async function ensureJava(mcVersion, runtimeRoot, onProgress) {
  const javaMajor = getRequiredJavaMajor(mcVersion);
  const javaDir = path.join(runtimeRoot, `java-${javaMajor}`);
  ensureDir(javaDir);

  const existing = findJavaBinary(javaDir);
  if (existing) {
    onProgress({ percent: 18, step: `Java ${javaMajor} ready` });
    return existing;
  }

  const osMap = { win32: 'windows', darwin: 'mac', linux: 'linux' };
  const osName = osMap[process.platform] || 'windows';
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const ext = osName === 'windows' ? 'zip' : 'tar.gz';
  const archivePath = path.join(runtimeRoot, `temurin-jre-${javaMajor}.${ext}`);
  const url = `https://api.adoptium.net/v3/binary/latest/${javaMajor}/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`;

  onProgress({ percent: 6, step: `Downloading Java ${javaMajor} (Adoptium JRE)...` });
  await downloadFile(url, archivePath, (p) => {
    onProgress({ percent: 6 + Math.round(p * 0.18), step: `Downloading Java ${javaMajor}... ${p}%` });
  });

  onProgress({ percent: 25, step: `Extracting Java ${javaMajor}...` });
  if (ext === 'zip') {
    await extractZip(archivePath, { dir: javaDir });
  } else {
    execFileSync('tar', ['-xzf', archivePath, '-C', javaDir]);
  }
  try { fs.unlinkSync(archivePath); } catch (_) {}

  const javaBin = findJavaBinary(javaDir);
  if (!javaBin) throw new Error(`Could not locate java binary after extracting Java ${javaMajor}.`);
  return javaBin;
}

function ensureLauncherProfiles(gameDir) {
  ensureDir(gameDir);
  const profilesFile = path.join(gameDir, 'launcher_profiles.json');
  if (!fs.existsSync(profilesFile)) {
    fs.writeFileSync(
      profilesFile,
      JSON.stringify({ profiles: {}, selectedProfile: '', version: 3 }, null, 2),
      'utf8'
    );
  }
}

function runInstallerJar(javaPath, installerPath, gameDir, label, onProgress) {
  return new Promise((resolve, reject) => {
    ensureLauncherProfiles(gameDir);
    onProgress({ percent: 42, step: `Installing ${label} (this may take a moment)...` });
    const proc = spawn(javaPath, ['-jar', installerPath, '--installClient', gameDir], {
      cwd: gameDir,
      windowsHide: true,
    });
    let stderr = '';
    proc.stdout.on('data', (chunk) => {
      const line = String(chunk).trim().split('\n').pop();
      if (line) onProgress({ percent: 48, step: `${label}: ${line.slice(0, 72)}` });
    });
    proc.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${label} installer exited with code ${code}. ${stderr.slice(0, 200)}`));
    });
  });
}

function findInstalledVersionId(gameDir, predicate) {
  const versionsDir = path.join(gameDir, 'versions');
  if (!fs.existsSync(versionsDir)) return null;
  const dirs = fs.readdirSync(versionsDir).filter((name) => {
    const jsonFile = path.join(versionsDir, name, `${name}.json`);
    return fs.existsSync(jsonFile) && predicate(name);
  });
  return dirs.sort().reverse()[0] || null;
}

async function ensureFabric(mcVersion, gameDir, onProgress) {
  const versionsDir = path.join(gameDir, 'versions');
  ensureDir(versionsDir);

  const cached = findInstalledVersionId(versionsDir.replace(/[/\\]versions$/, ''), (name) =>
    name.startsWith('fabric-loader-') && name.endsWith(`-${mcVersion}`)
  );
  if (cached) {
    onProgress({ percent: 45, step: `Fabric already installed (${cached})` });
    return cached;
  }

  onProgress({ percent: 30, step: `Fetching Fabric loader for ${mcVersion}...` });
  const loaders = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`);
  if (!Array.isArray(loaders) || !loaders.length) {
    throw new Error(`No Fabric loader available for Minecraft ${mcVersion}.`);
  }
  const loaderVersion = loaders[0].loader.version;
  onProgress({ percent: 36, step: `Downloading Fabric profile (${loaderVersion})...` });
  const profileJson = await fetchJson(
    `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`
  );
  const versionId = profileJson.id;
  const targetDir = path.join(versionsDir, versionId);
  ensureDir(targetDir);
  fs.writeFileSync(path.join(targetDir, `${versionId}.json`), JSON.stringify(profileJson, null, 2), 'utf8');
  return versionId;
}

async function ensureForge(mcVersion, gameDir, javaPath, onProgress) {
  const existing = findInstalledVersionId(gameDir, (name) =>
    name.startsWith(`${mcVersion}-forge-`) || (name.includes('forge') && name.includes(mcVersion))
  );
  if (existing) {
    onProgress({ percent: 48, step: `Forge already installed (${existing})` });
    return existing;
  }

  onProgress({ percent: 30, step: `Checking Forge version for ${mcVersion}...` });
  const promosData = await fetchJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');
  const promos = promosData.promos || {};
  const forgeVer = promos[`${mcVersion}-recommended`] || promos[`${mcVersion}-latest`];
  if (!forgeVer) {
    throw new Error(`No Forge release found for Minecraft ${mcVersion}.`);
  }

  const fullVer = `${mcVersion}-${forgeVer}`;
  const installerUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${fullVer}/forge-${fullVer}-installer.jar`;
  const installerPath = path.join(gameDir, 'cache', `forge-${fullVer}-installer.jar`);

  onProgress({ percent: 34, step: `Downloading Forge ${forgeVer}...` });
  await downloadFile(installerUrl, installerPath, (p) => {
    onProgress({ percent: 34 + Math.round(p * 0.08), step: `Downloading Forge... ${p}%` });
  });

  await runInstallerJar(javaPath, installerPath, gameDir, `Forge ${forgeVer}`, onProgress);

  const installedId = findInstalledVersionId(gameDir, (name) =>
    name.startsWith(`${mcVersion}-forge-`) || (name.includes('forge') && name.includes(mcVersion))
  );
  if (!installedId) {
    throw new Error(`Forge installer finished, but no version folder was found for ${mcVersion}.`);
  }
  return installedId;
}

async function ensureNeoForge(mcVersion, gameDir, javaPath, onProgress) {
  const { minor, patch } = parseMcVersion(mcVersion);
  if (minor < 20 || (minor === 20 && patch < 2)) {
    throw new Error(`NeoForge only supports Minecraft 1.20.2+ (selected ${mcVersion}).`);
  }

  const prefix = `${minor}.${patch}.`;
  const existing = findInstalledVersionId(gameDir, (name) =>
    name.startsWith(`neoforge-${prefix}`)
  );
  if (existing) {
    onProgress({ percent: 48, step: `NeoForge already installed (${existing})` });
    return existing;
  }

  onProgress({ percent: 30, step: `Checking NeoForge versions for ${mcVersion}...` });
  const meta = await fetchJson('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge');
  const versions = (meta.versions || []).filter((v) => v.startsWith(prefix) && !v.includes('beta'));
  const fallbackVersions = (meta.versions || []).filter((v) => v.startsWith(prefix));
  const list = versions.length ? versions : fallbackVersions;
  if (!list.length) {
    throw new Error(`No NeoForge version found for Minecraft ${mcVersion}.`);
  }
  const neoVer = list[list.length - 1];
  const installerUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${neoVer}/neoforge-${neoVer}-installer.jar`;
  const installerPath = path.join(gameDir, 'cache', `neoforge-${neoVer}-installer.jar`);

  onProgress({ percent: 34, step: `Downloading NeoForge ${neoVer}...` });
  await downloadFile(installerUrl, installerPath, (p) => {
    onProgress({ percent: 34 + Math.round(p * 0.08), step: `Downloading NeoForge... ${p}%` });
  });

  await runInstallerJar(javaPath, installerPath, gameDir, `NeoForge ${neoVer}`, onProgress);

  const installedId = findInstalledVersionId(gameDir, (name) =>
    name.startsWith(`neoforge-${neoVer}`) || name.startsWith(`neoforge-${prefix}`)
  );
  if (!installedId) {
    throw new Error(`NeoForge installer finished, but no version folder was found for ${neoVer}.`);
  }
  return installedId;
}

async function launchGame({ mcVersion, loader, username, ram, serverIp, gameDir, runtimeRoot }, onProgress, onClose) {
  ensureDir(gameDir);
  ensureDir(runtimeRoot);

  const cleanUser = (username || 'EaglePilot').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'EaglePilot';
  const javaPath = await ensureJava(mcVersion, runtimeRoot, onProgress);

  let customVersion = undefined;
  const loaderType = String(loader || 'vanilla').toLowerCase();

  if (loaderType === 'fabric') {
    customVersion = await ensureFabric(mcVersion, gameDir, onProgress);
  } else if (loaderType === 'forge') {
    customVersion = await ensureForge(mcVersion, gameDir, javaPath, onProgress);
  } else if (loaderType === 'neoforge') {
    customVersion = await ensureNeoForge(mcVersion, gameDir, javaPath, onProgress);
  } else {
    onProgress({ percent: 40, step: `Preparing Vanilla Minecraft ${mcVersion}...` });
  }

  onProgress({ percent: 55, step: 'Downloading Minecraft assets & libraries...' });

  const launcher = new Client();
  const launchOptions = {
    authorization: Authenticator.getAuth(cleanUser),
    root: gameDir,
    javaPath,
    version: {
      number: mcVersion,
      type: 'release',
      ...(customVersion ? { custom: customVersion } : {}),
    },
    memory: {
      max: `${Math.max(2, Math.round(ram || 4))}G`,
      min: '1G',
    },
  };

  if (serverIp && serverIp.trim()) {
    const [host, portStr] = serverIp.trim().split(':');
    launchOptions.server = {
      host,
      ...(portStr ? { port: parseInt(portStr, 10) } : {}),
    };
  }

  launcher.on('progress', (e) => {
    if (e && e.total > 0) {
      const ratio = e.task / e.total;
      const pct = Math.min(96, 55 + Math.round(ratio * 40));
      onProgress({ percent: pct, step: `Downloading ${e.type || 'files'} (${e.task}/${e.total})` });
    }
  });

  launcher.on('debug', (msg) => {
    const line = String(msg).trim();
    if (line.includes('Launched') || line.includes('Using')) {
      onProgress({ percent: 97, step: line.slice(0, 75) });
    }
  });

  launcher.on('data', (data) => {
    const line = String(data).trim();
    if (line.includes('Setting user:') || line.includes('OpenAL') || line.includes('Backend library')) {
      onProgress({ percent: 100, step: 'Minecraft started!' });
    }
  });

  launcher.on('close', (code) => {
    if (onClose) onClose(code);
  });

  await launcher.launch(launchOptions);
  return { ok: true, loader: loaderType, mcVersion, customVersion, javaPath };
}

module.exports = { launchGame, getRequiredJavaMajor };
