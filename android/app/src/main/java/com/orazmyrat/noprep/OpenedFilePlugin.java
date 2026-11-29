package com.orazmyrat.noprep;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

// A topic file (.noprep) the teacher opened with No-Prep ("Open with" from Files, WhatsApp,
// Telegram...) or shared to it. The file is read here (Android only gives a content:// link that
// the page cannot read) and waits until the page takes it, so one opened at start-up is not lost.
@CapacitorPlugin(name = "OpenedFile")
public class OpenedFilePlugin extends Plugin {

    private static final long MAX_BYTES = 100L * 1024 * 1024;
    private final List<JSObject> pending = new ArrayList<>();

    @Override
    public void load() {
        if (getActivity() != null) collect(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (collect(intent)) notifyListeners("filesOpened", new JSObject(), true);
    }

    /** The files waiting: [{ name, text } | { name, error }], then forgotten. */
    @PluginMethod
    public void take(PluginCall call) {
        JSArray files = new JSArray();
        synchronized (pending) {
            for (JSObject file : pending) files.put(file);
            pending.clear();
        }
        JSObject result = new JSObject();
        result.put("files", files);
        call.resolve(result);
    }

    private boolean collect(Intent intent) {
        if (intent == null) return false;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        }
        if (uri == null) return false;
        // Taken once: rotating the screen or coming back must not bring the same file again.
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);

        JSObject file = new JSObject();
        file.put("name", displayName(uri));
        try {
            file.put("text", read(uri));
        } catch (TooLargeException error) {
            file.put("error", "TOO_LARGE");
        } catch (Exception error) {
            file.put("error", "READ_FAILED");
        }
        synchronized (pending) {
            pending.add(file);
        }
        return true;
    }

    private String displayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.trim().isEmpty()) return name;
            }
        } catch (Exception ignored) {
            // A file:// link or a provider without names: the path's last part below.
        }
        String last = uri.getLastPathSegment();
        return last != null ? last : "topic.noprep";
    }

    private String read(Uri uri) throws Exception {
        try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
            if (input == null) throw new Exception("No stream");
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_BYTES) throw new TooLargeException();
                output.write(buffer, 0, count);
            }
            return new String(output.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static class TooLargeException extends Exception {}
}
