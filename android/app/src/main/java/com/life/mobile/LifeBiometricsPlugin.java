package com.life.mobile;

import static androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG;
import static java.nio.charset.StandardCharsets.UTF_8;

import android.graphics.Color;
import android.os.Build;
import android.os.SystemClock;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.FileNotFoundException;
import java.security.UnrecoverableKeyException;
import javax.crypto.BadPaddingException;
import javax.crypto.Cipher;

@CapacitorPlugin(name = "LifeBiometrics")
public final class LifeBiometricsPlugin extends Plugin {
    // Calls, crypto and authentication callbacks run on the serial Capacitor task handler.
    private PluginCall pending;
    private Cipher pendingCipher;
    private BiometricSessionStore pendingStore;

    // Prompt presentation and privacy cover are confined to the UI thread.
    private BiometricPrompt prompt;
    private View cover;
    private long stoppedAt = -1;
    private long pauseGeneration;
    private boolean resumed;
    private boolean awaitingReveal;

    @Override
    public void load() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getActivity().setRecentsScreenshotEnabled(false);
        }
    }

    private boolean available() {
        return BiometricManager.from(getContext()).canAuthenticate(BIOMETRIC_STRONG)
                == BiometricManager.BIOMETRIC_SUCCESS;
    }

    @PluginMethod
    public void status(PluginCall call) {
        try {
            BiometricSessionStore store = new BiometricSessionStore(getContext(), call.getString("scope"));
            call.resolve(new JSObject().put("available", available()).put("kind", "biometric")
                    .put("saved", store.exists()));
        } catch (Exception e) {
            call.reject("Cannot check biometric login", "FAILED");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        try {
            String scope = call.getString("scope");
            BiometricSessionStore store = new BiometricSessionStore(getContext(), scope);
            if (pending != null && scope.equals(pending.getString("scope"))) cancelPending();
            store.remove();
            call.resolve();
        } catch (Exception e) {
            call.reject("Cannot remove biometric login", "FAILED");
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        if (!call.getString("token", "").matches("[a-fA-F0-9]{64}")
                || !call.getString("userId", "").matches("[1-9][0-9]*")) {
            call.reject("Invalid session", "FAILED");
            return;
        }
        authenticate(call, true);
    }

    @PluginMethod
    public void read(PluginCall call) {
        authenticate(call, false);
    }

    private void authenticate(PluginCall call, boolean saving) {
        try {
            if (pending != null || !available()) {
                call.reject("Biometrics unavailable", "UNAVAILABLE");
                return;
            }
            BiometricSessionStore store = new BiometricSessionStore(getContext(), call.getString("scope"));
            Cipher cipher = store.prepare(saving);
            pending = call;
            pendingStore = store;
            pendingCipher = cipher;
            bridge.executeOnMainThread(() -> showPrompt(cipher, saving));
        } catch (KeyPermanentlyInvalidatedException | UnrecoverableKeyException | FileNotFoundException e) {
            call.reject("Biometric login expired", "INVALIDATED");
        } catch (Exception e) {
            call.reject("Cannot start biometric verification", "FAILED");
        }
    }

    private void showPrompt(Cipher cipher, boolean saving) {
        if (stoppedAt >= 0 || getActivity().getSupportFragmentManager().isStateSaved()) {
            execute(() -> rejectPending(cipher, "CANCELLED"));
            return;
        }
        try {
            prompt = new BiometricPrompt(getActivity(), this::execute, new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    boolean cancelled = code == BiometricPrompt.ERROR_USER_CANCELED
                            || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON || code == BiometricPrompt.ERROR_CANCELED;
                    rejectPending(cipher, cancelled ? "CANCELLED" : "UNAVAILABLE");
                }

                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    if (result.getCryptoObject() == null || result.getCryptoObject().getCipher() != cipher) {
                        rejectPending(cipher, "FAILED");
                        return;
                    }
                    complete(cipher, saving);
                }
            });
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(saving ? "开启 Life 快速登录" : "登录 Life")
                    .setAllowedAuthenticators(BIOMETRIC_STRONG)
                    .setNegativeButtonText("取消")
                    .build();
            prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
        } catch (RuntimeException e) {
            execute(() -> rejectPending(cipher, "UNAVAILABLE"));
        }
    }

    private void complete(Cipher cipher, boolean saving) {
        // Ignore delayed results from a previous prompt after logout or account change.
        if (cipher != pendingCipher) return;
        try {
            if (saving) {
                JSObject session = new JSObject().put("userId", pending.getString("userId"))
                        .put("token", pending.getString("token"));
                pendingStore.save(cipher, session.toString().getBytes(UTF_8));
                pending.resolve();
            } else {
                pending.resolve(new JSObject(new String(pendingStore.read(cipher), UTF_8)));
            }
        } catch (BadPaddingException e) {
            pending.reject("Biometric login expired", "INVALIDATED");
        } catch (Exception e) {
            pending.reject("Cannot access biometric login", "FAILED");
        } finally {
            clearPending();
        }
    }

    private void clearPending() {
        pending = null;
        pendingCipher = null;
        pendingStore = null;
    }

    private void rejectPending(Cipher cipher, String code) {
        if (cipher != pendingCipher) return;
        pending.reject("Biometric verification interrupted", code);
        clearPending();
    }

    private void cancelPending() {
        if (pending == null) return;
        rejectPending(pendingCipher, "CANCELLED");
        bridge.executeOnMainThread(() -> {
            if (prompt != null) prompt.cancelAuthentication();
        });
    }

    @Override
    protected void handleOnPause() {
        // Cover even short interruptions for the app switcher. Only onStop starts the lock timer.
        resumed = false;
        pauseGeneration++;
        if (cover != null) return;
        cover = new View(getActivity());
        cover.setBackgroundColor(Color.rgb(246, 246, 240));
        cover.setClickable(true);
        getActivity().addContentView(cover, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    @Override
    protected void handleOnStop() {
        stoppedAt = SystemClock.elapsedRealtime();
        execute(this::cancelPending);
    }

    @Override
    protected void handleOnResume() {
        resumed = true;
        if (stoppedAt < 0) {
            if (!awaitingReveal) removeCover();
            return;
        }
        long elapsed = SystemClock.elapsedRealtime() - stoppedAt;
        stoppedAt = -1;
        awaitingReveal = true;
        execute(() -> {
            if (hasListeners("foreground")) {
                notifyListeners("foreground", new JSObject().put("elapsedMs", elapsed));
            } else {
                bridge.executeOnMainThread(this::removeCover);
            }
        });
    }

    @PluginMethod
    public void reveal(PluginCall call) {
        bridge.executeOnMainThread(() -> {
            removeCover();
            call.resolve();
        });
    }

    private void removeCover() {
        if (stoppedAt >= 0) return;
        awaitingReveal = false;
        if (!resumed || cover == null) return;
        // Wait for WebView to render the lock screen before exposing the next frame.
        bridge.getWebView().postVisualStateCallback(pauseGeneration, new WebView.VisualStateCallback() {
            @Override
            public void onComplete(long id) {
                if (!resumed || id != pauseGeneration || cover == null || awaitingReveal) return;
                if (cover.getParent() instanceof ViewGroup) ((ViewGroup) cover.getParent()).removeView(cover);
                cover = null;
            }
        });
    }
}
