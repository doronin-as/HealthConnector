package ru.doronin.healthconnector

import org.bouncycastle.crypto.engines.AESEngine
import org.bouncycastle.crypto.modes.CCMBlockCipher
import org.bouncycastle.crypto.params.AEADParameters
import org.bouncycastle.crypto.params.KeyParameter

object S400 {
    const val SERVICE = "0000fe95-0000-1000-8000-00805f9b34fb"
    const val STORE = "s400_secret"
    const val ENABLED = "s400_configured"
    const val STATUS = "s400_status"
    const val ADDRESS = "s400_address"

    data class Frame(val profile: Int, val mass: Int, val pulse: Int, val ohms: Int) {
        val high get() = mass == 0 && pulse == 0 && ohms > 0
    }

    // Values are stored in tenths of a kg or ohm until serialization.
    data class Reading(val time: Long, val profile: Int, val mass: Int, val low: Int, val high: Int)

    fun combine(previous: Reading?, frame: Frame, now: Long): Reading? {
        val recent = previous?.takeIf { now - it.time in 0L..60000L && it.profile == frame.profile }
        if (frame.high) return recent?.copy(high = frame.ohms)
        if (frame.mass !in 50..2046) return null
        val base = recent?.takeIf { it.mass == frame.mass }
            ?: Reading(now,frame.profile,frame.mass,0,0)
        return if (frame.ohms > 0) base.copy(low = frame.ohms) else base
    }

    fun hex(value: String) = value.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun ByteArray.u(i: Int) = this[i].toInt() and 255
    private fun ByteArray.word(i: Int) = u(i) or (u(i+1) shl 8)
    fun matches(b: ByteArray) = b.size >= 5 && b.word(2) in setOf(0x30d9,0x3bd5,0x48cf,0x4fc2)

    // Xiaomi MiBeacon v5. Authenticate the entire object stream before using any value.
    fun decode(b: ByteArray, address: String, key: String): Frame? {
        if (!matches(b) || b.u(0) and 0x48 != 0x48) return null
        val mac = hex(address.replace(":", "")).reversedArray()
        var start = 5
        if (b.u(0) and 16 != 0) {
            require(b.size >= 11 && b.copyOfRange(5,11).contentEquals(mac))
            start += 6
        }
        if (b.u(0) and 32 != 0) start += if (b.u(start) and 32 != 0) 2 else 1
        val end = b.size - 7
        require(end > start)
        val nonce = mac + b.copyOfRange(2,5) + b.copyOfRange(end,end+3)
        val cipher = CCMBlockCipher(AESEngine())
        cipher.init(false, AEADParameters(KeyParameter(hex(key)), 32, nonce, byteArrayOf(17)))
        val input = b.copyOfRange(start,end) + b.takeLast(4).toByteArray()
        val data = cipher.processPacket(input,0,input.size)
        var i = 0
        while (i+3 <= data.size) {
            val size = data.u(i+2)
            require(i+3+size <= data.size)
            if (data.word(i) == 0x6e16 && size == 9) {
                val bits = data.word(i+4) or (data.word(i+6) shl 16)
                return Frame(data.u(i+3), bits and 2047, (bits ushr 11) and 127, bits ushr 18)
            }
            i += 3+size
        }
        return null
    }
}
