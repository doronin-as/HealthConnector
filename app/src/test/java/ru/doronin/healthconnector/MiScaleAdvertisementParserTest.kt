package ru.doronin.healthconnector

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneId

class MiScaleAdvertisementParserTest {
    @Test
    fun parsesStableKgMeasurementWithImpedance() {
        val payload = byteArrayOf(
            0x02, 0x26,             // stable + impedance
            0xEA.toByte(), 0x07,    // 2026
            0x09, 0x0D,             // Sep 13
            0x0C, 0x00, 0x00,       // 12:00:00
            0xF4.toByte(), 0x01,    // 500 ohm
            0xF0.toByte(), 0x55     // 22000 / 200 = 110 kg
        )
        val result = MiScaleAdvertisementParser.parsePayload(
            payload,
            "aa:bb:cc:dd:ee:ff",
            zoneId = ZoneId.of("UTC")
        )
        assertNotNull(result)
        result!!
        assertEquals(110.0, result.weightKg, 0.001)
        assertEquals(500, result.impedanceOhm)
        assertTrue(result.hasImpedance)
        assertEquals("AA:BB:CC:DD:EE:FF", result.deviceAddress)
        assertTrue(result.id.startsWith("xmtzc05hm|AA:BB:CC:DD:EE:FF|"))
    }

    @Test
    fun ignoresUnstableMeasurement() {
        val payload = ByteArray(13)
        payload[11] = 0xF0.toByte()
        payload[12] = 0x55
        assertNull(MiScaleAdvertisementParser.parsePayload(payload, "AA:BB:CC:DD:EE:FF"))
    }

    @Test
    fun waitsForImpedanceFlagAndRejectsRemovedOrMovingWeight() {
        val frame = byteArrayOf(2, 0x24, 0,0,0,0,0,0,0, 0xf4.toByte(),1, 0x20,0x4e)
        fun read(flags: Int): MiScaleMeasurement? {
            frame[1] = flags.toByte()
            return MiScaleAdvertisementParser.parsePayload(frame, "AA", 1000L)
        }
        assertEquals(100.0, read(0x24)!!.weightKg, 0.001)
        assertNull(read(0x24)!!.impedanceOhm)
        assertEquals(500, read(0x22)!!.impedanceOhm)
        assertNull(read(0x04))
        assertNull(read(0xa6))
        assertEquals(100.0, read(0x66)!!.weightKg, 0.001)
        frame[0] = 1
        assertEquals(90.72, read(0x26)!!.weightKg, 0.001)
    }
}
