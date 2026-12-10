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

    @Test fun combinesOnlyMatchingRecentReadings() {
        val low = S400.decode(first,mac,key)!!
        val high = S400.decode(last,mac,key)!!
        val a = S400.combine(null,low,1000L)
        val b = S400.combine(a,high,5000L)
        assertEquals(S400.Reading(1000L,1,1062,4567,3982),b)
        assertEquals(b,S400.combine(b,low.copy(ohms=0),6000L))
        assertNull(S400.combine(null,high,5000L))
        assertNull(S400.combine(a,high.copy(profile=2),5000L))
        assertNull(S400.combine(a,high,62000L))
        assertEquals(0,S400.combine(b,low.copy(mass=900),7000L)!!.high)
    }

    @Test fun rejectsModifiedTag() {
        first[first.lastIndex] = 0
        assertTrue(runCatching { S400.decode(first,mac,key) }.isFailure)
    }
}
