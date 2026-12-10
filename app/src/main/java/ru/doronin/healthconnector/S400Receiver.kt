package ru.doronin.healthconnector

import android.content.Context

/** Both BLE paths deliver on the main thread. Persist the first frequency across process restarts. */
object S400Receiver {
    fun accept(context: Context, address: String, bytes: ByteArray) {
        val p = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        if (!p.getBoolean(S400.ENABLED,false) || !S400.matches(bytes)) return
        val bound = p.getString(S400.ADDRESS,"").orEmpty()
        if (bound.isNotEmpty() && bound != address) return
        val frame = runCatching {
            S400.decode(bytes,address,SecureTokenStore(context,S400.STORE).getToken())
        }.getOrElse {
            p.edit().putString(S400.STATUS,"S400 обнаружены. Проверь Bluetooth BindKey.").apply()
            return
        } ?: return
        val now = System.currentTimeMillis()
        val previous = p.getLong("s400_time",0L)
        val recent = now - previous in 0L..60000L && bound == address
        val lastMass = p.getInt("s400_mass",0)
        if (frame.mass == 0 && !frame.high) return
        if (frame.high && (!recent || lastMass == 0 || p.getInt("s400_profile",-1) != frame.profile)) return
        val mass = if (frame.high) lastMass else frame.mass
        if (mass !in 50..2046) return
        val same = recent && lastMass == mass && p.getInt("s400_profile",-1) == frame.profile
        val time = if (same) previous else now
        val low = if (!frame.high && frame.ohms > 0) frame.ohms else if (same) p.getInt("s400_low",0) else 0
        val high = if (frame.high) frame.ohms else if (same) p.getInt("s400_high",0) else 0
        if (same && low == p.getInt("s400_low",0) && high == p.getInt("s400_high",0)) return
        val kg = mass / 10.0
        val message = buildString {
            append("S400 · $kg кг")
            if (low > 0) append(" · 50 кГц: ${low/10.0} Ω")
            if (high > 0) append(" · 250 кГц: ${high/10.0} Ω")
            if (low == 0 && high == 0) append(" · пока без импеданса")
        }
        // Keep both raw values. Scale 2 body composition equations are model-specific.
        val reading = MiScaleMeasurement("s400|$address|$time", address, time, kg, null, true,
            low > 0 || high > 0, "MJTZC01YM", low.takeIf { it > 0 }?.div(10.0),
            high.takeIf { it > 0 }?.div(10.0))
        MiScaleUploadWorker.enqueue(context,reading,null)
        p.edit().putString(S400.ADDRESS,address).putLong("s400_time",time)
            .putInt("s400_profile",frame.profile).putInt("s400_mass",mass)
            .putInt("s400_low",low).putInt("s400_high",high)
            .putString(S400.STATUS,message).apply()
    }
}
