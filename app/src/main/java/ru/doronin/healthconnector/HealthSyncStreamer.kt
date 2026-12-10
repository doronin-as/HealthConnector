package ru.doronin.healthconnector

import android.content.Context
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.CyclingPedalingCadenceRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.FloorsClimbedRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.HeartRateVariabilityRmssdRecord
import androidx.health.connect.client.records.OxygenSaturationRecord
import androidx.health.connect.client.records.PowerRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RespiratoryRateRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SkinTemperatureRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.SpeedRecord
import androidx.health.connect.client.records.StepsCadenceRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.TotalCaloriesBurnedRecord
import androidx.health.connect.client.records.Vo2MaxRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.cancel
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.launch
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import kotlin.math.roundToLong
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * Memory-bounded Health Connect synchronizer.
 *
 * The old implementation loaded every record type for the whole requested range and then created
 * several additional copies while building JSON. High-frequency records (heart rate, speed,
 * cadence and power) can make that exceed Android's heap limit. This implementation processes one
 * day and one record type at a time and uploads raw measurements in small idempotent batches.
 */
class HealthSyncStreamer(
    private val context: Context,
    private val client: HealthConnectClient
) {
    private var extraTypes = emptyList<kotlin.reflect.KClass<out Record>>()
    private val aggregateReader = HealthAggregateReader(client)
    private val changesTracker = HealthChangesTracker(context, client)
    private val permissionDeniedTypes = linkedSetOf<String>()
    private var sleepOriginProbeDiagnostic: String = "origin probe: не выполнялся"
    private val sourceNameCache = HashMap<String, String>()

    // Run identity: lets the server reject an aborted run's requests without waiting for its lock.
    private val runId: String = java.util.UUID.randomUUID().toString()
    @Volatile private var runStartedAtServerMs: Long = 0L
    // One upload at a time: parallel days overlap Health Connect reading, not server writes.
    private val uploadMutex = sheetUploadMutex
    // False when the server no longer stores per-minute rows; they are then not uploaded at all.
    @Volatile private var sendHighVolumeRaw: Boolean = true

    /**
     * Runs on [Dispatchers.Default] whatever the caller's dispatcher is: JSON building,
     * sleep aggregation and per-sample statistics must never run on the main thread.
     * [onProgress] is therefore invoked off the main thread; UI callers must post to it.
     */
    suspend fun sync(
        endpoint: String,
        token: String,
        days: Int,
        includeHistoricalChanges: Boolean = true,
        onProgress: (String) -> Unit
    ): SyncResult = withContext(SYNC_DISPATCHER) {
        // One thread for all of this run's coroutines: parallel days share counters and
        // caches without locks. Network and Health Connect calls suspend off this thread.
        syncInternal(endpoint, token, days, includeHistoricalChanges, onProgress)
    }

    private suspend fun syncInternal(
        endpoint: String,
        token: String,
        days: Int,
        includeHistoricalChanges: Boolean,
        onProgress: (String) -> Unit
    ): SyncResult {
        val safeDays = days.coerceIn(1, 30)
        val zone = ZoneId.systemDefault()
        val today = LocalDate.now(zone)
        val fallbackStart = today.minusDays((safeDays - 1).toLong())

        onProgress("Проверяю версию Google Sheets…")
        val serverOffsetMs = ServerCompatibility.requireV3(endpoint)
        runStartedAtServerMs = System.currentTimeMillis() + serverOffsetMs
        extraTypes = ExtraMetrics.granted(client)
        permissionDeniedTypes.clear()
        onProgress("Проверяю состояние Dashboard…")
        val plan = runCatching { fetchSyncPlan(endpoint, token, safeDays) }
            .getOrElse { error ->
                if (error is CancellationException) throw error
                SyncDiagnostics.server(
                    context,
                    "healthSyncPlanV3 недоступен: ${error.message ?: error.javaClass.simpleName}; использую локальный диапазон",
                    "WARNING"
                )
                SyncPlan(fallbackStart, "fallback", "План Dashboard недоступен")
            }
        sendHighVolumeRaw = plan.storesHighVolumeRaw
        val oldestReadable = today.minusDays(29)
        val requestedDates = SyncDatePlanner.select(
            today = today,
            repairDates = plan.repairDates,
            legacyStart = plan.startDate,
            manual = includeHistoricalChanges,
            fallbackDays = safeDays,
            changedDates = emptySet()
        )
        onProgress("${plan.message} · к обработке ${requestedDates.size} дн." +
            if (!sendHighVolumeRaw) " · поминутные данные в таблицу не отправляются" else "")
        onProgress("Проверяю изменения Health Connect…")
        val changes = changesTracker.collect(zone)
        // Deletions must not block the days: if they cannot be delivered now, the days are
        // still synced and the change tokens are simply not advanced (retried next run).
        var deletionError: String? = null
        val deletionDates: Set<LocalDate> = if (changes.deletedRecordIds.isEmpty()) emptySet() else try {
            val delivered = postDeletedRecordIds(endpoint, token, changes.deletedRecordIds)
            if (delivered.datesUnknown) {
                // The server could not map deleted raw records to days: re-read recent days.
                onProgress("Удалено записей: ${changes.deletedRecordIds.size}; перечитываю последние $DELETION_REREAD_DAYS дн.")
                delivered.dates + (0 until DELETION_REREAD_DAYS).map { today.minusDays(it.toLong()) }
            } else delivered.dates
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            deletionError = error.message ?: error.javaClass.simpleName
            onProgress("⚠ Удаления Health Connect не отправлены ($deletionError); дни синхронизирую, удаления повторю в следующий раз")
            emptySet()
        }
        // Keep periodic work bounded. One deletion must not expand a two-day background run
        // into an unconditional 30-day rebuild.
        // Revisit completed days once when upgrading or enabling new metrics.
        val history = context.getSharedPreferences("metric_history", Context.MODE_PRIVATE)
        val coverage = endpoint.hashCode().toString() + ":" + safeDays + ":" +
            extraTypes.map { it.qualifiedName.orEmpty() }.sorted().joinToString()
        val backfill = includeHistoricalChanges && history.getString("coverage_190", "") != coverage
        val requestedDateSet = requestedDates.toSet()
        val affectedDates = if (includeHistoricalChanges) {
            changes.affectedDates
        } else {
            changes.affectedDates.filterTo(linkedSetOf()) { it in requestedDateSet }
        }
        val mappedDeletionDates = if (includeHistoricalChanges) {
            deletionDates
        } else {
            deletionDates.filterTo(linkedSetOf()) { it in requestedDateSet }
        }

        val dates = linkedSetOf<LocalDate>().apply {
            if (backfill) addAll((0 until safeDays).map { today.minusDays(it.toLong()) })
            addAll(requestedDates)
            addAll(affectedDates)
            addAll(mappedDeletionDates)
        }.filter { !it.isBefore(oldestReadable) && !it.isAfter(today) }
            .distinct()
            .sorted()

        // Restore the original proven sleep strategy: read SleepSessionRecord once for the
        // whole requested range, then assign complete sessions to the day when the user wakes.
        // Sleep records are low-volume, so unlike heart-rate/cadence series this is memory-safe.
        val wideSleepRecordsByWakeDate: Map<LocalDate, List<SleepSessionRecord>> =
            if (dates.isEmpty()) {
                emptyMap()
            } else {
                val wideStart = dates.first().atStartOfDay(zone).toInstant().minus(Duration.ofHours(24))
                val wideEnd = dates.last().plusDays(1).atStartOfDay(zone).toInstant()
                onProgress(
                    "Сон · широкое чтение Health Connect ${dates.first()}…${dates.last()} одним запросом…"
                )
                val wideRecords = readSleepRecordsWideRange(wideStart, wideEnd)
                val deduplicated = wideRecords.distinctBy {
                    it.metadata.id.takeIf(String::isNotBlank)
                        ?: "${it.metadata.dataOrigin.packageName}|${it.startTime}|${it.endTime}"
                }
                val byWakeDate = deduplicated.groupBy { it.endTime.atZone(zone).toLocalDate() }
                val sources = deduplicated.asSequence()
                    .map { it.sourcePackage() }
                    .filter { it.isNotBlank() }
                    .distinct()
                    .joinToString(", ")
                    .ifBlank { "—" }
                onProgress(
                    "Сон · широкий scan: ${deduplicated.size} сесс. · источники $sources · " +
                        "дней с данными ${byWakeDate.size}"
                )
                byWakeDate
            }

        var totalWorkouts = 0
        var totalMeasurements = 0
        val allSources = linkedSetOf<String>()

        val failedDays = linkedMapOf<LocalDate, String>()
        val parallelDays = if (includeHistoricalChanges) MANUAL_PARALLEL_DAYS else 1
        val permits = Semaphore(parallelDays)
        if (parallelDays > 1 && dates.size > 1) onProgress("Обрабатываю по $parallelDays дня одновременно")
        var aborted: SyncAbortedException? = null
        coroutineScope { val dayScope = this; dates.forEachIndexed { index, date -> launch { permits.withPermit {
            onProgress("Читаю день ${index + 1}/${dates.size}: $date…")
            // One broken day must not stop the other days from reaching HC_Дни.
            try {
                val result = syncDay(
                    endpoint = endpoint,
                    token = token,
                    date = date,
                    zone = zone,
                    wideSleepRecords = wideSleepRecordsByWakeDate[date].orEmpty(),
                    onProgress = onProgress
                )
                totalWorkouts += result.workouts
                totalMeasurements += result.measurements
                allSources += result.sources
            } catch (stop: SyncAbortedException) {
                // The server refused: the user stopped all syncs. Stop the sibling days too.
                aborted = stop
                dayScope.cancel(stop)
                throw stop
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                val reason = error.message ?: error.javaClass.simpleName
                failedDays[date] = reason
                onProgress("[$date] ✗ День не синхронизирован: $reason · продолжаю со следующим днём")
                SyncDiagnostics.server(context, "[$date] день пропущен: $reason", "ERROR")
            }
            if (index + 1 < dates.size) delay(HEALTH_CONNECT_DAY_PAUSE_MS)
        } } } }
        // Never commit change tokens after an abort: the next run must re-read these changes.
        aborted?.let { throw it }

        if (deletionError != null && failedDays.isEmpty()) {
            // Days are stored; tokens stay put so the deletions are delivered next time.
            error("Дни сохранены, но удаления Health Connect не отправлены: $deletionError. Повторю при следующей синхронизации.")
        }
        if (failedDays.isNotEmpty()) {
            // Tokens stay where they were, so the next run re-reads these changes.
            error(
                "Не синхронизировано дней: ${failedDays.size} из ${dates.size} (" +
                    failedDays.entries.joinToString("; ") { "${it.key}: ${it.value}" } +
                    "). Остальные дни сохранены."
            )
        }

        // Every day implied by the change feed was uploaded; only now advance the tokens.
        val deferred = (changes.affectedDates + deletionDates).any {
            it >= oldestReadable && it <= today && it !in dates
        }
        if (!deferred) changesTracker.commit(changes)
        if (backfill) history.edit().putString("coverage_190", coverage).apply()

        return SyncResult(
            days = dates.size,
            workouts = totalWorkouts,
            measurements = totalMeasurements,
            sources = allSources.size
        )
    }

    private suspend fun syncDay(
        endpoint: String,
        token: String,
        date: LocalDate,
        zone: ZoneId,
        wideSleepRecords: List<SleepSessionRecord>,
        onProgress: (String) -> Unit
    ): DayResult {
        val dayStart = date.atStartOfDay(zone).toInstant()
        val dayEnd = date.plusDays(1).atStartOfDay(zone).toInstant()
        val syncedAt = Instant.now().toString()
        val sources = linkedSetOf<String>()
        val readDiagnostics = DayReadDiagnostics()

        var restingHeartRate: Double? = null
        var vo2Max: Double? = null
        var skinTempBaselineC: Double? = null
        var weightKg: Double? = null

        val heartStats = Stats()
        val spo2Stats = Stats()
        val hrvStats = Stats()
        val respiratoryStats = Stats()
        val skinDeltaStats = Stats()
        val speedStats = Stats()
        val stepCadenceStats = Stats()
        val cyclingCadenceStats = Stats()
        val powerStats = Stats()

        // One holder keeps the suspend state machine compact while retaining the
        // records already read for this day for workout summaries.
        val workoutDayRecords = WorkoutDayRecords()

        var sleepSummary = SleepAggregation.empty()
        var sleepSessions = JSONArray()
val workouts = JSONArray()

val raw = RawUploadState()
val batcher = MeasurementBatcher(MAX_MEASUREMENTS_PER_REQUEST) { batch ->
            uploadRawBatch(endpoint, token, syncedAt, date, batch, sources, raw, onProgress)
        }

        suspend fun emit(
            type: String,
            time: Instant?,
            start: Instant?,
            end: Instant?,
            value: Any?,
            unit: String,
            record: Record,
            suffix: String = ""
        ) {
            val pkg = record.sourcePackage()
            if (pkg.isNotBlank()) sources += pkg
            batcher.add(JSONObject().apply {
                put("id", measurementId(record, suffix))
                putNullable("time", time?.toString())
                putNullable("start", start?.toString())
                putNullable("end", end?.toString())
                put("type", type)
                putNullable("value", value)
                put("unit", unit)
                put("sourcePackage", pkg)
                put("sourceName", sourceName(pkg))
            })
        }

        // High-frequency series are uploaded as 5-minute buckets (avg/min/max/count) instead of
        // one row per sample; day statistics are still computed from every raw sample.
        suspend fun emitBuckets(
            type: String,
            unit: String,
            record: Record,
            samples: Sequence<Pair<Instant, Double>>
        ) {
            val pkg = record.sourcePackage()
            if (pkg.isNotBlank()) sources += pkg
            val recordId = stableRecordId(record, "${record.javaClass.simpleName}|${record.hashCode()}")
            for ((bucketStart, stats) in MeasurementBuckets.group(samples)) {
                val start = Instant.ofEpochSecond(bucketStart)
                batcher.add(JSONObject().apply {
                    put("id", MeasurementBuckets.bucketId(recordId, bucketStart))
                    put("time", start.toString())
                    put("start", start.toString())
                    put("end", start.plusSeconds(MeasurementBuckets.BUCKET_SECONDS).toString())
                    put("type", type)
                    put("value", stats.average)
                    put("unit", unit)
                    put("samples", stats.count)
                    put("min", stats.min)
                    put("max", stats.max)
                    put("sourcePackage", pkg)
                    put("sourceName", sourceName(pkg))
                })
            }
        }

        // Cumulative dashboard totals use Health Connect Aggregate API so overlapping origins
        // are deduplicated according to the user's Health Connect data priority.
        onProgress("[$date] Этап 1/8 · читаю дневные агрегаты Health Connect…")
        val aggregates = aggregateReader.readDay(dayStart, dayEnd)
        var stepsTotal = metricValue(aggregates.steps, sources)
        var distanceKm = metricValue(aggregates.distance, sources)?.inKilometers
        var activeCaloriesKcal = metricValue(aggregates.activeCalories, sources)?.inKilocalories
        val totalCaloriesKcal = metricValue(aggregates.totalCalories, sources)?.inKilocalories
        val elevationGainedM = metricValue(aggregates.elevation, sources)?.inMeters
        val floorsClimbed = metricValue(aggregates.floors, sources)
        onProgress("[$date] Агрегаты готовы · шаги ${stepsTotal ?: "—"} · дистанция ${distanceKm?.let { "%.2f".format(it) } ?: "—"} км")

        // Interval totals: one type is loaded, summarized, emitted and then becomes collectible.
        run {
            onProgress("[$date] Этап 2/8 · читаю интервалы шагов…")
            workoutDayRecords.steps = safeReadAll<StepsRecord>(dayStart, dayEnd)
            val records = workoutDayRecords.steps
            readDiagnostics.add("Шаги", records, records)
            onProgress("[$date] Шаги · найдено ${records.size} записей")
            addSources(records, sources)
            for (r in records) emit("Steps", null, r.startTime, r.endTime, r.count, "steps", r)
        }
        run {
            onProgress("[$date] Читаю дистанцию…")
            workoutDayRecords.distance = safeReadAll<DistanceRecord>(dayStart, dayEnd)
            val records = workoutDayRecords.distance
            readDiagnostics.add("Дистанция", records, records)
            onProgress("[$date] Дистанция · найдено ${records.size} записей")
            addSources(records, sources)
            for (r in records) emit("Distance", null, r.startTime, r.endTime, r.distance.inKilometers, "km", r)
        }
        run {
            onProgress("[$date] Читаю активные калории…")
            workoutDayRecords.activeCalories = safeReadAll<ActiveCaloriesBurnedRecord>(dayStart, dayEnd)
            val records = workoutDayRecords.activeCalories
            readDiagnostics.add("Активные калории", records, records)
            onProgress("[$date] Активные калории · найдено ${records.size} записей")
            addSources(records, sources)
            for (r in records) emit("ActiveCalories", null, r.startTime, r.endTime, r.energy.inKilocalories, "kcal", r)
        }
        run {
            onProgress("[$date] Читаю общие калории…")
            workoutDayRecords.totalCalories = safeReadAll<TotalCaloriesBurnedRecord>(dayStart, dayEnd)
            val records = workoutDayRecords.totalCalories
            readDiagnostics.add("Общие калории", records, records)
            onProgress("[$date] Общие калории · найдено ${records.size} записей")
            addSources(records, sources)
            for (r in records) emit("TotalCalories", null, r.startTime, r.endTime, r.energy.inKilocalories, "kcal", r)
        }

        // Cross-check aggregate totals against every source: overlapping apps must not double steps.
        val cumulative = resolveCumulative(dayStart, dayEnd, stepsTotal, distanceKm, activeCaloriesKcal, workoutDayRecords)
        stepsTotal = cumulative.steps
        distanceKm = cumulative.distanceKm
        activeCaloriesKcal = cumulative.activeKcal
        onProgress("[$date] ${cumulative.report}")

        run {
            val sleepRead = readSleepForDay(
                date = date,
                zone = zone,
                dayStart = dayStart,
                dayEnd = dayEnd,
                wideSleepRecords = wideSleepRecords,
                endpoint = endpoint,
                token = token,
                onProgress = onProgress
            )
            addSources(sleepRead.records, sources)
            readDiagnostics.add(
                "Сон",
                sleepRead.rawRecords,
                sleepRead.records,
                "путь ${sleepRead.path} · стадий ${sleepRead.summary.stageCount}"
            )
            sleepSummary = sleepRead.summary
            sleepSessions = sleepRead.sessions
        }

        // Persist the dashboard-critical part of the day before processing high-frequency data.
        // If a later raw-measurement upload is interrupted, HC_Дни and HC_Сон still stay current.
        run {
            val checkpointDay = JSONObject().apply { put("date", date.toString()) }
            val checkpointFields = linkedSetOf<String>()
            fun checkpointField(key: String, value: Any?) {
                checkpointDay.put(key, value ?: JSONObject.NULL)
                checkpointFields += key
            }

            if (aggregates.steps is MetricRead.Available && stepsTotal != null) checkpointField("steps", stepsTotal)
            if (aggregates.distance is MetricRead.Available && distanceKm != null) checkpointField("distanceKm", distanceKm)
            if (aggregates.activeCalories is MetricRead.Available && activeCaloriesKcal != null) checkpointField("activeCaloriesKcal", activeCaloriesKcal)
            if (aggregates.totalCalories is MetricRead.Available && totalCaloriesKcal != null) checkpointField("totalCaloriesKcal", totalCaloriesKcal)
            if (aggregates.elevation is MetricRead.Available && elevationGainedM != null) checkpointField("elevationGainedM", elevationGainedM)
            if (aggregates.floors is MetricRead.Available && floorsClimbed != null) checkpointField("floorsClimbed", floorsClimbed)

            if (isTypeReadable<SleepSessionRecord>() && sleepSummary.sessionCount > 0) {
                checkpointField("sleepHours", sleepSummary.hours)
                checkpointField("deepSleepMinutes", sleepSummary.deepMinutes)
                checkpointField("lightSleepMinutes", sleepSummary.lightMinutes)
                checkpointField("remSleepMinutes", sleepSummary.remMinutes)
                checkpointField("awakeMinutes", sleepSummary.awakeMinutes)
                checkpointField("sleepStart", sleepSummary.start?.toString())
                checkpointField("sleepEnd", sleepSummary.end?.toString())
                checkpointField("sleepSessionCount", sleepSummary.sessionCount)
                checkpointField("sleepStageCount", sleepSummary.stageCount)
                checkpointField("mainSleepHours", sleepSummary.mainHours)
                checkpointField("napCount", sleepSummary.napCount)
                checkpointField("napMinutes", sleepSummary.napMinutes)
            }

            checkpointField("sourcePackages", jsonStringArray(sources))
            cumulative.putQuality(checkpointDay, checkpointFields)
            checkpointDay.put("availableFields", JSONArray(checkpointFields.toList()))

            onProgress("[$date] Этап 4/8 · сохраняю раннюю сводку и сон…")
            postHealthPayload(
                endpoint = endpoint,
                token = token,
                syncedAt = syncedAt,
                rangeDate = date,
                days = JSONArray().put(checkpointDay),
                workouts = JSONArray(),
                sleepSessions = sleepSessions,
                measurements = JSONArray(),
                sources = sources,
                dayComplete = false
            )
            onProgress("[$date] ✓ Ранняя сводка сохранена · день помечен незавершённым")
        }

        // High-frequency data is never flattened into another giant list. Samples are accumulated
        // into primitive statistics and streamed straight into measurement batches.
        run {
            onProgress("[$date] Этап 5/8 · читаю пульс…")
            workoutDayRecords.heartRate = safeReadAll<HeartRateRecord>(dayStart, dayEnd)
            val rawRecords = workoutDayRecords.heartRate
            val records = preferBestSource(rawRecords)
            readDiagnostics.add(
                "Пульс",
                rawRecords,
                records,
                "отсчётов ${records.sumOf { it.samples.size }}"
            )
            onProgress("[$date] Пульс · ${records.size} серий · ${records.sumOf { it.samples.size }} отсчётов")
            addSources(records, sources)
            for (r in records) {
                val inDay = r.samples.asSequence()
                    .filter { it.time >= dayStart && it.time < dayEnd }
                    .map { it.time to it.beatsPerMinute.toDouble() }
                inDay.forEach { heartStats.add(it.second) }
                emitBuckets("HeartRate", "bpm", r, inDay)
            }
        }
        run {
            onProgress("[$date] Читаю пульс покоя…")
            val rawRecords = safeReadAll<RestingHeartRateRecord>(dayStart, dayEnd)
            val records = preferBestSource(rawRecords)
            readDiagnostics.add("Пульс покоя", rawRecords, records)
            addSources(records, sources)
            val stats = Stats()
            for (r in records) {
                stats.add(r.beatsPerMinute.toDouble())
                emit("RestingHeartRate", r.time, null, null, r.beatsPerMinute, "bpm", r)
            }
            restingHeartRate = stats.average()
        }
        run {
            onProgress("[$date] Читаю HRV…")
            val rawRecords = safeReadAll<HeartRateVariabilityRmssdRecord>(dayStart, dayEnd)
            val records = preferBestSource(rawRecords)
            readDiagnostics.add("HRV", rawRecords, records)
            addSources(records, sources)
            for (r in records) {
                hrvStats.add(r.heartRateVariabilityMillis)
                emit("HRV_RMSSD", r.time, null, null, r.heartRateVariabilityMillis, "ms", r)
            }
        }
        run {
            onProgress("[$date] Читаю SpO₂…")
            val rawRecords = safeReadAll<OxygenSaturationRecord>(dayStart, dayEnd)
            val records = preferBestSource(rawRecords)
            readDiagnostics.add("SpO₂", rawRecords, records)
            addSources(records, sources)
            for (r in records) {
                spo2Stats.add(r.percentage.value)
                emit("SpO2", r.time, null, null, r.percentage.value, "%", r)
            }
        }
        run {
            onProgress("[$date] Читаю частоту дыхания…")
            val rawRecords = safeReadAll<RespiratoryRateRecord>(dayStart, dayEnd)
            val records = preferBestSource(rawRecords)
            readDiagnostics.add("Дыхание", rawRecords, records)
            addSources(records, sources)
            for (r in records) {
                respiratoryStats.add(r.rate)
                emit("RespiratoryRate", r.time, null, null, r.rate, "breaths/min", r)
            }
        }
        run {
            val rawRecords = safeReadAll<Vo2MaxRecord>(dayStart, dayEnd)
            val records = preferBestSource(rawRecords)
            readDiagnostics.add("VO₂ max", rawRecords, records)
            addSources(records, sources)
            val latest = records.maxByOrNull { it.time }
            vo2Max = latest?.vo2MillilitersPerMinuteKilogram
            for (r in records) emit("VO2Max", r.time, null, null, r.vo2MillilitersPerMinuteKilogram, "ml/min/kg", r)
        }
        run {
            val rawRecords = if (client.features.getFeatureStatus(androidx.health.connect.client.HealthConnectFeatures.FEATURE_SKIN_TEMPERATURE) ==
                androidx.health.connect.client.HealthConnectFeatures.FEATURE_STATUS_AVAILABLE)
                safeReadAll<SkinTemperatureRecord>(dayStart, dayEnd) else emptyList()
            val records = preferBestSource(rawRecords)
            readDiagnostics.add(
                "Температура кожи",
                rawRecords,
                records,
                "дельт ${records.sumOf { it.deltas.size }}"
            )
            addSources(records, sources)
            skinTempBaselineC = records.maxByOrNull { it.endTime }?.baseline?.inCelsius
            for (r in records) {
                r.baseline?.let {
                    emit("SkinTemperatureBaseline", null, r.startTime, r.endTime, it.inCelsius, "°C", r, "|baseline")
                }
                val inDay = r.deltas.asSequence()
                    .filter { it.time >= dayStart && it.time < dayEnd }
                    .map { it.time to it.delta.inCelsius }
                inDay.forEach { skinDeltaStats.add(it.second) }
                emitBuckets("SkinTemperatureDelta", "°C", r, inDay)
            }
        }
        run {
            workoutDayRecords.elevation = safeReadAll<ElevationGainedRecord>(dayStart, dayEnd)
            val records = workoutDayRecords.elevation
            readDiagnostics.add("Набор высоты", records, records)
            addSources(records, sources)
            for (r in records) emit("ElevationGained", null, r.startTime, r.endTime, r.elevation.inMeters, "m", r)
        }
        run {
            workoutDayRecords.floors = safeReadAll<FloorsClimbedRecord>(dayStart, dayEnd)
            val records = workoutDayRecords.floors
            readDiagnostics.add("Этажи", records, records)
            addSources(records, sources)
            for (r in records) emit("FloorsClimbed", null, r.startTime, r.endTime, r.floors, "floors", r)
        }
        run {
            onProgress("[$date] Этап 6/8 · читаю скорость и каденс…")
            workoutDayRecords.speed = safeReadAll<SpeedRecord>(dayStart, dayEnd)
            val rawRecords = workoutDayRecords.speed
            val records = preferBestSource(rawRecords)
            readDiagnostics.add(
                "Скорость",
                rawRecords,
                records,
                "отсчётов ${records.sumOf { it.samples.size }}"
            )
            addSources(records, sources)
            for (r in records) {
                val inDay = r.samples.asSequence()
                    .filter { it.time >= dayStart && it.time < dayEnd }
                    .map { it.time to it.speed.inKilometersPerHour }
                inDay.forEach { speedStats.add(it.second) }
                emitBuckets("Speed", "km/h", r, inDay)
            }
        }
        run {
            workoutDayRecords.stepCadence = safeReadAll<StepsCadenceRecord>(dayStart, dayEnd)
            val rawRecords = workoutDayRecords.stepCadence
            val records = preferBestSource(rawRecords)
            readDiagnostics.add(
                "Каденс шагов",
                rawRecords,
                records,
                "отсчётов ${records.sumOf { it.samples.size }}"
            )
            addSources(records, sources)
            for (r in records) {
                val inDay = r.samples.asSequence()
                    .filter { it.time >= dayStart && it.time < dayEnd }
                    .map { it.time to it.rate }
                inDay.forEach { stepCadenceStats.add(it.second) }
                emitBuckets("StepCadence", "steps/min", r, inDay)
            }
        }
        run {
            workoutDayRecords.cyclingCadence = safeReadAll<CyclingPedalingCadenceRecord>(dayStart, dayEnd)
            val rawRecords = workoutDayRecords.cyclingCadence
            val records = preferBestSource(rawRecords)
            readDiagnostics.add(
                "Каденс вело",
                rawRecords,
                records,
                "отсчётов ${records.sumOf { it.samples.size }}"
            )
            addSources(records, sources)
            for (r in records) {
                val inDay = r.samples.asSequence()
                    .filter { it.time >= dayStart && it.time < dayEnd }
                    .map { it.time to it.revolutionsPerMinute }
                inDay.forEach { cyclingCadenceStats.add(it.second) }
                emitBuckets("CyclingCadence", "rpm", r, inDay)
            }
        }
        run {
            workoutDayRecords.power = safeReadAll<PowerRecord>(dayStart, dayEnd)
            val rawRecords = workoutDayRecords.power
            val records = preferBestSource(rawRecords)
            readDiagnostics.add(
                "Мощность",
                rawRecords,
                records,
                "отсчётов ${records.sumOf { it.samples.size }}"
            )
            addSources(records, sources)
            for (r in records) {
                val inDay = r.samples.asSequence()
                    .filter { it.time >= dayStart && it.time < dayEnd }
                    .map { it.time to it.power.inWatts }
                inDay.forEach { powerStats.add(it.second) }
                emitBuckets("Power", "W", r, inDay)
            }
        }
        run {
            val rawRecords = safeReadAll<WeightRecord>(dayStart, dayEnd)
            val records = preferBestSource(rawRecords)
            readDiagnostics.add("Вес", rawRecords, records)
            addSources(records, sources)
            weightKg = records.maxByOrNull { it.time }?.weight?.inKilograms
            for (r in records) emit("Weight", r.time, null, null, r.weight.inKilograms, "kg", r)
        }

        onProgress("[$date] Этап 7/8 · собираю тренировки…")
        exportExtras(dayStart, dayEnd, ::emit)
        val rawWorkoutRecords = safeReadAll<ExerciseSessionRecord>(dayStart, dayEnd)
        val workoutRecords = rawWorkoutRecords
            .filter { it.startTime >= dayStart && it.startTime < dayEnd }
            .distinctBy { stableRecordId(it, "workout|${it.startTime}|${it.endTime}|${it.exerciseType}") }
        readDiagnostics.add(
            "Тренировки",
            rawWorkoutRecords,
            workoutRecords
        )
        addSources(workoutRecords, sources)

        for (record in workoutRecords) {
            workouts.put(buildWorkoutJson(record, workoutDayRecords, dayEnd, sources))
        }

        // Make sure the final partial measurement batch is persisted before the day summary.
        onProgress("[$date] Финализирую очередь измерений · накоплено ${batcher.totalCount}…")
        batcher.flush()
        onProgress(raw.summary(date, batcher.totalCount))

        if (permissionDeniedTypes.isNotEmpty()) {
            onProgress(
                "[$date] Health Connect · отказ доступа: " +
                    permissionDeniedTypes.joinToString(", ") { it.substringAfterLast('.') }
            )
        }
        onProgress(readDiagnostics.render(date) { pkg -> sourceName(pkg) })

        val dayObject = buildDaySummaryObject(
            date = date,
            aggregates = aggregates,
            stepsTotal = stepsTotal,
            distanceKm = distanceKm,
            activeCaloriesKcal = activeCaloriesKcal,
            totalCaloriesKcal = totalCaloriesKcal,
            elevationGainedM = elevationGainedM,
            floorsClimbed = floorsClimbed,
            sleepSummary = sleepSummary,
            heartStats = heartStats,
            restingHeartRate = restingHeartRate,
            spo2Stats = spo2Stats,
            hrvStats = hrvStats,
            respiratoryStats = respiratoryStats,
            vo2Max = vo2Max,
            skinTempBaselineC = skinTempBaselineC,
            skinDeltaStats = skinDeltaStats,
            speedStats = speedStats,
            stepCadenceStats = stepCadenceStats,
            cyclingCadenceStats = cyclingCadenceStats,
            powerStats = powerStats,
            weightKg = weightKg,
            workoutRecords = workoutRecords.distinctBy { Triple(it.startTime, it.endTime, it.exerciseType) },
            sources = sources,
            cumulative = cumulative
        )

        val todayForCompletion = LocalDate.now(zone)
        val recentHistoricalDay =
            date.isBefore(todayForCompletion) && !date.isBefore(todayForCompletion.minusDays(7))
        val sleepNeedsRepair =
            recentHistoricalDay &&
                isTypeReadable<SleepSessionRecord>() &&
                (sleepSummary.sessionCount == 0 || sleepSummary.suspicious || sleepSummary.hours == null)
        val dayComplete =
            date.isBefore(todayForCompletion) &&
                permissionDeniedTypes.isEmpty() &&
                !sleepNeedsRepair &&
                raw.failedBatches == 0

        onProgress("[$date] Этап 8/8 · отправляю итоговую сводку · тренировок ${workoutRecords.size}…")
        postHealthPayload(
            endpoint = endpoint,
            token = token,
            syncedAt = syncedAt,
            rangeDate = date,
            days = JSONArray().put(dayObject),
            workouts = workouts,
            sleepSessions = sleepSessions,
            measurements = JSONArray(),
            sources = sources,
            dayComplete = dayComplete,
            dayFinal = true
        )
        when {
            sleepNeedsRepair -> onProgress(
                "[$date] ↻ День сохранён, но сон ещё не подтверждён Health Connect; оставляю его на повторное восстановление"
            )
            dayComplete -> onProgress(
                "[$date] ✓ День полностью синхронизирован · ${batcher.totalCount} изм. · ${workoutRecords.size} трен."
            )
            else -> onProgress(
                "[$date] ✓ Данные сохранены · день пока незавершён · ${batcher.totalCount} изм. · ${workoutRecords.size} трен."
            )
        }

        check(raw.failedBatches == 0) { "Сводка сохранена, но часть измерений не отправлена: ${raw.lastError}" }
        return DayResult(
            workouts = workoutRecords.size,
            measurements = raw.sentMeasurements,
            sources = sources
        )
    }

    /** Upload state of one day's detailed measurement batches. */
    private class RawUploadState {
        var sentBatches = 0
        var sentMeasurements = 0
        var failedBatches = 0
        var failedMeasurements = 0
        var lastError = ""

        fun summary(date: LocalDate, total: Int): String =
            if (failedBatches == 0) {
                "[$date] ✓ Все измерения отправлены · $total изм. · $sentBatches пачек"
            } else {
                "[$date] ⚠ Подробные измерения отправлены не полностью: не принято $failedMeasurements " +
                    "в $failedBatches пачк. ($lastError) · суточная сводка всё равно будет сохранена"
            }
    }

    /**
     * Detailed rows are secondary: the day summary is computed on the phone from every
     * original sample. A failed batch keeps the day incomplete (so it is retried) but
     * must never prevent the summary from reaching HC_Дни.
     */
    private suspend fun uploadRawBatch(
        endpoint: String,
        token: String,
        syncedAt: String,
        date: LocalDate,
        batch: JSONArray,
        sources: Set<String>,
        state: RawUploadState,
        onProgress: (String) -> Unit
    ) {
        val toSend = if (sendHighVolumeRaw) batch else JSONArray().also { kept ->
            for (i in 0 until batch.length()) {
                val item = batch.optJSONObject(i) ?: continue
                if (item.optString("type") !in HIGH_VOLUME_TYPES) kept.put(item)
            }
        }
        if (toSend.length() == 0) return
        uploadRawBatchNow(endpoint, token, syncedAt, date, toSend, sources, state, onProgress)
    }

    private suspend fun uploadRawBatchNow(
        endpoint: String,
        token: String,
        syncedAt: String,
        date: LocalDate,
        batch: JSONArray,
        sources: Set<String>,
        state: RawUploadState,
        onProgress: (String) -> Unit
    ) {
        val batchSize = batch.length()
        val batchNumber = state.sentBatches + state.failedBatches + 1
        onProgress("[$date] Google Sheets: отправляю пачку #$batchNumber · $batchSize изм. · уже отправлено ${state.sentMeasurements}")
        try {
            val response = postHealthPayload(
                endpoint = endpoint,
                token = token,
                syncedAt = syncedAt,
                rangeDate = date,
                days = JSONArray(),
                workouts = JSONArray(),
                sleepSessions = JSONArray(),
                measurements = batch,
                sources = sources
            )
            check(response != null && response.optBoolean("ok", false)) { "Нет подтверждения записи измерений" }
            val skipped = response.optInt("measurementsSkipped", 0)
            check(skipped == 0) { "Сервер пропустил $skipped измерений. ${response.optString("warning")}" }
            state.sentBatches++
            state.sentMeasurements += batchSize
            onProgress("[$date] ✓ Пачка #$batchNumber принята · всего отправлено ${state.sentMeasurements} измерений")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Throwable) {
            state.failedBatches++
            state.failedMeasurements += batchSize
            state.lastError = error.message ?: error.javaClass.simpleName
            onProgress("[$date] ⚠ Пачка #$batchNumber подробных измерений не принята: ${state.lastError} · продолжаю")
        }
    }

    /** Resolved activity totals of one day plus what the sheet should know about them. */
    private class CumulativeDay(
        val steps: Long?,
        val distanceKm: Double?,
        val activeKcal: Double?,
        val stepsBySource: String,
        val activitySource: String,
        val flags: List<String>,
        val report: String
    ) {
        fun putQuality(target: JSONObject, fields: MutableSet<String>) {
            target.put("stepsBySource", stepsBySource)
            target.put("activitySource", activitySource)
            target.put("qualityFlags", flags.joinToString("; "))
            fields += listOf("stepsBySource", "activitySource", "qualityFlags")
            // Empty flags must clear a stale warning from an earlier sync of this day.
            if (flags.isEmpty()) target.put("clearFields", JSONArray().put("qualityFlags"))
        }
    }

    private fun resolveCumulative(
        dayStart: Instant,
        dayEnd: Instant,
        aggregateSteps: Long?,
        aggregateDistanceKm: Double?,
        aggregateActiveKcal: Double?,
        records: WorkoutDayRecords
    ): CumulativeDay {
        val startMs = dayStart.toEpochMilli()
        val endMs = dayEnd.toEpochMilli()
        val override = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
            .getString(PREF_ACTIVITY_SOURCE_OVERRIDE, "").orEmpty().ifBlank { null }
        fun <T : Record> intervals(list: List<T>, start: (T) -> Instant, end: (T) -> Instant, value: (T) -> Double) =
            list.map { CumulativeResolver.Interval(it.sourcePackage(), start(it).toEpochMilli(), end(it).toEpochMilli(), value(it)) }

        val stepsBy = CumulativeResolver.perSource(
            intervals(records.steps, { it.startTime }, { it.endTime }, { it.count.toDouble() }), startMs, endMs)
        val distanceBy = CumulativeResolver.perSource(
            intervals(records.distance, { it.startTime }, { it.endTime }, { it.distance.inKilometers }), startMs, endMs)
        val activeBy = CumulativeResolver.perSource(
            intervals(records.activeCalories, { it.startTime }, { it.endTime }, { it.energy.inKilocalories }), startMs, endMs)

        val steps = CumulativeResolver.resolve(aggregateSteps?.toDouble(), stepsBy, ::sourcePriority, CumulativeResolver.STEPS_TOLERANCE, override)
        val distance = CumulativeResolver.resolve(aggregateDistanceKm, distanceBy, ::sourcePriority, CumulativeResolver.DISTANCE_TOLERANCE, override)
        val active = CumulativeResolver.resolve(aggregateActiveKcal, activeBy, ::sourcePriority, CumulativeResolver.CALORIES_TOLERANCE, override)

        val flags = mutableListOf<String>()
        fun note(label: String, resolution: CumulativeResolver.Resolution, aggregate: Double?) {
            if (resolution.overcount && aggregate != null) {
                flags += "$label: сводка Health Connect завышена (${aggregate.roundToLong()}), взято ${sourceName(resolution.chosenSource.orEmpty())}"
            }
        }
        note("шаги", steps, aggregateSteps?.toDouble())
        note("дистанция", distance, aggregateDistanceKm)
        note("активные ккал", active, aggregateActiveKcal)
        stepsBy.filterValues { it.selfOverlap }.keys.forEach { flags += "${sourceName(it)}: повторяющиеся записи шагов" }
        if (CumulativeResolver.strideLooksWrong(steps.value, distance.value)) {
            flags += "шаги и дистанция не согласуются (шаг ${"%.2f".format((distance.value ?: 0.0) * 1000 / (steps.value ?: 1.0))} м)"
        }

        val activitySource = when (steps.method) {
            CumulativeResolver.METHOD_OVERRIDE -> "вручную: ${sourceName(steps.chosenSource.orEmpty())}"
            CumulativeResolver.METHOD_SOURCE -> sourceName(steps.chosenSource.orEmpty())
            CumulativeResolver.METHOD_AGGREGATE -> "Health Connect (сводка)"
            else -> ""
        }
        val bySourceText = CumulativeResolver.describe(stepsBy, ::sourceName)
        return CumulativeDay(
            steps = steps.value?.roundToLong(),
            distanceKm = distance.value,
            activeKcal = active.value,
            stepsBySource = bySourceText,
            activitySource = activitySource,
            flags = flags,
            report = buildString {
                append("Шаги ${steps.value?.roundToLong() ?: "—"} · источник: ${activitySource.ifBlank { "—" }}")
                if (bySourceText.isNotBlank()) append(" · по источникам: ").append(bySourceText)
                if (flags.isNotEmpty()) append(" · ⚠ ").append(flags.joinToString("; "))
            }
        )
    }

    private fun buildDaySummaryObject(
        date: LocalDate,
        aggregates: HealthAggregateReader.DayAggregates,
        stepsTotal: Long?,
        distanceKm: Double?,
        activeCaloriesKcal: Double?,
        totalCaloriesKcal: Double?,
        elevationGainedM: Double?,
        floorsClimbed: Double?,
        sleepSummary: SleepAggregation,
        heartStats: Stats,
        restingHeartRate: Double?,
        spo2Stats: Stats,
        hrvStats: Stats,
        respiratoryStats: Stats,
        vo2Max: Double?,
        skinTempBaselineC: Double?,
        skinDeltaStats: Stats,
        speedStats: Stats,
        stepCadenceStats: Stats,
        cyclingCadenceStats: Stats,
        powerStats: Stats,
        weightKg: Double?,
        workoutRecords: List<ExerciseSessionRecord>,
        sources: Set<String>,
        cumulative: CumulativeDay
    ): JSONObject {
        val dayObject = JSONObject().apply { put("date", date.toString()) }
        val availableFields = linkedSetOf<String>()

        fun putField(key: String, value: Any?) {
            dayObject.put(key, value ?: JSONObject.NULL)
            availableFields += key
        }

        if (aggregates.steps is MetricRead.Available && stepsTotal != null) putField("steps", stepsTotal)
        if (aggregates.distance is MetricRead.Available && distanceKm != null) putField("distanceKm", distanceKm)
        if (aggregates.activeCalories is MetricRead.Available && activeCaloriesKcal != null) putField("activeCaloriesKcal", activeCaloriesKcal)
        if (aggregates.totalCalories is MetricRead.Available && totalCaloriesKcal != null) putField("totalCaloriesKcal", totalCaloriesKcal)
        if (aggregates.elevation is MetricRead.Available && elevationGainedM != null) putField("elevationGainedM", elevationGainedM)
        if (aggregates.floors is MetricRead.Available && floorsClimbed != null) putField("floorsClimbed", floorsClimbed)

        if (isTypeReadable<SleepSessionRecord>() && sleepSummary.sessionCount > 0) {
            putField("sleepHours", sleepSummary.hours)
            putField("deepSleepMinutes", sleepSummary.deepMinutes)
            putField("lightSleepMinutes", sleepSummary.lightMinutes)
            putField("remSleepMinutes", sleepSummary.remMinutes)
            putField("awakeMinutes", sleepSummary.awakeMinutes)
            putField("sleepStart", sleepSummary.start?.toString())
            putField("sleepEnd", sleepSummary.end?.toString())
            putField("sleepSessionCount", sleepSummary.sessionCount)
            putField("sleepStageCount", sleepSummary.stageCount)
            putField("mainSleepHours", sleepSummary.mainHours)
            putField("napCount", sleepSummary.napCount)
            putField("napMinutes", sleepSummary.napMinutes)
        }
        if (isTypeReadable<HeartRateRecord>() && heartStats.count > 0) {
            putField("averageHeartRate", heartStats.average())
            putField("minimumHeartRate", heartStats.min)
            putField("maximumHeartRate", heartStats.max)
            putField("heartRateSamples", heartStats.count)
        }
        if (isTypeReadable<RestingHeartRateRecord>() && restingHeartRate != null) putField("restingHeartRate", restingHeartRate)
        if (isTypeReadable<OxygenSaturationRecord>() && spo2Stats.count > 0) {
            putField("averageSpO2", spo2Stats.average())
            putField("minimumSpO2", spo2Stats.min)
            putField("maximumSpO2", spo2Stats.max)
            putField("spO2Samples", spo2Stats.count)
        }
        if (isTypeReadable<HeartRateVariabilityRmssdRecord>() && hrvStats.count > 0) {
            putField("averageHrvRmssdMs", hrvStats.average())
            putField("minimumHrvRmssdMs", hrvStats.min)
            putField("maximumHrvRmssdMs", hrvStats.max)
            putField("hrvSamples", hrvStats.count)
        }
        if (isTypeReadable<RespiratoryRateRecord>() && respiratoryStats.count > 0) {
            putField("averageRespiratoryRate", respiratoryStats.average())
            putField("minimumRespiratoryRate", respiratoryStats.min)
            putField("maximumRespiratoryRate", respiratoryStats.max)
            putField("respiratorySamples", respiratoryStats.count)
        }
        if (isTypeReadable<Vo2MaxRecord>() && vo2Max != null) putField("vo2Max", vo2Max)
        if (isTypeReadable<SkinTemperatureRecord>() && (skinTempBaselineC != null || skinDeltaStats.count > 0)) {
            putField("skinTempBaselineC", skinTempBaselineC)
            putField("averageSkinTempDeltaC", skinDeltaStats.average())
            putField("minimumSkinTempDeltaC", skinDeltaStats.min)
            putField("maximumSkinTempDeltaC", skinDeltaStats.max)
            putField("skinTempSamples", skinDeltaStats.count)
        }
        if (isTypeReadable<SpeedRecord>() && speedStats.count > 0) {
            putField("averageSpeedKmh", speedStats.average())
            putField("maximumSpeedKmh", speedStats.max)
        }
        if (isTypeReadable<StepsCadenceRecord>() && stepCadenceStats.count > 0) {
            putField("averageStepCadence", stepCadenceStats.average())
            putField("maximumStepCadence", stepCadenceStats.max)
        }
        if (isTypeReadable<CyclingPedalingCadenceRecord>() && cyclingCadenceStats.count > 0) {
            putField("averageCyclingCadence", cyclingCadenceStats.average())
            putField("maximumCyclingCadence", cyclingCadenceStats.max)
        }
        if (isTypeReadable<PowerRecord>() && powerStats.count > 0) {
            putField("averagePowerW", powerStats.average())
            putField("maximumPowerW", powerStats.max)
        }
        if (isTypeReadable<WeightRecord>() && weightKg != null) putField("weightKg", weightKg)
        if (isTypeReadable<ExerciseSessionRecord>() && workoutRecords.isNotEmpty()) {
            putField("workoutCount", workoutRecords.size)
            putField("workoutMinutes", workoutRecords.sumOf { Duration.between(it.startTime, it.endTime).toMinutes() })
        }

        putField("sourcePackages", jsonStringArray(sources))
        cumulative.putQuality(dayObject, availableFields)
        dayObject.put("availableFields", JSONArray(availableFields.toList()))
        return dayObject
    }

    private suspend fun buildWorkoutJson(
        record: ExerciseSessionRecord,
        dayRecords: WorkoutDayRecords,
        dayEnd: Instant,
        sources: MutableSet<String>
    ): JSONObject {
        val start = record.startTime
        val end = record.endTime
        val crossesDayBoundary = end > dayEnd

        // For normal same-day sessions use records already fetched by syncDay. A rare
        // session crossing midnight falls back to a direct range read to preserve the
        // original behavior for the part that is outside the cached day.
        val steps = run {
            val candidate = if (crossesDayBoundary) safeReadAll<StepsRecord>(start, end)
            else dayRecords.steps.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources); r.sumOf { it.count }
        }
        val distance = run {
            val candidate = if (crossesDayBoundary) safeReadAll<DistanceRecord>(start, end)
            else dayRecords.distance.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources); r.sumOf { it.distance.inKilometers }
        }
        val activeCalories = run {
            val candidate = if (crossesDayBoundary) safeReadAll<ActiveCaloriesBurnedRecord>(start, end)
            else dayRecords.activeCalories.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources); r.sumOf { it.energy.inKilocalories }
        }
        val totalCalories = run {
            val candidate = if (crossesDayBoundary) safeReadAll<TotalCaloriesBurnedRecord>(start, end)
            else dayRecords.totalCalories.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources); r.sumOf { it.energy.inKilocalories }
        }
        val heart = run {
            val stats = Stats()
            val candidate = if (crossesDayBoundary) safeReadAll<HeartRateRecord>(start, end)
            else dayRecords.heartRate.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources)
            for (item in r) for (sample in item.samples) if (sample.time >= start && sample.time <= end) stats.add(sample.beatsPerMinute.toDouble())
            stats
        }
        val speed = run {
            val stats = Stats()
            val candidate = if (crossesDayBoundary) safeReadAll<SpeedRecord>(start, end)
            else dayRecords.speed.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources)
            for (item in r) for (sample in item.samples) if (sample.time >= start && sample.time <= end) stats.add(sample.speed.inKilometersPerHour)
            stats
        }
        val stepCadence = run {
            val stats = Stats()
            val candidate = if (crossesDayBoundary) safeReadAll<StepsCadenceRecord>(start, end)
            else dayRecords.stepCadence.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources)
            for (item in r) for (sample in item.samples) if (sample.time >= start && sample.time <= end) stats.add(sample.rate)
            stats
        }
        val cyclingCadence = run {
            val stats = Stats()
            val candidate = if (crossesDayBoundary) safeReadAll<CyclingPedalingCadenceRecord>(start, end)
            else dayRecords.cyclingCadence.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources)
            for (item in r) for (sample in item.samples) if (sample.time >= start && sample.time <= end) stats.add(sample.revolutionsPerMinute)
            stats
        }
        val power = run {
            val stats = Stats()
            val candidate = if (crossesDayBoundary) safeReadAll<PowerRecord>(start, end)
            else dayRecords.power.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources)
            for (item in r) for (sample in item.samples) if (sample.time >= start && sample.time <= end) stats.add(sample.power.inWatts)
            stats
        }
        val elevation = run {
            val candidate = if (crossesDayBoundary) safeReadAll<ElevationGainedRecord>(start, end)
            else dayRecords.elevation.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources); r.sumOf { it.elevation.inMeters }
        }
        val floors = run {
            val candidate = if (crossesDayBoundary) safeReadAll<FloorsClimbedRecord>(start, end)
            else dayRecords.floors.filter { it.startTime < end && it.endTime > start }
            val r = preferBestSource(candidate); addSources(r, sources); r.sumOf { it.floors }
        }

        return JSONObject().apply {
            put("id", stableRecordId(record, "workout|$start|$end|${record.exerciseType}"))
            put("start", start.toString())
            put("end", end.toString())
            put("exerciseType", record.exerciseType)
            put("title", record.title ?: "")
            put("notes", record.notes ?: "")
            put("durationMinutes", Duration.between(start, end).toMinutes())
            put("distanceKm", distance)
            put("steps", steps)
            put("activeCaloriesKcal", activeCalories)
            put("totalCaloriesKcal", totalCalories)
            putNullable("averageHeartRate", heart.average())
            putNullable("minimumHeartRate", heart.min)
            putNullable("maximumHeartRate", heart.max)
            putNullable("averageSpeedKmh", speed.average())
            putNullable("maximumSpeedKmh", speed.max)
            putNullable("averageStepCadence", stepCadence.average())
            putNullable("maximumStepCadence", stepCadence.max)
            putNullable("averageCyclingCadence", cyclingCadence.average())
            putNullable("maximumCyclingCadence", cyclingCadence.max)
            putNullable("averagePowerW", power.average())
            putNullable("maximumPowerW", power.max)
            put("elevationGainedM", elevation)
            put("floorsClimbed", floors)
            put("segmentsJson", JSONArray(record.segments.map { it.toString() }).toString())
            put("lapsJson", JSONArray(record.laps.map { it.toString() }).toString())
            put("routeState", record.exerciseRouteResult.javaClass.simpleName)
            put("sourcePackage", record.sourcePackage())
            put("sourceName", sourceName(record.sourcePackage()))
        }
    }

    private suspend fun requestGoogleHealthSleepRepair(
        endpoint: String,
        token: String,
        date: LocalDate
    ): Boolean {
        val body = JSONObject().apply {
            put("token", token)
            put("action", "googleHealthRepairSleepV1")
            put("schemaVersion", 1)
            put("date", date.toString())
        }
        val response = postBody(endpoint, body) ?: return false
        return response.optBoolean("repaired", false)
    }

    private suspend fun fetchSyncPlan(
        endpoint: String,
        token: String,
        fallbackDays: Int
    ): SyncPlan {
        val body = JSONObject().apply {
            put("token", token)
            put("action", "healthSyncPlanV3")
            put("schemaVersion", 3)
            put("fallbackDays", fallbackDays)
        }
        val response = postBody(endpoint, body)
            ?: error("Dashboard не вернул план синхронизации")
        val startDate = runCatching { LocalDate.parse(response.optString("startDate")) }
            .getOrElse { error("Dashboard вернул некорректную дату старта") }
        val repairDates = response.optJSONArray("repairDates")?.let { array ->
            (0 until array.length()).mapNotNull { runCatching { LocalDate.parse(array.getString(it)) }.getOrNull() }
        }
        return SyncPlan(
            startDate = startDate,
            reason = response.optString("reason", "table"),
            message = response.optString("message", "Dashboard: синхронизация с $startDate"),
            repairDates = repairDates,
            storesHighVolumeRaw = response.optBoolean("storesHighVolumeRaw", true)
        )
    }

    private suspend fun postDeletedRecordIds(
        endpoint: String,
        token: String,
        recordIds: Set<String>
    ): DeletionResult {
        if (recordIds.isEmpty()) return DeletionResult(emptySet(), false)
        var datesUnknown = false

        // Apps Script caps one deletion request at 10k IDs. Use smaller chunks so
        // a large Health Connect change log cannot abort the whole synchronization.
        val result = linkedSetOf<LocalDate>()
        for (chunk in recordIds.toList().chunked(5_000)) {
            val body = JSONObject().apply {
                put("token", token)
                put("action", "healthChangesV3")
                put("schemaVersion", 3)
                put("deletedRecordIds", JSONArray(chunk))
            }
            // An empty response must fail the run: otherwise the change tokens would be
            // committed and these deletions would never be retried.
            val response = postBody(endpoint, body)
                ?: error("Apps Script не подтвердил удаление записей Health Connect")
            if (response.optBoolean("affectedDatesUnknown", false)) datesUnknown = true
            val dates = response.optJSONArray("affectedDates") ?: continue
            for (i in 0 until dates.length()) {
                runCatching { LocalDate.parse(dates.getString(i)) }.getOrNull()?.let(result::add)
            }
        }
        return DeletionResult(result, datesUnknown)
    }

    private data class DeletionResult(val dates: Set<LocalDate>, val datesUnknown: Boolean)

    private suspend fun postHealthPayload(
        endpoint: String,
        token: String,
        syncedAt: String,
        rangeDate: LocalDate,
        days: JSONArray,
        workouts: JSONArray,
        sleepSessions: JSONArray,
        measurements: JSONArray,
        sources: Set<String>,
        dayComplete: Boolean? = null,
        dayFinal: Boolean = false
    ): JSONObject? {
        val body = JSONObject().apply {
            put("token", token)
            put("action", "healthSyncV3")
            put("schemaVersion", 3)
            put("syncedAt", syncedAt)
            put("deviceId", android.os.Build.MODEL ?: "Android")
            put("rangeStart", rangeDate.toString())
            put("rangeEnd", rangeDate.toString())
            put("days", days)
            put("workouts", workouts)
            put("sleepSessions", sleepSessions)
            put("measurements", measurements)
            if (dayComplete != null) put("dayComplete", dayComplete)
            if (dayFinal) put("dayFinal", true)
            put("sources", JSONArray().apply {
                sources.sortedBy { sourcePriority(it) }.forEach { pkg ->
                    put(JSONObject().apply {
                        put("packageName", pkg)
                        put("name", sourceName(pkg))
                        put("priority", sourcePriority(pkg))
                    })
                }
            })
        }
        return postBody(endpoint, body)
    }

    private suspend fun postBody(endpoint: String, body: JSONObject): JSONObject? {
        val action = body.optString("action", "healthSync")
        body.put("runId", runId)
        if (runStartedAtServerMs > 0) body.put("runStartedAt", runStartedAtServerMs)
        val safeEndpoint = EndpointSecurity.requireHttps(endpoint)
        var attempt = 0
        while (true) {
            currentCoroutineContext().ensureActive()
            attempt++
            try {
                SyncDiagnostics.server(context, "Запрос $action, попытка $attempt/$MAX_REQUEST_ATTEMPTS")
                val result = uploadMutex.withLock { CancellableHttp.withConnection(safeEndpoint) { connection ->
                    try {
                        connection.instanceFollowRedirects = true
                        connection.requestMethod = "POST"
                        connection.doOutput = true
                        connection.connectTimeout = 20_000
                        connection.readTimeout = 90_000
                        connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                        connection.outputStream.buffered().use { output ->
                            body.toString().byteInputStream(Charsets.UTF_8).use { input ->
                                input.copyTo(output, 16 * 1024)
                            }
                        }
                        val code = connection.responseCode
                        val response = (if (code in 200..299) connection.inputStream else connection.errorStream)
                            ?.bufferedReader()?.use { it.readText() }.orEmpty()
                        if (code !in 200..299) error("HTTP $code")
                        if (response.isBlank()) return@withConnection null
                        val json = runCatching { JSONObject(response) }.getOrNull()
                        if (json?.optBoolean("ok", true) == false) {
                            val errorCode = json.optString("errorCode")
                            if (errorCode == "ABORTED") throw SyncAbortedException(json.optString("message", "Синхронизация остановлена"))
                            val message = json.optString("message", response)
                            error(if (errorCode.isBlank()) message else "$errorCode: $message")
                        }
                        json
                    } finally {
                        connection.disconnect()
                    }
                } }
                SyncDiagnostics.server(context, "Ответ $action получен", "OK")
                return result
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                val retryable = isRetryableRequestError(error)
                if (!retryable || attempt >= MAX_REQUEST_ATTEMPTS) {
                    SyncDiagnostics.server(
                        context,
                        "$action: ${error.message ?: error.javaClass.simpleName}",
                        "ERROR"
                    )
                    throw error
                }
                val busy = "lock_busy" in (error.message ?: "").lowercase()
                val pauseMs = (if (busy) 3_000L else 1_500L) * attempt
                SyncDiagnostics.server(
                    context,
                    "$action: ${if (busy) error.message else "сеть не ответила"}; повтор через ${pauseMs / 1000.0} с",
                    "WARNING"
                )
                delay(pauseMs)
            }
        }
    }

    private fun isRetryableRequestError(error: Throwable): Boolean {
        val value = (error.message ?: "").lowercase()
        // SocketException covers "Software caused connection abort" / "Connection reset":
        // the network changed under the request (call, Wi-Fi ↔ mobile), not a server verdict.
        return error is java.net.SocketTimeoutException ||
            error is java.net.SocketException ||
            error is java.net.UnknownHostException ||
            error is java.io.EOFException ||
            error is javax.net.ssl.SSLException ||
            "lock_busy" in value ||
            "блокиров" in value ||
            "timeout" in value ||
            "timed out" in value ||
            "http 404" in value ||
            "http 429" in value ||
            Regex("http 5\\d\\d").containsMatchIn(value)
    }

    private fun aggregateSleep(
        records: List<SleepSessionRecord>
    ): SleepAggregation {
        val intervals = records
            .filter { it.startTime < it.endTime }
            .map { SleepInterval(it.startTime, it.endTime) }
            .sortedBy { it.start }

        val stageList = records.flatMap { it.stages }
        if (intervals.isEmpty()) {
            return SleepAggregation(
                hours = null,
                suspicious = false,
                rawHours = 0.0,
                sessionCount = records.size,
                stageCount = stageList.size,
                start = null,
                end = null,
                mainHours = null,
                napCount = 0,
                napMinutes = 0,
                deepMinutes = 0,
                lightMinutes = 0,
                remMinutes = 0,
                awakeMinutes = 0
            )
        }

        val stage = deduplicatedStageTotals(records)
        val rawMillis = intervals.sumOf { Duration.between(it.start, it.end).toMillis() }

        // Union all sleep intervals so overlapping duplicate sessions cannot inflate total sleep.
        val merged = mutableListOf<SleepInterval>()
        var currentStart = intervals.first().start
        var currentEnd = intervals.first().end
        for (interval in intervals.drop(1)) {
            if (!interval.start.isAfter(currentEnd)) {
                if (interval.end > currentEnd) currentEnd = interval.end
            } else {
                merged += SleepInterval(currentStart, currentEnd)
                currentStart = interval.start
                currentEnd = interval.end
            }
        }
        merged += SleepInterval(currentStart, currentEnd)

        val uniqueMillis = merged.sumOf { Duration.between(it.start, it.end).toMillis() }
        val uniqueHours = uniqueMillis / 3_600_000.0
        val suspicious = uniqueHours > MAX_SLEEP_HOURS_PER_DAY

        val main = merged.maxByOrNull { Duration.between(it.start, it.end).toMillis() }
        val naps = merged.filter { it != main }
        val mainHours = main?.let { Duration.between(it.start, it.end).toMillis() / 3_600_000.0 }
        val napMinutes = naps.sumOf { Duration.between(it.start, it.end).toMinutes() }

        return SleepAggregation(
            hours = if (suspicious) null else uniqueHours,
            suspicious = suspicious,
            rawHours = rawMillis / 3_600_000.0,
            sessionCount = records.size,
            stageCount = stageList.size,
            start = main?.start,
            end = main?.end,
            mainHours = mainHours,
            napCount = naps.size,
            napMinutes = napMinutes,
            deepMinutes = stage.deepMinutes,
            lightMinutes = stage.lightMinutes,
            remMinutes = stage.remMinutes,
            awakeMinutes = stage.awakeMinutes
        )
    }

    private fun deduplicatedStageTotals(records: List<SleepSessionRecord>): StageTotals {
        data class Segment(
            val start: Instant,
            val end: Instant,
            val type: Int,
            val priority: Int,
            val source: String
        )
        val segments = records.flatMap { record ->
            val source = record.sourcePackage()
            record.stages.map { stage ->
                Segment(stage.startTime, stage.endTime, stage.stage, sourcePriority(source), source)
            }
        }.filter { it.start < it.end }
        if (segments.isEmpty()) return StageTotals(0, 0, 0, 0)

        val boundaries = segments.flatMap { listOf(it.start, it.end) }.distinct().sorted()
        var deepMillis = 0L
        var lightMillis = 0L
        var remMillis = 0L
        var awakeMillis = 0L
        for (index in 0 until boundaries.lastIndex) {
            val start = boundaries[index]
            val end = boundaries[index + 1]
            if (start >= end) continue
            val chosen = segments.asSequence()
                .filter { it.start < end && it.end > start }
                .minWithOrNull(compareBy<Segment> { it.priority }.thenBy { it.source })
                ?: continue
            val millis = Duration.between(start, end).toMillis().coerceAtLeast(0L)
            when (chosen.type) {
                SleepSessionRecord.STAGE_TYPE_DEEP -> deepMillis += millis
                SleepSessionRecord.STAGE_TYPE_LIGHT -> lightMillis += millis
                SleepSessionRecord.STAGE_TYPE_REM -> remMillis += millis
                SleepSessionRecord.STAGE_TYPE_AWAKE,
                SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
                SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> awakeMillis += millis
            }
        }
        return StageTotals(
            deepMinutes = deepMillis / 60_000L,
            lightMinutes = lightMillis / 60_000L,
            remMinutes = remMillis / 60_000L,
            awakeMinutes = awakeMillis / 60_000L
        )
    }

    private fun stageTotals(
        stages: List<SleepSessionRecord.Stage>,
        rangeStart: Instant,
        rangeEnd: Instant
    ): StageTotals {
        var deepMillis = 0L
        var lightMillis = 0L
        var remMillis = 0L
        var awakeMillis = 0L
        for (stage in stages) {
            val start = maxOf(stage.startTime, rangeStart)
            val end = minOf(stage.endTime, rangeEnd)
            if (start >= end) continue
            val millis = Duration.between(start, end).toMillis().coerceAtLeast(0L)
            when (stage.stage) {
                SleepSessionRecord.STAGE_TYPE_DEEP -> deepMillis += millis
                SleepSessionRecord.STAGE_TYPE_LIGHT -> lightMillis += millis
                SleepSessionRecord.STAGE_TYPE_REM -> remMillis += millis
                SleepSessionRecord.STAGE_TYPE_AWAKE,
                SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED,
                SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> awakeMillis += millis
            }
        }
        return StageTotals(
            deepMinutes = deepMillis / 60_000L,
            lightMinutes = lightMillis / 60_000L,
            remMinutes = remMillis / 60_000L,
            awakeMinutes = awakeMillis / 60_000L
        )
    }

    private fun sleepStageName(stage: Int): String = when (stage) {
        SleepSessionRecord.STAGE_TYPE_AWAKE -> "Awake"
        SleepSessionRecord.STAGE_TYPE_SLEEPING -> "Sleeping"
        SleepSessionRecord.STAGE_TYPE_OUT_OF_BED -> "OutOfBed"
        SleepSessionRecord.STAGE_TYPE_LIGHT -> "Light"
        SleepSessionRecord.STAGE_TYPE_DEEP -> "Deep"
        SleepSessionRecord.STAGE_TYPE_REM -> "REM"
        SleepSessionRecord.STAGE_TYPE_AWAKE_IN_BED -> "AwakeInBed"
        else -> "Unknown"
    }

    private suspend fun readSleepForDay(
        date: LocalDate,
        zone: ZoneId,
        dayStart: Instant,
        dayEnd: Instant,
        wideSleepRecords: List<SleepSessionRecord>,
        endpoint: String,
        token: String,
        onProgress: (String) -> Unit
    ): SleepDayRead {
        onProgress("[$date] Этап 3/8 · читаю сон…")
        val sleepQueryStart = dayStart.minus(Duration.ofHours(24))
        val wideCandidates = wideSleepRecords
            .filter { it.endTime.atZone(zone).toLocalDate() == date }
            .distinctBy { "${it.startTime}|${it.endTime}|${it.sourcePackage()}" }
        val wideSelected = preferBestSource(wideCandidates)

        val rawRecords: List<SleepSessionRecord>
        val records: List<SleepSessionRecord>
        val path: String
        if (wideSelected.isNotEmpty()) {
            rawRecords = wideCandidates
            records = wideSelected
            sleepOriginProbeDiagnostic = "origin probe: не нужен"
            path = "wide-range"
        } else {
            val targeted = readSleepRecordsWithKnownOriginsFallback(sleepQueryStart, dayEnd)
            rawRecords = targeted
            records = preferBestSource(
                targeted
                    .filter { it.endTime.atZone(zone).toLocalDate() == date }
                    .distinctBy { "${it.startTime}|${it.endTime}|${it.sourcePackage()}" }
            )
            path = "targeted-origin-fallback"
        }

        val summary = aggregateSleep(records)
        val sleepSources = rawRecords.asSequence()
            .map { it.sourcePackage() }
            .filter { it.isNotBlank() }
            .distinct()
            .joinToString(", ")
            .ifBlank { "—" }

        onProgress(
            "[$date] Сон · путь $path · raw ${rawRecords.size} · выбрано ${records.size} · " +
                "источники $sleepSources · $sleepOriginProbeDiagnostic · " +
                "${summary.stageCount} стадий · " +
                "${summary.hours?.let { "%.2f".format(it) } ?: "—"} ч"
        )

        val sessions = buildSleepSessionsJson(records)

        if (records.isEmpty() && date.isBefore(LocalDate.now(zone))) {
            onProgress("[$date] Health Connect не вернул сон · проверяю Google Health Cloud fallback…")
            val repaired = runCatching {
                requestGoogleHealthSleepRepair(endpoint, token, date)
            }.getOrElse { error ->
                SyncDiagnostics.server(
                    context,
                    "Google Health sleep repair $date: ${error.message ?: error.javaClass.simpleName}",
                    "WARNING"
                )
                false
            }
            onProgress(
                if (repaired) {
                    "[$date] ✓ Сон восстановлен сервером из Google Health API; локальный день будет перепроверен при следующей синхронизации"
                } else {
                    "[$date] Google Health не восстановил сон; оставляю день на повторное чтение Health Connect"
                }
            )
        }

        return SleepDayRead(
            rawRecords = rawRecords,
            records = records,
            summary = summary,
            sessions = sessions,
            path = path
        )
    }

    private fun buildSleepSessionsJson(records: List<SleepSessionRecord>): JSONArray =
        JSONArray().apply {
            for (record in records) {
                val stageTotals = stageTotals(record.stages, record.startTime, record.endTime)
                put(JSONObject().apply {
                    put("id", stableRecordId(record, "sleep|${record.startTime}|${record.endTime}"))
                    put("start", record.startTime.toString())
                    put("end", record.endTime.toString())
                    put("durationMinutes", Duration.between(record.startTime, record.endTime).toMinutes())
                    put("title", record.title ?: "")
                    put("notes", record.notes ?: "")
                    put("deepSleepMinutes", stageTotals.deepMinutes)
                    put("lightSleepMinutes", stageTotals.lightMinutes)
                    put("remSleepMinutes", stageTotals.remMinutes)
                    put("awakeMinutes", stageTotals.awakeMinutes)
                    put("stageCount", record.stages.size)
                    put("stagesJson", JSONArray().apply {
                        record.stages.forEach { stage ->
                            put(JSONObject().apply {
                                put("start", stage.startTime.toString())
                                put("end", stage.endTime.toString())
                                put("stage", stage.stage)
                                put("stageName", sleepStageName(stage.stage))
                            })
                        }
                    }.toString())
                    put("sourcePackage", record.sourcePackage())
                    put("sourceName", sourceName(record.sourcePackage()))
                })
            }
        }

    private fun <T : Record> preferBestSource(records: List<T>): List<T> {
        if (records.isEmpty()) return emptyList()
        val best = records.asSequence()
            .map { it.sourcePackage() }
            .filter { it.isNotBlank() }
            .distinct()
            .minByOrNull { sourcePriority(it) }
            ?: return records
        return records.filter { it.sourcePackage() == best }
    }

    private fun <T : Record> addSources(records: List<T>, target: MutableSet<String>) {
        records.asSequence().map { it.sourcePackage() }.filter { it.isNotBlank() }.forEach(target::add)
    }

    private fun Record.sourcePackage(): String = metadata.dataOrigin.packageName

    private fun stableRecordId(record: Record, fallback: String): String =
        record.metadata.id.takeIf { it.isNotBlank() } ?: "${record.sourcePackage()}|$fallback"

    private fun measurementId(record: Record, suffix: String): String =
        stableRecordId(record, "${record.javaClass.simpleName}|${record.hashCode()}") + suffix

    private fun sourcePriority(packageName: String): Int =
        HealthSourceCatalog.priority(packageName)

    // Called for every emitted measurement; PackageManager lookups are binder IPC,
    // so resolve each package once per sync.
    private fun sourceName(packageName: String): String =
        sourceNameCache.getOrPut(packageName) { resolveSourceName(packageName) }

    private fun resolveSourceName(packageName: String): String {
        if (packageName.isBlank()) return "Неизвестный источник"
        val installed = runCatching {
            val info = context.packageManager.getApplicationInfo(packageName, 0)
            context.packageManager.getApplicationLabel(info).toString().trim()
        }.getOrNull()
        if (!installed.isNullOrBlank()) return installed

        return HealthSourceCatalog.displayName(packageName)
    }

    private suspend fun exportExtras(
        dayStart: Instant, dayEnd: Instant,
        emit: suspend (String, Instant?, Instant?, Instant?, Any?, String, Record, String) -> Unit
    ) {
        for (type in extraTypes) {
            var page: String? = null
            do {
                val result = client.readRecords(ReadRecordsRequest(
                    recordType = type, timeRangeFilter = TimeRangeFilter.between(dayStart, dayEnd),
                    pageSize = HEALTH_CONNECT_PAGE_SIZE, pageToken = page
                ))
                for (record in result.records) {
                    val start = ExtraMetrics.start(record) ?: continue
                    if (start >= dayStart && start < dayEnd) ExtraMetrics.export(record, emit)
                }
                page = result.pageToken
            } while (!page.isNullOrEmpty())
        }

    }

    private suspend inline fun <reified T : Record> safeReadAll(start: Instant, end: Instant): List<T> =
        readWithRetry(T::class, start, end)

    private suspend fun <T : Record> readWithRetry(
        type: kotlin.reflect.KClass<T>, start: Instant, end: Instant
    ): List<T> {
        var lastError: Exception? = null
        repeat(HEALTH_CONNECT_READ_RETRIES) { attempt ->
            try {
                return readPages(type, start, end, emptySet())
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                if (HealthConnectErrorUtils.isPermissionFailure(error)) {
                    permissionDeniedTypes += (type.qualifiedName ?: type.simpleName ?: "unknown")
                    return emptyList()
                }
                lastError = error
                if (attempt + 1 < HEALTH_CONNECT_READ_RETRIES) {
                    delay(HEALTH_CONNECT_RETRY_BASE_MS * (attempt + 1L))
                }
            }
        }
        throw IllegalStateException(
            "Health Connect: ошибка чтения ${type.simpleName}: ${lastError?.message ?: "неизвестная ошибка"}",
            lastError
        )
    }

    /**
     * Original HealthConnector strategy: one unfiltered read for the whole sleep range.
     * This deliberately avoids per-day DataOrigin filtering because older builds proved that
     * Health Connect may expose imported sleep more reliably in a broad read.
     */
    private suspend fun readSleepRecordsWideRange(
        start: Instant,
        end: Instant
    ): List<SleepSessionRecord> {
        var lastError: Exception? = null
        repeat(HEALTH_CONNECT_READ_RETRIES) { attempt ->
            try {
                return readAll(start, end)
            } catch (error: Exception) {
                if (HealthConnectErrorUtils.isPermissionFailure(error)) {
                    return emptyList()
                }
                lastError = error
                if (attempt + 1 < HEALTH_CONNECT_READ_RETRIES) {
                    delay(HEALTH_CONNECT_RETRY_BASE_MS * (attempt + 1L))
                }
            }
        }
        SyncDiagnostics.server(
            context,
            "Wide sleep scan failed: ${lastError?.message ?: "unknown"}",
            "WARNING"
        )
        return emptyList()
    }

    /**
     * Sleep is special: Google Health is documented to write SleepSession/SleepStage
     * records to Health Connect, and Android recommends a DataOrigin filter when
     * re-reading previously written records after reinstall/migration.
     *
     * Keep this concrete and out of syncDay so the Kotlin compiler does not inline
     * a large generic probe for every record type.
     */
    private suspend fun readSleepRecordsWithKnownOriginsFallback(
        start: Instant,
        end: Instant
    ): List<SleepSessionRecord> {
        val base = safeReadAll<SleepSessionRecord>(start, end)
        if (typeKey<SleepSessionRecord>() in permissionDeniedTypes) {
            sleepOriginProbeDiagnostic = "origin probe: permission denied"
            return base
        }

        val merged = LinkedHashMap<String, SleepSessionRecord>()
        fun merge(records: List<SleepSessionRecord>) {
            records.forEach { record ->
                val key = record.metadata.id.takeIf { it.isNotBlank() }
                    ?: "${record.metadata.dataOrigin.packageName}|${record.startTime}|${record.endTime}"
                merged[key] = record
            }
        }
        merge(base)

        val diagnostics = mutableListOf("all=${base.size}")
        for (origin in HealthSourceCatalog.KNOWN_ORIGINS) {
            try {
                val records = readAll<SleepSessionRecord>(
                    start = start,
                    end = end,
                    dataOriginFilter = setOf(DataOrigin(origin.packageName))
                )
                merge(records)
                diagnostics += "${origin.displayName}=${records.size}"
            } catch (error: Exception) {
                diagnostics += "${origin.displayName}=ERROR(${error.javaClass.simpleName})"
            }
        }

        sleepOriginProbeDiagnostic = "origin probe: " + diagnostics.joinToString("; ")
        return merged.values.toList()
    }

    private inline fun <reified T : Record> typeKey(): String =
        T::class.qualifiedName ?: T::class.simpleName ?: "unknown"

    private inline fun <reified T : Record> isTypeReadable(): Boolean =
        typeKey<T>() !in permissionDeniedTypes

    private fun <T> metricValue(read: MetricRead<T>, sources: MutableSet<String>): T? = when (read) {
        is MetricRead.Available -> {
            sources += read.sourcePackages
            read.value
        }
        is MetricRead.PermissionDenied -> null
    }


    private suspend inline fun <reified T : Record> readAll(
        start: Instant,
        end: Instant,
        dataOriginFilter: Set<DataOrigin> = emptySet()
    ): List<T> = readPages(T::class, start, end, dataOriginFilter)

    private suspend fun <T : Record> readPages(
        type: kotlin.reflect.KClass<T>, start: Instant, end: Instant, dataOriginFilter: Set<DataOrigin>
    ): List<T> {
        val all = ArrayList<T>()
        var pageToken: String? = null
        do {
            val response = client.readRecords(
                ReadRecordsRequest(
                    recordType = type,
                    timeRangeFilter = TimeRangeFilter.between(start, end),
                    dataOriginFilter = dataOriginFilter,
                    pageSize = HEALTH_CONNECT_PAGE_SIZE,
                    pageToken = pageToken
                )
            )
            all.addAll(response.records)
            pageToken = response.pageToken
        } while (!pageToken.isNullOrEmpty())
        return all
    }

    private fun JSONObject.putNullable(key: String, value: Any?) {
        put(key, value ?: JSONObject.NULL)
    }

    private fun jsonStringArray(values: Collection<String>): JSONArray = JSONArray().apply {
        values.forEach { put(it) }
    }

    data class SyncResult(
        val days: Int,
        val workouts: Int,
        val measurements: Int,
        val sources: Int
    )


    private data class SyncPlan(
        val startDate: LocalDate,
        val reason: String,
        val message: String,
        /** null: server without completeness checks (legacy contiguous range). */
        val repairDates: List<LocalDate>? = null,
        val storesHighVolumeRaw: Boolean = true
    )

    private class DayReadDiagnostics {
        private data class Entry(
            val label: String,
            val rawCount: Int,
            val selectedCount: Int,
            val sourcePackages: List<String>,
            val details: String?
        )

        private val entries = mutableListOf<Entry>()

        fun <T : Record> add(
            label: String,
            raw: List<T>,
            selected: List<T> = raw,
            details: String? = null
        ) {
            entries += Entry(
                label = label,
                rawCount = raw.size,
                selectedCount = selected.size,
                sourcePackages = raw.asSequence()
                    .map { it.metadata.dataOrigin.packageName }
                    .filter { it.isNotBlank() }
                    .distinct()
                    .sortedWith(compareBy<String> { HealthSourceCatalog.priority(it) }.thenBy { it })
                    .toList(),
                details = details
            )
        }

        fun render(date: LocalDate, sourceLabel: (String) -> String): String = buildString {
            append("[").append(date).append("] Health Connect · итог чтения")
            if (entries.isEmpty()) {
                append("\n— нет диагностических записей")
                return@buildString
            }
            entries.forEach { entry ->
                append("\n• ").append(entry.label).append(": ")
                append(entry.rawCount)
                if (entry.selectedCount != entry.rawCount) {
                    append(" raw → ").append(entry.selectedCount).append(" выбрано")
                } else {
                    append(" запис.")
                }
                entry.details?.takeIf { it.isNotBlank() }?.let {
                    append(" · ").append(it)
                }
                append(" · origin ")
                if (entry.sourcePackages.isEmpty()) {
                    append("—")
                } else {
                    append(
                        entry.sourcePackages.joinToString(", ") { pkg ->
                            "${sourceLabel(pkg)} [$pkg]"
                        }
                    )
                }
            }
        }
    }

    private class WorkoutDayRecords {
        var steps: List<StepsRecord> = emptyList()
        var distance: List<DistanceRecord> = emptyList()
        var activeCalories: List<ActiveCaloriesBurnedRecord> = emptyList()
        var totalCalories: List<TotalCaloriesBurnedRecord> = emptyList()
        var heartRate: List<HeartRateRecord> = emptyList()
        var speed: List<SpeedRecord> = emptyList()
        var stepCadence: List<StepsCadenceRecord> = emptyList()
        var cyclingCadence: List<CyclingPedalingCadenceRecord> = emptyList()
        var power: List<PowerRecord> = emptyList()
        var elevation: List<ElevationGainedRecord> = emptyList()
        var floors: List<FloorsClimbedRecord> = emptyList()
    }

    private data class SleepDayRead(
        val rawRecords: List<SleepSessionRecord>,
        val records: List<SleepSessionRecord>,
        val summary: SleepAggregation,
        val sessions: JSONArray,
        val path: String
    )

    private data class DayResult(
        val workouts: Int,
        val measurements: Int,
        val sources: Set<String>
    )

    private class Stats {
        var count: Int = 0
            private set
        var min: Double? = null
            private set
        var max: Double? = null
            private set
        private var sum: Double = 0.0

        fun add(value: Double) {
            if (!value.isFinite()) return
            count++
            sum += value
            min = min?.let { kotlin.math.min(it, value) } ?: value
            max = max?.let { kotlin.math.max(it, value) } ?: value
        }

        fun average(): Double? = if (count == 0) null else sum / count
    }

    private class MeasurementBatcher(
        private val maxBatchSize: Int,
        private val sender: suspend (JSONArray) -> Unit
    ) {
        private val pending = ArrayList<JSONObject>(maxBatchSize)
        var totalCount: Int = 0
            private set

        suspend fun add(value: JSONObject) {
            pending += value
            totalCount++
            if (pending.size >= maxBatchSize) flush()
        }

        suspend fun flush() {
            if (pending.isEmpty()) return
            val batch = JSONArray()
            pending.forEach(batch::put)
            sender(batch)
            pending.clear()
        }
    }

    private data class SleepInterval(val start: Instant, val end: Instant)
    private data class StageTotals(
        val deepMinutes: Long,
        val lightMinutes: Long,
        val remMinutes: Long,
        val awakeMinutes: Long
    )

    private data class SleepAggregation(
        val hours: Double?,
        val suspicious: Boolean,
        val rawHours: Double,
        val sessionCount: Int,
        val stageCount: Int,
        val start: Instant?,
        val end: Instant?,
        val mainHours: Double?,
        val napCount: Int,
        val napMinutes: Long,
        val deepMinutes: Long,
        val lightMinutes: Long,
        val remMinutes: Long,
        val awakeMinutes: Long
    ) {
        companion object {
            fun empty() = SleepAggregation(null, false, 0.0, 0, 0, null, null, null, 0, 0, 0, 0, 0, 0)
        }
    }

    companion object {
        private const val MAX_SLEEP_HOURS_PER_DAY = 16.0
        private const val HEALTH_CONNECT_PAGE_SIZE = 200
        private const val MAX_MEASUREMENTS_PER_REQUEST = 2000
        private const val HEALTH_CONNECT_READ_RETRIES = 3
        private const val HEALTH_CONNECT_RETRY_BASE_MS = 750L
        private const val HEALTH_CONNECT_DAY_PAUSE_MS = 1000L
        const val PREF_ACTIVITY_SOURCE_OVERRIDE = "activity_source_override"
        private const val MAX_REQUEST_ATTEMPTS = 6
        private const val DELETION_REREAD_DAYS = 7
        private const val MANUAL_PARALLEL_DAYS = 2
        // Must match RAW_HIGH_VOLUME_TYPES_V1 in apps-script/Code.gs.
        private val HIGH_VOLUME_TYPES = setOf(
            "Steps", "Distance", "ActiveCalories", "TotalCalories",
            "HeartRate", "Speed", "StepCadence", "CyclingCadence", "Power", "SkinTemperatureDelta"
        )
        @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
        private val SYNC_DISPATCHER = Dispatchers.Default.limitedParallelism(1)
    }
}
