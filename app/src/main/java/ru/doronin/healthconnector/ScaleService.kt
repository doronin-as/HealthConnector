package ru.doronin.healthconnector

import android.app.*
import android.content.*
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.work.*
import java.util.concurrent.TimeUnit

/** Android may deny a background service launch. The filtered PendingIntent remains independent. */
class ScaleService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val prefs by lazy { getSharedPreferences("settings", MODE_PRIVATE) }
    private val scan by lazy { ForegroundScaleScan(this) }
    private var renewed = 0L
    private var config = ""
    private var displayed = ""
    private val check = object : Runnable {
        override fun run() {
            if (!wanted(this@ScaleService)) {
                stopSelf()
                return
            }
            val now = SystemClock.elapsedRealtime()
            val current = prefs.getString(MiScaleScanner.PREF_BOUND_ADDRESS,"").orEmpty() +
                prefs.getBoolean(S400.ENABLED,false)
            // Refresh even when an OEM silently drops callbacks. Keep the passive scan registered.
            if (config != current || now - renewed >= 15 * 60_000L || !scan.available()) {
                scan.stop()
                renewed = now
                config = current
            }
            scan.start()
            val message = if (scan.active) "Ожидаю взвешивание" else "Проверяю Bluetooth. Повтор через 30 с"
            if (message != displayed) {
                getSystemService(NotificationManager::class.java).notify(ID, notification(message))
                displayed = message
            }
            handler.postDelayed(this,30_000L)
        }
    }

    private fun notification(message: String): Notification {
        val open = PendingIntent.getActivity(this,ID,Intent(this,MiScaleSettingsActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this,CHANNEL).setSmallIcon(R.drawable.ic_app_logo)
            .setContentTitle("Health Connector · весы").setContentText(message)
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!wanted(this)) { stopSelf(); return START_NOT_STICKY }
        if (runCatching {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL,"Фоновая работа весов",NotificationManager.IMPORTANCE_LOW))
            startForeground(ID,notification("Проверяю Bluetooth"))
        }.isFailure) { stopSelf(); return START_NOT_STICKY }
        if (intent?.getBooleanExtra("resetRadio",false) == true) scan.stop()
        displayed = ""
        handler.removeCallbacks(check)
        check.run()
        return START_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacks(check)
        scan.stop()
        super.onDestroy()
    }
    override fun onBind(intent: Intent?) = null

    companion object {
        const val ALWAYS = "scale_continuous"
        private const val CHANNEL = "scale_monitor"
        private const val ID = 18019
        private fun wanted(c: Context): Boolean {
            val p = c.getSharedPreferences("settings",Context.MODE_PRIVATE)
            return p.getBoolean(MiScaleScanner.PREF_ENABLED,false) && p.getBoolean(ALWAYS,true) &&
                MiScaleScanner.hasPermissions(c)
        }
        fun reconcile(c: Context, schedule: Boolean = true, resetRadio: Boolean = false): Boolean {
            val intent = Intent(c,ScaleService::class.java).putExtra("resetRadio",resetRadio)
            val wm = WorkManager.getInstance(c)
            if (!wanted(c)) {
                c.stopService(intent)
                if (schedule) wm.cancelUniqueWork(CHANNEL)
                return false
            }
            if (schedule) wm.enqueueUniquePeriodicWork(CHANNEL,ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<ScaleRecoveryWorker>(15,TimeUnit.MINUTES).build())
            return runCatching { c.startForegroundService(intent) != null }.getOrDefault(false)
        }
    }
}

class ScaleRecoveryWorker(c: Context, params: WorkerParameters) : Worker(c,params) {
    override fun doWork(): Result {
        if (!ScaleService.reconcile(applicationContext,false)) {
            val p = applicationContext.getSharedPreferences("settings",Context.MODE_PRIVATE)
            if (p.getBoolean(MiScaleScanner.PREF_ENABLED,false)) MiScaleScanner.start(applicationContext)
        }
        return Result.success()
    }
}
