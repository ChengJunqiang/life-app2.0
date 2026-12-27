package com.life.mobile;

import static androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG;
import static androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK;

import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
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
import java.security.Signature;
import java.security.UnrecoverableKeyException;

@CapacitorPlugin(name = "LifeBiometrics")
public final class LifeBiometricsPlugin extends Plugin {
    // Calls, crypto and authentication callbacks run on the serial Capacitor task handler.
    private PluginCall pending;
    private Signature pendingSignature;
    private BiometricSessionStore pendingStore;
    private boolean pendingEnrollment;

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

    private static boolean canAttempt(int status) {
        // Older Android versions may be unable to preflight a strong biometric.
        // The prompt and the per-use Keystore operation still enforce strong authentication.
        return status == BiometricManager.BIOMETRIC_SUCCESS
                || status == BiometricManager.BIOMETRIC_STATUS_UNKNOWN;
    }

    private String statusReason(BiometricManager manager, int status) {
        switch (status) {
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED:
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE:
                // A weaker face unlock may be enrolled even when no strong credential is usable.
                // This second query is for guidance only.
                if (manager.canAuthenticate(BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS) {
                    return "WEAK_ONLY";
                }
                if (status == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) return "NO_HARDWARE";
                KeyguardManager keyguard = getContext().getSystemService(KeyguardManager.class);
                return keyguard != null && !keyguard.isDeviceSecure() ? "NO_LOCK_SCREEN" : "NOT_ENROLLED";
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE:
                return "HW_UNAVAILABLE";
            case BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED:
                return "SECURITY_UPDATE_REQUIRED";
            case BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED:
                return "UNSUPPORTED";
            default:
                return "UNKNOWN";
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        try {
            BiometricSessionStore store = new BiometricSessionStore(getContext(), call.getString("scope"));
            BiometricManager manager = BiometricManager.from(getContext());
            int status = manager.canAuthenticate(BIOMETRIC_STRONG);
            JSObject result = new JSObject().put("available", canAttempt(status)).put("kind", "biometric")
                    .put("saved", store.exists());
            if (status != BiometricManager.BIOMETRIC_SUCCESS) result.put("reason", statusReason(manager, status));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Cannot check biometric login", "FAILED");
        }
    }

    @PluginMethod
    @SuppressWarnings("deprecation") // ACTION_FINGERPRINT_ENROLL is the enrollment action on API 28–29.
    public void openSettings(PluginCall call) {
        bridge.executeOnMainThread(() -> {
            Intent enroll = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                enroll = new Intent(Settings.ACTION_BIOMETRIC_ENROLL)
                        .putExtra(Settings.EXTRA_BIOMETRIC_AUTHENTICATORS_ALLOWED, BIOMETRIC_STRONG);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                enroll = new Intent(Settings.ACTION_FINGERPRINT_ENROLL);
            }
            if ((enroll != null && launchSettings(enroll))
                    || launchSettings(new Intent(Settings.ACTION_SECURITY_SETTINGS))) {
                call.resolve();
            } else {
                call.reject("Cannot open security settings", "UNAVAILABLE");
            }
        });
    }

    private boolean launchSettings(Intent intent) {
        try {
            getActivity().startActivity(intent);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            return false;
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
        if (!call.getString("userId", "").matches("[1-9][0-9]{0,18}")) {
            call.reject("Invalid user", "FAILED");
            return;
        }
        authenticate(call, true);
    }

    @PluginMethod
    public void read(PluginCall call) {
        if (!call.getString("challenge", "").matches("[a-f0-9]{64}")) {
            call.reject("Invalid login challenge", "FAILED");
            return;
        }
        authenticate(call, false);
    }

    private void authenticate(PluginCall call, boolean saving) {
        try {
            BiometricManager manager = BiometricManager.from(getContext());
            if (pending != null || !canAttempt(manager.canAuthenticate(BIOMETRIC_STRONG))) {
                call.reject("Biometrics unavailable", "UNAVAILABLE");
                return;
            }
            BiometricSessionStore store = new BiometricSessionStore(getContext(), call.getString("scope"));
            Signature signature = store.prepare(saving);
            pending = call;
            pendingStore = store;
            pendingSignature = signature;
            pendingEnrollment = saving;
            bridge.executeOnMainThread(() -> showPrompt(signature, saving));
        } catch (KeyPermanentlyInvalidatedException | UnrecoverableKeyException | FileNotFoundException e) {
            call.reject("Biometric login expired", "INVALIDATED");
        } catch (Exception e) {
            call.reject("Cannot start biometric verification", "FAILED");
        }
    }

    private void showPrompt(Signature signature, boolean saving) {
        if (stoppedAt >= 0 || getActivity().getSupportFragmentManager().isStateSaved()) {
            execute(() -> rejectPending(signature, "CANCELLED"));
            return;
        }
        try {
            prompt = new BiometricPrompt(getActivity(), this::execute, new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    boolean cancelled = code == BiometricPrompt.ERROR_USER_CANCELED
                            || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON || code == BiometricPrompt.ERROR_CANCELED;
                    rejectPending(signature, cancelled ? "CANCELLED" : "UNAVAILABLE");
                }

                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    if (result.getCryptoObject() == null || result.getCryptoObject().getSignature() != signature) {
                        rejectPending(signature, "FAILED");
                        return;
                    }
                    complete(signature);
                }
            });
            BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(saving ? "开启 Life 快速登录" : "登录 Life")
                    .setAllowedAuthenticators(BIOMETRIC_STRONG)
                    .setNegativeButtonText("取消")
                    .build();
            prompt.authenticate(info, new BiometricPrompt.CryptoObject(signature));
        } catch (RuntimeException e) {
            execute(() -> rejectPending(signature, "UNAVAILABLE"));
        }
    }

    private void complete(Signature signature) {
        // Ignore delayed results from a previous prompt after logout or account change.
        if (signature != pendingSignature) return;
        try {
            JSObject result = new JSObject().put("publicKey", pendingStore.publicKey());
            if (pendingEnrollment) {
                pendingStore.save(signature, pending.getString("userId"));
            } else {
                result.put("userId", pendingStore.userId());
                result.put("signature", pendingStore.sign(signature, pending.getString("challenge")));
            }
            pending.resolve(result);
            clearPending();
        } catch (Exception e) {
            rejectPending(signature, "FAILED");
        }
    }

    private void clearPending() {
        pending = null;
        pendingSignature = null;
        pendingStore = null;
        pendingEnrollment = false;
    }

    private void rejectPending(Signature signature, String code) {
        if (signature != pendingSignature) return;
        if (pendingEnrollment) {
            try {
                pendingStore.remove();
            } catch (Exception cleanupFailure) {
                code = "FAILED";
            }
        }
        pending.reject("Biometric verification interrupted", code);
        clearPending();
    }

    private void cancelPending() {
        if (pending == null) return;
        rejectPending(pendingSignature, "CANCELLED");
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
