package ru.doronin.healthconnector

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.work.*
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

// Fair, process-wide queue. Hold for one HTTP exchange only, never during retry delays.
internal val sheetUploadMutex = Mutex()

internal fun temporaryCsvError(http: Int, code: String) =
    code == "LOCK_BUSY" || http == 408 || http == 429 || http in 500..599

class FatSecretWorker(c: Context, params: WorkerParameters) : CoroutineWorker(c,params) {
    companion object {
        const val STATUS = "fatsecret_queue_status"
        private const val QUEUE = "fatsecret_imports"
        private const val FILE = "report"

        suspend fun enqueue(c: Context, endpoint: String, name: String, csv: String) = withContext(Dispatchers.IO) {
            val url = EndpointSecurity.requireHttps(endpoint)
            // WorkManager Data is limited to 10 KB. Keep the report private and outside backups.
            val file = File(c.noBackupFilesDir,"csv-"+UUID.randomUUID())
            val data = JSONObject().put("action","fatsecretCsv").put("fileName",name)
                .put("csvText",csv).put("endpoint",url)
            val work = OneTimeWorkRequestBuilder<FatSecretWorker>()
                .setInputData(workDataOf(FILE to file.name))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.LINEAR,15,TimeUnit.SECONDS).build()
            try {
                file.writeText(data.toString())
                c.getSharedPreferences("settings",Context.MODE_PRIVATE).edit()
                    .putString(STATUS,"FatSecret в очереди на отправку").apply()
                WorkManager.getInstance(c).enqueueUniqueWork(QUEUE,ExistingWorkPolicy.APPEND_OR_REPLACE,work).result.get()
            } catch (e: Exception) {
                file.delete()
                throw e
            }
            Unit
        }
    }

    private val prefs = c.getSharedPreferences("settings",Context.MODE_PRIVATE)

    private fun report(message: String) {
        prefs.edit().putString(STATUS,"FatSecret · $message").apply()
        runCatching {
            val manager = applicationContext.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(QUEUE,"Импорт FatSecret",NotificationManager.IMPORTANCE_DEFAULT))
            val open = PendingIntent.getActivity(applicationContext,0,Intent(applicationContext,StreamingMainActivity::class.java),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            manager.notify(id.toString(),18020,NotificationCompat.Builder(applicationContext,QUEUE)
                .setSmallIcon(R.drawable.ic_app_logo).setContentTitle("FatSecret").setContentText(message)
                .setStyle(NotificationCompat.BigTextStyle().bigText(message)).setAutoCancel(true)
                .setContentIntent(open).setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build())
        }
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val file = File(applicationContext.noBackupFilesDir,inputData.getString(FILE) ?: return@withContext Result.failure())
        // A terminal report error must not cancel subsequent reports in the FIFO chain.
        fun finish(message: String, ok: Boolean): Result {
            report(message)
            file.delete()
            return Result.success(workDataOf("imported" to ok))
        }
        try {
            if (!file.isFile) return@withContext finish("Файл недоступен. Отправь CSV повторно.",false)
            val data = JSONObject(file.readText())
            val endpoint = EndpointSecurity.requireHttps(prefs.getString("endpoint","").orEmpty())
            if (data.remove("endpoint") != endpoint) return@withContext finish("Адрес сервера изменился. Проверь настройки и отправь CSV заново.",false)
            val token = SecureTokenStore(applicationContext).getToken()
            if (token.isBlank()) return@withContext finish("Укажи токен и отправь CSV заново.",false)
            data.put("token",token)
            val response = sheetUploadMutex.withLock { send(endpoint,data) }
            if (response.optBoolean("ok") && response.has("days") && response.has("meals")) {
                finish("CSV импортирован. Дней ${response.getInt("days")}, приёмов пищи ${response.getInt("meals")}.",true)
            } else {
                val reason = response.optString("error","Проверь формат CSV и доступ к таблице").take(160)
                finish("Импорт отклонён. $reason",false)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: IOException) {
            if (runAttemptCount >= 39) finish("Сервер долго недоступен. Отправь CSV повторно.",false)
            else {
                report("Сервер занят или нет связи. Повторю автоматически.")
                Result.retry()
            }
        } catch (e: Exception) {
            finish("Не удалось импортировать. Проверь настройки и отправь CSV заново.",false)
        }
    }

    private fun send(url: String, data: JSONObject): JSONObject {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.connectTimeout = 20_000
            connection.readTimeout = 150_000
            connection.setRequestProperty("Content-Type","application/json; charset=utf-8")
            connection.outputStream.bufferedWriter(Charsets.UTF_8).use { it.write(data.toString()) }
            val code = connection.responseCode
            if (temporaryCsvError(code,"")) throw IOException()
            if (code !in 200..299) return JSONObject().put("error","HTTP $code")
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            val response = runCatching { JSONObject(body) }.getOrNull() ?: throw IOException()
            if (temporaryCsvError(code,response.optString("errorCode"))) throw IOException()
            if (response.optString("errorCode") == "WORKBOOK_FULL" && runAttemptCount < 39) throw IOException()
            return response
        } finally { connection.disconnect() }
    }
}
