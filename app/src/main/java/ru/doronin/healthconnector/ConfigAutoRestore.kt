package ru.doronin.healthconnector

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Restores HealthConnector settings from the JSON file exported by the app.
 *
 * Android scoped storage intentionally prevents a freshly reinstalled app from
 * silently walking arbitrary Documents/Downloads files. We therefore do a
 * best-effort automatic lookup in locations the current installation can read
 * and fall back to ACTION_OPEN_DOCUMENT from PermissionGateActivity.
 */
object ConfigAutoRestore {
    const val PREF_AUTO_RESTORE_ATTEMPTED = "config_auto_restore_attempted_v1"
    const val DEFAULT_FILE_NAME = "healthconnector-config.json"
    private const val MAX_CONFIG_BYTES = 512 * 1024

    data class ParsedConfig(
        val endpoint: String,
        val days: Int,
        val backgroundSync: Boolean,
        val token: String?,
        val version: Int
    )

    data class RestoreResult(
        val restored: Boolean,
        val source: String? = null,
        val tokenRestored: Boolean = false,
        val message: String
    )

    private data class Candidate(
        val label: String,
        val modifiedAt: Long,
        val readText: () -> String?
    )

    suspend fun tryAutoRestore(context: Context): RestoreResult = withContext(Dispatchers.IO) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences("settings", Context.MODE_PRIVATE)
        val existingEndpoint = prefs.getString("endpoint", "").orEmpty().trim()
        val existingToken = SecureTokenStore(app).getToken().trim()
        if (existingEndpoint.isNotBlank() && existingToken.isNotBlank()) {
            return@withContext RestoreResult(
                restored = false,
                message = "Конфигурация уже настроена"
            )
        }

        val candidates = buildList {
            addAll(persistedUriCandidates(app))
            addAll(appFileCandidates(app))
            addAll(sharedFileCandidates(app))
            addAll(mediaStoreDownloadCandidates(app))
        }.sortedByDescending { it.modifiedAt }

        for (candidate in candidates) {
            val raw = runCatching { candidate.readText() }.getOrNull() ?: continue
            val parsed = runCatching { parse(raw) }.getOrNull() ?: continue
            if (parsed.token.isNullOrBlank()) continue
            apply(app, parsed)
            return@withContext RestoreResult(
                restored = true,
                source = candidate.label,
                tokenRestored = !parsed.token.isNullOrBlank(),
                message = "Конфигурация восстановлена из ${candidate.label}"
            )
        }

        RestoreResult(
            restored = false,
            message = "Автоматически доступный JSON-конфиг не найден"
        )
    }

    suspend fun importFromUri(context: android.app.Activity, uri: Uri): RestoreResult =
        withContext(Dispatchers.IO) {
            val app = context.applicationContext
            val raw = readUriText(app, uri)
                ?: return@withContext RestoreResult(false, message = "Не удалось прочитать JSON")
            val root = runCatching { JSONObject(raw) }.getOrNull()
                ?: return@withContext RestoreResult(false, message = "Некорректный JSON")
            val encrypted = root.optString("format") == BackupCipher.FORMAT
            val plain = if (encrypted) {
                val password = backupPassword(context, false)
                    ?: return@withContext RestoreResult(false, message = "Восстановление отменено")
                try {
                    BackupCipher.open(root.getString("data"), password)
                } catch (_: Exception) {
                    return@withContext RestoreResult(false, message = "Неверный пароль или повреждённый файл. Настройки сохранены без изменений.")
                } finally { password.fill('\u0000') }
            } else raw
            val parsed = runCatching { parse(plain) }.getOrNull()
                ?: return@withContext RestoreResult(false, message = "Проверьте формат копии и HTTPS-адрес сервера")
            val hasToken = !parsed.token.isNullOrBlank()
            if (encrypted && !hasToken) return@withContext RestoreResult(false, message = "В защищённой копии нет ключа")
            try {
                apply(app, parsed)
                val message = when {
                    hasToken -> "Настройки и API-ключ восстановлены"
                    SecureTokenStore(app).getToken().isNotBlank() -> "В файле нет ключа. Сохранён действующий ключ."
                    else -> "В файле нет API-ключа. Введите его в настройках."
                }
                RestoreResult(true, tokenRestored = hasToken, message = message)
            } catch (_: Exception) {
                RestoreResult(false, message = "Не удалось сохранить настройки. Проверьте адрес и ключ.")
            }
        }

    internal fun parse(raw: String): ParsedConfig {
        require(raw.toByteArray(Charsets.UTF_8).size <= MAX_CONFIG_BYTES) {
            "JSON-конфиг слишком большой"
        }
        val root = JSONObject(raw)
        val json = findConfigObject(root)
            ?: throw IllegalArgumentException("Это не конфигурация HealthConnector")

        val version = firstInt(json, "version", "schemaVersion")?.coerceAtLeast(1) ?: 1
        val endpoint = firstString(
            json,
            "endpoint",
            "appsScriptUrl",
            "scriptUrl",
            "apiUrl",
            "webAppUrl"
        ).orEmpty().trim()
        require(endpoint.isNotBlank()) { "В конфигурации отсутствует endpoint" }
        val safeEndpoint = EndpointSecurity.requireHttps(endpoint)

        val days = (firstInt(json, "days", "syncDays", "historyDays") ?: 7).coerceIn(1, 30)
        val backgroundSync = firstBoolean(json, "backgroundSync", "background", "autoSync") ?: true

        // Legacy/user-created configuration may contain a token. Modern exports
        // deliberately omit it; if absent, an already configured secure token is
        // preserved instead of being cleared.
        val token = firstString(json, "token", "apiToken", "API_TOKEN", "api_token", "secretKey", "accessToken")
            ?.trim()
            ?.takeIf { it.isNotEmpty() }

        return ParsedConfig(
            endpoint = safeEndpoint,
            days = days,
            backgroundSync = backgroundSync,
            token = token,
            version = version
        )
    }

    private fun apply(context: Context, config: ParsedConfig) {
        val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        val previousEndpoint = prefs.getString("endpoint", "").orEmpty().trim()
        val endpointChanged = previousEndpoint.isNotBlank() && previousEndpoint != config.endpoint

        // Never send an existing credential to a different imported endpoint.
        val tokenStore = SecureTokenStore(context)
        if (endpointChanged || previousEndpoint.isBlank()) tokenStore.clear()
        prefs.edit()
            .putString("endpoint", config.endpoint)
            .putInt("days", config.days)
            .putBoolean(BackgroundSyncScheduler.PREF_ENABLED, config.backgroundSync)
            .putBoolean(PREF_AUTO_RESTORE_ATTEMPTED, true)
            .remove("token")
            .apply()

        if (!config.token.isNullOrBlank()) tokenStore.setToken(config.token)
        BackgroundSyncScheduler.apply(context)
    }

    private fun persistedUriCandidates(context: Context): List<Candidate> =
        context.contentResolver.persistedUriPermissions.mapNotNull { permission ->
            if (!permission.isReadPermission) return@mapNotNull null
            val uri = permission.uri
            val name = queryDisplayName(context, uri) ?: uri.lastPathSegment.orEmpty()
            if (!looksLikeJsonName(name)) return@mapNotNull null
            Candidate(
                label = name.ifBlank { "сохранённый документ" },
                modifiedAt = Long.MAX_VALUE - 1,
                readText = { readUriText(context, uri) }
            )
        }

    private fun appFileCandidates(context: Context): List<Candidate> {
        val roots = listOfNotNull(
            context.filesDir,
            context.getExternalFilesDir(null),
            context.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS),
            context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        ).distinctBy { it.absolutePath }
        return roots.flatMap { scanReadableDirectory(it, maxDepth = 3) }
    }

    @Suppress("DEPRECATION")
    private fun sharedFileCandidates(context: Context): List<Candidate> {
        val roots = listOf(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
        )
        return roots.flatMap { scanReadableDirectory(it, maxDepth = 3) }
    }

    private fun scanReadableDirectory(root: File, maxDepth: Int): List<Candidate> {
        if (!root.exists() || !root.canRead() || !root.isDirectory) return emptyList()
        val result = ArrayList<Candidate>()
        val queue = ArrayDeque<Pair<File, Int>>()
        queue.add(root to 0)
        var visited = 0

        while (queue.isNotEmpty() && visited < 500) {
            val (dir, depth) = queue.removeFirst()
            val children = runCatching { dir.listFiles().orEmpty().toList() }.getOrDefault(emptyList())
            for (file in children) {
                if (++visited > 500) break
                if (file.isDirectory && depth < maxDepth && file.canRead()) {
                    queue.add(file to depth + 1)
                } else if (
                    file.isFile &&
                    file.canRead() &&
                    looksLikeJsonName(file.name) &&
                    file.length() in 1L..MAX_CONFIG_BYTES.toLong()
                ) {
                    result += Candidate(
                        label = file.absolutePath,
                        modifiedAt = file.lastModified(),
                        readText = {
                            file.bufferedReader(Charsets.UTF_8).use { it.readText() }
                        }
                    )
                }
            }
        }
        return result
    }

    private fun mediaStoreDownloadCandidates(context: Context): List<Candidate> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return emptyList()
        val resolver = context.contentResolver
        val collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val projection = arrayOf(
            MediaStore.Downloads._ID,
            MediaStore.Downloads.DISPLAY_NAME,
            MediaStore.Downloads.DATE_MODIFIED,
            MediaStore.Downloads.SIZE
        )

        return runCatching {
            resolver.query(
                collection,
                projection,
                "${MediaStore.Downloads.DISPLAY_NAME} LIKE ?",
                arrayOf("%.json"),
                "${MediaStore.Downloads.DATE_MODIFIED} DESC"
            )?.use { cursor ->
                val idIndex = cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID)
                val nameIndex = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME)
                val modifiedIndex = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DATE_MODIFIED)
                val sizeIndex = cursor.getColumnIndexOrThrow(MediaStore.Downloads.SIZE)
                buildList {
                    while (cursor.moveToNext()) {
                        val name = cursor.getString(nameIndex).orEmpty()
                        if (!looksLikeJsonName(name)) continue
                        val size = cursor.getLong(sizeIndex)
                        if (size > MAX_CONFIG_BYTES) continue
                        val uri = ContentUris.withAppendedId(collection, cursor.getLong(idIndex))
                        add(
                            Candidate(
                                label = "Downloads/$name",
                                modifiedAt = cursor.getLong(modifiedIndex) * 1000L,
                                readText = { readUriText(context, uri) }
                            )
                        )
                    }
                }
            }.orEmpty()
        }.getOrDefault(emptyList())
    }

    private fun readUriText(context: Context, uri: Uri): String? = runCatching {
        context.contentResolver.openInputStream(uri)?.use { input ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(8 * 1024)
            var total = 0
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                if (total > MAX_CONFIG_BYTES) return@runCatching null
                output.write(buffer, 0, read)
            }
            output.toByteArray().toString(Charsets.UTF_8)
        }
    }.getOrNull()

    private fun queryDisplayName(context: Context, uri: Uri): String? = runCatching {
        context.contentResolver.query(
            uri,
            arrayOf(MediaStore.MediaColumns.DISPLAY_NAME),
            null,
            null,
            null
        )?.use { cursor ->
            if (!cursor.moveToFirst()) null
            else cursor.getString(0)
        }
    }.getOrNull()

    private fun looksLikeConfigName(name: String): Boolean {
        val normalized = name.trim().lowercase()
        return normalized == DEFAULT_FILE_NAME ||
            (normalized.startsWith("healthconnector-config") && normalized.endsWith(".json"))
    }

    private fun looksLikeJsonName(name: String): Boolean =
        name.trim().lowercase().endsWith(".json")

    private fun findConfigObject(root: JSONObject): JSONObject? {
        val queue = ArrayDeque<JSONObject>()
        queue.add(root)
        var visited = 0
        while (queue.isNotEmpty() && visited++ < 64) {
            val current = queue.removeFirst()
            val format = current.optString("format").trim()
            val endpoint = firstString(
                current,
                "endpoint",
                "appsScriptUrl",
                "scriptUrl",
                "apiUrl",
                "webAppUrl"
            )
            if (format == "HealthConnectorConfig" || !endpoint.isNullOrBlank()) {
                return current
            }
            val keys = current.keys()
            while (keys.hasNext()) {
                val value = current.opt(keys.next())
                if (value is JSONObject) queue.add(value)
            }
        }
        return null
    }

    private fun firstString(json: JSONObject, vararg keys: String): String? {
        for (key in keys) {
            if (!json.has(key) || json.isNull(key)) continue
            val value = json.optString(key).trim()
            if (value.isNotEmpty()) return value
        }
        return null
    }

    private fun firstInt(json: JSONObject, vararg keys: String): Int? {
        for (key in keys) {
            if (!json.has(key) || json.isNull(key)) continue
            val raw = json.opt(key)
            when (raw) {
                is Number -> return raw.toInt()
                is String -> raw.trim().toIntOrNull()?.let { return it }
            }
        }
        return null
    }

    private fun firstBoolean(json: JSONObject, vararg keys: String): Boolean? {
        for (key in keys) {
            if (!json.has(key) || json.isNull(key)) continue
            when (val raw = json.opt(key)) {
                is Boolean -> return raw
                is Number -> return raw.toInt() != 0
                is String -> when (raw.trim().lowercase()) {
                    "true", "1", "yes", "да", "on" -> return true
                    "false", "0", "no", "нет", "off" -> return false
                }
            }
        }
        return null
    }
}
