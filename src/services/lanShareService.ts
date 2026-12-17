import { E2eeWorkspaceEnvelope } from './cryptoService';
import { DatabaseState } from './notesRepository';

export type SharedLanWorkspace = DatabaseState | E2eeWorkspaceEnvelope;

export interface LanClientInfo {
  ip: string;
  userAgent: string;
  connectedAt: number;
}

export interface LanStatus {
  isLanClient: boolean;
  serverRunning: boolean;
  httpsEnabled?: boolean;
  certFingerprint?: string | null;
  e2ee?: boolean;
  port: number;
  urls: string[];
  hasPassword: boolean;
  envLocked: boolean;
  hostAuthenticated?: boolean;
  activeClients: number;
  clients?: LanClientInfo[];
  workspaceVersion: number;
}

interface CapacitorLocalNetworkPlugin {
  getStatus: () => Promise<LanStatus>;
  startServer: (opts: {
    port: number;
    password: string;
    workspaceJson: string;
  }) => Promise<LanStatus>;
  stopServer: () => Promise<LanStatus>;
  updatePassword: (opts: { password: string }) => Promise<LanStatus>;
  revokeAllSessions: () => Promise<LanStatus>;
  updateWorkspace: (opts: {
    workspaceJson: string;
    expectedVersion?: number;
  }) => Promise<{
    ok: boolean;
    version: number;
    conflict?: boolean;
    workspaceJson?: string;
  }>;
  saveExportFile?: (opts: {
    filename: string;
    mimeType: string;
    base64Data: string;
  }) => Promise<{ ok: boolean; filename: string; location: string; uri?: string }>;
  shareExportFile?: (opts: {
    filename: string;
    mimeType: string;
    base64Data: string;
  }) => Promise<{ ok: boolean; filename: string; location: string; uri?: string }>;
  putLanBlob?: (opts: {
    id: string;
    base64Data: string;
  }) => Promise<{ ok: boolean }>;
  beginLanBlob?: (opts: { id: string }) => Promise<{ transferId: string }>;
  appendLanBlobChunk?: (opts: {
    transferId: string;
    base64Chunk: string;
  }) => Promise<{ ok: boolean }>;
  finishLanBlob?: (opts: { transferId: string }) => Promise<{ ok: boolean }>;
  pruneLanBlobs?: (opts: { activeBlobIds: string[] }) => Promise<{ ok: boolean; deleted?: number }>;
  beginExportFile?: (opts: {
    filename: string;
    mimeType: string;
  }) => Promise<{ transferId: string }>;
  appendExportFileChunk?: (opts: {
    transferId: string;
    base64Chunk: string;
  }) => Promise<{ ok: boolean }>;
  finishExportFile?: (opts: {
    transferId: string;
    preferShare?: boolean;
  }) => Promise<{
    ok: boolean;
    filename: string;
    location: string;
    uri?: string;
    shared?: boolean;
  }>;
  addListener?: (
    eventName: 'workspaceUpdated',
    listener: (data: { workspaceJson: string; version: number }) => void
  ) =>
    | Promise<{ remove: () => Promise<void> | void }>
    | { remove: () => Promise<void> | void };
}

interface WindowWithCapacitor extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      LocalNetwork?: CapacitorLocalNetworkPlugin;
    };
  };
}

export function isCapacitorNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WindowWithCapacitor;
  return Boolean(w.Capacitor?.isNativePlatform?.());
}

export function getCapacitorLanPlugin(): CapacitorLocalNetworkPlugin | null {
  if (typeof window === 'undefined') return null;
  const w = window as WindowWithCapacitor;
  if (w.Capacitor?.isNativePlatform?.() && w.Capacitor?.Plugins?.LocalNetwork) {
    return w.Capacitor.Plugins.LocalNetwork;
  }
  return null;
}

export class LanConflictError extends Error {
  version: number;
  workspace?: SharedLanWorkspace;

  constructor(message: string, version: number, workspace?: SharedLanWorkspace) {
    super(message);
    this.name = 'LanConflictError';
    this.version = version;
    this.workspace = workspace;
  }
}

let inMemoryClientId: string | null = null;
function getLanClientId(): string {
  if (inMemoryClientId) return inMemoryClientId;
  const storageKey = 'inkpad_lan_client_id_v1';
  try {
    const existing = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(storageKey) : null;
    if (existing) {
      inMemoryClientId = existing;
      return existing;
    }
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `client_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(storageKey, created);
    }
    inMemoryClientId = created;
    return created;
  } catch {
    inMemoryClientId = `client_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    return inMemoryClientId;
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchLanMode(token?: string | null): Promise<LanStatus> {
  const cap = getCapacitorLanPlugin();
  if (cap) {
    return cap.getStatus();
  }
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? window.setTimeout(() => controller.abort(), 3500) : null;
  try {
    const res = await fetch('/api/lan/mode', {
      headers,
      cache: 'no-store',
      signal: controller?.signal,
    });
    return parseJsonOrThrow<LanStatus>(res);
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
  }
}

export async function loginLan(password: string): Promise<{
  token: string;
  role: 'HOST' | 'CLIENT';
  workspace?: SharedLanWorkspace;
  version: number;
  serverRunning?: boolean;
  httpsEnabled?: boolean;
  certFingerprint?: string | null;
  e2ee?: boolean;
  port?: number;
  urls?: string[];
  activeClients?: number;
  clients?: LanClientInfo[];
}> {
  const res = await fetch('/api/lan/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, clientId: getLanClientId() }),
  });
  return parseJsonOrThrow(res);
}

export async function logoutLan(token: string): Promise<void> {
  const cap = getCapacitorLanPlugin();
  if (cap) return;
  await fetch('/api/lan/logout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => undefined);
}

export async function startLanServer(opts: {
  password: string;
  port: number;
  workspace: SharedLanWorkspace;
  token?: string | null;
}): Promise<{ status: LanStatus; token: string | null }> {
  const cap = getCapacitorLanPlugin();
  if (cap) {
    const status = await cap.startServer({
      port: opts.port,
      password: opts.password,
      workspaceJson: JSON.stringify(opts.workspace),
    });
    return { status, token: 'native-host' };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  const res = await fetch('/api/lan/start', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      password: opts.password,
      port: opts.port,
      workspace: opts.workspace,
    }),
  });
  const data = await parseJsonOrThrow<{
    ok: boolean;
    token: string | null;
    serverRunning: boolean;
    httpsEnabled?: boolean;
    certFingerprint?: string | null;
    e2ee?: boolean;
    port: number;
    urls: string[];
    activeClients: number;
    clients?: LanClientInfo[];
    workspaceVersion: number;
  }>(res);

  return {
    token: data.token ?? opts.token ?? null,
    status: {
      isLanClient: false,
      serverRunning: data.serverRunning,
      httpsEnabled: data.httpsEnabled ?? true,
      certFingerprint: data.certFingerprint ?? null,
      e2ee: data.e2ee ?? false,
      port: data.port,
      urls: data.urls,
      hasPassword: true,
      envLocked: false,
      hostAuthenticated: true,
      activeClients: data.activeClients,
      clients: data.clients,
      workspaceVersion: data.workspaceVersion,
    },
  };
}

export async function stopLanServer(token: string): Promise<LanStatus> {
  const cap = getCapacitorLanPlugin();
  if (cap) {
    return cap.stopServer();
  }
  const res = await fetch('/api/lan/stop', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await parseJsonOrThrow<{
    ok: boolean;
    serverRunning: boolean;
    httpsEnabled?: boolean;
    certFingerprint?: string | null;
    port?: number;
    urls: string[];
    hasPassword?: boolean;
    envLocked?: boolean;
    hostAuthenticated?: boolean;
    activeClients: number;
    workspaceVersion?: number;
  }>(res);
  return {
    isLanClient: false,
    serverRunning: data.serverRunning,
    httpsEnabled: data.httpsEnabled ?? true,
    certFingerprint: data.certFingerprint ?? null,
    e2ee: false,
    port: data.port ?? 8765,
    urls: data.urls,
    hasPassword: Boolean(data.hasPassword),
    envLocked: Boolean(data.envLocked),
    hostAuthenticated: data.hostAuthenticated ?? true,
    activeClients: data.activeClients,
    clients: [],
    workspaceVersion: data.workspaceVersion ?? 1,
  };
}

export async function resetHostLanPassword(): Promise<LanStatus> {
  const cap = getCapacitorLanPlugin();
  if (cap) {
    return cap.stopServer();
  }
  const res = await fetch('/api/lan/reset-password', {
    method: 'POST',
  });
  return parseJsonOrThrow<LanStatus>(res);
}

export async function updateLanPassword(
  password: string,
  token: string
): Promise<{ activeClients: number }> {
  const cap = getCapacitorLanPlugin();
  if (cap) {
    const status = await cap.updatePassword({ password });
    return { activeClients: status.activeClients };
  }
  const res = await fetch('/api/lan/password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ password }),
  });
  return parseJsonOrThrow<{ activeClients: number }>(res);
}

export async function revokeAllLanSessions(
  token: string
): Promise<{ activeClients: number }> {
  const cap = getCapacitorLanPlugin();
  if (cap) {
    const status = await cap.revokeAllSessions();
    return { activeClients: status.activeClients };
  }
  const res = await fetch('/api/lan/revoke-all', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonOrThrow<{ activeClients: number }>(res);
}

export async function pullLanWorkspace(
  token: string
): Promise<{ workspace: SharedLanWorkspace; version: number }> {
  const res = await fetch('/api/lan/workspace', {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  return parseJsonOrThrow<{ workspace: SharedLanWorkspace; version: number }>(res);
}

export async function pushLanWorkspace(
  workspace: SharedLanWorkspace,
  token: string,
  expectedVersion?: number,
  options?: { keepalive?: boolean }
): Promise<{ version: number }> {
  const resolvedExpectedVersion =
    typeof expectedVersion === 'number' && Number.isInteger(expectedVersion) && expectedVersion >= 1
      ? expectedVersion
      : 1;
  const cap = getCapacitorLanPlugin();
  if (cap) {
    const res = await cap.updateWorkspace({
      workspaceJson: JSON.stringify(workspace),
      expectedVersion: resolvedExpectedVersion,
    });
    if (res && res.conflict) {
      let remoteWs: SharedLanWorkspace | undefined;
      if (res.workspaceJson) {
        try {
          remoteWs = JSON.parse(res.workspaceJson) as SharedLanWorkspace;
        } catch {
          remoteWs = undefined;
        }
      }
      throw new LanConflictError('Workspace version conflict', res.version, remoteWs);
    }
    return { version: res.version };
  }
  const bodyObj: Record<string, unknown> = {
    workspace,
    expectedVersion: resolvedExpectedVersion,
  };
  const bodyStr = JSON.stringify(bodyObj);
  const useKeepalive = Boolean(options?.keepalive && bodyStr.length <= 60_000);
  const res = await fetch('/api/lan/workspace', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: bodyStr,
    ...(useKeepalive ? { keepalive: true } : {}),
  });
  if (res.status === 409) {
    const conflictData = (await res.json().catch(() => ({}))) as {
      error?: string;
      version?: number;
      workspace?: SharedLanWorkspace;
    };
    throw new LanConflictError(
      conflictData.error || 'Workspace version conflict',
      typeof conflictData.version === 'number' ? conflictData.version : 0,
      conflictData.workspace
    );
  }
  return parseJsonOrThrow<{ version: number }>(res);
}

const LAN_BLOB_ID_REGEX = /^[a-zA-Z0-9_-]{8,128}$/;

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function pushLanBlob(
  blobId: string,
  bytes: Uint8Array,
  token: string
): Promise<void> {
  if (!LAN_BLOB_ID_REGEX.test(blobId)) {
    throw new Error('Invalid attachment blob ID');
  }
  const cap = getCapacitorLanPlugin();
  if (cap) {
    const CHUNK_BYTES = 2 * 1024 * 1024;
    if (
      bytes.byteLength > CHUNK_BYTES &&
      typeof cap.beginLanBlob === 'function' &&
      typeof cap.appendLanBlobChunk === 'function' &&
      typeof cap.finishLanBlob === 'function'
    ) {
      const { transferId } = await cap.beginLanBlob({ id: blobId });
      for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_BYTES) {
        const slice = bytes.subarray(offset, offset + CHUNK_BYTES);
        await cap.appendLanBlobChunk({
          transferId,
          base64Chunk: uint8ArrayToBase64(slice),
        });
      }
      await cap.finishLanBlob({ transferId });
      return;
    }
    if (typeof cap.putLanBlob === 'function') {
      await cap.putLanBlob({
        id: blobId,
        base64Data: uint8ArrayToBase64(bytes),
      });
    }
    return;
  }
  const payload = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const res = await fetch(`/api/lan/blobs/${encodeURIComponent(blobId)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/octet-stream',
      Authorization: `Bearer ${token}`,
    },
    body: payload,
  });
  await parseJsonOrThrow<{ ok: boolean }>(res);
}

export async function pullLanBlob(
  blobId: string,
  token: string
): Promise<Uint8Array | null> {
  if (!LAN_BLOB_ID_REGEX.test(blobId)) {
    return null;
  }
  const res = await fetch(`/api/lan/blobs/${encodeURIComponent(blobId)}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Attachment fetch failed (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

export async function pruneLanBlobs(
  activeBlobIds: string[],
  token?: string | null
): Promise<void> {
  const validIds = activeBlobIds.filter((id) => LAN_BLOB_ID_REGEX.test(id));
  const cap = getCapacitorLanPlugin();
  if (cap) {
    if (typeof cap.pruneLanBlobs === 'function') {
      await cap.pruneLanBlobs({ activeBlobIds: validIds });
    }
    return;
  }
  if (!token) return;
  const res = await fetch('/api/lan/blobs/prune', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ activeBlobIds: validIds }),
  });
  if (!res.ok) return;
}


