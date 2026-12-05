package ru.doronin.healthconnector

import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** V1 stores salt (16), nonce (12), ciphertext and GCM tag (16) in one Base64 string. */
internal object BackupCipher {
    const val FORMAT = "HealthConnectorEncryptedV1"
    private fun cipher(mode: Int, password: CharArray, header: ByteArray): Cipher {
        val spec = PBEKeySpec(password, header.copyOfRange(0, 16), 600000, 256)
        val bytes = try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally { spec.clearPassword() }
        return try {
            Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(mode, SecretKeySpec(bytes, "AES"), GCMParameterSpec(128, header, 16, 12))
                updateAAD(FORMAT.toByteArray())
            }
        } finally { bytes.fill(0) }
    }

    fun seal(json: String, password: CharArray): String {
        require(password.size >= 10)
        val header = ByteArray(28).also { SecureRandom().nextBytes(it) }
        val data = cipher(Cipher.ENCRYPT_MODE, password, header).doFinal(json.toByteArray())
        return Base64.getEncoder().encodeToString(header + data)
    }

    fun open(encoded: String, password: CharArray): String {
        val data = Base64.getDecoder().decode(encoded)
        require(data.size >= 44)
        return cipher(Cipher.DECRYPT_MODE, password, data.copyOf(28))
            .doFinal(data, 28, data.size - 28).toString(Charsets.UTF_8)
    }
}
