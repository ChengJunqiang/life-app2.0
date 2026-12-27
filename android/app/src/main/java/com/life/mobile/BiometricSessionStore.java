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
import java.math.BigInteger;
import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.SignatureException;
import java.security.cert.Certificate;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.X509EncodedKeySpec;

/** One per-use signing key per environment. Only a signed user ID is stored outside Keystore. */
final class BiometricSessionStore {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String ALGORITHM = "SHA256withECDSA";
    private static final String BINDING_PREFIX = "life-biometric-binding-v1:";
    private static final String LOGIN_PREFIX = "life-biometric-login-v1:";
    private final String alias;
    private final AtomicFile file;
    private final String legacyAlias;
    private final AtomicFile legacyFile;
    private ECPublicKey publicKey;
    private String userId;

    BiometricSessionStore(Context context, String scope) throws GeneralSecurityException {
        if (scope == null || scope.isEmpty()) throw new IllegalArgumentException();
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(scope.getBytes(UTF_8));
        String suffix = Base64.encodeToString(hash, Base64.NO_WRAP | Base64.URL_SAFE);
        alias = "life.signing.v2." + suffix;
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), alias));
        legacyAlias = "life.session.v1." + suffix;
        legacyFile = new AtomicFile(new File(context.getNoBackupFilesDir(), legacyAlias));
    }

    private KeyStore keyStore() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        return store;
    }

    private static void delete(KeyStore store, String alias, AtomicFile file) throws GeneralSecurityException, IOException {
        file.delete();
        if (store.containsAlias(alias)) store.deleteEntry(alias);
        if (file.getBaseFile().exists()) throw new IOException();
    }

    private boolean exists(KeyStore store) throws GeneralSecurityException, IOException {
        // A previous short-lived bearer token cannot establish a new device binding.
        if (legacyFile.getBaseFile().exists() || store.containsAlias(legacyAlias)) {
            delete(store, legacyAlias, legacyFile);
        }
        return file.getBaseFile().isFile() && store.containsAlias(alias);
    }

    boolean exists() throws GeneralSecurityException, IOException {
        return exists(keyStore());
    }

    void remove() throws GeneralSecurityException, IOException {
        KeyStore store = keyStore();
        delete(store, alias, file);
        delete(store, legacyAlias, legacyFile);
    }

    private PrivateKey createKey() throws GeneralSecurityException {
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(true);
        // API 23–29 default to biometric authorization on every key operation.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            spec.setInvalidatedByBiometricEnrollment(true);
        }
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER);
        generator.initialize(spec.build());
        return generator.generateKeyPair().getPrivate();
    }

    Signature prepare(boolean saving) throws GeneralSecurityException, IOException {
        KeyStore store = keyStore();
        if (saving && exists(store)) throw new GeneralSecurityException("Already enrolled");
        Key key = saving ? createKey() : store.getKey(alias, null);
        Certificate certificate = store.getCertificate(alias);
        if (!(key instanceof PrivateKey) || certificate == null) throw new KeyPermanentlyInvalidatedException();
        // Android 6 can also require authentication for Keystore public keys.
        // Reimport only the public portion for local metadata verification.
        publicKey = (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(
                new X509EncodedKeySpec(certificate.getPublicKey().getEncoded()));
        if (!saving) userId = verifiedUserId();
        Signature signature = Signature.getInstance(ALGORITHM);
        signature.initSign((PrivateKey) key);
        return signature;
    }

    String publicKey() {
        // Uncompressed X9.63 point: 0x04 || X (32 bytes) || Y (32 bytes).
        byte[] point = new byte[65];
        point[0] = 4;
        writeCoordinate(point, 1, publicKey.getW().getAffineX());
        writeCoordinate(point, 33, publicKey.getW().getAffineY());
        return Base64.encodeToString(point, Base64.NO_WRAP);
    }

    private static void writeCoordinate(byte[] point, int offset, BigInteger coordinate) {
        byte[] bytes = coordinate.toByteArray();
        int length = Math.min(32, bytes.length);
        System.arraycopy(bytes, bytes.length - length, point, offset + 32 - length, length);
    }

    void save(Signature authorized, String id) throws GeneralSecurityException, IOException {
        // Commit enrollment only after the authenticated key actually signs.
        authorized.update((BINDING_PREFIX + id).getBytes(UTF_8));
        byte[] proof = authorized.sign();
        FileOutputStream stream = file.startWrite();
        try {
            stream.write((id + "\n").getBytes(UTF_8));
            stream.write(proof);
            file.finishWrite(stream);
        } catch (IOException e) {
            file.failWrite(stream);
            throw e;
        }
        // AtomicFile may report a failed rename only in the system log.
        if (!id.equals(verifiedUserId())) throw new IOException("Enrollment was not persisted");
    }

    private String verifiedUserId() throws GeneralSecurityException, IOException {
        byte[] binding = file.readFully();
        int end = 0;
        while (end < binding.length && binding[end] != '\n') end++;
        String id = new String(binding, 0, end, UTF_8);
        if (end >= binding.length - 1 || !id.matches("[1-9][0-9]{0,18}")) {
            throw new KeyPermanentlyInvalidatedException();
        }
        Signature verifier = Signature.getInstance(ALGORITHM);
        verifier.initVerify(publicKey);
        verifier.update((BINDING_PREFIX + id).getBytes(UTF_8));
        try {
            if (verifier.verify(binding, end + 1, binding.length - end - 1)) return id;
        } catch (SignatureException malformed) {
            // Malformed DER and a mismatched signature both invalidate local metadata.
        }
        throw new KeyPermanentlyInvalidatedException();
    }

    String userId() {
        return userId;
    }

    String sign(Signature authorized, String challenge) throws GeneralSecurityException {
        authorized.update((LOGIN_PREFIX + challenge).getBytes(UTF_8));
        return Base64.encodeToString(authorized.sign(), Base64.NO_WRAP);
    }
}
