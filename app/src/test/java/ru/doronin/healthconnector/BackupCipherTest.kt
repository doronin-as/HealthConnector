package ru.doronin.healthconnector

import org.junit.Assert.*
import org.junit.Test
import java.util.Base64

class BackupCipherTest {
    @Test fun portableAuthenticatedBackup() {
        val password = "пароль для теста 123".toCharArray()
        val json = """{"token":"sample-secret","endpoint":"https://example.org"}"""
        val encrypted = BackupCipher.seal(json, password)
        assertFalse(encrypted.contains("sample-secret"))
        assertNotEquals(encrypted, BackupCipher.seal(json, password))
        assertEquals(json, BackupCipher.open(encrypted, password))
        assertTrue(runCatching { BackupCipher.open(encrypted, "wrong".toCharArray()) }.isFailure)
        val bytes = Base64.getDecoder().decode(encrypted)
        bytes[30] = (bytes[30].toInt() xor 1).toByte()
        assertTrue(runCatching { BackupCipher.open(Base64.getEncoder().encodeToString(bytes), password) }.isFailure)
        assertTrue(runCatching { BackupCipher.seal(json, "short".toCharArray()) }.isFailure)
    }
}
