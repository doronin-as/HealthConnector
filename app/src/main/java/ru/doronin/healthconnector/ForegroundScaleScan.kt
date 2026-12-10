package ru.doronin.healthconnector

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.*
import android.content.Context

/** Supplement the independent low-power PendingIntent scan from the service or dashboard. */
@SuppressLint("MissingPermission")
class ForegroundScaleScan(context: Context) : ScanCallback() {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val receiver = MiScaleScanReceiver()
    private var scanner: BluetoothLeScanner? = null

    val active get() = scanner != null
    fun available() = runCatching {
        app.getSystemService(BluetoothManager::class.java)?.adapter?.isEnabled == true
    }.getOrDefault(false)

    fun start() {
        if (scanner != null || !prefs.getBoolean(MiScaleScanner.PREF_ENABLED, false)) return
        val address = prefs.getString(MiScaleScanner.PREF_BOUND_ADDRESS, "").orEmpty()
        val s400 = prefs.getBoolean(S400.ENABLED,false)
        if (!MiScaleScanner.hasPermissions(app)) return status("Разреши доступ к Bluetooth в настройках весов")
        runCatching {
            val ble = app.getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner
                ?: return status("Включи Bluetooth и снова открой приложение")
            val filters = mutableListOf<ScanFilter>()
            if (address.isNotBlank()) filters.add(ScanFilter.Builder().setDeviceAddress(address.uppercase()).build())
            else filters.add(ScanFilter.Builder().setServiceData(
                android.os.ParcelUuid.fromString(MiScaleAdvertisementParser.BODY_COMPOSITION_SERVICE_UUID),byteArrayOf()).build())
            if (s400) filters.add(ScanFilter.Builder().setServiceData(android.os.ParcelUuid.fromString(S400.SERVICE),byteArrayOf()).build())
            val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
            ble.startScan(filters, settings, this)
            scanner = ble
            status("Ожидаю измерение")
        }.onFailure { status("Ошибка Bluetooth: ${it.message}") }
    }

    fun stop() {
        val ble = scanner ?: return
        scanner = null
        runCatching { ble.stopScan(this) }
    }

    override fun onScanResult(callbackType: Int, result: ScanResult) {
        if (scanner != null) receiver.consume(app, listOf(result))
    }

    override fun onBatchScanResults(results: MutableList<ScanResult>) {
        if (scanner != null) receiver.consume(app, results)
    }

    override fun onScanFailed(errorCode: Int) {
        scanner = null
        status("Ошибка поиска весов BLE ($errorCode)")
    }

    private fun status(message: String) {
        prefs.edit().putString(MiScaleScanner.PREF_SCAN_STATE, message).apply()
    }
}
