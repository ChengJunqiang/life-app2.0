package com.life.mobile;

import static java.nio.charset.StandardCharsets.UTF_8;

import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.security.MessageDigest;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.GCMParameterSpec;

/** One non-exportable key per server/environment. The file contains only IV + sealed session. */
final class BiometricSessionStore {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final int IV_BYTES = 12;
    private final String alias;
    private final AtomicFile file;
    private byte[] sealed;

    BiometricSessionStore(Context context, String scope) throws GeneralSecurityException {
        if (scope == null || scope.isEmpty()) throw new IllegalArgumentException();
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(scope.getBytes(UTF_8));
        alias = "life.session.v1." + Base64.encodeToString(hash, Base64.NO_WRAP | Base64.URL_SAFE);
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), alias));
    }

    private KeyStore keyStore() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        return store;
    }

    boolean exists() throws GeneralSecurityException, IOException {
        return file.getBaseFile().isFile() && keyStore().containsAlias(alias);
    }

    void remove() throws GeneralSecurityException, IOException {
        file.delete();
        KeyStore store = keyStore();
        if (store.containsAlias(alias)) store.deleteEntry(alias);
        if (file.getBaseFile().exists()) throw new IOException();
    }

    private Key createKey() throws GeneralSecurityException {
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setUserAuthenticationRequired(true);
        // API 23–29 default to biometric authorization on every key operation.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            spec.setInvalidatedByBiometricEnrollment(true);
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(spec.build());
        return generator.generateKey();
    }

    Cipher prepare(boolean saving) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        Key key = keyStore().getKey(alias, null);
        if (saving) {
            cipher.init(Cipher.ENCRYPT_MODE, key != null ? key : createKey());
        } else {
            if (key == null) throw new KeyPermanentlyInvalidatedException();
            sealed = file.readFully();
            if (sealed.length <= IV_BYTES + 16) throw new KeyPermanentlyInvalidatedException();
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, sealed, 0, IV_BYTES));
        }
        return cipher;
    }

    byte[] read(Cipher authorized) throws GeneralSecurityException {
        return authorized.doFinal(sealed, IV_BYTES, sealed.length - IV_BYTES);
    }

    void save(Cipher authorized, byte[] session) throws GeneralSecurityException, IOException {
        byte[] iv = authorized.getIV();
        if (iv == null || iv.length != IV_BYTES) throw new GeneralSecurityException();
        byte[] ciphertext = authorized.doFinal(session);
        FileOutputStream stream = file.startWrite();
        try {
            stream.write(iv);
            stream.write(ciphertext);
            file.finishWrite(stream);
        } catch (IOException e) {
            file.failWrite(stream);
            throw e;
        }
    }
}
