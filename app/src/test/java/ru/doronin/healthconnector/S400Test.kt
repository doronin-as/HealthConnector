package ru.doronin.healthconnector

import org.junit.Assert.*
import org.junit.Test

class S400Test {
    private val key = "000102030405060708090a0b0c0d0e0f"
    private val mac = "AA:BB:CC:DD:EE:FF"
    // Synthetic AES-CCM vectors generated independently with Python cryptography.
    private val first = S400.hex("4859d53b01316a1ac672de0200ba4460ca000000be6921c1")
    private val last = S400.hex("4859d53b026f1754b8061f768c87e1bf160000005d60d0ff")

    @Test fun decodesBothFrequencies() {
        assertEquals(S400.Frame(1,1062,23,4567), S400.decode(first,mac,key))
        val high = S400.decode(last,mac,key)!!
        assertTrue(high.high)
        assertEquals(3982,high.ohms)
    }

    @Test fun rejectsModifiedTag() {
        first[first.lastIndex] = 0
        assertTrue(runCatching { S400.decode(first,mac,key) }.isFailure)
    }
}
