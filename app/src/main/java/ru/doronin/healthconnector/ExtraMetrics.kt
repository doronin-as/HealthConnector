@file:OptIn(androidx.health.connect.client.feature.ExperimentalMindfulnessSessionApi::class)

package ru.doronin.healthconnector

import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.*
import androidx.health.connect.client.records.Record
import java.time.Instant
import kotlin.reflect.KClass

internal object ExtraMetrics {
    fun types(client: HealthConnectClient): List<KClass<out Record>> = buildList {
        add(HeightRecord::class)
        add(BodyFatRecord::class)
        add(LeanBodyMassRecord::class)
        add(BoneMassRecord::class)
        add(BodyWaterMassRecord::class)
        add(BasalMetabolicRateRecord::class)
        add(BloodGlucoseRecord::class)
        add(BodyTemperatureRecord::class)
        add(BasalBodyTemperatureRecord::class)
        add(HydrationRecord::class)
        add(WheelchairPushesRecord::class)
        add(MenstruationFlowRecord::class)
        add(OvulationTestRecord::class)
        add(SexualActivityRecord::class)
        add(IntermenstrualBleedingRecord::class)
        add(MenstruationPeriodRecord::class)
        if (client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_MINDFULNESS_SESSION) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE) add(MindfulnessSessionRecord::class)
        if (client.features.getFeatureStatus(HealthConnectFeatures.FEATURE_PLANNED_EXERCISE) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE) add(PlannedExerciseSessionRecord::class)
        add(BloodPressureRecord::class)
        add(CervicalMucusRecord::class)
        add(NutritionRecord::class)
    }

    fun permissions(client: HealthConnectClient) = types(client).map {
        HealthPermission.getReadPermission(it)
    }.toSet()

    suspend fun granted(client: HealthConnectClient): List<KClass<out Record>> {
        val grants = client.permissionController.getGrantedPermissions()
        return types(client).filter { HealthPermission.getReadPermission(it) in grants }
    }

    fun start(r: Record): Instant? = when (r) {
        is HeightRecord -> r.time
        is BodyFatRecord -> r.time
        is LeanBodyMassRecord -> r.time
        is BoneMassRecord -> r.time
        is BodyWaterMassRecord -> r.time
        is BasalMetabolicRateRecord -> r.time
        is BloodGlucoseRecord -> r.time
        is BodyTemperatureRecord -> r.time
        is BasalBodyTemperatureRecord -> r.time
        is HydrationRecord -> r.startTime
        is WheelchairPushesRecord -> r.startTime
        is MenstruationFlowRecord -> r.time
        is OvulationTestRecord -> r.time
        is SexualActivityRecord -> r.time
        is IntermenstrualBleedingRecord -> r.time
        is MenstruationPeriodRecord -> r.startTime
        is MindfulnessSessionRecord -> r.startTime
        is PlannedExerciseSessionRecord -> r.startTime
        is BloodPressureRecord -> r.time
        is CervicalMucusRecord -> r.time
        is NutritionRecord -> r.startTime
        else -> null
    }

    suspend fun export(r: Record, emit: suspend (String, Instant?, Instant?, Instant?, Any?, String, Record, String) -> Unit) {
        when (r) {
            is HeightRecord -> {
                emit("Height", r.time, null, null, r.height.inMeters, "m", r, "|Height")
            }
            is BodyFatRecord -> {
                emit("BodyFat", r.time, null, null, r.percentage.value, "%", r, "|BodyFat")
            }
            is LeanBodyMassRecord -> {
                emit("LeanBodyMass", r.time, null, null, r.mass.inKilograms, "kg", r, "|LeanBodyMass")
            }
            is BoneMassRecord -> {
                emit("BoneMass", r.time, null, null, r.mass.inKilograms, "kg", r, "|BoneMass")
            }
            is BodyWaterMassRecord -> {
                emit("BodyWaterMass", r.time, null, null, r.mass.inKilograms, "kg", r, "|BodyWaterMass")
            }
            is BasalMetabolicRateRecord -> {
                emit("BasalMetabolicRate", r.time, null, null, r.basalMetabolicRate.inKilocaloriesPerDay, "kcal/day", r, "|BasalMetabolicRate")
            }
            is BloodGlucoseRecord -> {
                emit("BloodGlucose", r.time, null, null, r.level.inMillimolesPerLiter, "mmol/L", r, "|BloodGlucose")
            }
            is BodyTemperatureRecord -> {
                emit("BodyTemperature", r.time, null, null, r.temperature.inCelsius, "°C", r, "|BodyTemperature")
            }
            is BasalBodyTemperatureRecord -> {
                emit("BasalBodyTemperature", r.time, null, null, r.temperature.inCelsius, "°C", r, "|BasalBodyTemperature")
            }
            is HydrationRecord -> {
                emit("Hydration", null, r.startTime, r.endTime, r.volume.inMilliliters, "ml", r, "|Hydration")
            }
            is WheelchairPushesRecord -> {
                emit("WheelchairPushes", null, r.startTime, r.endTime, r.count, "count", r, "|WheelchairPushes")
            }
            is MenstruationFlowRecord -> {
                emit("MenstruationFlow", r.time, null, null, r.flow, "code", r, "|MenstruationFlow")
            }
            is OvulationTestRecord -> {
                emit("OvulationTest", r.time, null, null, r.result, "code", r, "|OvulationTest")
            }
            is SexualActivityRecord -> {
                emit("SexualActivity", r.time, null, null, r.protectionUsed, "code", r, "|SexualActivity")
            }
            is IntermenstrualBleedingRecord -> {
                emit("IntermenstrualBleeding", r.time, null, null, 1, "event", r, "|IntermenstrualBleeding")
            }
            is MenstruationPeriodRecord -> {
                emit("MenstruationPeriod", null, r.startTime, r.endTime, 1, "event", r, "|MenstruationPeriod")
            }
            is MindfulnessSessionRecord -> {
                emit("MindfulnessSession", null, r.startTime, r.endTime, r.mindfulnessSessionType, "code", r, "|MindfulnessSession")
            }
            is PlannedExerciseSessionRecord -> {
                emit("PlannedExerciseSession", null, r.startTime, r.endTime, r.exerciseType, "code", r, "|PlannedExerciseSession")
            }
            is BloodPressureRecord -> {
                emit("BloodPressureSystolic", r.time, null, null, r.systolic.inMillimetersOfMercury, "mmHg", r, "|BloodPressureSystolic")
                emit("BloodPressureDiastolic", r.time, null, null, r.diastolic.inMillimetersOfMercury, "mmHg", r, "|BloodPressureDiastolic")
            }
            is CervicalMucusRecord -> {
                emit("CervicalMucusAppearance", r.time, null, null, r.appearance, "code", r, "|CervicalMucusAppearance")
                emit("CervicalMucusSensation", r.time, null, null, r.sensation, "code", r, "|CervicalMucusSensation")
            }
            is NutritionRecord -> {
                emit("NutritionMealType", null, r.startTime, r.endTime, r.mealType, "code", r, "|NutritionMealType")
                r.biotin?.inGrams.let { value -> if (value != null) emit("NutritionBiotin", null, r.startTime, r.endTime, value, "g", r, "|NutritionBiotin") }
                r.caffeine?.inGrams.let { value -> if (value != null) emit("NutritionCaffeine", null, r.startTime, r.endTime, value, "g", r, "|NutritionCaffeine") }
                r.calcium?.inGrams.let { value -> if (value != null) emit("NutritionCalcium", null, r.startTime, r.endTime, value, "g", r, "|NutritionCalcium") }
                r.energy?.inKilocalories.let { value -> if (value != null) emit("NutritionEnergy", null, r.startTime, r.endTime, value, "kcal", r, "|NutritionEnergy") }
                r.energyFromFat?.inKilocalories.let { value -> if (value != null) emit("NutritionEnergyFromFat", null, r.startTime, r.endTime, value, "kcal", r, "|NutritionEnergyFromFat") }
                r.chloride?.inGrams.let { value -> if (value != null) emit("NutritionChloride", null, r.startTime, r.endTime, value, "g", r, "|NutritionChloride") }
                r.cholesterol?.inGrams.let { value -> if (value != null) emit("NutritionCholesterol", null, r.startTime, r.endTime, value, "g", r, "|NutritionCholesterol") }
                r.chromium?.inGrams.let { value -> if (value != null) emit("NutritionChromium", null, r.startTime, r.endTime, value, "g", r, "|NutritionChromium") }
                r.copper?.inGrams.let { value -> if (value != null) emit("NutritionCopper", null, r.startTime, r.endTime, value, "g", r, "|NutritionCopper") }
                r.dietaryFiber?.inGrams.let { value -> if (value != null) emit("NutritionDietaryFiber", null, r.startTime, r.endTime, value, "g", r, "|NutritionDietaryFiber") }
                r.folate?.inGrams.let { value -> if (value != null) emit("NutritionFolate", null, r.startTime, r.endTime, value, "g", r, "|NutritionFolate") }
                r.folicAcid?.inGrams.let { value -> if (value != null) emit("NutritionFolicAcid", null, r.startTime, r.endTime, value, "g", r, "|NutritionFolicAcid") }
                r.iodine?.inGrams.let { value -> if (value != null) emit("NutritionIodine", null, r.startTime, r.endTime, value, "g", r, "|NutritionIodine") }
                r.iron?.inGrams.let { value -> if (value != null) emit("NutritionIron", null, r.startTime, r.endTime, value, "g", r, "|NutritionIron") }
                r.magnesium?.inGrams.let { value -> if (value != null) emit("NutritionMagnesium", null, r.startTime, r.endTime, value, "g", r, "|NutritionMagnesium") }
                r.manganese?.inGrams.let { value -> if (value != null) emit("NutritionManganese", null, r.startTime, r.endTime, value, "g", r, "|NutritionManganese") }
                r.molybdenum?.inGrams.let { value -> if (value != null) emit("NutritionMolybdenum", null, r.startTime, r.endTime, value, "g", r, "|NutritionMolybdenum") }
                r.monounsaturatedFat?.inGrams.let { value -> if (value != null) emit("NutritionMonounsaturatedFat", null, r.startTime, r.endTime, value, "g", r, "|NutritionMonounsaturatedFat") }
                r.niacin?.inGrams.let { value -> if (value != null) emit("NutritionNiacin", null, r.startTime, r.endTime, value, "g", r, "|NutritionNiacin") }
                r.pantothenicAcid?.inGrams.let { value -> if (value != null) emit("NutritionPantothenicAcid", null, r.startTime, r.endTime, value, "g", r, "|NutritionPantothenicAcid") }
                r.phosphorus?.inGrams.let { value -> if (value != null) emit("NutritionPhosphorus", null, r.startTime, r.endTime, value, "g", r, "|NutritionPhosphorus") }
                r.polyunsaturatedFat?.inGrams.let { value -> if (value != null) emit("NutritionPolyunsaturatedFat", null, r.startTime, r.endTime, value, "g", r, "|NutritionPolyunsaturatedFat") }
                r.potassium?.inGrams.let { value -> if (value != null) emit("NutritionPotassium", null, r.startTime, r.endTime, value, "g", r, "|NutritionPotassium") }
                r.protein?.inGrams.let { value -> if (value != null) emit("NutritionProtein", null, r.startTime, r.endTime, value, "g", r, "|NutritionProtein") }
                r.riboflavin?.inGrams.let { value -> if (value != null) emit("NutritionRiboflavin", null, r.startTime, r.endTime, value, "g", r, "|NutritionRiboflavin") }
                r.saturatedFat?.inGrams.let { value -> if (value != null) emit("NutritionSaturatedFat", null, r.startTime, r.endTime, value, "g", r, "|NutritionSaturatedFat") }
                r.selenium?.inGrams.let { value -> if (value != null) emit("NutritionSelenium", null, r.startTime, r.endTime, value, "g", r, "|NutritionSelenium") }
                r.sodium?.inGrams.let { value -> if (value != null) emit("NutritionSodium", null, r.startTime, r.endTime, value, "g", r, "|NutritionSodium") }
                r.sugar?.inGrams.let { value -> if (value != null) emit("NutritionSugar", null, r.startTime, r.endTime, value, "g", r, "|NutritionSugar") }
                r.thiamin?.inGrams.let { value -> if (value != null) emit("NutritionThiamin", null, r.startTime, r.endTime, value, "g", r, "|NutritionThiamin") }
                r.totalCarbohydrate?.inGrams.let { value -> if (value != null) emit("NutritionTotalCarbohydrate", null, r.startTime, r.endTime, value, "g", r, "|NutritionTotalCarbohydrate") }
                r.totalFat?.inGrams.let { value -> if (value != null) emit("NutritionTotalFat", null, r.startTime, r.endTime, value, "g", r, "|NutritionTotalFat") }
                r.transFat?.inGrams.let { value -> if (value != null) emit("NutritionTransFat", null, r.startTime, r.endTime, value, "g", r, "|NutritionTransFat") }
                r.unsaturatedFat?.inGrams.let { value -> if (value != null) emit("NutritionUnsaturatedFat", null, r.startTime, r.endTime, value, "g", r, "|NutritionUnsaturatedFat") }
                r.vitaminA?.inGrams.let { value -> if (value != null) emit("NutritionVitaminA", null, r.startTime, r.endTime, value, "g", r, "|NutritionVitaminA") }
                r.vitaminB12?.inGrams.let { value -> if (value != null) emit("NutritionVitaminB12", null, r.startTime, r.endTime, value, "g", r, "|NutritionVitaminB12") }
                r.vitaminB6?.inGrams.let { value -> if (value != null) emit("NutritionVitaminB6", null, r.startTime, r.endTime, value, "g", r, "|NutritionVitaminB6") }
                r.vitaminC?.inGrams.let { value -> if (value != null) emit("NutritionVitaminC", null, r.startTime, r.endTime, value, "g", r, "|NutritionVitaminC") }
                r.vitaminD?.inGrams.let { value -> if (value != null) emit("NutritionVitaminD", null, r.startTime, r.endTime, value, "g", r, "|NutritionVitaminD") }
                r.vitaminE?.inGrams.let { value -> if (value != null) emit("NutritionVitaminE", null, r.startTime, r.endTime, value, "g", r, "|NutritionVitaminE") }
                r.vitaminK?.inGrams.let { value -> if (value != null) emit("NutritionVitaminK", null, r.startTime, r.endTime, value, "g", r, "|NutritionVitaminK") }
                r.zinc?.inGrams.let { value -> if (value != null) emit("NutritionZinc", null, r.startTime, r.endTime, value, "g", r, "|NutritionZinc") }
            }
            else -> Unit
        }
    }
}
