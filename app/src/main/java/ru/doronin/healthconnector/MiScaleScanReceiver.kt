package ru.doronin.healthconnector

import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanResult
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.ParcelUuid
import java.time.Instant
import java.time.ZoneId

class MiScaleScanReceiver : BroadcastReceiver() {
    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != MiScaleScanner.ACTION_SCAN_RESULT) return
        val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

        val error = intent.getIntExtra(BluetoothLeScanner.EXTRA_ERROR_CODE, 0)
        if (error != 0) {
            prefs.edit()
                .putString(MiScaleScanner.PREF_SCAN_STATE, "Ошибка BLE scan: $error")
                .putString(MiScaleScanner.PREF_LAST_ERROR, "BLE scan error code $error")
                .apply()
            return
        }

        val results = intent.getParcelableArrayListExtra<ScanResult>(BluetoothLeScanner.EXTRA_LIST_SCAN_RESULT).orEmpty()
        consume(context, results)
    }

    fun consume(context: Context, results: List<ScanResult>) {
        val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        val serviceUuid = ParcelUuid.fromString(MiScaleAdvertisementParser.BODY_COMPOSITION_SERVICE_UUID)
        if (!prefs.getBoolean(MiScaleScanner.PREF_ENABLED, false)) return

        for (result in results) {
            val address = runCatching { result.device.address }.getOrDefault("")
            val beacon = result.scanRecord?.getServiceData(ParcelUuid.fromString(S400.SERVICE))
            if (beacon != null && S400.matches(beacon)) {
                if (address.isNotBlank()) S400Receiver.accept(context,address,beacon)
                continue
            }
            val bound = prefs.getString(MiScaleScanner.PREF_BOUND_ADDRESS, "").orEmpty()
            if (address.isBlank() || (bound.isNotBlank() && !address.equals(bound, true))) continue
            val name = result.scanRecord?.deviceName.orEmpty()
            prefs.edit()
                .putLong(MiScaleScanner.PREF_LAST_PACKET_AT, System.currentTimeMillis())
                .putString(MiScaleScanner.PREF_LAST_PACKET_ADDRESS, address)
                .putString(MiScaleScanner.PREF_LAST_PACKET_NAME, name)
                .putInt(MiScaleScanner.PREF_LAST_PACKET_RSSI, result.rssi)
                .apply()

            val payload = result.scanRecord?.getServiceData(serviceUuid)
            if (payload == null) {
                prefs.edit().putString(
                    MiScaleScanner.PREF_SCAN_STATE,
                    "BLE-пакет найден${if (name.isBlank()) "" else " ($name)"}, но без Service Data 0x181B"
                ).apply()
                continue
            }

            prefs.edit()
                .putString(MiScaleScanner.PREF_LAST_PACKET_HEX, payload.toHex())
                .putString(MiScaleScanner.PREF_SCAN_STATE, "Получен пакет весов 0x181B (${payload.size} байт)")
                .apply()

            val parsed = MiScaleAdvertisementParser.parsePayload(payload, address) ?: continue
            val previousId = prefs.getString("scale_pending_id", "").orEmpty()
            val previousTime = prefs.getLong("scale_pending_time", 0L)
            val same = previousId == parsed.id || (
                prefs.getString("scale_pending_device", "") == parsed.deviceAddress &&
                prefs.getString("scale_pending_weight", "") == parsed.weightKg.toString() &&
                kotlin.math.abs(previousTime - parsed.measuredAtEpochMs) <= 30000L
            )
            // A scale may advance its clock between weight lock and final impedance.
            val oldOhms = prefs.getInt("scale_pending_ohms", 0)
            if (same && (parsed.impedanceOhm == null || parsed.impedanceOhm == oldOhms)) continue
            val measurement = if (same) parsed.copy(id = previousId, measuredAtEpochMs = previousTime) else parsed

            var boundAddress = prefs.getString(MiScaleScanner.PREF_BOUND_ADDRESS, "").orEmpty()
            if (boundAddress.isBlank()) {
                boundAddress = measurement.deviceAddress
                prefs.edit().putString(MiScaleScanner.PREF_BOUND_ADDRESS, boundAddress).apply()
            }
            if (!measurement.deviceAddress.equals(boundAddress, ignoreCase = true)) continue

            val impedanceText = measurement.impedanceOhm?.let { "$it Ω" } ?: "нет"
            prefs.edit()
                .putString(
                    MiScaleScanner.PREF_LAST_MEASUREMENT,
                    "${measurement.weightKg} кг · импеданс: $impedanceText"
                )
                .putString(MiScaleScanner.PREF_SCAN_STATE, "Стабильное измерение принято")
                .apply()

            val profile = MiScaleProfile.fromPrefs(context)
            val metrics = if (profile != null && measurement.impedanceOhm != null) {
                val date = Instant.ofEpochMilli(measurement.measuredAtEpochMs)
                    .atZone(ZoneId.systemDefault()).toLocalDate()
                MiScaleBodyMetrics.calculate(measurement.weightKg, measurement.impedanceOhm, profile, date)
            } else null

            MiScaleUploadWorker.enqueue(context, measurement, metrics)
            prefs.edit()
                .putString("scale_pending_id", measurement.id)
                .putLong("scale_pending_time", measurement.measuredAtEpochMs)
                .putString("scale_pending_device", measurement.deviceAddress)
                .putString("scale_pending_weight", measurement.weightKg.toString())
                .putInt("scale_pending_ohms", measurement.impedanceOhm ?: 0)
                .apply()
        }
    }

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it.toInt() and 0xff) }
}
