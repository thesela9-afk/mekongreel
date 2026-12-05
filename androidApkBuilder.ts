import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const APK_APP_NAME = 'Cloud Video 2026';
export const APK_PACKAGE_ID = 'app.cloudvideo2026.player';
export const APK_VERSION_NAME = '1.4.0';
export const APK_VERSION_CODE = 5;
export const APK_MIN_SDK = 24; // Android 7.0 Nougat (supports Android 7, 8, and newer)
export const APK_TARGET_SDK = 28; // Android 9 behavior (clean Downloads on Android 7/8 & installable on 14/15)
export const STANDALONE_APP_ORIGIN = 'https://app.cloudvideo2026.local';

const KEYSTORE_ALIAS = 'cloudvideo2026';
const KEYSTORE_PASS = 'cloudvideo2026';

function resolveToolPath(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function hasAndroidApkBuildToolchain(): boolean {
  return Boolean(
    resolveToolPath(['/usr/bin/aapt']) &&
      resolveToolPath(['/usr/bin/javac']) &&
      resolveToolPath([
        '/usr/lib/android-sdk/build-tools/debian/dx',
        '/usr/bin/dalvik-exchange',
      ]) &&
      resolveToolPath(['/usr/bin/zipalign']) &&
      resolveToolPath(['/usr/bin/apksigner']) &&
      resolveToolPath(['/usr/bin/keytool']) &&
      resolveToolPath([
        '/usr/lib/android-sdk/platforms/android-23/android.jar',
        '/usr/share/java/com.android.android-23.jar',
      ])
  );
}

export function canBuildOrRepackAndroidApk(
  outputApkPath: string,
  keystorePath?: string
): boolean {
  if (hasAndroidApkBuildToolchain()) return true;
  return Boolean(
    resolveToolPath(['/usr/bin/openssl']) &&
      fs.existsSync(outputApkPath) &&
      (!keystorePath || fs.existsSync(keystorePath))
  );
}

function escapeJavaString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '');
}

function buildManifestXml(safeUrl: string): string {
  let host = 'app.cloudvideo2026.local';
  let scheme = 'https';
  try {
    const parsed = new URL(safeUrl);
    host = parsed.hostname;
    scheme = parsed.protocol.replace(/:$/, '') || 'https';
  } catch {
    host = 'app.cloudvideo2026.local';
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="${APK_PACKAGE_ID}"
    android:versionCode="${APK_VERSION_CODE}"
    android:versionName="${APK_VERSION_NAME}">

    <uses-sdk
        android:minSdkVersion="${APK_MIN_SDK}"
        android:targetSdkVersion="${APK_TARGET_SDK}" />

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.READ_MEDIA_VIDEO" />

    <application
        android:allowBackup="true"
        android:hardwareAccelerated="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.CloudVideo2026"
        android:usesCleartextTraffic="true">
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden"
            android:exported="true"
            android:launchMode="singleTop"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="${scheme}" android:host="${host}" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="text/plain" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;
}

function buildMainActivityJava(safeUrl: string): string {
  const javaUrl = escapeJavaString(safeUrl);
  return `package ${APK_PACKAGE_ID};

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.util.Base64;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private static final String APP_ORIGIN = "${javaUrl}";
    private static final String APP_HOST = "app.cloudvideo2026.local";
    private static final String APK_UA_SUFFIX = " CloudVideo2026APK/${APK_VERSION_NAME}";
    private static final String BROWSER_UA =
            "Mozilla/5.0 (Linux; Android 8.0.0; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_STORAGE_PERMISSION = 1002;

    private FrameLayout rootContainer;
    private WebView webView;
    private ProgressBar topProgressBar;
    private LinearLayout splashOverlay;
    private boolean splashDismissed = false;

    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private ValueCallback<Uri[]> filePathCallback;
    private int originalSystemUiVisibility;
    private long lastBackPressedMs = 0L;

    private String pendingDownloadUrl;
    private String pendingDownloadReferer;
    private String pendingUserAgent;
    private String pendingContentDisposition;
    private String pendingMimeType;
    private String pendingDownloadFilename;

    private final Map<String, File> pendingChunkFiles = new HashMap<String, File>();

    private static class HttpFetchResult {
        int statusCode;
        String finalUrl;
        String contentType;
        String contentRange;
        String acceptRanges;
        long contentLength;
        InputStream stream;
        byte[] bytes;
        HttpURLConnection conn;
    }

    private File resolveDownloadsDir() {
        File targetDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (Build.VERSION.SDK_INT >= 23 && Build.VERSION.SDK_INT <= 28
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            File appDownloads = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (appDownloads != null) {
                targetDir = appDownloads;
            }
        }
        if (targetDir != null && !targetDir.exists()) {
            targetDir.mkdirs();
        }
        return targetDir;
    }

    public class NativeAppBridge {
        @JavascriptInterface
        public boolean isNativeApk() {
            return true;
        }

        @JavascriptInterface
        public String getAppVersion() {
            return "${APK_VERSION_NAME}";
        }

        @JavascriptInterface
        public String beginSaveFile(String filename) {
            try {
                File targetDir = resolveDownloadsDir();
                String safeName = sanitizeFilename(filename, "cloud-video-2026-" + System.currentTimeMillis() + ".mp4");
                File outFile = new File(targetDir, safeName);
                if (outFile.exists()) {
                    outFile.delete();
                }
                String token = "f_" + System.nanoTime();
                synchronized (pendingChunkFiles) {
                    pendingChunkFiles.put(token, outFile);
                }
                return token;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean appendSaveFileChunk(String token, String base64Chunk) {
            if (token == null || token.isEmpty() || base64Chunk == null) return false;
            File outFile;
            synchronized (pendingChunkFiles) {
                outFile = pendingChunkFiles.get(token);
            }
            if (outFile == null) return false;
            FileOutputStream fos = null;
            try {
                byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                fos = new FileOutputStream(outFile, true);
                fos.write(bytes);
                return true;
            } catch (Exception e) {
                return false;
            } finally {
                if (fos != null) {
                    try {
                        fos.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        }

        @JavascriptInterface
        public void finishSaveFile(String token, String mimeType) {
            File outFile;
            synchronized (pendingChunkFiles) {
                outFile = pendingChunkFiles.remove(token);
            }
            if (outFile == null || !outFile.exists()) return;
            MediaScannerConnection.scanFile(
                    MainActivity.this,
                    new String[]{outFile.getAbsolutePath()},
                    new String[]{mimeType != null ? mimeType : "*/*"},
                    null
            );
            final String savedName = outFile.getName();
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(
                            MainActivity.this,
                            "បានរក្សាទុក: " + savedName,
                            Toast.LENGTH_LONG
                    ).show();
                }
            });
        }

        @JavascriptInterface
        public void abortSaveFile(String token) {
            if (token == null || token.isEmpty()) return;
            File outFile;
            synchronized (pendingChunkFiles) {
                outFile = pendingChunkFiles.remove(token);
            }
            if (outFile != null && outFile.exists()) {
                outFile.delete();
            }
        }

        @JavascriptInterface
        public void saveBase64File(String base64Data, String filename, String mimeType) {
            try {
                String cleanBase64 = base64Data.contains(",") ? base64Data.split(",", 2)[1] : base64Data;
                byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
                File targetDir = resolveDownloadsDir();
                String safeName = sanitizeFilename(filename, "cloud-video-2026-" + System.currentTimeMillis() + ".mp4");
                File outFile = new File(targetDir, safeName);
                FileOutputStream fos = null;
                try {
                    fos = new FileOutputStream(outFile);
                    fos.write(bytes);
                } finally {
                    if (fos != null) {
                        try {
                            fos.close();
                        } catch (Exception ignored) {
                        }
                    }
                }
                MediaScannerConnection.scanFile(
                        MainActivity.this,
                        new String[]{outFile.getAbsolutePath()},
                        new String[]{mimeType != null ? mimeType : "*/*"},
                        null
                );
                final String savedName = safeName;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Toast.makeText(
                                MainActivity.this,
                                "បានរក្សាទុក: " + savedName,
                                Toast.LENGTH_LONG
                        ).show();
                    }
                });
            } catch (final Exception e) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        Toast.makeText(
                                MainActivity.this,
                                "ទាញយកបរាជ័យ: " + e.getMessage(),
                                Toast.LENGTH_SHORT
                        ).show();
                    }
                });
            }
        }

        @JavascriptInterface
        public void retryLoadApp() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.loadUrl(APP_ORIGIN + "/");
                    }
                }
            });
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }

    private void dismissSplash() {
        if (splashDismissed || splashOverlay == null) return;
        splashDismissed = true;
        splashOverlay.animate()
                .alpha(0f)
                .setDuration(240)
                .withEndAction(new Runnable() {
                    @Override
                    public void run() {
                        if (splashOverlay != null) {
                            splashOverlay.setVisibility(View.GONE);
                        }
                    }
                })
                .start();
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= 21) {
            getWindow().setStatusBarColor(Color.parseColor("#09090B"));
            getWindow().setNavigationBarColor(Color.parseColor("#09090B"));
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(Color.parseColor("#09090B"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#09090B"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        rootContainer.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        topProgressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        topProgressBar.setMax(100);
        topProgressBar.setProgress(0);
        if (Build.VERSION.SDK_INT >= 21) {
            topProgressBar.setProgressTintList(ColorStateList.valueOf(Color.parseColor("#E11D48")));
            topProgressBar.setProgressBackgroundTintList(ColorStateList.valueOf(Color.parseColor("#18181B")));
        }
        rootContainer.addView(topProgressBar, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(3),
                Gravity.TOP
        ));

        splashOverlay = new LinearLayout(this);
        splashOverlay.setOrientation(LinearLayout.VERTICAL);
        splashOverlay.setGravity(Gravity.CENTER);
        splashOverlay.setBackgroundColor(Color.parseColor("#09090B"));

        ImageView logoView = new ImageView(this);
        try {
            Drawable appIcon = getApplicationInfo().loadIcon(getPackageManager());
            if (appIcon != null) {
                logoView.setImageDrawable(appIcon);
            }
        } catch (Exception ignored) {
        }
        LinearLayout.LayoutParams logoParams = new LinearLayout.LayoutParams(dp(84), dp(84));
        logoParams.bottomMargin = dp(18);
        splashOverlay.addView(logoView, logoParams);

        TextView titleView = new TextView(this);
        titleView.setText("Cloud Video 2026");
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        titleView.setTypeface(Typeface.DEFAULT_BOLD);
        titleView.setGravity(Gravity.CENTER);
        splashOverlay.addView(titleView);

        TextView subtitleView = new TextView(this);
        subtitleView.setText("កំពុងបើកកម្មវិធី...");
        subtitleView.setTextColor(Color.parseColor("#A1A1AA"));
        subtitleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        subtitleView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
        );
        subParams.topMargin = dp(6);
        subParams.bottomMargin = dp(20);
        splashOverlay.addView(subtitleView, subParams);

        ProgressBar splashSpinner = new ProgressBar(this);
        if (Build.VERSION.SDK_INT >= 21) {
            splashSpinner.setIndeterminateTintList(ColorStateList.valueOf(Color.parseColor("#E11D48")));
        }
        splashOverlay.addView(splashSpinner, new LinearLayout.LayoutParams(dp(28), dp(28)));

        rootContainer.addView(splashOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        setContentView(rootContainer);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null && !defaultUa.contains("CloudVideo2026APK")) {
            settings.setUserAgentString(defaultUa + APK_UA_SUFFIX);
        }
        if (Build.VERSION.SDK_INT >= 21) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= 21) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }
        webView.addJavascriptInterface(new NativeAppBridge(), "CloudVideo2026Android");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) {
                    return null;
                }
                Uri uri = request.getUrl();
                if (!APP_HOST.equalsIgnoreCase(uri.getHost())) {
                    return null;
                }
                String path = uri.getPath() != null ? uri.getPath() : "/";
                if (path.startsWith("/api/")) {
                    return handleStandaloneApiRequest(uri, request);
                }
                return serveBundledAsset(path);
            }

            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUrlNavigation(request.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrlNavigation(Uri.parse(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                dismissSplash();
                if (topProgressBar != null) {
                    topProgressBar.setVisibility(View.GONE);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (Build.VERSION.SDK_INT >= 23 && request != null && request.isForMainFrame()) {
                    dismissSplash();
                    showOfflineFallback(view);
                }
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                if (failingUrl != null && failingUrl.equals(view.getUrl())) {
                    dismissSplash();
                    showOfflineFallback(view);
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                super.onProgressChanged(view, newProgress);
                if (topProgressBar != null) {
                    if (newProgress >= 100) {
                        topProgressBar.setProgress(100);
                        topProgressBar.setVisibility(View.GONE);
                    } else {
                        if (topProgressBar.getVisibility() != View.VISIBLE) {
                            topProgressBar.setVisibility(View.VISIBLE);
                        }
                        topProgressBar.setProgress(newProgress);
                    }
                }
                if (newProgress >= 85) {
                    dismissSplash();
                }
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (Build.VERSION.SDK_INT >= 21) {
                            request.deny();
                        }
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params
            ) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent chooserIntent = params.createIntent();
                    startActivityForResult(chooserIntent, REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    try {
                        Intent fallbackIntent = new Intent(Intent.ACTION_GET_CONTENT);
                        fallbackIntent.addCategory(Intent.CATEGORY_OPENABLE);
                        fallbackIntent.setType("*/*");
                        fallbackIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        startActivityForResult(Intent.createChooser(fallbackIntent, "ជ្រើសរើសវីដេអូ ឬឯកសារ"), REQ_FILE_CHOOSER);
                    } catch (Exception ignored) {
                        filePathCallback = null;
                        return false;
                    }
                }
                return true;
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                if (webView != null) {
                    webView.setKeepScreenOn(true);
                }
                originalSystemUiVisibility = getWindow().getDecorView().getSystemUiVisibility();
                getWindow().getDecorView().setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                );
                FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                decor.addView(customView, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                ));
            }

            @Override
            public void onHideCustomView() {
                if (customView == null) return;
                if (webView != null) {
                    webView.setKeepScreenOn(false);
                }
                FrameLayout decor = (FrameLayout) getWindow().getDecorView();
                decor.removeView(customView);
                customView = null;
                getWindow().getDecorView().setSystemUiVisibility(originalSystemUiVisibility);
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(
                    String url,
                    String userAgent,
                    String contentDisposition,
                    String mimetype,
                    long contentLength
            ) {
                startDownloadFlow(url, userAgent, contentDisposition, mimetype);
            }
        });

        rootContainer.postDelayed(new Runnable() {
            @Override
            public void run() {
                dismissSplash();
            }
        }, 4500);

        webView.loadUrl(resolveStartUrl(getIntent()));
    }

    private Map<String, String> buildCorsHeaders(String extraContentRange, String extraAcceptRanges, String extraContentLength) {
        Map<String, String> headers = new HashMap<String, String>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Access-Control-Allow-Headers", "*");
        headers.put("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges, Content-Type");
        if (extraContentRange != null && !extraContentRange.isEmpty()) {
            headers.put("Content-Range", extraContentRange);
        }
        if (extraAcceptRanges != null && !extraAcceptRanges.isEmpty()) {
            headers.put("Accept-Ranges", extraAcceptRanges);
        }
        if (extraContentLength != null && !extraContentLength.isEmpty()) {
            headers.put("Content-Length", extraContentLength);
        }
        return headers;
    }

    private WebResourceResponse buildJsonWebResponse(int statusCode, String jsonBody) {
        byte[] bytes = jsonBody.getBytes();
        return new WebResourceResponse(
                "application/json",
                "UTF-8",
                statusCode,
                statusCode >= 400 ? "Error" : "OK",
                buildCorsHeaders(null, null, String.valueOf(bytes.length)),
                new ByteArrayInputStream(bytes)
        );
    }

    private String guessMimeFromPath(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        return "application/octet-stream";
    }

    private WebResourceResponse serveBundledAsset(String rawPath) {
        String cleanPath = rawPath == null ? "" : rawPath.replaceFirst("^/+", "");
        if (cleanPath.isEmpty()) {
            cleanPath = "index.html";
        }
        cleanPath = cleanPath.replace("..", "");
        InputStream stream = null;
        String resolvedPath = cleanPath;
        try {
            stream = getAssets().open("webapp/" + cleanPath);
        } catch (IOException e) {
            boolean looksLikeAsset = cleanPath.contains(".") && !cleanPath.endsWith(".html");
            if (!looksLikeAsset) {
                try {
                    resolvedPath = "index.html";
                    stream = getAssets().open("webapp/index.html");
                } catch (IOException ignored) {
                }
            }
        }
        if (stream == null) {
            return new WebResourceResponse(
                    "text/plain",
                    "UTF-8",
                    404,
                    "Not Found",
                    buildCorsHeaders(null, null, null),
                    new ByteArrayInputStream("Not found".getBytes())
            );
        }
        String mime = guessMimeFromPath(resolvedPath);
        String encoding = mime.startsWith("image/") || mime.startsWith("font/") ? null : "UTF-8";
        return new WebResourceResponse(
                mime,
                encoding,
                200,
                "OK",
                buildCorsHeaders(null, null, null),
                stream
        );
    }

    private WebResourceResponse handleStandaloneApiRequest(Uri uri, WebResourceRequest request) {
        String path = uri.getPath() != null ? uri.getPath() : "";
        if ("/api/health".equals(path)) {
            return buildJsonWebResponse(200, "{\\"ok\\":true,\\"standalone\\":true}");
        }
        if ("/api/links/inspect".equals(path)) {
            String targetUrl = uri.getQueryParameter("url");
            if (targetUrl == null || targetUrl.trim().isEmpty()) {
                return buildJsonWebResponse(400, "{\\"error\\":\\"សូមបញ្ចូលតំណភ្ជាប់ត្រឹមត្រូវ\\"}");
            }
            return inspectExternalLinkInJava(targetUrl.trim());
        }
        if ("/api/hls-proxy".equals(path)) {
            String targetUrl = uri.getQueryParameter("url");
            String referer = uri.getQueryParameter("referer");
            return proxyHlsInJava(targetUrl, referer, request.getRequestHeaders());
        }
        if ("/api/media-proxy".equals(path) || "/api/download".equals(path)) {
            String targetUrl = uri.getQueryParameter("url");
            String referer = uri.getQueryParameter("referer");
            return proxyMediaStreamInJava(targetUrl, referer, request.getRequestHeaders());
        }
        return null;
    }

    private String inferReferer(String targetUrl, String explicitReferer) {
        if (explicitReferer != null && explicitReferer.startsWith("http")) {
            return explicitReferer;
        }
        try {
            Uri u = Uri.parse(targetUrl);
            String host = u.getHost() != null ? u.getHost().toLowerCase(Locale.US) : "";
            if (host.contains("18mh.net") || host.contains("dzuxta.cn")) {
                return "https://18mh.net/";
            }
            if (!host.isEmpty()) {
                return u.getScheme() + "://" + host + "/";
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private HttpFetchResult openHttpWithRedirects(
            String rawUrl,
            String method,
            String referer,
            String rangeHeader,
            boolean readAllBytes
    ) throws IOException {
        String currentUrl = rawUrl;
        String effectiveReferer = inferReferer(rawUrl, referer);
        HttpURLConnection conn = null;
        for (int hop = 0; hop < 6; hop++) {
            URL url = new URL(currentUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod(method);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", BROWSER_UA);
            conn.setRequestProperty("Accept", "*/*");
            if (effectiveReferer != null) {
                conn.setRequestProperty("Referer", effectiveReferer);
                try {
                    Uri ru = Uri.parse(effectiveReferer);
                    if (ru.getHost() != null) {
                        conn.setRequestProperty("Origin", ru.getScheme() + "://" + ru.getHost());
                    }
                } catch (Exception ignored) {
                }
            }
            if (rangeHeader != null && !rangeHeader.isEmpty()) {
                conn.setRequestProperty("Range", rangeHeader);
            }
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    break;
                }
                currentUrl = new URL(url, loc).toString();
                continue;
            }
            HttpFetchResult res = new HttpFetchResult();
            res.statusCode = code;
            res.finalUrl = currentUrl;
            res.contentType = conn.getContentType();
            res.contentRange = conn.getHeaderField("Content-Range");
            res.acceptRanges = conn.getHeaderField("Accept-Ranges");
            long parsedLength = -1L;
            String clHeader = conn.getHeaderField("Content-Length");
            if (clHeader != null && !clHeader.trim().isEmpty()) {
                try {
                    parsedLength = Long.parseLong(clHeader.trim());
                } catch (NumberFormatException ignored) {
                }
            }
            res.contentLength = parsedLength;
            res.conn = conn;
            InputStream rawStream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (rawStream == null) {
                rawStream = new ByteArrayInputStream(new byte[0]);
            }
            if (readAllBytes) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                int total = 0;
                while ((n = rawStream.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                    total += n;
                    if (total > 8 * 1024 * 1024) break;
                }
                rawStream.close();
                conn.disconnect();
                res.bytes = baos.toByteArray();
            } else {
                res.stream = new BufferedInputStream(rawStream, 32768);
            }
            return res;
        }
        throw new IOException("Too many redirects");
    }

    private WebResourceResponse proxyMediaStreamInJava(
            String targetUrl,
            String explicitReferer,
            Map<String, String> reqHeaders
    ) {
        if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
            return buildJsonWebResponse(400, "{\\"error\\":\\"Invalid URL\\"}");
        }
        try {
            String range = null;
            if (reqHeaders != null) {
                for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                    if ("range".equalsIgnoreCase(e.getKey())) {
                        range = e.getValue();
                        break;
                    }
                }
            }
            HttpFetchResult fetched = openHttpWithRedirects(targetUrl, "GET", explicitReferer, range, false);
            String mime = fetched.contentType != null ? fetched.contentType.split(";")[0].trim() : "application/octet-stream";
            if (mime.isEmpty()) mime = "application/octet-stream";
            String lenStr = fetched.contentLength > 0 ? String.valueOf(fetched.contentLength) : null;
            Map<String, String> headers = buildCorsHeaders(fetched.contentRange, fetched.acceptRanges != null ? fetched.acceptRanges : "bytes", lenStr);
            return new WebResourceResponse(
                    mime,
                    null,
                    fetched.statusCode,
                    fetched.statusCode == 206 ? "Partial Content" : "OK",
                    headers,
                    fetched.stream
            );
        } catch (Exception e) {
            return buildJsonWebResponse(502, "{\\"error\\":\\"Proxy stream failed\\"}");
        }
    }

    private WebResourceResponse proxyHlsInJava(
            String targetUrl,
            String explicitReferer,
            Map<String, String> reqHeaders
    ) {
        if (targetUrl == null || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
            return buildJsonWebResponse(400, "{\\"error\\":\\"Invalid HLS URL\\"}");
        }
        try {
            String lowerUrl = targetUrl.toLowerCase(Locale.US);
            boolean likelyPlaylist = lowerUrl.contains(".m3u8") || lowerUrl.contains("/media/m3u8");
            if (!likelyPlaylist) {
                return proxyMediaStreamInJava(targetUrl, explicitReferer, reqHeaders);
            }
            HttpFetchResult fetched = openHttpWithRedirects(targetUrl, "GET", explicitReferer, null, true);
            String body = new String(fetched.bytes != null ? fetched.bytes : new byte[0], "UTF-8");
            String ctype = fetched.contentType != null ? fetched.contentType.toLowerCase(Locale.US) : "";
            if (!ctype.contains("mpegurl") && !body.trim().startsWith("#EXTM3U")) {
                byte[] out = fetched.bytes != null ? fetched.bytes : new byte[0];
                return new WebResourceResponse(
                        fetched.contentType != null ? fetched.contentType.split(";")[0].trim() : "application/octet-stream",
                        null,
                        fetched.statusCode,
                        "OK",
                        buildCorsHeaders(null, null, String.valueOf(out.length)),
                        new ByteArrayInputStream(out)
                );
            }
            URL baseUrl = new URL(fetched.finalUrl);
            String effRef = inferReferer(fetched.finalUrl, explicitReferer);
            StringBuilder rewritten = new StringBuilder();
            String[] lines = body.split("\\\\r?\\\\n");
            for (int i = 0; i < lines.length; i++) {
                String line = lines[i];
                String trimmed = line.trim();
                if (trimmed.isEmpty()) {
                    rewritten.append(line).append("\\n");
                } else if (trimmed.startsWith("#")) {
                    Pattern uriPat = Pattern.compile("URI=\\"([^\\"]+)\\"");
                    Matcher m = uriPat.matcher(line);
                    StringBuffer sb = new StringBuffer();
                    while (m.find()) {
                        String abs = new URL(baseUrl, m.group(1)).toString();
                        String proxied = APP_ORIGIN + "/api/hls-proxy?url=" + URLEncoder.encode(abs, "UTF-8")
                                + (effRef != null ? "&referer=" + URLEncoder.encode(effRef, "UTF-8") : "");
                        m.appendReplacement(sb, Matcher.quoteReplacement("URI=\\"" + proxied + "\\""));
                    }
                    m.appendTail(sb);
                    rewritten.append(sb.toString()).append("\\n");
                } else {
                    String abs = new URL(baseUrl, trimmed).toString();
                    String proxied = APP_ORIGIN + "/api/hls-proxy?url=" + URLEncoder.encode(abs, "UTF-8")
                            + (effRef != null ? "&referer=" + URLEncoder.encode(effRef, "UTF-8") : "");
                    rewritten.append(proxied).append("\\n");
                }
            }
            byte[] outBytes = rewritten.toString().getBytes("UTF-8");
            return new WebResourceResponse(
                    "application/vnd.apple.mpegurl",
                    "UTF-8",
                    200,
                    "OK",
                    buildCorsHeaders(null, null, String.valueOf(outBytes.length)),
                    new ByteArrayInputStream(outBytes)
            );
        } catch (Exception e) {
            return buildJsonWebResponse(502, "{\\"error\\":\\"HLS proxy failed\\"}");
        }
    }

    private String extractBraceJson(String html, String marker) {
        int idx = html.indexOf(marker);
        if (idx < 0) return null;
        int start = html.indexOf('{', idx);
        if (start < 0) return null;
        int depth = 0;
        boolean inString = false;
        boolean escape = false;
        for (int i = start; i < html.length() && i < start + 500000; i++) {
            char c = html.charAt(i);
            if (escape) {
                escape = false;
                continue;
            }
            if (c == '\\\\' && inString) {
                escape = true;
                continue;
            }
            if (c == '"') {
                inString = !inString;
                continue;
            }
            if (!inString) {
                if (c == '{') depth++;
                else if (c == '}') {
                    depth--;
                    if (depth == 0) {
                        return html.substring(start, i + 1);
                    }
                }
            }
        }
        return null;
    }

    private String matchRegexFirst(String input, String regex) {
        Matcher m = Pattern.compile(regex, Pattern.CASE_INSENSITIVE | Pattern.DOTALL).matcher(input);
        return m.find() ? m.group(1).trim() : null;
    }

    private WebResourceResponse inspectExternalLinkInJava(String targetUrl) {
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
            return buildJsonWebResponse(400, "{\\"error\\":\\"សូមបញ្ចូលតំណ https:// ឬ http://\\"}");
        }
        try {
            String lower = targetUrl.toLowerCase(Locale.US);
            Uri parsedUri = Uri.parse(targetUrl);
            String host = parsedUri.getHost();
            String cleanHost = host != null ? host.toLowerCase(Locale.US).replaceFirst("^www\\\\.", "") : "";
            String pathStr = parsedUri.getPath() != null ? parsedUri.getPath() : "";
            String referer = inferReferer(targetUrl, null);
            boolean is18mh = cleanHost.equals("18mh.net") || cleanHost.endsWith(".18mh.net")
                    || cleanHost.equals("dzuxta.cn") || cleanHost.endsWith(".dzuxta.cn");

            // 1. Direct media extensions & HLS playlists
            if (lower.matches(".*\\\\.(mp4|mov|webm|m4v|ogv|mkv|avi|3gp|mp3|m4a|wav|ogg|aac|flac|jpg|jpeg|png|webp|gif|pdf|zip|rar|7z|apk)(\\\\?.*)?$")
                    || lower.contains("/media/m3u8")
                    || lower.contains(".m3u8")) {
                boolean isHls = lower.contains(".m3u8") || lower.contains("/media/m3u8");
                boolean isImage = lower.matches(".*\\\\.(jpg|jpeg|png|webp|gif)(\\\\?.*)?$");
                boolean isAudio = lower.matches(".*\\\\.(mp3|m4a|wav|ogg|aac|flac)(\\\\?.*)?$");
                boolean isFile = lower.matches(".*\\\\.(pdf|zip|rar|7z|apk)(\\\\?.*)?$");
                String mediaType = isImage ? "image" : (isAudio ? "audio" : (isFile ? "file" : "video"));
                JSONObject obj = new JSONObject();
                obj.put("ok", true);
                obj.put("expandedUrl", targetUrl);
                obj.put("providerLabel", is18mh ? "18mh.net" : (!cleanHost.isEmpty() ? cleanHost : "តំណផ្ទាល់"));
                obj.put("embedProvider", "direct");
                obj.put("mediaType", mediaType);
                obj.put("directDownloadUrl", targetUrl);
                if (referer != null) obj.put("refererUrl", referer);
                obj.put("embedUrl", targetUrl);
                JSONArray videos = new JSONArray();
                JSONObject item = new JSONObject();
                item.put("url", targetUrl);
                item.put("label", isHls ? "HLS Stream" : "តំណផ្ទាល់");
                item.put("isHls", isHls);
                if (referer != null) item.put("refererUrl", referer);
                videos.put(item);
                obj.put("videos", videos);
                return buildJsonWebResponse(200, obj.toString());
            }

            // 2. YouTube embed & thumbnail metadata
            if (cleanHost.equals("youtube.com") || cleanHost.equals("m.youtube.com")
                    || cleanHost.equals("music.youtube.com") || cleanHost.equals("youtube-nocookie.com")
                    || cleanHost.equals("youtu.be")) {
                String ytId = null;
                if (cleanHost.equals("youtu.be")) {
                    String p = pathStr.replaceFirst("^/+", "");
                    int slash = p.indexOf('/');
                    ytId = slash >= 0 ? p.substring(0, slash) : p;
                } else if (pathStr.startsWith("/shorts/") || pathStr.startsWith("/live/") || pathStr.startsWith("/embed/")) {
                    String[] parts = pathStr.split("/");
                    if (parts.length > 2) ytId = parts[2];
                } else {
                    ytId = parsedUri.getQueryParameter("v");
                }
                if (ytId != null && ytId.matches("[a-zA-Z0-9_-]{6,20}")) {
                    JSONObject obj = new JSONObject();
                    obj.put("ok", true);
                    obj.put("expandedUrl", targetUrl);
                    obj.put("providerLabel", "YouTube");
                    obj.put("embedProvider", "youtube");
                    obj.put("mediaType", "video");
                    obj.put("embedUrl", "https://www.youtube.com/embed/" + ytId + "?playsinline=1&rel=0");
                    obj.put("thumbnailUrl", "https://img.youtube.com/vi/" + ytId + "/hqdefault.jpg");
                    obj.put("videos", new JSONArray());
                    return buildJsonWebResponse(200, obj.toString());
                }
            }

            // 3. Vimeo embed metadata
            if (cleanHost.equals("vimeo.com") || cleanHost.equals("player.vimeo.com")) {
                String vimeoId = matchRegexFirst(pathStr, "/(\\\\d{4,16})(?:/|$)");
                if (vimeoId != null) {
                    JSONObject obj = new JSONObject();
                    obj.put("ok", true);
                    obj.put("expandedUrl", targetUrl);
                    obj.put("providerLabel", "Vimeo");
                    obj.put("embedProvider", "vimeo");
                    obj.put("mediaType", "video");
                    obj.put("embedUrl", "https://player.vimeo.com/video/" + vimeoId);
                    obj.put("videos", new JSONArray());
                    return buildJsonWebResponse(200, obj.toString());
                }
            }

            // 4. Google Drive preview & direct download metadata
            if (cleanHost.equals("drive.google.com") || cleanHost.equals("docs.google.com")) {
                String driveId = matchRegexFirst(pathStr, "/file/d/([a-zA-Z0-9_-]{10,80})");
                if (driveId == null) driveId = parsedUri.getQueryParameter("id");
                if (driveId != null && driveId.matches("[a-zA-Z0-9_-]{10,80}")) {
                    JSONObject obj = new JSONObject();
                    obj.put("ok", true);
                    obj.put("expandedUrl", targetUrl);
                    obj.put("providerLabel", "Google Drive");
                    obj.put("embedProvider", "google_drive");
                    obj.put("mediaType", "video");
                    obj.put("embedUrl", "https://drive.google.com/file/d/" + driveId + "/preview");
                    obj.put("directDownloadUrl", "https://drive.google.com/uc?export=download&id=" + driveId);
                    obj.put("videos", new JSONArray());
                    return buildJsonWebResponse(200, obj.toString());
                }
            }

            // 5. TikTok (via TikWM API)
            if (cleanHost.equals("tiktok.com") || cleanHost.endsWith(".tiktok.com")) {
                try {
                    String api = "https://www.tikwm.com/api/?url=" + URLEncoder.encode(targetUrl, "UTF-8") + "&hd=1";
                    HttpFetchResult tkRes = openHttpWithRedirects(api, "GET", "https://www.tikwm.com/", null, true);
                    if (tkRes.bytes != null && tkRes.bytes.length > 0) {
                        JSONObject root = new JSONObject(new String(tkRes.bytes, "UTF-8"));
                        JSONObject data = root.optJSONObject("data");
                        if (data != null) {
                            String hdPlay = data.optString("hdplay", "").trim();
                            String play = data.optString("play", "").trim();
                            String wmPlay = data.optString("wmplay", "").trim();
                            String bestUrl = !hdPlay.isEmpty() ? hdPlay : (!play.isEmpty() ? play : wmPlay);
                            if (!bestUrl.isEmpty()) {
                                JSONObject obj = new JSONObject();
                                obj.put("ok", true);
                                obj.put("expandedUrl", targetUrl);
                                obj.put("providerLabel", "TikTok");
                                obj.put("embedProvider", "direct");
                                obj.put("mediaType", "video");
                                if (!data.optString("title").isEmpty()) obj.put("title", data.optString("title"));
                                JSONObject author = data.optJSONObject("author");
                                if (author != null && !author.optString("nickname").isEmpty()) {
                                    obj.put("authorName", author.optString("nickname"));
                                }
                                String cover = data.optString("cover", "").trim();
                                if (!cover.isEmpty()) obj.put("thumbnailUrl", cover);
                                obj.put("directDownloadUrl", bestUrl);
                                obj.put("embedUrl", bestUrl);
                                JSONArray vids = new JSONArray();
                                JSONObject vItem = new JSONObject();
                                vItem.put("url", bestUrl);
                                vItem.put("label", !hdPlay.isEmpty() ? "TikTok HD MP4" : "TikTok MP4");
                                vItem.put("isHls", false);
                                if (!cover.isEmpty()) vItem.put("thumbnailUrl", cover);
                                vids.put(vItem);
                                if (!play.isEmpty() && !play.equals(bestUrl)) {
                                    JSONObject sdItem = new JSONObject();
                                    sdItem.put("url", play);
                                    sdItem.put("label", "TikTok SD MP4");
                                    sdItem.put("isHls", false);
                                    vids.put(sdItem);
                                }
                                obj.put("videos", vids);
                                return buildJsonWebResponse(200, obj.toString());
                            }
                        }
                    }
                } catch (Exception ignored) {
                }
            }

            // 6. Twitter / X / t.co (expand t.co and resolve via fxtwitter API)
            boolean isXHost = cleanHost.equals("t.co") || cleanHost.equals("x.com") || cleanHost.endsWith(".x.com")
                    || cleanHost.equals("twitter.com") || cleanHost.endsWith(".twitter.com")
                    || cleanHost.equals("fxtwitter.com") || cleanHost.equals("vxtwitter.com")
                    || cleanHost.equals("fixupx.com") || cleanHost.equals("fixvx.com");
            if (isXHost) {
                String xUrl = targetUrl;
                String tweetId = matchRegexFirst(pathStr, "/status(?:es)?/(\\\\d{1,25})");
                if (tweetId == null && cleanHost.equals("t.co")) {
                    try {
                        HttpFetchResult expanded = openHttpWithRedirects(targetUrl, "GET", "https://x.com/", null, false);
                        if (expanded.stream != null) expanded.stream.close();
                        if (expanded.conn != null) expanded.conn.disconnect();
                        if (expanded.finalUrl != null) {
                            xUrl = expanded.finalUrl;
                            tweetId = matchRegexFirst(Uri.parse(xUrl).getPath() + "", "/status(?:es)?/(\\\\d{1,25})");
                        }
                    } catch (Exception ignored) {
                    }
                }
                if (tweetId != null) {
                    try {
                        HttpFetchResult fxRes = openHttpWithRedirects("https://api.fxtwitter.com/status/" + tweetId, "GET", "https://x.com/", null, true);
                        if (fxRes.bytes != null && fxRes.bytes.length > 0) {
                            JSONObject root = new JSONObject(new String(fxRes.bytes, "UTF-8"));
                            JSONObject tweet = root.optJSONObject("tweet");
                            if (tweet != null) {
                                JSONObject media = tweet.optJSONObject("media");
                                JSONArray mediaVideos = media != null ? media.optJSONArray("videos") : null;
                                JSONArray outVideos = new JSONArray();
                                String firstDirect = null;
                                String firstThumb = null;
                                if (mediaVideos != null) {
                                    for (int i = 0; i < mediaVideos.length(); i++) {
                                        JSONObject mv = mediaVideos.optJSONObject(i);
                                        if (mv == null) continue;
                                        String bestMp4 = mv.optString("url", "").trim();
                                        String vThumb = mv.optString("thumbnail_url", "").trim();
                                        if (bestMp4.isEmpty()) continue;
                                        if (firstDirect == null) firstDirect = bestMp4;
                                        if (firstThumb == null && !vThumb.isEmpty()) firstThumb = vThumb;
                                        JSONObject vItem = new JSONObject();
                                        vItem.put("url", bestMp4);
                                        vItem.put("label", "X MP4 #" + (i + 1));
                                        vItem.put("isHls", bestMp4.contains(".m3u8"));
                                        vItem.put("refererUrl", "https://x.com/");
                                        if (!vThumb.isEmpty()) vItem.put("thumbnailUrl", vThumb);
                                        outVideos.put(vItem);
                                    }
                                }
                                JSONObject obj = new JSONObject();
                                obj.put("ok", true);
                                obj.put("expandedUrl", xUrl);
                                obj.put("providerLabel", "Twitter / X");
                                obj.put("embedProvider", firstDirect != null ? "direct" : "x");
                                obj.put("mediaType", "video");
                                obj.put("embedUrl", "https://platform.twitter.com/embed/Tweet.html?id=" + tweetId + "&dnt=true");
                                if (!tweet.optString("text").isEmpty()) obj.put("title", tweet.optString("text"));
                                JSONObject authorObj = tweet.optJSONObject("author");
                                if (authorObj != null && !authorObj.optString("name").isEmpty()) {
                                    obj.put("authorName", authorObj.optString("name"));
                                }
                                if (firstThumb != null) obj.put("thumbnailUrl", firstThumb);
                                if (firstDirect != null) obj.put("directDownloadUrl", firstDirect);
                                obj.put("refererUrl", "https://x.com/");
                                obj.put("videos", outVideos);
                                return buildJsonWebResponse(200, obj.toString());
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }
            }

            boolean isSpankBang = cleanHost.equals("spankbang.com") || cleanHost.endsWith(".spankbang.com");
            boolean isPornhub = cleanHost.equals("pornhub.com") || cleanHost.endsWith(".pornhub.com")
                    || cleanHost.equals("pornhub.org") || cleanHost.endsWith(".pornhub.org");

            HttpFetchResult fetched = openHttpWithRedirects(targetUrl, "GET", referer, null, true);
            String ctype = fetched.contentType != null ? fetched.contentType.toLowerCase(Locale.US) : "";
            String finalUrl = fetched.finalUrl != null ? fetched.finalUrl : targetUrl;
            if (!ctype.contains("text/html") && !ctype.contains("application/xhtml")) {
                JSONObject obj = new JSONObject();
                obj.put("ok", true);
                obj.put("expandedUrl", finalUrl);
                obj.put("providerLabel", !cleanHost.isEmpty() ? cleanHost : "តំណផ្ទាល់");
                obj.put("embedProvider", "direct");
                obj.put("mediaType", ctype.startsWith("image/") ? "image" : (ctype.startsWith("audio/") ? "audio" : (ctype.startsWith("video/") ? "video" : "file")));
                obj.put("directDownloadUrl", finalUrl);
                if (referer != null) obj.put("refererUrl", referer);
                obj.put("embedUrl", finalUrl);
                obj.put("contentType", ctype);
                return buildJsonWebResponse(200, obj.toString());
            }

            String html = new String(fetched.bytes != null ? fetched.bytes : new byte[0], "UTF-8");
            String title = matchRegexFirst(html, "<meta[^>]+property=[\\"']og:title[\\"'][^>]+content=[\\"']([^\\"']+)[\\"']");
            if (title == null) title = matchRegexFirst(html, "<title[^>]*>([^<]+)</title>");
            String thumb = matchRegexFirst(html, "<meta[^>]+property=[\\"']og:image[\\"'][^>]+content=[\\"']([^\\"']+)[\\"']");

            JSONArray videos = new JSONArray();
            String directDownloadUrl = null;
            String mediaType = "video";
            String detectedProvider = isSpankBang ? "spankbang" : (isPornhub ? "pornhub" : "direct");
            String detectedEmbedUrl = null;

            if (isSpankBang) {
                String sbId = matchRegexFirst(Uri.parse(finalUrl).getPath() + "", "^/([a-zA-Z0-9]+)/(?:video|embed)(?:/|$)");
                if (sbId != null) {
                    detectedEmbedUrl = "https://spankbang.com/" + sbId + "/embed/";
                }
                String[] sbKeys = new String[]{"1080p", "720p", "480p", "240p", "m3u8"};
                for (String qKey : sbKeys) {
                    String qUrl = matchRegexFirst(html, "stream_url_" + qKey + "\\\\s*=\\\\s*[\\"']([^\\"']+)[\\"']");
                    if (qUrl != null && (qUrl.startsWith("http") || qUrl.startsWith("//"))) {
                        if (qUrl.startsWith("//")) qUrl = "https:" + qUrl;
                        if (directDownloadUrl == null) directDownloadUrl = qUrl;
                        JSONObject item = new JSONObject();
                        item.put("url", qUrl);
                        item.put("label", "SpankBang " + qKey.toUpperCase(Locale.US));
                        item.put("isHls", qUrl.contains(".m3u8"));
                        item.put("refererUrl", "https://spankbang.com/");
                        if (thumb != null) item.put("thumbnailUrl", thumb);
                        videos.put(item);
                    }
                }
            } else if (isPornhub) {
                String phKey = Uri.parse(finalUrl).getQueryParameter("viewkey");
                if (phKey != null && !phKey.isEmpty()) {
                    detectedEmbedUrl = "https://www.pornhub.com/embed/" + phKey;
                }
                Matcher phM = Pattern.compile("[\\"']videoUrl[\\"']\\\\s*:\\\\s*[\\"'](https?:[^\\"']+)[\\"']").matcher(html);
                while (phM.find()) {
                    String phUrl = phM.group(1).replace("\\\\/", "/");
                    if (phUrl.contains(".mp4") || phUrl.contains(".m3u8")) {
                        if (directDownloadUrl == null) directDownloadUrl = phUrl;
                        JSONObject item = new JSONObject();
                        item.put("url", phUrl);
                        item.put("label", phUrl.contains(".m3u8") ? "Pornhub HLS" : "Pornhub MP4");
                        item.put("isHls", phUrl.contains(".m3u8"));
                        item.put("refererUrl", "https://www.pornhub.com/");
                        if (thumb != null) item.put("thumbnailUrl", thumb);
                        videos.put(item);
                    }
                }
            }

            if (is18mh) {
                String detailJsonStr = extractBraceJson(html, "const _detail_");
                if (detailJsonStr == null) detailJsonStr = extractBraceJson(html, "var _detail_");
                if (detailJsonStr != null) {
                    try {
                        JSONObject detail = new JSONObject(detailJsonStr);
                        if (detail.has("title") && !detail.optString("title").isEmpty()) {
                            title = detail.optString("title");
                        }
                        String[] thumbKeys = new String[]{"cover", "frontend_cover", "play_cover", "backend_cover"};
                        for (String tKey : thumbKeys) {
                            String tc = detail.optString(tKey, "").trim();
                            if (!tc.isEmpty() && (tc.startsWith("http") || tc.startsWith("/"))) {
                                thumb = new URL(new URL(finalUrl), tc).toString();
                                break;
                            }
                        }
                        String[] videoKeys = new String[]{"url", "view_url", "downloadUrl", "videoUrl", "m3u8", "hls", "playUrl", "src", "backend_video", "url_265"};
                        for (String key : videoKeys) {
                            String candidate = detail.optString(key, "").trim();
                            if (candidate.startsWith("http") || candidate.startsWith("/")) {
                                String abs = new URL(new URL(finalUrl), candidate).toString();
                                if (directDownloadUrl == null) directDownloadUrl = abs;
                                boolean isHlsStream = abs.contains("m3u8");
                                JSONObject vItem = new JSONObject();
                                vItem.put("url", abs);
                                vItem.put("label", isHlsStream ? "HLS Stream (18mh)" : "វីដេអូ (18mh)");
                                vItem.put("isHls", isHlsStream);
                                vItem.put("refererUrl", "https://18mh.net/");
                                if (thumb != null) vItem.put("thumbnailUrl", thumb);
                                videos.put(vItem);
                            }
                        }
                        JSONArray imgs = detail.optJSONArray("images");
                        if (imgs != null && imgs.length() > 0 && videos.length() == 0) {
                            mediaType = "image";
                            for (int i = 0; i < imgs.length(); i++) {
                                String imgU = imgs.optString(i, "").trim();
                                if (!imgU.isEmpty()) {
                                    String absImg = new URL(new URL(finalUrl), imgU).toString();
                                    if (directDownloadUrl == null) directDownloadUrl = absImg;
                                    JSONObject iItem = new JSONObject();
                                    iItem.put("url", absImg);
                                    iItem.put("label", "រូបភាពទី " + (i + 1));
                                    iItem.put("refererUrl", "https://18mh.net/");
                                    videos.put(iItem);
                                }
                            }
                        }
                    } catch (Exception ignored) {
                    }
                }
                if (videos.length() == 0) {
                    String signedM3u8 = matchRegexFirst(html, "((?:https?:\\\\?/\\\\?/|https?://)[^\\"'\\\\s<>]*?/media/m3u8\\\\?[^\\"'\\\\s<>]+|/media/m3u8\\\\?[^\\"'\\\\s<>]+)");
                    if (signedM3u8 != null && !signedM3u8.isEmpty()) {
                        String cleanM3u8 = signedM3u8.replace("\\\\/", "/");
                        String abs = new URL(new URL(finalUrl), cleanM3u8).toString();
                        directDownloadUrl = abs;
                        JSONObject item = new JSONObject();
                        item.put("url", abs);
                        item.put("label", "HLS Stream (18mh)");
                        item.put("isHls", true);
                        item.put("refererUrl", "https://18mh.net/");
                        if (thumb != null) item.put("thumbnailUrl", thumb);
                        videos.put(item);
                    }
                }
            }

            if (videos.length() == 0) {
                String ogVideo = matchRegexFirst(html, "<meta[^>]+property=[\\"']og:video(?::secure_url)?[\\"'][^>]+content=[\\"']([^\\"']+)[\\"']");
                String srcTag = matchRegexFirst(html, "<(?:video|source)[^>]+src=[\\"']([^\\"']+)[\\"']");
                String found = ogVideo != null ? ogVideo : srcTag;
                if (found != null && !found.isEmpty()) {
                    String abs = new URL(new URL(finalUrl), found).toString();
                    directDownloadUrl = abs;
                    JSONObject item = new JSONObject();
                    item.put("url", abs);
                    item.put("label", abs.contains("m3u8") ? "HLS Stream" : "វីដេអូ");
                    item.put("isHls", abs.contains("m3u8"));
                    if (referer != null) item.put("refererUrl", referer);
                    if (thumb != null) item.put("thumbnailUrl", thumb);
                    videos.put(item);
                } else if (thumb != null && !thumb.isEmpty() && !isSpankBang && !isPornhub) {
                    mediaType = "image";
                    directDownloadUrl = thumb;
                }
            }

            JSONObject resp = new JSONObject();
            resp.put("ok", true);
            resp.put("expandedUrl", finalUrl);
            resp.put("providerLabel", is18mh ? "18mh.net" : (isSpankBang ? "SpankBang" : (isPornhub ? "Pornhub" : (!cleanHost.isEmpty() ? cleanHost : "គេហទំព័រ"))));
            resp.put("embedProvider", directDownloadUrl != null && !directDownloadUrl.contains(".m3u8") ? "direct" : detectedProvider);
            resp.put("mediaType", mediaType);
            if (title != null) resp.put("title", title);
            if (thumb != null) resp.put("thumbnailUrl", thumb);
            if (directDownloadUrl != null) {
                resp.put("directDownloadUrl", directDownloadUrl);
            }
            if (detectedEmbedUrl != null) {
                resp.put("embedUrl", detectedEmbedUrl);
            } else if (directDownloadUrl != null) {
                resp.put("embedUrl", directDownloadUrl);
            } else {
                resp.put("embedUrl", finalUrl);
            }
            if (referer != null) resp.put("refererUrl", referer);
            resp.put("videos", videos);
            return buildJsonWebResponse(200, resp.toString());
        } catch (Exception e) {
            return buildJsonWebResponse(400, "{\\"error\\":\\"មិនអាចវិភាគតំណនេះបានទេ\\"}");
        }
    }

    private boolean handleUrlNavigation(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.US) : "";
        if (!"http".equals(scheme) && !"https".equals(scheme)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException ignored) {
            }
            return true;
        }
        String targetHost = uri.getHost();
        if (targetHost != null && targetHost.equalsIgnoreCase(APP_HOST)) {
            return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) {
        }
        return true;
    }

    private void showOfflineFallback(WebView view) {
        String html = "<!DOCTYPE html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<style>body{margin:0;background:#09090B;color:#fff;font-family:sans-serif;"
                + "display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;text-align:center;}"
                + ".card{max-width:340px;background:#18181B;border:1px solid #27272A;border-radius:18px;padding:24px;}"
                + "h2{margin:0 0 8px;font-size:18px;}p{margin:0 0 18px;font-size:13px;color:#A1A1AA;line-height:1.5;}"
                + "button{background:#E11D48;color:#fff;border:none;border-radius:12px;padding:12px 20px;font-size:14px;font-weight:600;width:100%;}"
                + "</style></head><body><div class='card'>"
                + "<h2>Cloud Video 2026</h2>"
                + "<p>មានបញ្ហាក្នុងការបើកទំព័រនេះ។ សូមចុចសាកល្បងម្ដងទៀត។</p>"
                + "<button onclick='CloudVideo2026Android.retryLoadApp()'>សាកល្បងម្ដងទៀត</button>"
                + "</div></body></html>";
        view.loadDataWithBaseURL(APP_ORIGIN, html, "text/html", "UTF-8", null);
    }

    private void startDownloadFlow(
            String url,
            String userAgent,
            String contentDisposition,
            String mimetype
    ) {
        if (url == null || url.trim().isEmpty()) return;

        String effectiveUrl = url;
        String effectiveReferer = null;
        String overrideFilename = null;

        try {
            Uri parsed = Uri.parse(url);
            if (APP_HOST.equalsIgnoreCase(parsed.getHost()) && "/api/download".equals(parsed.getPath())) {
                String innerUrl = parsed.getQueryParameter("url");
                if (innerUrl != null && (innerUrl.startsWith("http://") || innerUrl.startsWith("https://"))) {
                    effectiveUrl = innerUrl;
                    effectiveReferer = inferReferer(innerUrl, parsed.getQueryParameter("referer"));
                    overrideFilename = parsed.getQueryParameter("name");
                }
            }
        } catch (Exception ignored) {
        }

        String guessedName = sanitizeFilename(
                overrideFilename != null && !overrideFilename.trim().isEmpty()
                        ? overrideFilename
                        : URLUtil.guessFileName(effectiveUrl, contentDisposition, mimetype),
                "cloud-video-" + System.currentTimeMillis() + ".mp4"
        );

        if (effectiveUrl.startsWith("blob:") || effectiveUrl.startsWith("data:") || APP_HOST.equalsIgnoreCase(Uri.parse(effectiveUrl).getHost())) {
            String safeJsUrl = effectiveUrl.replace("\\\\", "\\\\\\\\").replace("'", "\\\\'");
            String safeJsName = guessedName.replace("'", "\\\\'");
            String safeJsMime = (mimetype != null ? mimetype : "application/octet-stream").replace("'", "\\\\'");
            String js = "javascript:(function(){" +
                    "fetch('" + safeJsUrl + "').then(function(r){return r.blob();}).then(function(b){" +
                    "var fr=new FileReader();" +
                    "fr.onloadend=function(){" +
                    "var res=fr.result||'';" +
                    "var idx=res.indexOf(',');" +
                    "var b64=idx>=0?res.slice(idx+1):res;" +
                    "if(b64.length<=262144){CloudVideo2026Android.saveBase64File(res,'" + safeJsName + "','" + safeJsMime + "');return;}" +
                    "var tok=CloudVideo2026Android.beginSaveFile('" + safeJsName + "');" +
                    "if(!tok){return;}" +
                    "var step=245760;" +
                    "for(var i=0;i<b64.length;i+=step){" +
                    "if(!CloudVideo2026Android.appendSaveFileChunk(tok,b64.slice(i,i+step))){" +
                    "CloudVideo2026Android.abortSaveFile(tok);return;" +
                    "}" +
                    "}" +
                    "CloudVideo2026Android.finishSaveFile(tok,'" + safeJsMime + "');" +
                    "};" +
                    "fr.readAsDataURL(b);" +
                    "}).catch(function(){});" +
                    "})();";
            webView.loadUrl(js);
            return;
        }

        if (Build.VERSION.SDK_INT >= 23 && Build.VERSION.SDK_INT <= 28
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            pendingDownloadUrl = effectiveUrl;
            pendingDownloadReferer = effectiveReferer;
            pendingUserAgent = userAgent;
            pendingContentDisposition = contentDisposition;
            pendingMimeType = mimetype;
            pendingDownloadFilename = guessedName;
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQ_STORAGE_PERMISSION);
            return;
        }

        enqueueSystemDownload(effectiveUrl, effectiveReferer, userAgent, guessedName, mimetype, true);
    }

    private void enqueueSystemDownload(
            String url,
            String referer,
            String userAgent,
            String guessedName,
            String mimetype,
            boolean usePublicDownloads
    ) {
        try {
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            if (mimetype != null && !mimetype.trim().isEmpty()) {
                req.setMimeType(mimetype);
            }
            req.addRequestHeader("User-Agent", (userAgent != null && !userAgent.trim().isEmpty()) ? userAgent : BROWSER_UA);
            if (referer != null && !referer.trim().isEmpty()) {
                req.addRequestHeader("Referer", referer);
            }
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null && !cookie.isEmpty()) {
                req.addRequestHeader("Cookie", cookie);
            }
            req.setTitle(guessedName);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (usePublicDownloads) {
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, guessedName);
            } else {
                req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, guessedName);
            }
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm != null) {
                dm.enqueue(req);
                Toast.makeText(MainActivity.this, "កំពុងទាញយក " + guessedName + "...", Toast.LENGTH_SHORT).show();
            }
        } catch (SecurityException se) {
            if (usePublicDownloads) {
                enqueueSystemDownload(url, referer, userAgent, guessedName, mimetype, false);
            } else {
                openInExternalBrowser(url);
            }
        } catch (Exception e) {
            openInExternalBrowser(url);
        }
    }

    private void openInExternalBrowser(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) {
            Toast.makeText(this, "មិនអាចបើកការទាញយកបានទេ", Toast.LENGTH_SHORT).show();
        }
    }

    private String sanitizeFilename(String raw, String fallback) {
        if (raw == null || raw.trim().isEmpty()) return fallback;
        String clean = raw.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
        return clean.isEmpty() ? fallback : clean;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_STORAGE_PERMISSION && pendingDownloadUrl != null) {
            String url = pendingDownloadUrl;
            String ref = pendingDownloadReferer;
            String ua = pendingUserAgent;
            String name = pendingDownloadFilename;
            String mime = pendingMimeType;
            pendingDownloadUrl = null;
            pendingDownloadReferer = null;
            pendingUserAgent = null;
            pendingContentDisposition = null;
            pendingMimeType = null;
            pendingDownloadFilename = null;
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            enqueueSystemDownload(url, ref, ua, name != null ? name : "video.mp4", mime, granted);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILE_CHOOSER || filePathCallback == null) return;
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            if (Build.VERSION.SDK_INT >= 21) {
                results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            }
            if ((results == null || results.length == 0)) {
                List<Uri> uris = new ArrayList<Uri>();
                ClipData clipData = data.getClipData();
                if (clipData != null) {
                    for (int i = 0; i < clipData.getItemCount(); i++) {
                        Uri u = clipData.getItemAt(i).getUri();
                        if (u != null) uris.add(u);
                    }
                } else if (data.getData() != null) {
                    uris.add(data.getData());
                }
                if (!uris.isEmpty()) {
                    results = uris.toArray(new Uri[uris.size()]);
                }
            }
        }
        filePathCallback.onReceiveValue(results);
        filePathCallback = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (customView != null && customViewCallback != null) {
            customViewCallback.onCustomViewHidden();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackPressedMs < 2000L) {
            super.onBackPressed();
        } else {
            lastBackPressedMs = now;
            Toast.makeText(this, "ចុចថយក្រោយម្តងទៀតដើម្បីចាកចេញ", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (webView != null) {
            webView.loadUrl(resolveStartUrl(intent));
        }
    }

    private String resolveStartUrl(Intent intent) {
        if (intent != null && Intent.ACTION_SEND.equals(intent.getAction())) {
            String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (sharedText != null) {
                Matcher m = Pattern.compile("https?://\\\\S+").matcher(sharedText);
                if (m.find()) {
                    return APP_ORIGIN + "/?view=download&url=" + Uri.encode(m.group());
                }
            }
        }
        if (intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) && intent.getData() != null) {
            Uri uri = intent.getData();
            if (APP_HOST.equalsIgnoreCase(uri.getHost())) {
                return uri.toString();
            }
        }
        return APP_ORIGIN + "/";
    }
}
`;
}

async function ensureReleaseKeystore(keystorePath: string): Promise<void> {
  if (fs.existsSync(keystorePath)) return;
  await fs.promises.mkdir(path.dirname(keystorePath), { recursive: true });
  const tempKeystore = `${keystorePath}.tmp-${crypto.randomUUID()}.jks`;
  try {
    await execFileAsync('/usr/bin/keytool', [
      '-genkeypair',
      '-v',
      '-keystore',
      tempKeystore,
      '-storetype',
      'PKCS12',
      '-alias',
      KEYSTORE_ALIAS,
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '10000',
      '-storepass',
      KEYSTORE_PASS,
      '-keypass',
      KEYSTORE_PASS,
      '-dname',
      'CN=Cloud Video 2026, OU=Mobile, O=CloudVideo2026, L=PhnomPenh, C=KH',
    ]);
    await fs.promises.rename(tempKeystore, keystorePath);
  } catch (err) {
    try {
      if (fs.existsSync(tempKeystore)) await fs.promises.unlink(tempKeystore);
    } catch {
      // ignore
    }
    throw err;
  }
}

async function prepareLauncherIcons(resDir: string): Promise<void> {
  const sourceLarge = path.resolve(__dirname, 'public', 'pwa-512x512.png');
  const sourceSmall = path.resolve(__dirname, 'public', 'pwa-192x192.png');
  const sourceIcon = fs.existsSync(sourceLarge) ? sourceLarge : sourceSmall;

  const densities: Array<{ dir: string; size: number }> = [
    { dir: 'mipmap-mdpi', size: 48 },
    { dir: 'mipmap-hdpi', size: 72 },
    { dir: 'mipmap-xhdpi', size: 96 },
    { dir: 'mipmap-xxhdpi', size: 144 },
    { dir: 'mipmap-xxxhdpi', size: 192 },
  ];

  const hasFfmpeg = fs.existsSync('/usr/bin/ffmpeg');
  await Promise.all(
    densities.map(async ({ dir, size }) => {
      const targetDir = path.join(resDir, dir);
      await fs.promises.mkdir(targetDir, { recursive: true });
      const destFile = path.join(targetDir, 'ic_launcher.png');
      if (hasFfmpeg && fs.existsSync(sourceIcon)) {
        try {
          await execFileAsync('/usr/bin/ffmpeg', [
            '-y',
            '-loglevel',
            'error',
            '-i',
            sourceIcon,
            '-vf',
            `scale=${size}:${size}`,
            destFile,
          ]);
          return;
        } catch {
          // Fallback to direct copy
        }
      }
      if (fs.existsSync(sourceSmall)) {
        await fs.promises.copyFile(sourceSmall, destFile);
      }
    })
  );
}

async function copyBundledWebAppAssets(distDir: string, assetsDir: string): Promise<void> {
  const webappDest = path.join(assetsDir, 'webapp');
  await fs.promises.mkdir(webappDest, { recursive: true });

  const distIndex = path.join(distDir, 'index.html');
  if (!fs.existsSync(distIndex)) {
    // Build production bundle if not present yet
    await execFileAsync('npx', ['vite', 'build'], { cwd: __dirname });
  }

  const copyDirFiltered = async (src: string, dest: string, isRoot = false) => {
    const entries = await fs.promises.readdir(src, { withFileTypes: true });
    await fs.promises.mkdir(dest, { recursive: true });
    for (const entry of entries) {
      if (isRoot) {
        if (
          entry.name === 'sw.js' ||
          entry.name.startsWith('workbox-')
        ) {
          continue;
        }
      }
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        await copyDirFiltered(srcPath, destPath, false);
      } else {
        await fs.promises.copyFile(srcPath, destPath);
      }
    }
  };

  if (fs.existsSync(distDir)) {
    await copyDirFiltered(distDir, webappDest, true);
  }
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ParsedZipEntry {
  name: string;
  data: Buffer;
  compressionMethod: number;
}

function parseZipEntries(zipBuf: Buffer): ParsedZipEntry[] {
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 65558);
  for (let i = zipBuf.length - 22; i >= minOffset; i -= 1) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid template APK (EOCD not found)');
  }
  const cdCount = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  const entries: ParsedZipEntry[] = [];
  let pos = cdOffset;
  for (let i = 0; i < cdCount; i += 1) {
    if (pos + 46 > eocdOffset || zipBuf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Invalid template APK central directory');
    }
    const method = zipBuf.readUInt16LE(pos + 10);
    const compressedSize = zipBuf.readUInt32LE(pos + 20);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localOffset = zipBuf.readUInt32LE(pos + 42);
    const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (zipBuf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Invalid local header for ${name}`);
    }
    const localNameLen = zipBuf.readUInt16LE(localOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const rawPayload = zipBuf.subarray(dataStart, dataStart + compressedSize);
    const data =
      method === 0
        ? Buffer.from(rawPayload)
        : method === 8
          ? zlib.inflateRawSync(rawPayload)
          : Buffer.from(rawPayload);
    entries.push({ name, data, compressionMethod: method });
  }
  return entries;
}

function patchTemplateManifestVersion(axml: Buffer): Buffer {
  const patched = Buffer.from(axml);
  // Patch UTF-16LE "1.3.0" -> APK_VERSION_NAME if exact same 5-char length
  if (APK_VERSION_NAME.length === 5) {
    const oldUtf16 = Buffer.from('1.3.0', 'utf16le');
    const newUtf16 = Buffer.from(APK_VERSION_NAME, 'utf16le');
    let searchFrom = 0;
    while (searchFrom <= patched.length - oldUtf16.length) {
      const idx = patched.indexOf(oldUtf16, searchFrom);
      if (idx < 0) break;
      newUtf16.copy(patched, idx);
      searchFrom = idx + oldUtf16.length;
    }
  }
  // Patch unique TYPE_INT_DEC versionCode=4 -> APK_VERSION_CODE
  const intHits: number[] = [];
  for (let i = 0; i <= patched.length - 8; i += 4) {
    if (patched.readUInt32LE(i) === 0x10000008 && patched.readUInt32LE(i + 4) === 4) {
      intHits.push(i + 4);
    }
  }
  if (intHits.length === 1) {
    patched.writeUInt32LE(APK_VERSION_CODE >>> 0, intHits[0]);
  }
  return patched;
}

function wrapJarManifestLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 70) return line;
  const parts: string[] = [];
  let offset = 0;
  let limit = 70;
  while (offset < bytes.length) {
    let end = Math.min(bytes.length, offset + limit);
    while (end > offset && end < bytes.length && (bytes[end] & 0xc0) === 0x80) {
      end -= 1;
    }
    if (end === offset) end = Math.min(bytes.length, offset + limit);
    const chunk = bytes.subarray(offset, end).toString('utf8');
    parts.push(offset === 0 ? chunk : ` ${chunk}`);
    offset = end;
    limit = 69;
  }
  return parts.join('\r\n');
}

function shouldStoreUncompressedInApk(entryName: string): boolean {
  const lower = entryName.toLowerCase();
  return (
    lower === 'resources.arsc' ||
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.woff2')
  );
}

function uint32LenPrefix(buf: Buffer): Buffer {
  const out = Buffer.allocUnsafe(4 + buf.length);
  out.writeUInt32LE(buf.length, 0);
  buf.copy(out, 4);
  return out;
}

function computeApkV2ContentDigest(sections: Buffer[]): Buffer {
  const chunkSize = 1024 * 1024;
  const chunkDigests: Buffer[] = [];
  for (const sec of sections) {
    if (sec.length === 0) {
      const h = crypto.createHash('sha256');
      const prefix = Buffer.allocUnsafe(5);
      prefix[0] = 0xa5;
      prefix.writeUInt32LE(0, 1);
      h.update(prefix);
      chunkDigests.push(h.digest());
      continue;
    }
    for (let off = 0; off < sec.length; off += chunkSize) {
      const slice = sec.subarray(off, Math.min(sec.length, off + chunkSize));
      const h = crypto.createHash('sha256');
      const prefix = Buffer.allocUnsafe(5);
      prefix[0] = 0xa5;
      prefix.writeUInt32LE(slice.length, 1);
      h.update(prefix);
      h.update(slice);
      chunkDigests.push(h.digest());
    }
  }
  const top = crypto.createHash('sha256');
  const topPrefix = Buffer.allocUnsafe(5);
  topPrefix[0] = 0x5a;
  topPrefix.writeUInt32LE(chunkDigests.length, 1);
  top.update(topPrefix);
  for (const d of chunkDigests) {
    top.update(d);
  }
  return top.digest();
}

async function repackAndSignExistingApk(params: {
  outputApkPath: string;
  keystorePath: string;
  webAppDistDir: string;
}): Promise<BuiltApkResult> {
  if (!fs.existsSync(params.outputApkPath)) {
    throw new Error('Existing APK template missing for repack');
  }
  const distIndex = path.join(params.webAppDistDir, 'index.html');
  if (!fs.existsSync(distIndex)) {
    await execFileAsync('npx', ['vite', 'build'], { cwd: __dirname });
  }

  const templateBuf = await fs.promises.readFile(params.outputApkPath);
  const templateEntries = parseZipEntries(templateBuf);

  const entryMap = new Map<string, Buffer>();
  for (const ent of templateEntries) {
    if (ent.name.startsWith('assets/webapp/') || ent.name.startsWith('META-INF/')) {
      continue;
    }
    if (ent.name === 'AndroidManifest.xml') {
      entryMap.set(ent.name, patchTemplateManifestVersion(ent.data));
    } else {
      entryMap.set(ent.name, ent.data);
    }
  }

  const walkDist = async (dir: string, relBase: string, isRoot: boolean) => {
    const dirents = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const d of dirents) {
      if (isRoot && (d.name === 'sw.js' || d.name.startsWith('workbox-'))) {
        continue;
      }
      const abs = path.join(dir, d.name);
      const rel = relBase ? `${relBase}/${d.name}` : d.name;
      if (d.isDirectory()) {
        await walkDist(abs, rel, false);
      } else {
        const bytes = await fs.promises.readFile(abs);
        entryMap.set(`assets/webapp/${rel}`, bytes);
      }
    }
  };
  await walkDist(params.webAppDistDir, '', true);

  // Build v1 MANIFEST.MF and CLOUDVID.SF
  const contentNames = Array.from(entryMap.keys()).sort();
  let manifestStr = 'Manifest-Version: 1.0\r\nCreated-By: Cloud Video 2026 APK Builder\r\n\r\n';
  let sfSectionsStr = '';
  for (const name of contentNames) {
    const data = entryMap.get(name)!;
    const digestB64 = crypto.createHash('sha256').update(data).digest('base64');
    const mfSection =
      `${wrapJarManifestLine(`Name: ${name}`)}\r\n` +
      `${wrapJarManifestLine(`SHA-256-Digest: ${digestB64}`)}\r\n\r\n`;
    manifestStr += mfSection;
    const secDigestB64 = crypto
      .createHash('sha256')
      .update(Buffer.from(mfSection, 'utf8'))
      .digest('base64');
    sfSectionsStr +=
      `${wrapJarManifestLine(`Name: ${name}`)}\r\n` +
      `${wrapJarManifestLine(`SHA-256-Digest: ${secDigestB64}`)}\r\n\r\n`;
  }
  const manifestBuf = Buffer.from(manifestStr, 'utf8');
  const manifestDigestB64 = crypto.createHash('sha256').update(manifestBuf).digest('base64');
  const sfStr =
    `Signature-Version: 1.0\r\n` +
    `Created-By: 1.0 (Android)\r\n` +
    `SHA-256-Digest-Manifest: ${manifestDigestB64}\r\n` +
    `X-Android-APK-Signed: 2\r\n\r\n` +
    sfSectionsStr;
  const sfBuf = Buffer.from(sfStr, 'utf8');

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cv2026-repack-'));
  const signedApkTmp = path.join(
    path.dirname(params.outputApkPath),
    `.tmp-signed-${crypto.randomUUID()}.apk`
  );

  try {
    const keyPemPath = path.join(workDir, 'key.pem');
    const certPemPath = path.join(workDir, 'cert.pem');
    const certDerPath = path.join(workDir, 'cert.der');
    const sfPath = path.join(workDir, 'CLOUDVID.SF');
    const rsaPath = path.join(workDir, 'CLOUDVID.RSA');

    await fs.promises.writeFile(sfPath, sfBuf);
    await execFileAsync('/usr/bin/openssl', [
      'pkcs12',
      '-in',
      params.keystorePath,
      '-passin',
      `pass:${KEYSTORE_PASS}`,
      '-nocerts',
      '-nodes',
      '-out',
      keyPemPath,
    ]);
    await execFileAsync('/usr/bin/openssl', [
      'pkcs12',
      '-in',
      params.keystorePath,
      '-passin',
      `pass:${KEYSTORE_PASS}`,
      '-nokeys',
      '-clcerts',
      '-out',
      certPemPath,
    ]);
    await execFileAsync('/usr/bin/openssl', [
      'x509',
      '-in',
      certPemPath,
      '-outform',
      'DER',
      '-out',
      certDerPath,
    ]);
    await execFileAsync('/usr/bin/openssl', [
      'cms',
      '-sign',
      '-binary',
      '-in',
      sfPath,
      '-signer',
      certPemPath,
      '-inkey',
      keyPemPath,
      '-outform',
      'DER',
      '-md',
      'sha256',
      '-noattr',
      '-out',
      rsaPath,
    ]);

    const [rsaBuf, certDerBuf, keyPem, certPem] = await Promise.all([
      fs.promises.readFile(rsaPath),
      fs.promises.readFile(certDerPath),
      fs.promises.readFile(keyPemPath, 'utf8'),
      fs.promises.readFile(certPemPath, 'utf8'),
    ]);

    entryMap.set('META-INF/CLOUDVID.SF', sfBuf);
    entryMap.set('META-INF/CLOUDVID.RSA', rsaBuf);
    entryMap.set('META-INF/MANIFEST.MF', manifestBuf);

    // Order entries cleanly: AndroidManifest.xml first, assets, res, resources.arsc, classes.dex, META-INF
    const allNames = Array.from(entryMap.keys()).sort((a, b) => {
      const rank = (n: string) => {
        if (n === 'AndroidManifest.xml') return 0;
        if (n.startsWith('META-INF/')) return 4;
        if (n === 'resources.arsc') return 2;
        if (n === 'classes.dex') return 3;
        return 1;
      };
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.localeCompare(b);
    });

    const localChunks: Buffer[] = [];
    const cdRecords: Buffer[] = [];
    let currentOffset = 0;

    for (const name of allNames) {
      const uncompressed = entryMap.get(name)!;
      const store = shouldStoreUncompressedInApk(name);
      const method = store ? 0 : 8;
      const payload = store ? uncompressed : zlib.deflateRawSync(uncompressed, { level: 9 });
      const crc = computeCrc32(uncompressed);
      const nameBuf = Buffer.from(name, 'utf8');

      // 4-byte zipalign data start offset for STORED entries
      let extraPadLen = 0;
      if (store) {
        const dataStartWithoutPad = currentOffset + 30 + nameBuf.length;
        extraPadLen = (4 - (dataStartWithoutPad % 4)) % 4;
      }
      const extraBuf = extraPadLen > 0 ? Buffer.alloc(extraPadLen, 0) : Buffer.alloc(0);

      const lfh = Buffer.allocUnsafe(30 + nameBuf.length + extraBuf.length);
      lfh.writeUInt32LE(0x04034b50, 0);
      lfh.writeUInt16LE(20, 4); // version needed
      lfh.writeUInt16LE(0x0800, 6); // UTF-8 flag
      lfh.writeUInt16LE(method, 8);
      lfh.writeUInt16LE(0, 10); // mod time
      lfh.writeUInt16LE(0x0021, 12); // mod date 1980-01-01
      lfh.writeUInt32LE(crc, 14);
      lfh.writeUInt32LE(payload.length, 18);
      lfh.writeUInt32LE(uncompressed.length, 22);
      lfh.writeUInt16LE(nameBuf.length, 26);
      lfh.writeUInt16LE(extraBuf.length, 28);
      nameBuf.copy(lfh, 30);
      if (extraBuf.length > 0) extraBuf.copy(lfh, 30 + nameBuf.length);

      const cdh = Buffer.allocUnsafe(46 + nameBuf.length);
      cdh.writeUInt32LE(0x02014b50, 0);
      cdh.writeUInt16LE(20, 4); // version made by
      cdh.writeUInt16LE(20, 6); // version needed
      cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
      cdh.writeUInt16LE(method, 10);
      cdh.writeUInt16LE(0, 12);
      cdh.writeUInt16LE(0x0021, 14);
      cdh.writeUInt32LE(crc, 16);
      cdh.writeUInt32LE(payload.length, 20);
      cdh.writeUInt32LE(uncompressed.length, 24);
      cdh.writeUInt16LE(nameBuf.length, 28);
      cdh.writeUInt16LE(0, 30); // extra len
      cdh.writeUInt16LE(0, 32); // comment len
      cdh.writeUInt16LE(0, 34); // disk start
      cdh.writeUInt16LE(0, 36); // internal attrs
      cdh.writeUInt32LE(0, 38); // external attrs
      cdh.writeUInt32LE(currentOffset, 42);
      nameBuf.copy(cdh, 46);

      localChunks.push(lfh, payload);
      cdRecords.push(cdh);
      currentOffset += lfh.length + payload.length;
    }

    const section1 = Buffer.concat(localChunks);
    const section3 = Buffer.concat(cdRecords);
    const preSigEocd = Buffer.alloc(22, 0);
    preSigEocd.writeUInt32LE(0x06054b50, 0);
    preSigEocd.writeUInt16LE(allNames.length, 8);
    preSigEocd.writeUInt16LE(allNames.length, 10);
    preSigEocd.writeUInt32LE(section3.length, 12);
    preSigEocd.writeUInt32LE(section1.length, 16);

    // Compute APK Signature Scheme v2 block
    const v2Digest = computeApkV2ContentDigest([section1, section3, preSigEocd]);
    const digestEntry = Buffer.allocUnsafe(8 + v2Digest.length);
    digestEntry.writeUInt32LE(0x0103, 0); // SIGNATURE_RSA_PKCS1_V1_5_WITH_SHA256
    digestEntry.writeUInt32LE(v2Digest.length, 4);
    v2Digest.copy(digestEntry, 8);
    const digestsList = uint32LenPrefix(uint32LenPrefix(digestEntry));
    const certsList = uint32LenPrefix(uint32LenPrefix(certDerBuf));
    const attrsList = Buffer.alloc(4, 0); // empty additional attributes
    const signedData = Buffer.concat([digestsList, certsList, attrsList]);

    const rsaSig = crypto.createSign('RSA-SHA256').update(signedData).sign(keyPem);
    const sigEntry = Buffer.allocUnsafe(8 + rsaSig.length);
    sigEntry.writeUInt32LE(0x0103, 0);
    sigEntry.writeUInt32LE(rsaSig.length, 4);
    rsaSig.copy(sigEntry, 8);
    const signaturesList = uint32LenPrefix(sigEntry);
    const spkiDer = crypto.createPublicKey(certPem).export({ type: 'spki', format: 'der' }) as Buffer;

    const signer = Buffer.concat([
      uint32LenPrefix(signedData),
      uint32LenPrefix(signaturesList),
      uint32LenPrefix(spkiDer),
    ]);
    const v2SchemeValue = uint32LenPrefix(uint32LenPrefix(signer));

    const v2Pair = Buffer.allocUnsafe(12 + v2SchemeValue.length);
    v2Pair.writeBigUInt64LE(BigInt(4 + v2SchemeValue.length), 0);
    v2Pair.writeUInt32LE(0x7109871a, 8);
    v2SchemeValue.copy(v2Pair, 12);

    // Add 0x42726577 verity padding so CD starts on a 4096-byte page boundary
    const baseBlockTotalLen = 8 + v2Pair.length + 24;
    const minEndOffset = section1.length + baseBlockTotalLen;
    const padRemainder = minEndOffset % 4096;
    let extraPadPair = Buffer.alloc(0);
    if (padRemainder !== 0) {
      let padTotalBytes = 4096 - padRemainder;
      if (padTotalBytes < 12) padTotalBytes += 4096;
      const padValueLen = padTotalBytes - 12;
      extraPadPair = Buffer.alloc(padTotalBytes, 0);
      extraPadPair.writeBigUInt64LE(BigInt(4 + padValueLen), 0);
      extraPadPair.writeUInt32LE(0x42726577, 8);
    }

    const pairsBuf = Buffer.concat([v2Pair, extraPadPair]);
    const sizeOfBlock = BigInt(pairsBuf.length + 24);
    const sigBlock = Buffer.allocUnsafe(8 + pairsBuf.length + 24);
    sigBlock.writeBigUInt64LE(sizeOfBlock, 0);
    pairsBuf.copy(sigBlock, 8);
    sigBlock.writeBigUInt64LE(sizeOfBlock, 8 + pairsBuf.length);
    Buffer.from('APK Sig Block 42', 'ascii').copy(sigBlock, 8 + pairsBuf.length + 8);

    const postSigEocd = Buffer.from(preSigEocd);
    postSigEocd.writeUInt32LE(section1.length + sigBlock.length, 16);

    const finalApk = Buffer.concat([section1, sigBlock, section3, postSigEocd]);
    await fs.promises.writeFile(signedApkTmp, finalApk);
    await fs.promises.rename(signedApkTmp, params.outputApkPath);

    return {
      apkPath: params.outputApkPath,
      size: finalApk.length,
      version: APK_VERSION_NAME,
      minSdk: APK_MIN_SDK,
      targetSdk: APK_TARGET_SDK,
      originUrl: STANDALONE_APP_ORIGIN,
    };
  } finally {
    await fs.promises.unlink(signedApkTmp).catch(() => undefined);
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export interface BuiltApkResult {
  apkPath: string;
  size: number;
  version: string;
  minSdk: number;
  targetSdk: number;
  originUrl: string;
}

export async function buildSignedAndroidApk(params: {
  rawOriginUrl?: string;
  outputApkPath: string;
  keystorePath: string;
  webAppDistDir?: string;
}): Promise<BuiltApkResult> {
  const safeUrl = STANDALONE_APP_ORIGIN;
  const distDir = params.webAppDistDir || path.resolve(__dirname, 'dist');

  if (!hasAndroidApkBuildToolchain()) {
    return repackAndSignExistingApk({
      outputApkPath: params.outputApkPath,
      keystorePath: params.keystorePath,
      webAppDistDir: distDir,
    });
  }

  const androidJar = resolveToolPath([
    '/usr/lib/android-sdk/platforms/android-23/android.jar',
    '/usr/share/java/com.android.android-23.jar',
  ]);
  const dxBin = resolveToolPath([
    '/usr/lib/android-sdk/build-tools/debian/dx',
    '/usr/bin/dalvik-exchange',
  ]);
  if (!androidJar || !dxBin) {
    throw new Error('Android SDK build tools are unavailable in this environment');
  }

  await ensureReleaseKeystore(params.keystorePath);
  await fs.promises.mkdir(path.dirname(params.outputApkPath), { recursive: true });

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cv2026-apk-'));
  const signedApkTmp = path.join(
    path.dirname(params.outputApkPath),
    `.tmp-signed-${crypto.randomUUID()}.apk`
  );

  try {
    const resDir = path.join(workDir, 'res');
    const assetsDir = path.join(workDir, 'assets');
    const valuesDir = path.join(resDir, 'values');
    const srcDir = path.join(workDir, 'src');
    const javaPkgDir = path.join(srcDir, ...APK_PACKAGE_ID.split('.'));
    const genDir = path.join(workDir, 'gen');
    const classesDir = path.join(workDir, 'classes');
    const dexDir = path.join(workDir, 'dex');

    await Promise.all([
      fs.promises.mkdir(valuesDir, { recursive: true }),
      fs.promises.mkdir(assetsDir, { recursive: true }),
      fs.promises.mkdir(javaPkgDir, { recursive: true }),
      fs.promises.mkdir(genDir, { recursive: true }),
      fs.promises.mkdir(classesDir, { recursive: true }),
      fs.promises.mkdir(dexDir, { recursive: true }),
    ]);

    await Promise.all([
      prepareLauncherIcons(resDir),
      copyBundledWebAppAssets(params.webAppDistDir || path.resolve(__dirname, 'dist'), assetsDir),
    ]);

    const manifestPath = path.join(workDir, 'AndroidManifest.xml');
    await fs.promises.writeFile(manifestPath, buildManifestXml(safeUrl), 'utf8');

    await fs.promises.writeFile(
      path.join(valuesDir, 'colors.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="bg_dark">#09090B</color>
</resources>
`,
      'utf8'
    );

    await fs.promises.writeFile(
      path.join(valuesDir, 'strings.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${APK_APP_NAME}</string>
</resources>
`,
      'utf8'
    );

    await fs.promises.writeFile(
      path.join(valuesDir, 'styles.xml'),
      `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="Theme.CloudVideo2026" parent="@android:style/Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">@color/bg_dark</item>
        <item name="android:statusBarColor">@color/bg_dark</item>
        <item name="android:navigationBarColor">@color/bg_dark</item>
    </style>
</resources>
`,
      'utf8'
    );

    const mainActivityPath = path.join(javaPkgDir, 'MainActivity.java');
    await fs.promises.writeFile(mainActivityPath, buildMainActivityJava(safeUrl), 'utf8');

    const unalignedApk = path.join(workDir, 'app-unaligned.apk');
    const alignedApk = path.join(workDir, 'app-aligned.apk');

    await execFileAsync('/usr/bin/aapt', [
      'package',
      '-f',
      '-m',
      '-J',
      genDir,
      '-M',
      manifestPath,
      '-S',
      resDir,
      '-A',
      assetsDir,
      '-I',
      androidJar,
    ]);

    const rJavaPath = path.join(genDir, ...APK_PACKAGE_ID.split('.'), 'R.java');
    const javaFiles = [mainActivityPath];
    if (fs.existsSync(rJavaPath)) {
      javaFiles.push(rJavaPath);
    }
    await execFileAsync('/usr/bin/javac', [
      '-source',
      '1.8',
      '-target',
      '1.8',
      '-encoding',
      'UTF-8',
      '-Xlint:-options',
      '-bootclasspath',
      androidJar,
      '-d',
      classesDir,
      ...javaFiles,
    ]);

    const classesDexPath = path.join(dexDir, 'classes.dex');
    await execFileAsync(dxBin, ['--dex', `--output=${classesDexPath}`, classesDir]);

    await execFileAsync('/usr/bin/aapt', [
      'package',
      '-f',
      '-M',
      manifestPath,
      '-S',
      resDir,
      '-A',
      assetsDir,
      '-I',
      androidJar,
      '-F',
      unalignedApk,
    ]);
    await execFileAsync('/usr/bin/aapt', ['add', '-f', unalignedApk, 'classes.dex'], {
      cwd: dexDir,
    });

    await execFileAsync('/usr/bin/zipalign', ['-p', '-f', '4', unalignedApk, alignedApk]);

    await execFileAsync('/usr/bin/apksigner', [
      'sign',
      '--ks',
      params.keystorePath,
      '--ks-key-alias',
      KEYSTORE_ALIAS,
      '--ks-pass',
      `pass:${KEYSTORE_PASS}`,
      '--key-pass',
      `pass:${KEYSTORE_PASS}`,
      '--min-sdk-version',
      '21',
      '--v1-signing-enabled',
      'true',
      '--v2-signing-enabled',
      'true',
      '--out',
      signedApkTmp,
      alignedApk,
    ]);

    await execFileAsync('/usr/bin/apksigner', [
      'verify',
      '--min-sdk-version',
      '21',
      signedApkTmp,
    ]);

    const stat = await fs.promises.stat(signedApkTmp);
    await fs.promises.rename(signedApkTmp, params.outputApkPath);

    return {
      apkPath: params.outputApkPath,
      size: stat.size,
      version: APK_VERSION_NAME,
      minSdk: APK_MIN_SDK,
      targetSdk: APK_TARGET_SDK,
      originUrl: safeUrl,
    };
  } finally {
    await fs.promises.unlink(`${signedApkTmp}.idsig`).catch(() => undefined);
    await fs.promises.unlink(signedApkTmp).catch(() => undefined);
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
