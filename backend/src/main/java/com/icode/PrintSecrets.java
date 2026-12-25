package com.icode;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Locale;

final class PrintSecrets {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

    static String code(int size) {
        StringBuilder out = new StringBuilder(size);
        for (int i = 0; i < size; i++) out.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
        return out.toString();
    }

    static String hash(String raw) {
        try {
            var sha = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(sha.digest(raw.getBytes(StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static boolean matches(String raw, String hash) {
        if (raw == null || raw.length() > 48 || hash == null) return false;
        String normalized = raw.trim().toUpperCase(Locale.ROOT).replace("-", "").replace(" ", "");
        return MessageDigest.isEqual(
            hash(normalized).getBytes(StandardCharsets.US_ASCII),
            hash.getBytes(StandardCharsets.US_ASCII)
        );
    }
}
