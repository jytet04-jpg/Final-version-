package com.inkpad.notes;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.res.AssetManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLServerSocketFactory;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "LocalNetwork")
public class LocalNetworkPlugin extends Plugin {

    private static final int DEFAULT_PORT = 8765;
    private static final long MAX_BODY_BYTES = 100L * 1024L * 1024L;
    private static final long TOKEN_TTL_MS = 12L * 60L * 60L * 1000L;
    private static final long RATE_WINDOW_MS = 60L * 1000L;
    private static final int MAX_LOGIN_ATTEMPTS = 5;
    private static final int PBKDF2_ITERATIONS = 65536;
    private static final int STREAM_BUFFER_BYTES = 65536;

    private final SecureRandom secureRandom = new SecureRandom();
    private final Object stateLock = new Object();
    private final ConcurrentHashMap<String, SessionInfo> sessions = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, RateEntry> rateLimits = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, ExportTransferState> pendingExports = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, LanBlobTransferState> pendingLanBlobs = new ConcurrentHashMap<>();
    private final AtomicInteger workspaceVersion = new AtomicInteger(1);

    private volatile ServerSocket serverSocket;
    private volatile boolean running = false;
    private volatile int activePort = DEFAULT_PORT;
    private volatile byte[] passwordSalt;
    private volatile byte[] passwordHash;
    private volatile SSLContext cachedSslContext;
    private volatile String tlsFingerprint256 = "";
    private volatile String workspaceJson =
        "{\"notes\":[],\"notebooks\":[],\"tags\":[],\"history\":[],\"nextId\":1}";

    private ExecutorService clientPool;
    private WifiManager.WifiLock wifiLock;

    private static class ExportTransferState {
        final File tempFile;
        final String filename;
        final String mimeType;
        final FileOutputStream fos;

        ExportTransferState(File tempFile, String filename, String mimeType, FileOutputStream fos) {
            this.tempFile = tempFile;
            this.filename = filename;
            this.mimeType = mimeType;
            this.fos = fos;
        }
    }

    private static class LanBlobTransferState {
        final File tempFile;
        final File targetFile;
        final FileOutputStream fos;

        LanBlobTransferState(File tempFile, File targetFile, FileOutputStream fos) {
            this.tempFile = tempFile;
            this.targetFile = targetFile;
            this.fos = fos;
        }
    }

    private static class SessionInfo {
        final String ip;
        final String userAgent;
        final String clientId;
        final long createdAt;
        final long expiresAt;

        SessionInfo(String ip, String userAgent, String clientId, long createdAt, long expiresAt) {
            this.ip = ip;
            this.userAgent = userAgent;
            this.clientId = clientId;
            this.createdAt = createdAt;
            this.expiresAt = expiresAt;
        }
    }

    private static class RateEntry {
        int count;
        long resetAt;

        RateEntry(int count, long resetAt) {
            this.count = count;
            this.resetAt = resetAt;
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        pruneExpiredSessions();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void startServer(PluginCall call) {
        int port = call.getInt("port", DEFAULT_PORT);
        String password = call.getString("password", "");
        String initialWorkspace = call.getString("workspaceJson", null);

        if (port < 1024 || port > 65535 || port == 3000) {
            call.reject("Port must be between 1024 and 65535.");
            return;
        }
        String trimmedPassword = password != null ? password.trim() : "";
        if (trimmedPassword.length() < 4 || trimmedPassword.length() > 128) {
            call.reject("Password must be between 4 and 128 characters.");
            return;
        }

        byte[] prevSalt;
        byte[] prevHash;
        String prevWorkspaceJson;
        int prevVersion;
        int prevPort;
        boolean prevRunning;

        synchronized (stateLock) {
            prevSalt = this.passwordSalt;
            prevHash = this.passwordHash;
            prevWorkspaceJson = this.workspaceJson;
            prevVersion = this.workspaceVersion.get();
            prevPort = this.activePort;
            prevRunning = this.running;
        }

        try {
            byte[] salt = new byte[16];
            secureRandom.nextBytes(salt);
            byte[] hash = pbkdf2(trimmedPassword, salt);

            synchronized (stateLock) {
                if (this.running && this.serverSocket != null && !this.serverSocket.isClosed() && this.activePort == port) {
                    this.passwordSalt = salt;
                    this.passwordHash = hash;
                    this.sessions.clear();
                    if (initialWorkspace != null && !initialWorkspace.isEmpty()) {
                        this.workspaceJson = initialWorkspace;
                        this.workspaceVersion.incrementAndGet();
                    }
                } else {
                    SSLContext sslCtx = getOrCreateTlsContext();
                    SSLServerSocketFactory ssf = sslCtx.getServerSocketFactory();
                    SSLServerSocket ss = (SSLServerSocket) ssf.createServerSocket(
                        port,
                        64,
                        InetAddress.getByName("0.0.0.0")
                    );
                    stopInternal();
                    this.passwordSalt = salt;
                    this.passwordHash = hash;
                    if (initialWorkspace != null && !initialWorkspace.isEmpty()) {
                        this.workspaceJson = initialWorkspace;
                        this.workspaceVersion.incrementAndGet();
                    }
                    this.serverSocket = ss;
                    this.activePort = port;
                    this.running = true;
                    this.clientPool = new ThreadPoolExecutor(
                        4,
                        32,
                        60L,
                        TimeUnit.SECONDS,
                        new ArrayBlockingQueue<>(64)
                    );
                    acquireWifiLock();

                    Thread acceptThread = new Thread(() -> acceptLoop(ss), "InkPadLanAccept");
                    acceptThread.setDaemon(true);
                    acceptThread.start();
                }
            }

            call.resolve(buildStatusObject());
        } catch (Exception e) {
            synchronized (stateLock) {
                this.passwordSalt = prevSalt;
                this.passwordHash = prevHash;
                this.workspaceJson = prevWorkspaceJson;
                this.workspaceVersion.set(prevVersion);
                this.activePort = prevPort;
                if (!prevRunning) {
                    stopInternal();
                }
            }
            call.reject("Failed to start local server: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        synchronized (stateLock) {
            stopInternal();
            passwordSalt = null;
            passwordHash = null;
            clearLanBlobsCache();
        }
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void updatePassword(PluginCall call) {
        String password = call.getString("password", "");
        String trimmed = password != null ? password.trim() : "";
        if (trimmed.length() < 4 || trimmed.length() > 128) {
            call.reject("Password must be between 4 and 128 characters.");
            return;
        }
        try {
            byte[] salt = new byte[16];
            secureRandom.nextBytes(salt);
            byte[] hash = pbkdf2(trimmed, salt);
            synchronized (stateLock) {
                this.passwordSalt = salt;
                this.passwordHash = hash;
                this.sessions.clear();
            }
            call.resolve(buildStatusObject());
        } catch (Exception e) {
            call.reject("Failed to update password: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void revokeAllSessions(PluginCall call) {
        sessions.clear();
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void updateWorkspace(PluginCall call) {
        String json = call.getString("workspaceJson", null);
        if (json == null || json.isEmpty()) {
            call.reject("Missing workspaceJson");
            return;
        }
        Integer expectedVersion = call.getInt("expectedVersion");
        int nextVersion;
        synchronized (stateLock) {
            int currentVersion = this.workspaceVersion.get();
            if (expectedVersion == null || expectedVersion.intValue() < 1 || expectedVersion.intValue() != currentVersion) {
                JSObject conflictRet = new JSObject();
                conflictRet.put("ok", false);
                conflictRet.put("conflict", true);
                conflictRet.put("version", currentVersion);
                conflictRet.put("workspaceJson", this.workspaceJson);
                call.resolve(conflictRet);
                return;
            }
            this.workspaceJson = json;
            nextVersion = this.workspaceVersion.incrementAndGet();
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("version", nextVersion);
        call.resolve(ret);
    }

    @PluginMethod
    public void putLanBlob(PluginCall call) {
        String id = call.getString("id", "");
        String base64Data = call.getString("base64Data", "");
        if (id == null || !id.matches("^[a-zA-Z0-9_-]{8,128}$")) {
            call.reject("Invalid attachment blob ID");
            return;
        }
        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Missing attachment binary data");
            return;
        }
        try {
            File target = resolveLanBlobFile(id);
            if (target == null) {
                call.reject("Invalid attachment path");
                return;
            }
            byte[] decoded = Base64.decode(base64Data, Base64.DEFAULT);
            try (FileOutputStream fos = new FileOutputStream(target)) {
                fos.write(decoded);
                fos.flush();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to store LAN attachment: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void beginLanBlob(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || !id.matches("^[a-zA-Z0-9_-]{8,128}$")) {
            call.reject("Invalid attachment blob ID");
            return;
        }
        try {
            File target = resolveLanBlobFile(id);
            if (target == null) {
                call.reject("Invalid attachment path");
                return;
            }
            String transferId = createToken().substring(0, 24);
            File tempFile = new File(target.getParentFile(), id + "." + transferId + ".tmp");
            FileOutputStream fos = new FileOutputStream(tempFile);
            pendingLanBlobs.put(transferId, new LanBlobTransferState(tempFile, target, fos));
            JSObject ret = new JSObject();
            ret.put("transferId", transferId);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to initialize chunked attachment transfer: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void appendLanBlobChunk(PluginCall call) {
        String transferId = call.getString("transferId", "");
        String base64Chunk = call.getString("base64Chunk", "");
        LanBlobTransferState state = pendingLanBlobs.get(transferId);
        if (state == null) {
            call.reject("Unknown attachment transfer session");
            return;
        }
        try {
            if (base64Chunk != null && !base64Chunk.isEmpty()) {
                byte[] decoded = Base64.decode(base64Chunk, Base64.DEFAULT);
                state.fos.write(decoded);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            pendingLanBlobs.remove(transferId);
            cleanupTransferStream(state.fos, state.tempFile);
            call.reject("Failed to write attachment chunk: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void finishLanBlob(PluginCall call) {
        String transferId = call.getString("transferId", "");
        LanBlobTransferState state = pendingLanBlobs.remove(transferId);
        if (state == null) {
            call.reject("Unknown attachment transfer session");
            return;
        }
        try {
            state.fos.flush();
            state.fos.close();
            if (!state.tempFile.exists() || state.tempFile.length() <= 0) {
                state.tempFile.delete();
                call.reject("Empty attachment payload");
                return;
            }
            commitTempFile(state.tempFile, state.targetFile);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            cleanupTransferStream(state.fos, state.tempFile);
            call.reject("Failed to finalize attachment: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void saveExportFile(PluginCall call) {
        String rawFilename = call.getString("filename", "InkPad_Export");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String base64Data = call.getString("base64Data", "");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Missing export file data.");
            return;
        }

        String safeFilename = sanitizeExportFilename(rawFilename);
        String safeMime = (mimeType != null && !mimeType.trim().isEmpty())
            ? mimeType.trim()
            : "application/octet-stream";

        try {
            byte[] fileBytes = Base64.decode(base64Data, Base64.DEFAULT);
            SavedFileResult saved = writeBytesToDownloads(safeFilename, safeMime, fileBytes);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("filename", saved.filename);
            ret.put("location", saved.displayLocation);
            ret.put("uri", saved.uri != null ? saved.uri.toString() : "");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to save export file: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void shareExportFile(PluginCall call) {
        String rawFilename = call.getString("filename", "InkPad_Export");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String base64Data = call.getString("base64Data", "");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Missing export file data.");
            return;
        }

        String safeFilename = sanitizeExportFilename(rawFilename);
        String safeMime = (mimeType != null && !mimeType.trim().isEmpty())
            ? mimeType.trim()
            : "application/octet-stream";

        try {
            byte[] fileBytes = Base64.decode(base64Data, Base64.DEFAULT);
            SavedFileResult saved = writeBytesToDownloads(safeFilename, safeMime, fileBytes);
            triggerNativeShareIntent(saved, safeMime);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("filename", saved.filename);
            ret.put("location", saved.displayLocation);
            ret.put("uri", saved.uri != null ? saved.uri.toString() : "");
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to share export file: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void beginExportFile(PluginCall call) {
        String rawFilename = call.getString("filename", "InkPad_Export");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String safeFilename = sanitizeExportFilename(rawFilename);
        String safeMime = (mimeType != null && !mimeType.trim().isEmpty())
            ? mimeType.trim()
            : "application/octet-stream";

        try {
            File dir = new File(getContext().getCacheDir(), "inkpad_export_tmp");
            if (!dir.exists()) {
                dir.mkdirs();
            }
            String transferId = createToken().substring(0, 24);
            File tempFile = new File(dir, "export_" + transferId + ".tmp");
            FileOutputStream fos = new FileOutputStream(tempFile);
            pendingExports.put(transferId, new ExportTransferState(tempFile, safeFilename, safeMime, fos));

            JSObject ret = new JSObject();
            ret.put("transferId", transferId);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to initialize chunked export: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void appendExportFileChunk(PluginCall call) {
        String transferId = call.getString("transferId", "");
        String base64Chunk = call.getString("base64Chunk", "");
        ExportTransferState state = pendingExports.get(transferId);
        if (state == null) {
            call.reject("Unknown export transfer session");
            return;
        }
        try {
            if (base64Chunk != null && !base64Chunk.isEmpty()) {
                byte[] decoded = Base64.decode(base64Chunk, Base64.DEFAULT);
                state.fos.write(decoded);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            pendingExports.remove(transferId);
            cleanupTransferStream(state.fos, state.tempFile);
            call.reject("Failed to write export chunk: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void finishExportFile(PluginCall call) {
        String transferId = call.getString("transferId", "");
        boolean preferShare = call.getBoolean("preferShare", false);
        ExportTransferState state = pendingExports.remove(transferId);
        if (state == null) {
            call.reject("Unknown export transfer session");
            return;
        }
        try {
            state.fos.flush();
            state.fos.close();
            if (!state.tempFile.exists()) {
                call.reject("Export file buffer missing");
                return;
            }
            SavedFileResult saved;
            try (InputStream fis = new BufferedInputStream(new FileInputStream(state.tempFile), STREAM_BUFFER_BYTES)) {
                saved = writeInputStreamToDownloads(state.filename, state.mimeType, fis);
            }
            boolean shared = false;
            if (preferShare) {
                triggerNativeShareIntent(saved, state.mimeType);
                shared = true;
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("filename", saved.filename);
            ret.put("location", saved.displayLocation);
            ret.put("uri", saved.uri != null ? saved.uri.toString() : "");
            ret.put("shared", shared);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to finish export file: " + e.getMessage(), e);
        } finally {
            state.tempFile.delete();
        }
    }

    private void triggerNativeShareIntent(SavedFileResult saved, String safeMime) {
        if (saved.uri == null) return;
        Intent shareIntent = new Intent(Intent.ACTION_SEND);
        shareIntent.setType(safeMime);
        shareIntent.putExtra(Intent.EXTRA_STREAM, saved.uri);
        shareIntent.putExtra(Intent.EXTRA_SUBJECT, saved.filename);
        shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

        Intent chooser = Intent.createChooser(shareIntent, "Share or Save " + saved.filename);
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(chooser);
    }

    private void cleanupTransferStream(FileOutputStream fos, File tempFile) {
        try {
            if (fos != null) fos.close();
        } catch (Exception ignored) {
        }
        if (tempFile != null && tempFile.exists()) {
            tempFile.delete();
        }
    }

    private void commitTempFile(File tempFile, File targetFile) throws IOException {
        if (tempFile.renameTo(targetFile)) {
            return;
        }
        try (InputStream in = new BufferedInputStream(new FileInputStream(tempFile), STREAM_BUFFER_BYTES);
             OutputStream out = new BufferedOutputStream(new FileOutputStream(targetFile), STREAM_BUFFER_BYTES)) {
            byte[] buf = new byte[STREAM_BUFFER_BYTES];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            out.flush();
        } finally {
            tempFile.delete();
        }
    }

    private static class SavedFileResult {
        final String filename;
        final String displayLocation;
        final Uri uri;

        SavedFileResult(String filename, String displayLocation, Uri uri) {
            this.filename = filename;
            this.displayLocation = displayLocation;
            this.uri = uri;
        }
    }

    private String sanitizeExportFilename(String rawFilename) {
        String base = rawFilename == null ? "InkPad_Export" : rawFilename.trim();
        base = base.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", "_");
        if (base.isEmpty() || base.equals(".") || base.equals("..")) {
            base = "InkPad_Export";
        }
        return base;
    }

    private SavedFileResult writeBytesToDownloads(String filename, String mimeType, byte[] bytes)
        throws IOException {
        try (ByteArrayInputStream bais = new ByteArrayInputStream(bytes)) {
            return writeInputStreamToDownloads(filename, mimeType, bais);
        }
    }

    private SavedFileResult writeInputStreamToDownloads(String filename, String mimeType, InputStream source)
        throws IOException {
        Context ctx = getContext();
        byte[] buffer = new byte[STREAM_BUFFER_BYTES];
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = ctx.getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/InkPad");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("Could not create file in Downloads/InkPad");
            }
            try (OutputStream os = resolver.openOutputStream(uri)) {
                if (os == null) {
                    throw new IOException("Could not open output stream");
                }
                int n;
                while ((n = source.read(buffer)) != -1) {
                    os.write(buffer, 0, n);
                }
                os.flush();
            } catch (IOException e) {
                try {
                    resolver.delete(uri, null, null);
                } catch (Exception ignored) {
                }
                throw e;
            }

            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
            return new SavedFileResult(filename, "Downloads/InkPad/" + filename, uri);
        }

        File targetDir;
        try {
            File publicDownloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            File inkpadDir = new File(publicDownloads, "InkPad");
            if (!inkpadDir.exists()) {
                inkpadDir.mkdirs();
            }
            targetDir = inkpadDir.canWrite() ? inkpadDir : ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        } catch (SecurityException e) {
            targetDir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        }
        if (targetDir == null) {
            targetDir = ctx.getFilesDir();
        }
        if (!targetDir.exists()) {
            targetDir.mkdirs();
        }
        File outFile = new File(targetDir, filename);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            int n;
            while ((n = source.read(buffer)) != -1) {
                fos.write(buffer, 0, n);
            }
            fos.flush();
        }
        MediaScannerConnection.scanFile(ctx, new String[]{outFile.getAbsolutePath()}, new String[]{mimeType}, null);
        return new SavedFileResult(filename, outFile.getAbsolutePath(), Uri.fromFile(outFile));
    }

    @Override
    protected void handleOnDestroy() {
        for (ExportTransferState state : pendingExports.values()) {
            cleanupTransferStream(state.fos, state.tempFile);
        }
        pendingExports.clear();
        for (LanBlobTransferState state : pendingLanBlobs.values()) {
            cleanupTransferStream(state.fos, state.tempFile);
        }
        pendingLanBlobs.clear();
        stopInternal();
        super.handleOnDestroy();
    }

    private void stopInternal() {
        running = false;
        sessions.clear();
        rateLimits.clear();
        releaseWifiLock();
        ServerSocket ss = serverSocket;
        serverSocket = null;
        if (ss != null) {
            try {
                ss.close();
            } catch (IOException ignored) {
            }
        }
        ExecutorService pool = clientPool;
        clientPool = null;
        if (pool != null) {
            pool.shutdownNow();
        }
    }

    private void acquireWifiLock() {
        try {
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null && wifiLock == null) {
                @SuppressWarnings("deprecation")
                WifiManager.WifiLock lock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "InkPad:LanServer");
                lock.setReferenceCounted(false);
                lock.acquire();
                wifiLock = lock;
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseWifiLock() {
        try {
            if (wifiLock != null && wifiLock.isHeld()) {
                wifiLock.release();
            }
        } catch (Exception ignored) {
        } finally {
            wifiLock = null;
        }
    }

    private File resolveLanBlobFile(String id) throws IOException {
        if (id == null || !id.matches("^[a-zA-Z0-9_-]{8,128}$")) {
            return null;
        }
        File dir = new File(getContext().getCacheDir(), "inkpad_lan_blobs");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        File target = new File(dir, id);
        String dirCanon = dir.getCanonicalPath();
        String targetCanon = target.getCanonicalPath();
        if (!targetCanon.startsWith(dirCanon + File.separator)) {
            return null;
        }
        return target;
    }

    private void clearLanBlobsCache() {
        try {
            File dir = new File(getContext().getCacheDir(), "inkpad_lan_blobs");
            if (!dir.exists()) return;
            File[] files = dir.listFiles();
            if (files == null) return;
            String dirCanon = dir.getCanonicalPath();
            for (File f : files) {
                if (f.getCanonicalPath().startsWith(dirCanon + File.separator)) {
                    f.delete();
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void acceptLoop(ServerSocket ss) {
        while (running && !ss.isClosed()) {
            try {
                Socket client = ss.accept();
                ExecutorService pool = clientPool;
                if (pool != null && !pool.isShutdown()) {
                    try {
                        pool.execute(() -> handleClient(client));
                    } catch (RejectedExecutionException rejected) {
                        try {
                            client.close();
                        } catch (IOException ignored) {
                        }
                    }
                } else {
                    client.close();
                }
            } catch (IOException ignored) {
                if (!running) break;
            }
        }
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setTcpNoDelay(true);
            s.setSoTimeout(30000);
            BufferedInputStream in = new BufferedInputStream(s.getInputStream(), 16384);
            BufferedOutputStream out = new BufferedOutputStream(s.getOutputStream(), 32768);

            String remoteIp =
                s.getInetAddress() != null ? s.getInetAddress().getHostAddress() : "unknown";

            int requestsOnSocket = 0;
            while (running && !s.isClosed() && requestsOnSocket < 100) {
                in.mark(1);
                int peek = in.read();
                if (peek == -1) break;
                in.reset();

                ByteArrayOutputStream headerBuf = new ByteArrayOutputStream(1024);
                int matchState = 0;
                int bVal;
                while (headerBuf.size() < 32768 && (bVal = in.read()) != -1) {
                    headerBuf.write(bVal);
                    if (matchState == 0 && bVal == '\r') matchState = 1;
                    else if (matchState == 1 && bVal == '\n') matchState = 2;
                    else if (matchState == 2 && bVal == '\r') matchState = 3;
                    else if (matchState == 3 && bVal == '\n') break;
                    else matchState = (bVal == '\r') ? 1 : 0;
                }
                if (matchState != 3 || headerBuf.size() == 0) break;

                requestsOnSocket++;
                String headerText = new String(headerBuf.toByteArray(), StandardCharsets.ISO_8859_1);
                String[] lines = headerText.split("\r\n");
                if (lines.length == 0) break;

                String[] reqLine = lines[0].split(" ");
                if (reqLine.length < 2) break;
                String method = reqLine[0].toUpperCase(Locale.ROOT);
                String rawTarget = reqLine[1];
                String httpVersion = reqLine.length >= 3 ? reqLine[2].toUpperCase(Locale.ROOT) : "HTTP/1.1";
                int qIdx = rawTarget.indexOf('?');
                String reqPath = qIdx >= 0 ? rawTarget.substring(0, qIdx) : rawTarget;

                Map<String, String> headers = new HashMap<>();
                for (int i = 1; i < lines.length; i++) {
                    int colon = lines[i].indexOf(':');
                    if (colon > 0) {
                        headers.put(
                            lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT),
                            lines[i].substring(colon + 1).trim()
                        );
                    }
                }

                String connHeader = headers.getOrDefault("connection", "").toLowerCase(Locale.ROOT);
                boolean keepAlive = httpVersion.equals("HTTP/1.1")
                    ? !connHeader.contains("close")
                    : connHeader.contains("keep-alive");

                long contentLength = 0L;
                String clStr = headers.get("content-length");
                if (clStr != null) {
                    try {
                        contentLength = Long.parseLong(clStr);
                    } catch (NumberFormatException ignored) {
                        sendJson(out, 400, "{\"error\":\"Invalid Content-Length\"}", false);
                        break;
                    }
                }
                boolean isBlobPut = reqPath.startsWith("/api/lan/blobs/") && method.equals("PUT");
                if (contentLength < 0L || (!isBlobPut && contentLength > MAX_BODY_BYTES)) {
                    sendJson(out, 413, "{\"error\":\"Payload too large\"}", false);
                    break;
                }

                String body = "";
                if (isBlobPut) {
                    String token = authenticateRequest(headers);
                    if (token == null) {
                        sendJson(out, 401, "{\"error\":\"Authentication required\"}", false);
                        break;
                    }
                    String blobId = reqPath.substring("/api/lan/blobs/".length());
                    File target = resolveLanBlobFile(blobId);
                    if (target == null) {
                        sendJson(out, 400, "{\"error\":\"Invalid blob ID\"}", false);
                        break;
                    }
                    if (contentLength <= 0L) {
                        sendJson(out, 400, "{\"error\":\"Missing attachment binary payload\"}", keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                    File tmpFile = new File(
                        target.getParentFile(),
                        blobId + "." + createToken().substring(0, 8) + ".tmp"
                    );
                    long remaining = contentLength;
                    byte[] chunk = new byte[STREAM_BUFFER_BYTES];
                    boolean truncated = false;
                    try (FileOutputStream fos = new FileOutputStream(tmpFile)) {
                        while (remaining > 0L) {
                            int toRead = (int) Math.min(chunk.length, remaining);
                            int read = in.read(chunk, 0, toRead);
                            if (read == -1) {
                                truncated = true;
                                break;
                            }
                            fos.write(chunk, 0, read);
                            remaining -= read;
                        }
                        fos.flush();
                    } catch (IOException ioe) {
                        tmpFile.delete();
                        throw ioe;
                    }
                    if (truncated || remaining > 0L) {
                        tmpFile.delete();
                        sendJson(out, 400, "{\"error\":\"Incomplete attachment upload\"}", false);
                        break;
                    }
                    commitTempFile(tmpFile, target);
                    sendJson(out, 200, "{\"ok\":true}", keepAlive);
                    if (!keepAlive) break;
                    continue;
                }

                if (contentLength > 0L) {
                    int clInt = (int) contentLength;
                    byte[] bodyBytes = new byte[clInt];
                    int totalRead = 0;
                    while (totalRead < clInt) {
                        int read = in.read(bodyBytes, totalRead, clInt - totalRead);
                        if (read == -1) break;
                        totalRead += read;
                    }
                    body = new String(bodyBytes, 0, totalRead, StandardCharsets.UTF_8);
                }

                if (method.equals("OPTIONS")) {
                    sendEmpty(out, 204, "No Content", keepAlive);
                    if (!keepAlive) break;
                    continue;
                }

                if (reqPath.equals("/api/lan/mode") && method.equals("GET")) {
                    pruneExpiredSessions();
                    boolean authed = authenticateRequest(headers) != null;
                    JSONObject obj = new JSONObject();
                    obj.put("isLanClient", true);
                    obj.put("serverRunning", true);
                    obj.put("httpsEnabled", true);
                    obj.put("certFingerprint", authed ? tlsFingerprint256 : "");
                    obj.put("e2ee", isE2eeJsonString(workspaceJson));
                    obj.put("port", activePort);
                    obj.put("hasPassword", true);
                    obj.put("envLocked", false);
                    obj.put("activeClients", authed ? sessions.size() : 0);
                    obj.put("workspaceVersion", workspaceVersion.get());
                    sendJson(out, 200, obj.toString(), keepAlive);
                    if (!keepAlive) break;
                    continue;
                }

                if (reqPath.equals("/api/lan/login") && method.equals("POST")) {
                    long now = System.currentTimeMillis();
                    RateEntry rate = rateLimits.get(remoteIp);
                    if (rate != null && now <= rate.resetAt && rate.count >= MAX_LOGIN_ATTEMPTS) {
                        long retry = Math.max(1L, (rate.resetAt - now + 999L) / 1000L);
                        sendJson(
                            out,
                            429,
                            "{\"error\":\"Too many failed password attempts. Try again in " + retry + "s.\"}",
                            keepAlive
                        );
                        if (!keepAlive) break;
                        continue;
                    }

                    JSONObject jsonBody;
                    try {
                        jsonBody = new JSONObject(body.isEmpty() ? "{}" : body);
                    } catch (JSONException je) {
                        sendJson(out, 400, "{\"error\":\"Invalid JSON body\"}", keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                    String password = jsonBody.optString("password", "");
                    if (!verifyPassword(password)) {
                        recordFailedAttempt(remoteIp);
                        sendJson(out, 401, "{\"error\":\"Incorrect local network password\"}", keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }

                    rateLimits.remove(remoteIp);
                    pruneExpiredSessions();
                    String clientId = jsonBody.optString("clientId", "").trim();
                    if (clientId.length() > 64) clientId = clientId.substring(0, 64);
                    String ua = headers.getOrDefault("user-agent", "LAN Browser");
                    if (ua.length() > 120) ua = ua.substring(0, 120);

                    Iterator<Map.Entry<String, SessionInfo>> sit = sessions.entrySet().iterator();
                    while (sit.hasNext()) {
                        SessionInfo existingInfo = sit.next().getValue();
                        boolean sameClient = !clientId.isEmpty() && clientId.equals(existingInfo.clientId);
                        boolean sameDeviceUa = clientId.isEmpty()
                            && remoteIp.equals(existingInfo.ip)
                            && ua.equals(existingInfo.userAgent);
                        if (sameClient || sameDeviceUa) {
                            sit.remove();
                        }
                    }

                    String token = createToken();
                    sessions.put(token, new SessionInfo(remoteIp, ua, clientId, now, now + TOKEN_TTL_MS));

                    JSONObject res = new JSONObject();
                    res.put("token", token);
                    res.put("role", "CLIENT");
                    res.put("workspace", new JSONObject(workspaceJson));
                    res.put("version", workspaceVersion.get());
                    res.put("httpsEnabled", true);
                    res.put("certFingerprint", tlsFingerprint256);
                    res.put("e2ee", isE2eeJsonString(workspaceJson));
                    sendJson(out, 200, res.toString(), keepAlive);
                    if (!keepAlive) break;
                    continue;
                }

                if (reqPath.equals("/api/lan/logout") && method.equals("POST")) {
                    String token = extractBearerToken(headers);
                    if (token != null) sessions.remove(token);
                    sendJson(out, 200, "{\"ok\":true}", keepAlive);
                    if (!keepAlive) break;
                    continue;
                }

                if (reqPath.equals("/api/lan/workspace")) {
                    String token = authenticateRequest(headers);
                    if (token == null) {
                        sendJson(out, 401, "{\"error\":\"Authentication required\"}", keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                    if (method.equals("GET")) {
                        JSONObject res = new JSONObject();
                        res.put("workspace", new JSONObject(workspaceJson));
                        res.put("version", workspaceVersion.get());
                        sendJson(out, 200, res.toString(), keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                    if (method.equals("PUT")) {
                        JSONObject reqObj;
                        JSONObject wsObj;
                        try {
                            reqObj = new JSONObject(body.isEmpty() ? "{}" : body);
                            wsObj = reqObj.has("workspace")
                                ? reqObj.getJSONObject("workspace")
                                : reqObj;
                        } catch (JSONException je) {
                            sendJson(out, 400, "{\"error\":\"Invalid JSON body\"}", keepAlive);
                            if (!keepAlive) break;
                            continue;
                        }
                        boolean validPlain =
                            wsObj.has("notes") && wsObj.has("notebooks") && wsObj.has("tags");
                        if (!isE2eePayload(wsObj) && !validPlain) {
                            sendJson(out, 400, "{\"error\":\"Invalid workspace payload\"}", keepAlive);
                            if (!keepAlive) break;
                            continue;
                        }
                        if (isE2eeJsonString(this.workspaceJson) && !isE2eePayload(wsObj)) {
                            sendJson(out, 400, "{\"error\":\"Encrypted E2EE workspace payload is required.\"}", keepAlive);
                            if (!keepAlive) break;
                            continue;
                        }
                        String updated = wsObj.toString();
                        int conflictVersion = -1;
                        String conflictWsJson = null;
                        int nextV = 0;
                        synchronized (stateLock) {
                            int currentVersion = this.workspaceVersion.get();
                            boolean hasExpected = reqObj.has("expectedVersion") && !reqObj.isNull("expectedVersion");
                            int expectedVersion = hasExpected ? reqObj.optInt("expectedVersion", -1) : -1;
                            if (!hasExpected || expectedVersion < 1 || expectedVersion != currentVersion) {
                                conflictVersion = currentVersion;
                                conflictWsJson = this.workspaceJson;
                            }
                            if (conflictVersion < 0) {
                                this.workspaceJson = updated;
                                nextV = this.workspaceVersion.incrementAndGet();
                            }
                        }

                        if (conflictVersion >= 0) {
                            JSONObject conflictRes = new JSONObject();
                            conflictRes.put("error", "Workspace version conflict");
                            conflictRes.put("version", conflictVersion);
                            conflictRes.put("workspace", new JSONObject(conflictWsJson));
                            sendJson(out, 409, conflictRes.toString(), keepAlive);
                            if (!keepAlive) break;
                            continue;
                        }

                        JSObject event = new JSObject();
                        event.put("workspaceJson", updated);
                        event.put("version", nextV);
                        notifyListeners("workspaceUpdated", event);

                        JSONObject res = new JSONObject();
                        res.put("ok", true);
                        res.put("version", nextV);
                        sendJson(out, 200, res.toString(), keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                }

                if (reqPath.startsWith("/api/lan/blobs/")) {
                    String token = authenticateRequest(headers);
                    if (token == null) {
                        sendJson(out, 401, "{\"error\":\"Authentication required\"}", keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                    String blobId = reqPath.substring("/api/lan/blobs/".length());
                    File target = resolveLanBlobFile(blobId);
                    if (target == null) {
                        sendJson(out, 400, "{\"error\":\"Invalid blob ID\"}", keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                    if (method.equals("GET")) {
                        if (!target.exists() || !target.isFile()) {
                            sendJson(out, 404, "{\"error\":\"Attachment not found\"}", keepAlive);
                            if (!keepAlive) break;
                            continue;
                        }
                        sendFileBinary(out, target, keepAlive);
                        if (!keepAlive) break;
                        continue;
                    }
                }

                if (reqPath.startsWith("/api/")) {
                    sendJson(out, 404, "{\"error\":\"Not found\"}", keepAlive);
                    if (!keepAlive) break;
                    continue;
                }

                if (!method.equals("GET") && !method.equals("HEAD")) {
                    sendJson(out, 405, "{\"error\":\"Method not allowed\"}", keepAlive);
                    if (!keepAlive) break;
                    continue;
                }

                serveAsset(out, reqPath, method.equals("HEAD"), keepAlive);
                if (!keepAlive) break;
            }
            try {
                out.flush();
            } catch (Exception ignored) {
            }
        } catch (Exception ignored) {
        }
    }

    private boolean hasStaticAssetExtension(String rel) {
        String lower = rel.toLowerCase(Locale.ROOT);
        return lower.endsWith(".css")
            || lower.endsWith(".js")
            || lower.endsWith(".mjs")
            || lower.endsWith(".png")
            || lower.endsWith(".jpg")
            || lower.endsWith(".jpeg")
            || lower.endsWith(".svg")
            || lower.endsWith(".webp")
            || lower.endsWith(".ico")
            || lower.endsWith(".woff2")
            || lower.endsWith(".woff")
            || lower.endsWith(".json")
            || lower.endsWith(".map");
    }

    private void serveAsset(OutputStream out, String reqPath, boolean headOnly, boolean keepAlive)
        throws IOException {
        String decoded;
        try {
            decoded = URLDecoder.decode(reqPath, StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            sendText(out, 400, "Bad Request", false);
            return;
        }

        if (decoded.contains("..") || decoded.contains("\\") || decoded.indexOf('\0') >= 0) {
            sendText(out, 403, "Forbidden", false);
            return;
        }

        String rel = decoded.replaceFirst("^/+", "");
        if (rel.isEmpty()) rel = "index.html";

        AssetManager assets = getContext().getAssets();
        byte[] data = readAssetBytes(assets, "public/" + rel);
        String resolvedRel = rel;
        if (data == null) {
            if (hasStaticAssetExtension(rel)) {
                sendText(out, 404, "Not Found", keepAlive);
                return;
            }
            data = readAssetBytes(assets, "public/index.html");
            resolvedRel = "index.html";
        }
        if (data == null) {
            sendText(out, 404, "Not Found", keepAlive);
            return;
        }

        String mime = guessMimeType(resolvedRel);
        String cache = resolvedRel.startsWith("assets/")
            ? "public, max-age=300"
            : "no-store";
        String conn = keepAlive ? "keep-alive\r\nKeep-Alive: timeout=5, max=100" : "close";
        String header =
            "HTTP/1.1 200 OK\r\n"
                + "Content-Type: " + mime + "\r\n"
                + "Content-Length: " + data.length + "\r\n"
                + "Cache-Control: " + cache + "\r\n"
                + "X-Content-Type-Options: nosniff\r\n"
                + "Connection: " + conn + "\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly) {
            out.write(data);
        }
        out.flush();
    }

    private byte[] readFileBytes(File file) throws IOException {
        try (InputStream is = new FileInputStream(file);
             ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[16384];
            int n;
            while ((n = is.read(chunk)) != -1) {
                buffer.write(chunk, 0, n);
            }
            return buffer.toByteArray();
        }
    }

    private byte[] readAssetBytes(AssetManager assets, String path) {
        try (InputStream is = assets.open(path);
             ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            byte[] chunk = new byte[16384];
            int n;
            while ((n = is.read(chunk)) != -1) {
                buffer.write(chunk, 0, n);
            }
            return buffer.toByteArray();
        } catch (IOException e) {
            return null;
        }
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    private void sendEmpty(OutputStream out, int code, String reason, boolean keepAlive) throws IOException {
        String conn = keepAlive ? "keep-alive\r\nKeep-Alive: timeout=5, max=100" : "close";
        String header =
            "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Length: 0\r\n"
                + "Connection: " + conn + "\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        out.flush();
    }

    private void sendFileBinary(OutputStream out, File target, boolean keepAlive) throws IOException {
        long len = target.length();
        String conn = keepAlive ? "keep-alive\r\nKeep-Alive: timeout=5, max=100" : "close";
        String header =
            "HTTP/1.1 200 OK\r\n"
                + "Content-Type: application/octet-stream\r\n"
                + "Content-Length: " + len + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "X-Content-Type-Options: nosniff\r\n"
                + "Connection: " + conn + "\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        byte[] chunk = new byte[STREAM_BUFFER_BYTES];
        try (InputStream fis = new BufferedInputStream(new FileInputStream(target), STREAM_BUFFER_BYTES)) {
            int n;
            while ((n = fis.read(chunk)) != -1) {
                out.write(chunk, 0, n);
            }
        }
        out.flush();
    }

    private void sendJson(OutputStream out, int code, String json, boolean keepAlive) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        String reason = code == 200 ? "OK"
            : (code == 400 ? "Bad Request"
            : (code == 401 ? "Unauthorized"
            : (code == 404 ? "Not Found"
            : (code == 409 ? "Conflict"
            : (code == 413 ? "Payload Too Large"
            : (code == 429 ? "Too Many Requests" : "Error"))))));
        String conn = keepAlive ? "keep-alive\r\nKeep-Alive: timeout=5, max=100" : "close";
        String header =
            "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + bytes.length + "\r\n"
                + "Cache-Control: no-store\r\n"
                + "X-Content-Type-Options: nosniff\r\n"
                + "Connection: " + conn + "\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        out.write(bytes);
        out.flush();
    }

    private void sendText(OutputStream out, int code, String text, boolean keepAlive) throws IOException {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        String reason = code == 404 ? "Not Found" : "Error";
        String conn = keepAlive ? "keep-alive\r\nKeep-Alive: timeout=5, max=100" : "close";
        String header =
            "HTTP/1.1 " + code + " " + reason + "\r\n"
                + "Content-Type: text/plain; charset=utf-8\r\n"
                + "Content-Length: " + bytes.length + "\r\n"
                + "Connection: " + conn + "\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.ISO_8859_1));
        out.write(bytes);
        out.flush();
    }

    private byte[] pbkdf2(String password, byte[] salt) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), salt, PBKDF2_ITERATIONS, 256);
        SecretKeyFactory skf;
        try {
            skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
        } catch (java.security.NoSuchAlgorithmException e) {
            skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1");
        }
        return skf.generateSecret(spec).getEncoded();
    }

    private boolean verifyPassword(String password) {
        byte[] salt = this.passwordSalt;
        byte[] expected = this.passwordHash;
        if (salt == null || expected == null || password == null || password.isEmpty()) {
            return false;
        }
        try {
            byte[] derived = pbkdf2(password, salt);
            return MessageDigest.isEqual(derived, expected);
        } catch (Exception e) {
            return false;
        }
    }

    private void recordFailedAttempt(String ip) {
        long now = System.currentTimeMillis();
        RateEntry entry = rateLimits.get(ip);
        if (entry == null || now > entry.resetAt) {
            rateLimits.put(ip, new RateEntry(1, now + RATE_WINDOW_MS));
        } else {
            entry.count += 1;
        }
    }

    private String createToken() {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    private String extractBearerToken(Map<String, String> headers) {
        String auth = headers.get("authorization");
        if (auth == null || !auth.startsWith("Bearer ")) return null;
        return auth.substring(7).trim();
    }

    private String authenticateRequest(Map<String, String> headers) {
        pruneExpiredSessions();
        String presented = extractBearerToken(headers);
        if (presented == null || presented.isEmpty()) return null;
        byte[] presentedBytes = presented.getBytes(StandardCharsets.UTF_8);
        for (String key : sessions.keySet()) {
            if (MessageDigest.isEqual(presentedBytes, key.getBytes(StandardCharsets.UTF_8))) {
                return key;
            }
        }
        return null;
    }

    private void pruneExpiredSessions() {
        long now = System.currentTimeMillis();
        Iterator<Map.Entry<String, SessionInfo>> it = sessions.entrySet().iterator();
        while (it.hasNext()) {
            if (now > it.next().getValue().expiresAt) {
                it.remove();
            }
        }
    }

    private boolean isE2eePayload(JSONObject wsObj) {
        if (wsObj == null) return false;
        return wsObj.optBoolean("e2ee", false)
            && wsObj.optInt("v", 0) == 1
            && "AES-256-GCM".equals(wsObj.optString("alg", ""))
            && "PBKDF2-SHA256".equals(wsObj.optString("kdf", ""))
            && wsObj.optInt("iterations", 0) >= 10000
            && !wsObj.optString("salt", "").isEmpty()
            && !wsObj.optString("iv", "").isEmpty()
            && !wsObj.optString("ciphertext", "").isEmpty();
    }

    private boolean isE2eeJsonString(String json) {
        if (json == null || json.isEmpty()) return false;
        try {
            return isE2eePayload(new JSONObject(json));
        } catch (Exception ignored) {
            return false;
        }
    }

    private SSLContext getOrCreateTlsContext() throws Exception {
        if (cachedSslContext != null) {
            return cachedSslContext;
        }
        KeyPairGenerator kpg = KeyPairGenerator.getInstance("RSA");
        kpg.initialize(2048, secureRandom);
        KeyPair keyPair = kpg.generateKeyPair();

        byte[] certDer = buildSelfSignedX509Cert(keyPair);
        CertificateFactory cf = CertificateFactory.getInstance("X.509");
        X509Certificate cert = (X509Certificate) cf.generateCertificate(
            new ByteArrayInputStream(certDer)
        );

        byte[] digest = MessageDigest.getInstance("SHA-256").digest(cert.getEncoded());
        StringBuilder fp = new StringBuilder(digest.length * 3);
        for (int i = 0; i < digest.length; i++) {
            if (i > 0) fp.append(':');
            fp.append(String.format(Locale.US, "%02X", digest[i]));
        }
        this.tlsFingerprint256 = fp.toString();

        char[] ksPass = createToken().toCharArray();
        KeyStore ks = KeyStore.getInstance("PKCS12");
        ks.load(null, null);
        ks.setKeyEntry("inkpad-lan", keyPair.getPrivate(), ksPass, new Certificate[]{cert});

        KeyManagerFactory kmf = KeyManagerFactory.getInstance(
            KeyManagerFactory.getDefaultAlgorithm()
        );
        kmf.init(ks, ksPass);

        SSLContext sslContext = SSLContext.getInstance("TLS");
        sslContext.init(kmf.getKeyManagers(), null, secureRandom);
        this.cachedSslContext = sslContext;
        return sslContext;
    }

    private byte[] buildSelfSignedX509Cert(KeyPair keyPair) throws Exception {
        byte[] sha256RsaOid = new byte[]{
            0x06, 0x09, 0x2a, (byte) 0x86, 0x48, (byte) 0x86, (byte) 0xf7, 0x0d, 0x01, 0x01, 0x0b
        };
        byte[] sigAlgId = derWrap(0x30, derConcat(sha256RsaOid, new byte[]{0x05, 0x00}));

        byte[] version = derWrap(0xa0, derWrap(0x02, new byte[]{0x02}));
        BigInteger serial = new BigInteger(63, secureRandom).add(BigInteger.ONE);
        byte[] serialDer = derWrap(0x02, serial.toByteArray());

        byte[] cnOid = new byte[]{0x06, 0x03, 0x55, 0x04, 0x03};
        byte[] cnVal = derWrap(0x0c, "InkPad Local Network".getBytes(StandardCharsets.UTF_8));
        byte[] nameDer = derWrap(0x30, derWrap(0x31, derWrap(0x30, derConcat(cnOid, cnVal))));

        SimpleDateFormat utcFmt = new SimpleDateFormat("yyMMddHHmmss'Z'", Locale.US);
        utcFmt.setTimeZone(TimeZone.getTimeZone("UTC"));
        long now = System.currentTimeMillis();
        Date notBefore = new Date(now - 5L * 60L * 1000L);
        Date notAfter = new Date(now + 365L * 24L * 60L * 60L * 1000L);
        byte[] validityDer = derWrap(
            0x30,
            derConcat(
                derWrap(0x17, utcFmt.format(notBefore).getBytes(StandardCharsets.US_ASCII)),
                derWrap(0x17, utcFmt.format(notAfter).getBytes(StandardCharsets.US_ASCII))
            )
        );

        byte[] spkiDer = keyPair.getPublic().getEncoded();

        byte[] bcExt = derWrap(
            0x30,
            derConcat(
                new byte[]{0x06, 0x03, 0x55, 0x1d, 0x13},
                derWrap(0x04, derWrap(0x30, new byte[0]))
            )
        );
        byte[] kuExt = derWrap(
            0x30,
            derConcat(
                new byte[]{0x06, 0x03, 0x55, 0x1d, 0x0f},
                new byte[]{0x01, 0x01, (byte) 0xff},
                derWrap(0x04, new byte[]{0x03, 0x02, 0x05, (byte) 0xa0})
            )
        );
        byte[] ekuExt = derWrap(
            0x30,
            derConcat(
                new byte[]{0x06, 0x03, 0x55, 0x1d, 0x25},
                derWrap(
                    0x04,
                    derWrap(
                        0x30,
                        new byte[]{0x06, 0x08, 0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01}
                    )
                )
            )
        );

        ByteArrayOutputStream sanBuf = new ByteArrayOutputStream();
        byte[] dnsLocal = derWrap(0x82, "localhost".getBytes(StandardCharsets.US_ASCII));
        sanBuf.write(dnsLocal, 0, dnsLocal.length);
        byte[] ipLoop = derWrap(0x87, new byte[]{127, 0, 0, 1});
        sanBuf.write(ipLoop, 0, ipLoop.length);
        for (String host : getLocalLanIpv4Hosts()) {
            try {
                byte[] addrBytes = InetAddress.getByName(host).getAddress();
                if (addrBytes.length == 4) {
                    byte[] entry = derWrap(0x87, addrBytes);
                    sanBuf.write(entry, 0, entry.length);
                }
            } catch (Exception ignored) {
            }
        }
        byte[] sanExt = derWrap(
            0x30,
            derConcat(
                new byte[]{0x06, 0x03, 0x55, 0x1d, 0x11},
                derWrap(0x04, derWrap(0x30, sanBuf.toByteArray()))
            )
        );

        byte[] extensionsDer = derWrap(
            0xa3,
            derWrap(0x30, derConcat(bcExt, kuExt, ekuExt, sanExt))
        );

        byte[] tbsDer = derWrap(
            0x30,
            derConcat(
                version,
                serialDer,
                sigAlgId,
                nameDer,
                validityDer,
                nameDer,
                spkiDer,
                extensionsDer
            )
        );

        Signature sig = Signature.getInstance("SHA256withRSA");
        sig.initSign(keyPair.getPrivate(), secureRandom);
        sig.update(tbsDer);
        byte[] rawSig = sig.sign();

        byte[] bitStr = new byte[rawSig.length + 1];
        bitStr[0] = 0x00;
        System.arraycopy(rawSig, 0, bitStr, 1, rawSig.length);

        return derWrap(0x30, derConcat(tbsDer, sigAlgId, derWrap(0x03, bitStr)));
    }

    private static void writeDerLength(ByteArrayOutputStream out, int len) {
        if (len < 128) {
            out.write(len);
        } else {
            byte[] tmp = new byte[4];
            int idx = 4;
            int v = len;
            while (v > 0) {
                tmp[--idx] = (byte) (v & 0xff);
                v >>>= 8;
            }
            int count = 4 - idx;
            out.write(0x80 | count);
            out.write(tmp, idx, count);
        }
    }

    private static byte[] derWrap(int tag, byte[] content) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(content.length + 6);
        out.write(tag);
        writeDerLength(out, content.length);
        out.write(content, 0, content.length);
        return out.toByteArray();
    }

    private static byte[] derConcat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] p : parts) {
            if (p != null) {
                out.write(p, 0, p.length);
            }
        }
        return out.toByteArray();
    }

    private List<String> getLocalLanIpv4Hosts() {
        List<String> preferred = new ArrayList<>();
        List<String> fallback = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback() || iface.isVirtual()) continue;
                String name = iface.getName() != null ? iface.getName().toLowerCase(Locale.ROOT) : "";
                if (name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun")
                    || name.startsWith("tap") || name.startsWith("ppp") || name.startsWith("dummy")
                    || name.startsWith("v4-") || name.startsWith("clat") || name.startsWith("ipsec")) {
                    continue;
                }
                for (InetAddress addr : Collections.list(iface.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        String host = addr.getHostAddress();
                        if (host.startsWith("169.254.")) continue;
                        if (name.startsWith("wlan") || name.startsWith("ap") || host.startsWith("192.168.")) {
                            preferred.add(host);
                        } else {
                            fallback.add(host);
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        List<String> hosts = new ArrayList<>(preferred);
        hosts.addAll(fallback);
        return hosts;
    }

    private List<String> getLocalLanUrls(int port) {
        List<String> urls = new ArrayList<>();
        for (String host : getLocalLanIpv4Hosts()) {
            urls.add("https://" + host + ":" + port);
        }
        return urls;
    }

    private JSObject buildStatusObject() {
        pruneExpiredSessions();
        JSObject ret = new JSObject();
        ret.put("isLanClient", false);
        ret.put("serverRunning", running);
        ret.put("httpsEnabled", true);
        ret.put("certFingerprint", running ? tlsFingerprint256 : "");
        ret.put("e2ee", isE2eeJsonString(workspaceJson));
        ret.put("port", activePort);
        ret.put("hasPassword", passwordHash != null);
        ret.put("envLocked", false);
        ret.put("hostAuthenticated", true);
        ret.put("activeClients", sessions.size());
        ret.put("workspaceVersion", workspaceVersion.get());

        JSArray urlArr = new JSArray();
        if (running) {
            for (String u : getLocalLanUrls(activePort)) {
                urlArr.put(u);
            }
        }
        ret.put("urls", urlArr);

        JSArray clientsArr = new JSArray();
        for (SessionInfo info : sessions.values()) {
            JSObject c = new JSObject();
            c.put("ip", info.ip);
            c.put("userAgent", info.userAgent);
            c.put("connectedAt", info.createdAt);
            clientsArr.put(c);
        }
        ret.put("clients", clientsArr);
        return ret;
    }
}
