package ru.doronin.healthconnector

import org.junit.Assert.*
import org.junit.Test

class FatSecretQueueTest {
    @Test fun busyOrTemporaryFailuresRetry() {
        assertTrue(temporaryCsvError(200,"LOCK_BUSY"))
        for (code in listOf(408,429,500,503)) assertTrue(temporaryCsvError(code,""))
        for (code in listOf(200,400,401,403)) assertFalse(temporaryCsvError(code,""))
    }
}
