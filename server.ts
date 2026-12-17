import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import selfsigned from 'selfsigned';
import { createServer as createViteServer } from 'vite';
import type { ViteDevServer } from 'vite';

interface PasswordRecord {
  salt: string;
  hash: string;
}

interface SessionRecord {
  token: string;
  role: 'HOST' | 'CLIENT';
  ip: string;
  userAgent: string;
  clientId?: string;
  createdAt: number;
  expiresAt: number;
}

interface RateLimitRecord {
  count: number;
  resetAt: number;
}

interface PlainWorkspacePayload {
  notes: unknown[];
  notebooks: unknown[];
  tags: unknown[];
  history: unknown[];
  nextId: number;
}

interface E2eeWorkspaceEnvelope {
  e2ee: true;
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

type SharedWorkspacePayload = PlainWorkspacePayload | E2eeWorkspaceEnvelope;

interface TlsCredentials {
  key: string;
  cert: string;
  fingerprint256: string;
}

const PRIMARY_PORT = Number(process.env.INKPAD_PORT || 3000);
const DEFAULT_LAN_PORT = 8765;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;

const RUNTIME_DIR = path.resolve(process.cwd(), '.inkpad-runtime');
const LAN_STATE_FILE = path.join(RUNTIME_DIR, 'lan-state.json');
const LAN_BLOBS_DIR = path.join(RUNTIME_DIR, 'lan-blobs');
const LAN_BLOB_ID_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;
const LAN_BLOB_PRUNE_GRACE_MS = 60 * 1000;
const MAX_PRUNE_ACTIVE_BLOB_IDS = 50000;

// Server-side secret signing fallback (in-memory only, never persisted)
const SESSION_SIGNING_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const ENV_PASSCODE = (process.env.LAN_ADMIN_PASSCODE || '').trim();

let envPasswordRecord: PasswordRecord | null = ENV_PASSCODE
  ? hashPassword(ENV_PASSCODE)
  : null;
let claimedPasswordRecord: PasswordRecord | null = null;

let lanServer: https.Server | http.Server | null = null;
let lanRunning = false;
let lanPort = DEFAULT_LAN_PORT;
let lanTlsCredentials: TlsCredentials | null = null;
let workspaceVersion = 1;
let sharedWorkspace: SharedWorkspacePayload = {
  notes: [],
  notebooks: [],
  tags: [],
  history: [],
  nextId: 1,
};

const activeSessions = new Map<string, SessionRecord>();
const loginAttemptsByIp = new Map<string, RateLimitRecord>();

function ensureRuntimeDirs(): void {
  fs.mkdirSync(LAN_BLOBS_DIR, { recursive: true, mode: 0o700 });
}

function resolveLanBlobPath(rawId: unknown): string | null {
  if (typeof rawId !== 'string' || !LAN_BLOB_ID_REGEX.test(rawId)) {
    return null;
  }
  ensureRuntimeDirs();
  const target = path.resolve(LAN_BLOBS_DIR, rawId);
  if (!target.startsWith(LAN_BLOBS_DIR + path.sep)) {
    return null;
  }
  return target;
}

async function handleGetLanBlob(req: Request, res: Response): Promise<void> {
  const target = resolveLanBlobPath(req.params.id);
  if (!target) {
    res.status(400).json({ error: 'Invalid blob ID' });
    return;
  }
  try {
    const stat = await fs.promises.stat(target);
    if (!stat.isFile()) {
      res.status(404).json({ error: 'Attachment not found' });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(target);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to read attachment' });
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  } catch {
    if (!res.headersSent) {
      res.status(404).json({ error: 'Attachment not found' });
    }
  }
}

function handlePutLanBlob(req: Request, res: Response): void {
  const target = resolveLanBlobPath(req.params.id);
  if (!target) {
    res.status(400).json({ error: 'Invalid blob ID' });
    return;
  }
  const tmpTarget = `${target}.${crypto.randomUUID()}.tmp`;
  const ws = fs.createWriteStream(tmpTarget, { mode: 0o600 });
  let aborted = false;
  let responded = false;

  const cleanupTmp = () => {
    fs.promises.unlink(tmpTarget).catch(() => undefined);
  };

  req.on('aborted', () => {
    aborted = true;
    if (!ws.destroyed) ws.destroy();
    cleanupTmp();
  });

  req.on('error', () => {
    aborted = true;
    if (!ws.destroyed) ws.destroy();
    cleanupTmp();
    if (!responded && !res.headersSent) {
      responded = true;
      res.status(500).json({ error: 'Failed to read attachment upload stream' });
    }
  });

  ws.on('error', () => {
    aborted = true;
    cleanupTmp();
    if (!responded && !res.headersSent) {
      responded = true;
      res.status(500).json({ error: 'Failed to store attachment' });
    }
  });

  ws.on('finish', () => {
    if (aborted) {
      cleanupTmp();
      return;
    }
    void (async () => {
      try {
        const stat = await fs.promises.stat(tmpTarget);
        if (stat.size <= 0) {
          cleanupTmp();
          if (!responded && !res.headersSent) {
            responded = true;
            res.status(400).json({ error: 'Missing attachment binary payload' });
          }
          return;
        }
        await fs.promises.rename(tmpTarget, target);
        if (!responded && !res.headersSent) {
          responded = true;
          res.json({ ok: true });
        }
      } catch {
        cleanupTmp();
        if (!responded && !res.headersSent) {
          responded = true;
          res.status(500).json({ error: 'Failed to finalize attachment' });
        }
      }
    })();
  });

  req.pipe(ws);
}

function clearLanBlobsCache(): void {
  try {
    if (!fs.existsSync(LAN_BLOBS_DIR)) return;
    for (const entry of fs.readdirSync(LAN_BLOBS_DIR)) {
      const target = path.resolve(LAN_BLOBS_DIR, entry);
      if (target.startsWith(LAN_BLOBS_DIR + path.sep)) {
        fs.rmSync(target, { force: true });
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

async function handlePruneLanBlobs(req: Request, res: Response): Promise<void> {
  const rawList = req.body?.activeBlobIds;
  if (!Array.isArray(rawList) || rawList.length > MAX_PRUNE_ACTIVE_BLOB_IDS) {
    res.status(400).json({ error: 'Invalid activeBlobIds list' });
    return;
  }
  const activeSet = new Set<string>();
  for (const item of rawList) {
    if (typeof item === 'string' && LAN_BLOB_ID_REGEX.test(item)) {
      activeSet.add(item);
    }
  }
  ensureRuntimeDirs();
  let deleted = 0;
  const now = Date.now();
  try {
    const entries = await fs.promises.readdir(LAN_BLOBS_DIR);
    for (const entry of entries) {
      const target = path.resolve(LAN_BLOBS_DIR, entry);
      if (!target.startsWith(LAN_BLOBS_DIR + path.sep)) continue;
      if (LAN_BLOB_ID_REGEX.test(entry)) {
        if (activeSet.has(entry)) continue;
        try {
          const stat = await fs.promises.stat(target);
          if (stat.isFile() && now - stat.mtimeMs > LAN_BLOB_PRUNE_GRACE_MS) {
            await fs.promises.rm(target, { force: true });
            deleted += 1;
          }
        } catch {
          // Ignore single-file stat/remove race
        }
      } else if (entry.endsWith('.tmp')) {
        try {
          const stat = await fs.promises.stat(target);
          if (stat.isFile() && now - stat.mtimeMs > 10 * 60 * 1000) {
            await fs.promises.rm(target, { force: true });
          }
        } catch {
          // Ignore
        }
      }
    }
  } catch {
    // Ignore directory read errors
  }
  res.json({ ok: true, deleted });
}

function persistLanState(): void {
  try {
    ensureRuntimeDirs();
    const payload = {
      claimedPasswordRecord,
      workspaceVersion,
      lanPort,
      ...(isE2eePayload(sharedWorkspace) ? { sharedWorkspace } : {}),
    };
    fs.writeFileSync(LAN_STATE_FILE, JSON.stringify(payload), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Ignore non-fatal runtime persistence errors
  }
}

function loadPersistedLanState(): void {
  try {
    if (!fs.existsSync(LAN_STATE_FILE)) return;
    const raw = fs.readFileSync(LAN_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const rec = parsed.claimedPasswordRecord as Partial<PasswordRecord> | null | undefined;
    if (
      rec &&
      typeof rec.salt === 'string' &&
      rec.salt.length > 0 &&
      typeof rec.hash === 'string' &&
      rec.hash.length > 0
    ) {
      claimedPasswordRecord = { salt: rec.salt, hash: rec.hash };
    }
    if (
      typeof parsed.workspaceVersion === 'number' &&
      Number.isInteger(parsed.workspaceVersion) &&
      parsed.workspaceVersion >= 1
    ) {
      workspaceVersion = parsed.workspaceVersion;
    }
    if (isValidLanPort(parsed.lanPort)) {
      lanPort = parsed.lanPort;
    }
    if (isE2eePayload(parsed.sharedWorkspace)) {
      sharedWorkspace = parsed.sharedWorkspace;
    }
  } catch {
    // Ignore corrupted runtime state file
  }
}

function isDirectLanPeerRequestToPrimary(req: Request): boolean {
  const remoteIp = getClientIp(req);
  if (remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === 'localhost') {
    return false;
  }
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').trim();
  const forwardedFor = String(req.headers['x-forwarded-for'] || '').trim();
  const hostHeader = String(req.headers.host || '').trim().toLowerCase();
  if (
    forwardedHost ||
    forwardedFor ||
    hostHeader.endsWith('.run.app') ||
    hostHeader.includes('aistudio.google.com')
  ) {
    return false;
  }
  return true;
}

function hashPassword(password: string): PasswordRecord {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, record: PasswordRecord): boolean {
  try {
    const derived = crypto.scryptSync(password, record.salt, 64);
    const stored = Buffer.from(record.hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

function getActivePasswordRecord(): PasswordRecord | null {
  if (envPasswordRecord) return envPasswordRecord;
  return claimedPasswordRecord;
}

function getClientIp(req: Request): string {
  const raw = req.socket?.remoteAddress || req.ip || 'unknown';
  return raw.replace(/^::ffff:/, '');
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginAttemptsByIp.get(ip);
  if (!entry || now > entry.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const entry = loginAttemptsByIp.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttemptsByIp.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearRateLimit(ip: string): void {
  loginAttemptsByIp.delete(ip);
}

function createSession(role: 'HOST' | 'CLIENT', req: Request, clientId?: string): string {
  pruneExpiredSessions();
  const ip = getClientIp(req);
  const userAgent = String(req.headers['user-agent'] || 'Unknown Device').slice(0, 120);
  const normalizedClientId =
    typeof clientId === 'string' && clientId.trim().length > 0
      ? clientId.trim().slice(0, 64)
      : undefined;

  for (const [existingToken, existing] of activeSessions.entries()) {
    if (existing.role !== role) continue;
    const sameClientId = Boolean(normalizedClientId && existing.clientId === normalizedClientId);
    const sameDeviceUa = !normalizedClientId && existing.ip === ip && existing.userAgent === userAgent;
    if (sameClientId || sameDeviceUa) {
      activeSessions.delete(existingToken);
    }
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(rawToken)
    .digest('hex')
    .slice(0, 16);
  const token = `${rawToken}.${sig}`;
  const now = Date.now();
  activeSessions.set(token, {
    token,
    role,
    ip,
    userAgent,
    ...(normalizedClientId ? { clientId: normalizedClientId } : {}),
    createdAt: now,
    expiresAt: now + TOKEN_TTL_MS,
  });
  return token;
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [key, session] of activeSessions.entries()) {
    if (now > session.expiresAt) {
      activeSessions.delete(key);
    }
  }
}

function authenticateBearer(req: Request): SessionRecord | null {
  pruneExpiredSessions();
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const presented = header.slice(7).trim();
  if (!presented) return null;

  for (const [storedKey, session] of activeSessions.entries()) {
    const a = Buffer.from(presented);
    const b = Buffer.from(storedKey);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return session;
    }
  }
  return null;
}

function requireLanAuth(req: Request, res: Response, next: NextFunction): void {
  const session = authenticateBearer(req);
  if (!session) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  (req as Request & { lanSession?: SessionRecord }).lanSession = session;
  next();
}

function requireHostAuth(req: Request, res: Response, next: NextFunction): void {
  const session = authenticateBearer(req);
  if (!session || session.role !== 'HOST') {
    res.status(401).json({ error: 'Host authorization required' });
    return;
  }
  (req as Request & { lanSession?: SessionRecord }).lanSession = session;
  next();
}

function getLanIpv4Addresses(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const name of Object.keys(nets)) {
    const addrs = nets[name] || [];
    for (const net of addrs) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
        ips.push(net.address);
      }
    }
  }
  return ips;
}

function getLanUrls(port: number, protocol: 'http' | 'https' = 'https'): string[] {
  const ips = getLanIpv4Addresses();
  const urls = ips.map((ip) => `${protocol}://${ip}:${port}`);
  if (urls.length === 0) {
    urls.push(`${protocol}://127.0.0.1:${port}`);
  }
  return urls;
}

function computeCertFingerprint(certPem: string): string {
  try {
    return new crypto.X509Certificate(certPem).fingerprint256;
  } catch {
    return '';
  }
}

async function resolveTlsCredentials(
  customKeyPath?: string,
  customCertPath?: string
): Promise<TlsCredentials> {
  const keyPath = (customKeyPath || '').trim();
  const certPath = (customCertPath || '').trim();
  if (keyPath && certPath && fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    const key = fs.readFileSync(keyPath, 'utf8');
    const cert = fs.readFileSync(certPath, 'utf8');
    return {
      key,
      cert,
      fingerprint256: computeCertFingerprint(cert),
    };
  }

  const lanIps = getLanIpv4Addresses();
  const altNames: Array<{ type: 2; value: string } | { type: 7; ip: string }> = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
    ...lanIps.map((ip) => ({ type: 7 as const, ip })),
  ];

  const pems = await selfsigned.generate(
    [{ name: 'commonName', value: 'InkPad Local Network' }],
    {
      keyType: 'ec',
      curve: 'P-256',
      algorithm: 'sha256',
      notAfterDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames },
      ],
    }
  );

  return {
    key: pems.private,
    cert: pems.cert,
    fingerprint256: computeCertFingerprint(pems.cert),
  };
}

function isE2eePayload(payload: unknown): payload is E2eeWorkspaceEnvelope {
  if (!payload || typeof payload !== 'object') return false;
  const candidate = payload as Record<string, unknown>;
  return (
    candidate.e2ee === true &&
    candidate.v === 1 &&
    candidate.alg === 'AES-256-GCM' &&
    candidate.kdf === 'PBKDF2-SHA256' &&
    typeof candidate.iterations === 'number' &&
    Number.isFinite(candidate.iterations) &&
    candidate.iterations >= 10000 &&
    typeof candidate.salt === 'string' &&
    candidate.salt.length > 0 &&
    typeof candidate.iv === 'string' &&
    candidate.iv.length > 0 &&
    typeof candidate.ciphertext === 'string' &&
    candidate.ciphertext.length > 0
  );
}

function validateWorkspacePayload(body: unknown): SharedWorkspacePayload | null {
  if (isE2eePayload(body)) {
    return {
      e2ee: true,
      v: 1,
      alg: 'AES-256-GCM',
      kdf: 'PBKDF2-SHA256',
      iterations: body.iterations,
      salt: body.salt,
      iv: body.iv,
      ciphertext: body.ciphertext,
    };
  }
  if (!body || typeof body !== 'object') return null;
  const candidate = body as Record<string, unknown>;
  if (
    !Array.isArray(candidate.notes) ||
    !Array.isArray(candidate.notebooks) ||
    !Array.isArray(candidate.tags) ||
    !Array.isArray(candidate.history)
  ) {
    return null;
  }
  const nextId =
    typeof candidate.nextId === 'number' && Number.isFinite(candidate.nextId) && candidate.nextId >= 1
      ? Math.floor(candidate.nextId)
      : 1;
  return {
    notes: candidate.notes,
    notebooks: candidate.notebooks,
    tags: candidate.tags,
    history: candidate.history,
    nextId,
  };
}

function getActiveClientCount(): number {
  pruneExpiredSessions();
  let count = 0;
  for (const s of activeSessions.values()) {
    if (s.role === 'CLIENT') count += 1;
  }
  return count;
}

function listConnectedClients(): Array<{
  ip: string;
  userAgent: string;
  connectedAt: number;
}> {
  pruneExpiredSessions();
  const list: Array<{ ip: string; userAgent: string; connectedAt: number }> = [];
  for (const s of activeSessions.values()) {
    if (s.role === 'CLIENT') {
      list.push({
        ip: s.ip,
        userAgent: s.userAgent,
        connectedAt: s.createdAt,
      });
    }
  }
  return list;
}

function isValidLanPort(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1024 &&
    value <= 65535 &&
    value !== PRIMARY_PORT
  );
}

async function mountStaticOrVite(app: express.Express, viteDev: ViteDevServer | null): Promise<void> {
  if (viteDev) {
    app.use(viteDev.middlewares);
    return;
  }
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}

async function startDedicatedLanServer(
  port: number,
  viteDev: ViteDevServer | null
): Promise<void> {
  if (!lanTlsCredentials) {
    lanTlsCredentials = await resolveTlsCredentials(
      process.env.LAN_TLS_KEY_PATH,
      process.env.LAN_TLS_CERT_PATH
    );
  }
  const activeTls = lanTlsCredentials;

  // If the dedicated LAN server is already listening on the requested port, keep it live cleanly.
  if (lanServer && lanRunning && lanPort === port) {
    return;
  }

  const lanApp = express();
  lanApp.use(express.json({ limit: '100mb' }));

  lanApp.get('/api/lan/mode', (req, res) => {
    const session = authenticateBearer(req);
    const authed = Boolean(session);
    res.json({
      isLanClient: true,
      serverRunning: true,
      httpsEnabled: true,
      certFingerprint: authed ? activeTls.fingerprint256 : null,
      e2ee: isE2eePayload(sharedWorkspace),
      port,
      urls: authed ? getLanUrls(port, 'https') : [],
      hasPassword: true,
      envLocked: Boolean(envPasswordRecord),
      activeClients: authed ? getActiveClientCount() : 0,
      workspaceVersion,
    });
  });

  lanApp.post('/api/lan/login', (req, res) => {
    const ip = getClientIp(req);
    const limit = checkRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many failed password attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const record = getActivePasswordRecord();
    if (!record || !password || !verifyPassword(password, record)) {
      recordFailedAttempt(ip);
      res.status(401).json({ error: 'Incorrect local network password' });
      return;
    }

    clearRateLimit(ip);
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
    const token = createSession('CLIENT', req, clientId);
    res.json({
      token,
      role: 'CLIENT',
      workspace: sharedWorkspace,
      version: workspaceVersion,
      httpsEnabled: true,
      certFingerprint: activeTls.fingerprint256,
      e2ee: isE2eePayload(sharedWorkspace),
    });
  });

  lanApp.post('/api/lan/logout', requireLanAuth, (req, res) => {
    const session = (req as Request & { lanSession?: SessionRecord }).lanSession;
    if (session) {
      activeSessions.delete(session.token);
    }
    res.json({ ok: true });
  });

  lanApp.get('/api/lan/workspace', requireLanAuth, (_req, res) => {
    res.json({
      workspace: sharedWorkspace,
      version: workspaceVersion,
    });
  });

  lanApp.put('/api/lan/workspace', requireLanAuth, (req, res) => {
    const expectedVersion = req.body?.expectedVersion;
    if (
      typeof expectedVersion !== 'number' ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1 ||
      expectedVersion !== workspaceVersion
    ) {
      res.status(409).json({
        error: 'Workspace version conflict',
        version: workspaceVersion,
        workspace: sharedWorkspace,
      });
      return;
    }
    const parsed = validateWorkspacePayload(req.body?.workspace ?? req.body);
    if (!parsed) {
      res.status(400).json({ error: 'Invalid workspace payload' });
      return;
    }
    if (isE2eePayload(sharedWorkspace) && !isE2eePayload(parsed)) {
      res.status(400).json({ error: 'Encrypted E2EE workspace payload is required.' });
      return;
    }
    sharedWorkspace = parsed;
    workspaceVersion += 1;
    persistLanState();
    res.json({ ok: true, version: workspaceVersion });
  });

  lanApp.get('/api/lan/blobs/:id', requireLanAuth, (req, res) => {
    void handleGetLanBlob(req, res);
  });

  lanApp.put('/api/lan/blobs/:id', requireLanAuth, (req, res) => {
    handlePutLanBlob(req, res);
  });

  await mountStaticOrVite(lanApp, viteDev);

  const previousServer = lanServer;
  await new Promise<void>((resolve, reject) => {
    const srv = https.createServer(
      { key: activeTls.key, cert: activeTls.cert },
      lanApp
    );
    const onError = (err: Error) => {
      srv.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      srv.removeListener('error', onError);
      lanServer = srv;
      lanRunning = true;
      lanPort = port;
      if (previousServer && previousServer !== srv) {
        previousServer.close(() => resolve());
      } else {
        resolve();
      }
    };
    srv.once('error', onError);
    srv.once('listening', onListening);
    srv.listen(port, '0.0.0.0');
  });
}

async function stopDedicatedLanServer(): Promise<void> {
  if (!lanServer) {
    lanRunning = false;
    return;
  }
  const srv = lanServer;
  lanServer = null;
  lanRunning = false;
  await new Promise<void>((resolve) => {
    srv.close(() => resolve());
  });
}

async function bootstrap(): Promise<void> {
  loadPersistedLanState();
  const isProd = process.env.NODE_ENV === 'production';
  const primaryApp = express();
  primaryApp.use('/api/lan', (req, res, next) => {
    if (isDirectLanPeerRequestToPrimary(req)) {
      res.status(403).json({
        error: 'Remote LAN devices must connect over the dedicated HTTPS LAN port.',
      });
      return;
    }
    next();
  });
  primaryApp.use(express.json({ limit: '100mb' }));

  let viteDev: ViteDevServer | null = null;
  if (!isProd) {
    viteDev = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
  }

  // Primary Host API routes
  primaryApp.get('/api/lan/mode', (req, res) => {
    const session = authenticateBearer(req);
    const isHost = Boolean(session && session.role === 'HOST');
    res.json({
      isLanClient: false,
      serverRunning: lanRunning,
      httpsEnabled: true,
      certFingerprint: isHost && lanRunning ? lanTlsCredentials?.fingerprint256 || null : null,
      e2ee: isE2eePayload(sharedWorkspace),
      port: lanPort,
      urls: isHost && lanRunning ? getLanUrls(lanPort, 'https') : [],
      hasPassword: Boolean(getActivePasswordRecord()),
      envLocked: Boolean(envPasswordRecord),
      hostAuthenticated: isHost,
      activeClients: isHost ? getActiveClientCount() : 0,
      clients: isHost ? listConnectedClients() : [],
      workspaceVersion,
    });
  });

  primaryApp.post('/api/lan/login', (req, res) => {
    const ip = getClientIp(req);
    const limit = checkRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many failed password attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const record = getActivePasswordRecord();
    if (!record || !password || !verifyPassword(password, record)) {
      recordFailedAttempt(ip);
      res.status(401).json({ error: 'Incorrect local network password' });
      return;
    }

    clearRateLimit(ip);
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
    const token = createSession('HOST', req, clientId);
    res.json({
      token,
      role: 'HOST',
      serverRunning: lanRunning,
      httpsEnabled: true,
      certFingerprint: lanRunning ? lanTlsCredentials?.fingerprint256 || null : null,
      e2ee: isE2eePayload(sharedWorkspace),
      port: lanPort,
      urls: lanRunning ? getLanUrls(lanPort, 'https') : [],
      activeClients: getActiveClientCount(),
      clients: listConnectedClients(),
      workspaceVersion,
    });
  });

  primaryApp.post('/api/lan/start', async (req, res) => {
    const existingRecord = getActivePasswordRecord();
    const existingSession = authenticateBearer(req);

    const requestedPort =
      req.body?.port !== undefined ? Number(req.body.port) : DEFAULT_LAN_PORT;
    if (!isValidLanPort(requestedPort)) {
      res.status(400).json({
        error: `Port must be between 1024 and 65535 (excluding ${PRIMARY_PORT}).`,
      });
      return;
    }

    const rawPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;

    const prevClaimedPasswordRecord = claimedPasswordRecord;
    const prevSharedWorkspace = sharedWorkspace;
    const prevWorkspaceVersion = workspaceVersion;
    const prevSessionsSnapshot = new Map(activeSessions);
    const prevLanTlsCredentials = lanTlsCredentials;
    const prevLanPort = lanPort;
    const prevLanRunning = lanRunning;
    const prevLanServer = lanServer;

    // If a password or env passcode already exists, require valid HOST Bearer auth (or matching password)
    let issuedToken: string | null = null;
    if (existingRecord) {
      if (!existingSession || existingSession.role !== 'HOST') {
        if (!rawPassword || !verifyPassword(rawPassword, existingRecord)) {
          res.status(401).json({ error: 'Valid password or host session required' });
          return;
        }
        issuedToken = createSession('HOST', req, clientId);
      } else if (rawPassword.length >= 4 && !envPasswordRecord) {
        claimedPasswordRecord = hashPassword(rawPassword);
        // Revoke old client tokens when password rotates
        for (const [k, s] of activeSessions.entries()) {
          if (s.role === 'CLIENT') activeSessions.delete(k);
        }
      }
    } else {
      if (rawPassword.length < 4 || rawPassword.length > 128) {
        res.status(400).json({
          error: 'Please set a password between 4 and 128 characters.',
        });
        return;
      }
      claimedPasswordRecord = hashPassword(rawPassword);
      issuedToken = createSession('HOST', req, clientId);
    }

    const parsedWorkspace = validateWorkspacePayload(req.body?.workspace);
    if (parsedWorkspace) {
      sharedWorkspace = parsedWorkspace;
      workspaceVersion += 1;
    }

    try {
      await startDedicatedLanServer(requestedPort, viteDev);
      persistLanState();
      res.json({
        ok: true,
        token: issuedToken,
        serverRunning: true,
        httpsEnabled: true,
        certFingerprint: lanTlsCredentials?.fingerprint256 || null,
        e2ee: isE2eePayload(sharedWorkspace),
        port: lanPort,
        urls: getLanUrls(lanPort, 'https'),
        activeClients: getActiveClientCount(),
        clients: listConnectedClients(),
        workspaceVersion,
      });
    } catch (err) {
      claimedPasswordRecord = prevClaimedPasswordRecord;
      sharedWorkspace = prevSharedWorkspace;
      workspaceVersion = prevWorkspaceVersion;
      lanTlsCredentials = prevLanTlsCredentials;
      lanPort = prevLanPort;
      lanRunning = prevLanRunning;
      lanServer = prevLanServer;
      activeSessions.clear();
      for (const [k, v] of prevSessionsSnapshot.entries()) {
        activeSessions.set(k, v);
      }
      const msg = err instanceof Error ? err.message : 'Failed to start LAN server';
      res.status(500).json({ error: msg });
    }
  });

  primaryApp.post('/api/lan/stop', requireHostAuth, async (_req, res) => {
    await stopDedicatedLanServer();
    for (const [k, s] of activeSessions.entries()) {
      if (s.role === 'CLIENT') activeSessions.delete(k);
    }
    clearLanBlobsCache();
    persistLanState();
    res.json({
      ok: true,
      serverRunning: false,
      httpsEnabled: true,
      certFingerprint: null,
      port: lanPort,
      urls: [],
      hasPassword: Boolean(getActivePasswordRecord()),
      envLocked: Boolean(envPasswordRecord),
      hostAuthenticated: true,
      activeClients: 0,
      workspaceVersion,
    });
  });

  primaryApp.post('/api/lan/password', requireHostAuth, (req, res) => {
    if (envPasswordRecord) {
      res.status(400).json({
        error: 'Password is managed by LAN_ADMIN_PASSCODE environment configuration.',
      });
      return;
    }
    const newPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (newPassword.length < 4 || newPassword.length > 128) {
      res.status(400).json({ error: 'Password must be between 4 and 128 characters.' });
      return;
    }
    claimedPasswordRecord = hashPassword(newPassword);
    // Disconnect existing remote clients so unauthorized devices must re-enter the new password
    for (const [k, s] of activeSessions.entries()) {
      if (s.role === 'CLIENT') activeSessions.delete(k);
    }
    persistLanState();
    res.json({ ok: true, activeClients: 0 });
  });

  primaryApp.post('/api/lan/reset-password', (_req, res) => {
    if (envPasswordRecord) {
      res.status(400).json({
        error: 'Password is managed by LAN_ADMIN_PASSCODE environment configuration.',
      });
      return;
    }
    if (lanRunning) {
      res.status(409).json({
        error: 'Stop local network sharing before resetting the saved password.',
      });
      return;
    }
    claimedPasswordRecord = null;
    activeSessions.clear();
    sharedWorkspace = {
      notes: [],
      notebooks: [],
      tags: [],
      history: [],
      nextId: 1,
    };
    workspaceVersion += 1;
    clearLanBlobsCache();
    persistLanState();
    res.json({
      isLanClient: false,
      serverRunning: false,
      httpsEnabled: true,
      certFingerprint: null,
      e2ee: false,
      port: lanPort,
      urls: [],
      hasPassword: false,
      envLocked: false,
      hostAuthenticated: false,
      activeClients: 0,
      clients: [],
      workspaceVersion,
    });
  });

  primaryApp.post('/api/lan/revoke-all', requireHostAuth, (_req, res) => {
    for (const [k, s] of activeSessions.entries()) {
      if (s.role === 'CLIENT') activeSessions.delete(k);
    }
    res.json({ ok: true, activeClients: 0 });
  });

  primaryApp.get('/api/lan/workspace', requireLanAuth, (_req, res) => {
    res.json({
      workspace: sharedWorkspace,
      version: workspaceVersion,
    });
  });

  primaryApp.put('/api/lan/workspace', requireLanAuth, (req, res) => {
    const expectedVersion = req.body?.expectedVersion;
    if (
      typeof expectedVersion !== 'number' ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1 ||
      expectedVersion !== workspaceVersion
    ) {
      res.status(409).json({
        error: 'Workspace version conflict',
        version: workspaceVersion,
        workspace: sharedWorkspace,
      });
      return;
    }
    const parsed = validateWorkspacePayload(req.body?.workspace ?? req.body);
    if (!parsed) {
      res.status(400).json({ error: 'Invalid workspace payload' });
      return;
    }
    if (isE2eePayload(sharedWorkspace) && !isE2eePayload(parsed)) {
      res.status(400).json({ error: 'Encrypted E2EE workspace payload is required.' });
      return;
    }
    sharedWorkspace = parsed;
    workspaceVersion += 1;
    persistLanState();
    res.json({ ok: true, version: workspaceVersion });
  });

  primaryApp.post('/api/lan/blobs/prune', requireHostAuth, (req, res) => {
    void handlePruneLanBlobs(req, res);
  });

  primaryApp.get('/api/lan/blobs/:id', requireLanAuth, (req, res) => {
    void handleGetLanBlob(req, res);
  });

  primaryApp.put('/api/lan/blobs/:id', requireLanAuth, (req, res) => {
    handlePutLanBlob(req, res);
  });

  await mountStaticOrVite(primaryApp, viteDev);

  const usePrimaryHttps =
    process.env.LOCAL_HTTPS === 'true' ||
    Boolean((process.env.TLS_KEY_PATH || '').trim() && (process.env.TLS_CERT_PATH || '').trim());

  if (usePrimaryHttps) {
    const primaryTls = await resolveTlsCredentials(
      process.env.TLS_KEY_PATH,
      process.env.TLS_CERT_PATH
    );
    https
      .createServer({ key: primaryTls.key, cert: primaryTls.cert }, primaryApp)
      .listen(PRIMARY_PORT, '0.0.0.0', () => {
        console.log(`InkPad HTTPS server listening on https://0.0.0.0:${PRIMARY_PORT}`);
        if (primaryTls.fingerprint256) {
          console.log(`TLS SHA-256 Fingerprint: ${primaryTls.fingerprint256}`);
        }
      });
  } else {
    primaryApp.listen(PRIMARY_PORT, '0.0.0.0', () => {
      console.log(`InkPad server listening on http://0.0.0.0:${PRIMARY_PORT}`);
    });
  }
}

bootstrap().catch((err) => {
  console.error('Failed to start InkPad server:', err);
  process.exit(1);
});
