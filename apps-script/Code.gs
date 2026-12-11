/**
 * Health Dashboard Sync — Google Apps Script endpoint.
 * Health Connect + FatSecret CSV import.
 */

const DEFAULT_SPREADSHEET_ID = '1lb8VInEtXyawXUiNxe47iMebWCLKV7rH3hSuDxF4RwM';
const DAYS_SHEET = 'HC_Дни';
const WORKOUTS_SHEET = 'HC_Тренировки';
const LOG_SHEET = 'HC_Журнал';
const SLEEP_SHEET = 'HC_Сон';
const MEASUREMENTS_SHEET = 'HC_Измерения';
const BODY_COMPOSITION_SHEET = 'HC_Состав_тела';
const BODY_COMPOSITION_HEADERS = [
  'Id', 'Timestamp', 'Date', 'DeviceAddress', 'Model', 'WeightKg', 'ImpedanceOhm',
  'BMI', 'BodyFatPct', 'FatMassKg', 'WaterPct', 'WaterMassKg', 'MuscleMassKg',
  'MusclePct', 'LeanBodyMassKg', 'BoneMassKg', 'VisceralFat', 'ProteinPct',
  'BmrKcal', 'SyncedAt', 'Impedance250Ohm'
];
const DIARY_SHEET = 'Дневник';
const FOOD_TRACKER_SHEET = 'Трекер_питания';
const NUTRITION_SHEET = 'Питание';

const DAY_HEADERS = [
  'Date', 'Steps', 'DistanceKm', 'ActiveCaloriesKcal', 'TotalCaloriesKcal',
  'SleepHours', 'DeepSleepMin', 'LightSleepMin', 'RemSleepMin', 'AwakeMin',
  'AvgHeartRate', 'MinHeartRate', 'MaxHeartRate', 'RestingHeartRate',
  'AvgSpO2', 'MinSpO2', 'WeightKg', 'WorkoutCount', 'WorkoutMinutes',
  'Sources', 'SyncedAt',
  'SleepStart', 'SleepEnd', 'SleepSessionCount', 'SleepStageCount',
  'HeartRateSamples', 'MaxSpO2', 'SpO2Samples',
  'AvgHrvRmssdMs', 'MinHrvRmssdMs', 'MaxHrvRmssdMs', 'HrvSamples',
  'AvgRespiratoryRate', 'MinRespiratoryRate', 'MaxRespiratoryRate', 'RespiratorySamples',
  'Vo2Max', 'SkinTempBaselineC', 'AvgSkinTempDeltaC', 'MinSkinTempDeltaC', 'MaxSkinTempDeltaC', 'SkinTempSamples',
  'ElevationGainedM', 'FloorsClimbed', 'AvgSpeedKmh', 'MaxSpeedKmh',
  'AvgStepCadence', 'MaxStepCadence', 'AvgCyclingCadence', 'MaxCyclingCadence',
  'AvgPowerW', 'MaxPowerW'
];

const EXERCISE_NAMES = {
  "0": "Другая тренировка",
  "2": "Бадминтон",
  "4": "Бейсбол",
  "5": "Баскетбол",
  "8": "Велосипед",
  "9": "Велотренажёр",
  "10": "Интенсивная тренировка",
  "11": "Бокс",
  "13": "Калистеника",
  "14": "Крикет",
  "16": "Танцы",
  "25": "Эллипс",
  "26": "Групповое занятие",
  "27": "Фехтование",
  "28": "Американский футбол",
  "29": "Австралийский футбол",
  "31": "Фрисби",
  "32": "Гольф",
  "33": "Дыхательная практика",
  "34": "Гимнастика",
  "35": "Гандбол",
  "36": "Интервальная тренировка",
  "37": "Поход",
  "38": "Хоккей",
  "39": "Коньки",
  "44": "Единоборства",
  "46": "Гребля веслом",
  "47": "Параплан",
  "48": "Пилатес",
  "50": "Ракетбол",
  "51": "Скалолазание",
  "52": "Хоккей на роликах",
  "53": "Гребля",
  "54": "Гребной тренажёр",
  "55": "Регби",
  "56": "Бег",
  "57": "Беговая дорожка",
  "58": "Парусный спорт",
  "59": "Дайвинг",
  "60": "Катание на коньках или роликах",
  "61": "Лыжи",
  "62": "Сноуборд",
  "63": "Снегоступы",
  "64": "Футбол",
  "65": "Софтбол",
  "66": "Сквош",
  "68": "Подъём по лестнице",
  "69": "Степпер",
  "70": "Силовая тренировка",
  "71": "Растяжка",
  "72": "Сёрфинг",
  "73": "Плавание на открытой воде",
  "74": "Плавание в бассейне",
  "75": "Настольный теннис",
  "76": "Теннис",
  "78": "Волейбол",
  "79": "Ходьба",
  "80": "Водное поло",
  "81": "Тяжёлая атлетика",
  "82": "Кресло-коляска",
  "83": "Йога"
};

function exerciseName_(code) {
  return Object.prototype.hasOwnProperty.call(EXERCISE_NAMES, code)
    ? EXERCISE_NAMES[code] : 'Неизвестный вид (' + Number(code) + ')';
}

// Live views follow edits and deletions in the canonical session table.
function workoutViews_(book, sheet, rows) {
  if (sheet.archiveOnly || !rows.length) return;
  for (const code of new Set(rows.map(row => Number(row[3])).filter(Number.isSafeInteger))) {
    const name = 'HC_Спорт_' + code + '_' + exerciseName_(code);
    const existing = book.getSheetByName(name);
    const view = existing || ensureSheet_(book, name, WORKOUT_HEADERS);
    const needed = sheet.getLastRow();
    if (view.getMaxRows() < needed) view.insertRowsAfter(view.getMaxRows(), needed - view.getMaxRows());
    if (existing) continue;
    const locale = book.getSpreadsheetLocale().replace('_', '-');
    const sep = (1.1).toLocaleString(locale).includes(',') ? ';' : ',';
    const source = "'" + WORKOUTS_SHEET + "'!";
    view.getRange(2, 1).setFormula('=IFNA(FILTER(' + source + 'A2:AE' + sep +
      source + 'D2:D=' + code + sep + source + 'A2:A<>"")' + sep + '"")');
  }
}

const WORKOUT_HEADERS = [
  'Id', 'Start', 'End', 'ExerciseType', 'Title', 'DurationMin', 'SourcePackage', 'SyncedAt',
  'Notes', 'DistanceKm', 'Steps', 'ActiveCaloriesKcal', 'TotalCaloriesKcal',
  'AvgHeartRate', 'MinHeartRate', 'MaxHeartRate', 'AvgSpeedKmh', 'MaxSpeedKmh',
  'AvgStepCadence', 'MaxStepCadence', 'AvgCyclingCadence', 'MaxCyclingCadence',
  'AvgPowerW', 'MaxPowerW', 'ElevationGainedM', 'FloorsClimbed',
  'SegmentsJson', 'LapsJson', 'RouteState', 'SourceName', 'ExerciseName'
];

const SLEEP_HEADERS = [
  'Id', 'Start', 'End', 'DurationMin', 'Title', 'Notes',
  'DeepSleepMin', 'LightSleepMin', 'RemSleepMin', 'AwakeMin', 'StageCount',
  'StagesJson', 'SourcePackage', 'SourceName', 'SyncedAt'
];

const MEASUREMENT_HEADERS = [
  'Id', 'Time', 'Start', 'End', 'Type', 'Value', 'Unit',
  'SourcePackage', 'SourceName', 'SyncedAt', 'Samples', 'Min', 'Max'
];

const LOG_HEADERS = [
  'Timestamp', 'DeviceId', 'RangeStart', 'RangeEnd', 'Days', 'Workouts',
  'Status', 'Message'
];

const FOOD_TRACKER_HEADERS = [
  'Дата', 'Прием', 'Белок', 'Углеводы', 'Жиры', 'Калории', 'Еда', 'Статус', 'Комментарий'
];

const NUTRITION_HEADERS = ['Дата', 'Белок', 'Углеводы', 'Жиры', 'Калории'];
const FATSECRET_COL = Object.freeze({ KCAL: 1, FAT: 2, CARBS: 4, PROTEIN: 7 });
const MEALS = new Set(['Завтрак', 'Обед', 'Полдник', 'Ужин', 'Перекус/Другое']);
const MEAL_ALIASES = Object.freeze({
  'Breakfast': 'Завтрак',
  'Lunch': 'Обед',
  'Afternoon Snack': 'Полдник',
  'Dinner': 'Ужин',
  'Snacks/Other': 'Перекус/Другое'
});
const IMPORT_STATUS = 'FatSecret CSV';
const KCAL_TOLERANCE = 2;
const MACRO_TOLERANCE = 0.2;

function setup() {
  const properties = PropertiesService.getScriptProperties();
  if (!properties.getProperty('SPREADSHEET_ID')) {
    properties.setProperty('SPREADSHEET_ID', DEFAULT_SPREADSHEET_ID);
  }
  let tokenCreated = false;
  if (!properties.getProperty('API_TOKEN')) {
    const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    properties.setProperty('API_TOKEN', token);
    tokenCreated = true;
  }
  const spreadsheet = getSpreadsheet_();
  ensureSheet_(spreadsheet, DAYS_SHEET, DAY_HEADERS);
  ensureSheet_(spreadsheet, WORKOUTS_SHEET, WORKOUT_HEADERS);
  ensureSheet_(spreadsheet, LOG_SHEET, LOG_HEADERS);
  ensureSheet_(spreadsheet, SLEEP_SHEET, SLEEP_HEADERS);
  ensureSheet_(spreadsheet, MEASUREMENTS_SHEET, MEASUREMENT_HEADERS);
  ensureSheet_(spreadsheet, BODY_COMPOSITION_SHEET, BODY_COMPOSITION_HEADERS);

  const result = {
    spreadsheetId: properties.getProperty('SPREADSHEET_ID'),
    tokenConfigured: Boolean(properties.getProperty('API_TOKEN')),
    tokenCreated: tokenCreated
  };
  console.log(JSON.stringify(result));
  return result;
}

function doGet(e) {
  if (e && e.parameter && e.parameter.fitbit === 'callback') {
    return fitbitHandleOAuthCallbackV1_(e);
  }
  if (googleHealthIsOAuthCallbackV1_(e)) {
    return googleHealthHandleOAuthCallbackV1_(e);
  }
  return json_({
    ok: true,
    service: 'Health Dashboard Sync',
    schemaVersion: 4,
    archiveProtocol: 'healthArchiveV4',
    rawStorage: rawFilesReadyV4_(),
    rawArchive: (() => {
      // Progress only (no health data): lets the deploy check report the automatic archive.
      try { const s = rawArchiveStatusV4_(); return { state: s.state || '', remaining: s.remaining, archivedRows: s.archivedRows || 0, lastError: s.lastError || '' }; }
      catch (_) { return null; }
    })(),
    time: new Date().toISOString(),
    googleHealth: googleHealthStatusV1_(),
    fitbitLegacy: fitbitStatusV1_()
  });
}

function doPost(e) {
  // Authentication and control actions happen BEFORE the script lock: status and abort
  // must answer even while a long request or a trigger holds the lock.
  let payload;
  try {
    payload = JSON.parse((e.postData && e.postData.contents) || '{}');
    if (!payload || typeof payload !== 'object') throw new Error('Пустой JSON');
    const expectedToken = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
    if (!expectedToken || !constantTimeTokenEquals_(payload.token, expectedToken)) {
      throw new Error('Неверный API-токен');
    }
  } catch (error) {
    const message = String(error && error.message || error);
    return json_({ ok: false, error: message, message: message });
  }
  if (payload.action === 'serverStatusV1') return json_(serverStatusV1_());
  if (payload.action === 'abortSyncV1') return json_(abortSyncV1_(payload));
  if (isAbortedRunV1_(payload)) {
    return json_({ ok: false, errorCode: 'ABORTED', message: 'Синхронизация остановлена пользователем' });
  }

  // Only authenticated phone traffic can defer new maintenance jobs. Never
  // interrupt a current write or change the user's persistent pause switch.
  if (['healthSyncPlanV3', 'healthSyncV3', 'healthChangesV3', 'fatsecretCsv', 'bodyCompositionV1'].includes(payload.action)) {
    try { PropertiesService.getScriptProperties().setProperty('PHONE_PRIORITY_UNTIL', String(Date.now() + 120000)); }
    catch (_) { // A quota error must not prevent the actual upload.
    }
  }
  const lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(LOCK_WAIT_MS_V1)) {
      const holder = activeHolderTextV1_();
      return json_({
        ok: false,
        errorCode: 'LOCK_BUSY',
        holder: holder,
        error: 'Сервер занят: ' + holder,
        message: 'Сервер занят: ' + holder + '. Приложение повторит запрос автоматически.'
      });
    }
    markLockHolderV1_(payload.action || 'healthSync', payload.runId, payload.deviceId);

    const spreadsheet = getSpreadsheet_();
    // Cheap, throttled: starts the automatic archive when HC_Измерения is large.
    try { ensureRawArchiveScheduledV4_(spreadsheet, ''); } catch (_) {}
    const logSheet = ensureSheet_(spreadsheet, LOG_SHEET, LOG_HEADERS);

    if (payload.action === 'fatsecretCsv') {
      return json_(importFatSecretCsv_(spreadsheet, logSheet, payload));
    }
    if (payload.action === 'healthChangesV3') {
      return json_(handleHealthChangesV3_(spreadsheet, logSheet, payload));
    }
    if (payload.action === 'healthSyncPlanV3') {
      return json_(getHealthSyncPlanV3_(spreadsheet, payload));
    }
    if (payload.action === 'dashboardSnapshotV1') {
      return json_(getDashboardSnapshotV1_(spreadsheet));
    }
    if (payload.action === 'googleHealthStatusV1') {
      return json_({ ok: true, status: googleHealthStatusV1_() });
    }
    if (payload.action === 'googleHealthConfigureV1') {
      return json_(configureGoogleHealthOAuthV1_(payload.clientId, payload.clientSecret));
    }
    if (payload.action === 'googleHealthAuthorizationUrlV1') {
      return json_({
        ok: true,
        authorizationUrl: getGoogleHealthAuthorizationUrlV1_(),
        status: googleHealthStatusV1_()
      });
    }
    if (payload.action === 'googleHealthRepairSleepV1') {
      return json_(googleHealthRepairSleepV1_(spreadsheet, logSheet, payload));
    }
    if (payload.action === 'fitbitCloudStatusV1') {
      return json_({ ok: true, status: fitbitStatusV1_() });
    }
    if (payload.action === 'fitbitCloudConfigureV1') {
      return json_(configureFitbitOAuthV1(payload.clientId, payload.clientSecret));
    }
    if (payload.action === 'fitbitCloudAuthorizationUrlV1') {
      return json_({
        ok: true,
        authorizationUrl: getFitbitAuthorizationUrlV1(),
        status: fitbitStatusV1_()
      });
    }
    if (payload.action === 'fitbitRepairSleepV1') {
      return json_(fitbitRepairSleepV1_(spreadsheet, logSheet, payload));
    }
    if (payload.action === 'energyBalanceV1') {
      return json_(energyBalanceV1_(spreadsheet, payload));
    }
    if (payload.action === 'hydrationV1') {
      return json_(importHydrationV1_(spreadsheet, payload));
    }
    if (payload.action === 'wellbeingV1') {
      return json_(importWellbeingV1_(spreadsheet, payload));
    }
    if (payload.action === 'bodyCompositionV1') {
      return json_(importBodyCompositionV1_(spreadsheet, logSheet, payload));
    }

    // The V4 raw-file writer is independent of legacy migration and activation.
    // It never touches the raw measurement/workout/sleep worksheets.
    if (payload.action === 'healthArchiveV4') {
      validateHealthPayload_(payload);
      if (payload.days.length) throw new Error('healthArchiveV4 не принимает суточные сводки');
      return json_(importHealthArchiveFilesV4_(spreadsheet, payload));
    }

    validateHealthPayload_(payload);
    if (payload.action === 'healthSyncV3') {
      // Backward compatibility: currently installed Android clients still upload
      // detailed records with V3. Never route those records into the full Sheets
      // grid; put them in the same verified private files as healthArchiveV4.
      return json_(importHealthPayloadV3WithFiles_(spreadsheet, logSheet, payload));
    }
    return json_(importHealthPayload_(spreadsheet, logSheet, payload));
  } catch (error) {
    const workbookFull = isWorkbookCellLimitError_(error);
    try {
      const spreadsheet = getSpreadsheet_();
      if (workbookFull) ensureRawArchiveScheduledV4_(spreadsheet, 'workbook-full');
      const logSheet = ensureSheet_(spreadsheet, LOG_SHEET, LOG_HEADERS);
      logSheet.appendRow([new Date(), '', '', '', 0, 0, 'ERROR', String(error)]);
    } catch (_) {}
    const message = workbookFull
      ? 'В таблице закончилось место (лимит 10 млн ячеек Google Sheets). Запущена автоархивация HC_Измерения на Google Drive; приложение повторит запрос.'
      : String(error && error.message || error);
    return json_({ ok: false, errorCode: workbookFull ? 'WORKBOOK_FULL' : '', error: message, message: message });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function constantTimeTokenEquals_(actual, expected) {
  const actualText = String(actual == null ? '' : actual);
  const expectedText = String(expected == null ? '' : expected);
  if (!expectedText || actualText.length !== expectedText.length) return false;

  // Compare fixed-size HMAC digests without an early exit. The expected token
  // itself never becomes an observable comparison prefix.
  const marker = 'HealthConnector API token verification v1';
  const actualDigest = Utilities.computeHmacSha256Signature(marker, actualText);
  const expectedDigest = Utilities.computeHmacSha256Signature(marker, expectedText);
  let diff = 0;
  for (let i = 0; i < expectedDigest.length; i++) {
    diff |= (actualDigest[i] & 0xff) ^ (expectedDigest[i] & 0xff);
  }
  return diff === 0;
}

/**
 * Google Sheets interprets external text beginning with =, +, - or @ as a
 * formula. Prefixing an apostrophe forces literal text while keeping the
 * displayed value readable. Apply this at the final write boundary.
 */
function sheetSafeExternalText_(value) {
  const text = String(value == null ? '' : value);
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

function getDashboardSnapshotV1_(spreadsheet) {
  const tz = spreadsheet.getSpreadsheetTimeZone();
  return {
    ok: true,
    schemaVersion: 1,
    fetchedAt: new Date().toISOString(),
    dashboardUrl: spreadsheet.getUrl(),
    profile: getDashboardProfileV1_(spreadsheet, tz),
    summary: getDashboardLatestDayV1_(spreadsheet, tz),
    devices: getDashboardDevicesV1_(spreadsheet, tz)
  };
}

function getDashboardProfileV1_(spreadsheet, tz) {
  const sheet = spreadsheet.getSheetByName('Профиль');
  if (!sheet || sheet.getLastRow() < 1) {
    return { heightCm: null, birthDate: null, sex: null, foundFields: [] };
  }
  const rows = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 200), 2).getValues();
  const map = new Map();
  rows.forEach(row => {
    const key = String(row[0] == null ? '' : row[0]).trim().toLowerCase();
    if (key) map.set(key, row[1]);
  });
  function pick(keys) {
    for (const key of keys) {
      if (map.has(key.toLowerCase())) return map.get(key.toLowerCase());
    }
    return null;
  }
  const height = dashboardNumberV1_(pick(['Рост, см', 'Рост', 'Height, cm', 'Height']));
  const birthDate = dashboardDateV1_(pick(['Дата рождения', 'День рождения', 'Birth date', 'Birthday']), tz);
  const rawSex = String(pick(['Пол', 'Sex', 'Gender']) || '').trim().toLowerCase();
  let sex = null;
  if (['мужской', 'муж', 'м', 'male', 'man'].includes(rawSex)) sex = 'male';
  if (['женский', 'жен', 'ж', 'female', 'woman'].includes(rawSex)) sex = 'female';
  const foundFields = [];
  if (height != null) foundFields.push('heightCm');
  if (birthDate) foundFields.push('birthDate');
  if (sex) foundFields.push('sex');
  return { heightCm: height, birthDate: birthDate, sex: sex, foundFields: foundFields };
}

function getDashboardLatestDayV1_(spreadsheet, tz) {
  const sheet = ensureSheet_(spreadsheet, DAYS_SHEET, DAY_HEADERS_V3);
  if (sheet.getLastRow() < 2) return {};
  const width = Math.min(sheet.getLastColumn(), DAY_HEADERS_V3.length);
  const headers = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  const count = Math.min(sheet.getLastRow() - 1, 120);
  const start = sheet.getLastRow() - count + 1;
  const rows = sheet.getRange(start, 1, count, width).getValues();
  const dateIndex = headers.indexOf('Date');
  const sleepIndex = headers.indexOf('SleepHours');
  const mainSleepIndex = headers.indexOf('MainSleepHours');

  let best = null;
  let bestDate = '';
  let latestSleep = null;
  let latestSleepDate = '';

  rows.forEach(row => {
    const date = dateIndex >= 0 ? normalizeDateWithTz_(row[dateIndex], tz) : '';
    if (!date) return;

    if (date >= bestDate) {
      bestDate = date;
      best = row;
    }

    const sleepHours = sleepIndex >= 0 ? dashboardNumberV1_(row[sleepIndex]) : null;
    const mainSleepHours = mainSleepIndex >= 0 ? dashboardNumberV1_(row[mainSleepIndex]) : null;
    const hasUsefulSleep =
      (sleepHours != null && sleepHours > 0) ||
      (mainSleepHours != null && mainSleepHours > 0);
    if (hasUsefulSleep && date >= latestSleepDate) {
      latestSleepDate = date;
      latestSleep = row;
    }
  });

  if (!best) return {};

  function valueFrom(row, name) {
    if (!row) return null;
    const index = headers.indexOf(name);
    if (index < 0) return null;
    const raw = row[index];
    return raw === '' || raw === null || raw === undefined ? null : raw;
  }

  const sleepRow = latestSleep || best;
  return {
    date: bestDate,
    steps: dashboardNumberV1_(valueFrom(best, 'Steps')),
    weightKg: dashboardNumberV1_(valueFrom(best, 'WeightKg')),
    sleepDate: latestSleep ? latestSleepDate : null,
    sleepHours: dashboardNumberV1_(valueFrom(sleepRow, 'SleepHours')),
    mainSleepHours: dashboardNumberV1_(valueFrom(sleepRow, 'MainSleepHours')),
    restingHeartRate: dashboardNumberV1_(valueFrom(best, 'RestingHeartRate')),
    averageHeartRate: dashboardNumberV1_(valueFrom(best, 'AvgHeartRate')),
    averageSpO2: dashboardNumberV1_(valueFrom(best, 'AvgSpO2')),
    activeCaloriesKcal: dashboardNumberV1_(valueFrom(best, 'ActiveCaloriesKcal')),
    workoutCount: dashboardNumberV1_(valueFrom(best, 'WorkoutCount')),
    syncedAt: dashboardIsoV1_(valueFrom(best, 'SyncedAt'))
  };
}

function getDashboardDevicesV1_(spreadsheet, tz) {
  const devices = new Map();
  if (!driveArchiveEnabledV1_()) {
    dashboardCollectSourcesV1_(spreadsheet.getSheetByName(MEASUREMENTS_SHEET), 'Измерения', devices, 2500);
    dashboardCollectSourcesV1_(spreadsheet.getSheetByName(SLEEP_SHEET), 'Сон', devices, 800);
    dashboardCollectSourcesV1_(spreadsheet.getSheetByName(WORKOUTS_SHEET), 'Тренировки', devices, 800);
  }

  const scale = driveArchiveEnabledV1_() ? null : spreadsheet.getSheetByName(BODY_COMPOSITION_SHEET);
  if (scale && scale.getLastRow() >= 2) {
    const width = Math.min(scale.getLastColumn(), BODY_COMPOSITION_HEADERS.length);
    const headers = scale.getRange(1, 1, 1, width).getDisplayValues()[0];
    const count = Math.min(scale.getLastRow() - 1, 100);
    const rows = scale.getRange(scale.getLastRow() - count + 1, 1, count, width).getValues();
    const addressIndex = headers.indexOf('DeviceAddress');
    const modelIndex = headers.indexOf('Model');
    const seenIndex = headers.indexOf('SyncedAt');
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const address = addressIndex >= 0 ? String(row[addressIndex] || '').trim() : '';
      const model = modelIndex >= 0 ? String(row[modelIndex] || '').trim() : '';
      const key = 'scale|' + (address || model || 'XMTZC05HM');
      if (!devices.has(key)) {
        devices.set(key, {
          type: 'Умные весы',
          name: model === 'XMTZC05HM' || !model ? 'Xiaomi Mi Body Composition Scale 2' : model,
          packageName: null,
          address: address || null,
          lastSeen: seenIndex >= 0 ? dashboardIsoV1_(row[seenIndex]) : null
        });
      }
    }
  }

  // If raw tables are still empty, expose source packages from the latest daily row.
  if (devices.size === 0) {
    const days = spreadsheet.getSheetByName(DAYS_SHEET);
    if (days && days.getLastRow() >= 2) {
      const headers = days.getRange(1, 1, 1, days.getLastColumn()).getDisplayValues()[0];
      const sourceIndex = headers.indexOf('Sources');
      if (sourceIndex >= 0) {
        const text = String(days.getRange(days.getLastRow(), sourceIndex + 1).getDisplayValue() || '');
        text.split(',').map(x => x.trim()).filter(Boolean).forEach(pkg => {
          devices.set('source|' + pkg, { type: 'Health Connect источник', name: pkg, packageName: pkg, address: null, lastSeen: null });
        });
      }
    }
  }
  return Array.from(devices.values()).slice(0, 16);
}

function dashboardCollectSourcesV1_(sheet, type, devices, maxRows) {
  if (!sheet || sheet.getLastRow() < 2) return;
  const width = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  const packageIndex = headers.indexOf('SourcePackage');
  const nameIndex = headers.indexOf('SourceName');
  const timeIndexes = ['SyncedAt', 'Time', 'Start', 'End'].map(name => headers.indexOf(name)).filter(index => index >= 0);
  if (packageIndex < 0 && nameIndex < 0) return;
  const count = Math.min(sheet.getLastRow() - 1, maxRows);
  const rows = sheet.getRange(sheet.getLastRow() - count + 1, 1, count, width).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    const pkg = packageIndex >= 0 ? String(row[packageIndex] || '').trim() : '';
    const name = nameIndex >= 0 ? String(row[nameIndex] || '').trim() : '';
    if (!pkg && !name) continue;
    const key = 'hc|' + pkg + '|' + name;
    if (devices.has(key)) continue;
    let lastSeen = null;
    for (const index of timeIndexes) {
      if (row[index]) { lastSeen = dashboardIsoV1_(row[index]); break; }
    }
    devices.set(key, {
      type: 'Health Connect · ' + type,
      name: name || pkg,
      packageName: pkg || null,
      address: null,
      lastSeen: lastSeen
    });
    if (devices.size >= 16) return;
  }
}

function dashboardNumberV1_(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const number = Number(String(value).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

function dashboardDateV1_(value, tz) {
  if (value instanceof Date && !isNaN(value)) return Utilities.formatDate(value, tz, 'yyyy-MM-dd');
  const text = String(value == null ? '' : value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  let match = text.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return null;
}

function dashboardIsoV1_(value) {
  if (value instanceof Date && !isNaN(value)) return value.toISOString();
  const text = String(value == null ? '' : value).trim();
  return text || null;
}

function importBodyCompositionV1_(spreadsheet, logSheet, payload) {
  const m = payload && payload.measurement;
  if (!m || typeof m !== 'object') throw new Error('Нет measurement');
  const id = String(m.id || '');
  const date = String(m.date || '');
  const weight = Number(m.weightKg);
  if (!id) throw new Error('Нет id измерения весов');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Некорректная дата измерения весов');
  if (!Number.isFinite(weight) || weight < 5 || weight > 250) throw new Error('Некорректный вес');

  assertMeasurementsWritableV1_();
  const syncedAt = new Date().toISOString();
  const sheet = ensureSheet_(spreadsheet, BODY_COMPOSITION_SHEET, BODY_COMPOSITION_HEADERS);
  const s400 = m.model === 'MJTZC01YM';
  const model = s400 ? 'MJTZC01YM' : 'XMTZC05HM';
  const label = s400 ? 'Xiaomi Body Composition Scale S400' : 'Xiaomi Mi Body Composition Scale 2';
  const row = [[
    id,
    nullable_(m.measuredAt),
    date,
    sheetSafeExternalText_(m.deviceAddress || ''),
    model,
    weight,
    nullable_(m.impedanceOhm),
    nullable_(m.bmi),
    nullable_(m.bodyFatPercent),
    nullable_(m.fatMassKg),
    nullable_(m.waterPercent),
    nullable_(m.waterMassKg),
    nullable_(m.muscleMassKg),
    nullable_(m.musclePercent),
    nullable_(m.leanBodyMassKg),
    nullable_(m.boneMassKg),
    nullable_(m.visceralFat),
    nullable_(m.proteinPercent),
    nullable_(m.basalMetabolicRateKcal),
    syncedAt,
    s400 ? nullable_(m.impedance250Ohm) : null
  ]];
  upsertByKey_(sheet, row, 1);

  // Keep the existing Dashboard weight field current without marking the entire day complete.
  const daysSheet = ensureSheet_(spreadsheet, DAYS_SHEET, DAY_HEADERS_V3);
  upsertDayObjectsPartialV3_(daysSheet, [{
    date: date,
    weightKg: weight,
    sourcePackages: ['Xiaomi Scale ' + model]
  }], syncedAt, spreadsheet.getSpreadsheetTimeZone());

  // Also expose the raw weight in the generic measurements table.
  const measurementsSheet = ensureSheet_(spreadsheet, MEASUREMENTS_SHEET, MEASUREMENT_HEADERS);
  upsertByKey_(measurementsSheet, [[
    'scale-weight|' + id,
    nullable_(m.measuredAt),
    '', '', 'Weight', weight, 'kg',
    'xiaomi.scale.' + model.toLowerCase(), label, syncedAt
  ]], 1);

  logSheet.appendRow([
    new Date(), sheetSafeExternalText_(m.deviceAddress || ''), date, date, 1, 0, 'OK',
    'Весы ' + model + ': ' + weight + ' кг' + (m.bodyFatPercent != null ? '; жир ' + m.bodyFatPercent + '%' : '')
  ]);

  return { ok: true, id: id, date: date, weightKg: weight, message: 'Измерение весов сохранено' };
}

function validateHealthPayload_(payload) {
  if (!Array.isArray(payload.days)) throw new Error('Поле days должно быть массивом');
  if (!Array.isArray(payload.workouts)) throw new Error('Поле workouts должно быть массивом');
  if (payload.sleepSessions != null && !Array.isArray(payload.sleepSessions)) throw new Error('Поле sleepSessions должно быть массивом');
  if (payload.measurements != null && !Array.isArray(payload.measurements)) throw new Error('Поле measurements должно быть массивом');
  if (payload.days.length > 31) throw new Error('Слишком большой диапазон дней');
  if (payload.workouts.length > 5000) throw new Error('Слишком много тренировок');
  if ((payload.sleepSessions || []).length > 5000) throw new Error('Слишком много сессий сна');
  if ((payload.measurements || []).length > 250000) throw new Error('Слишком много сырых измерений');
}

function importHealthPayload_(spreadsheet, logSheet, payload) {
  const daysSheet = ensureSheet_(spreadsheet, DAYS_SHEET, DAY_HEADERS);
  const workoutsSheet = ensureSheet_(spreadsheet, WORKOUTS_SHEET, WORKOUT_HEADERS);
  const sleepSheet = ensureSheet_(spreadsheet, SLEEP_SHEET, SLEEP_HEADERS);
  const measurementsSheet = ensureSheet_(spreadsheet, MEASUREMENTS_SHEET, MEASUREMENT_HEADERS);

  const syncedAt = payload.syncedAt || new Date().toISOString();
  const dayRows = (payload.days || []).map(d => [
    d.date, nullable_(d.steps), nullable_(d.distanceKm),
    nullable_(d.activeCaloriesKcal), nullable_(d.totalCaloriesKcal),
    nullable_(d.sleepHours), nullable_(d.deepSleepMinutes), nullable_(d.lightSleepMinutes),
    nullable_(d.remSleepMinutes), nullable_(d.awakeMinutes), nullable_(d.averageHeartRate),
    nullable_(d.minimumHeartRate), nullable_(d.maximumHeartRate), nullable_(d.restingHeartRate),
    nullable_(d.averageSpO2), nullable_(d.minimumSpO2), nullable_(d.weightKg),
    Number(d.workoutCount || 0), Number(d.workoutMinutes || 0),
    Array.isArray(d.sourcePackages) ? d.sourcePackages.join(', ') : '', syncedAt,
    nullable_(d.sleepStart), nullable_(d.sleepEnd), nullable_(d.sleepSessionCount), nullable_(d.sleepStageCount),
    nullable_(d.heartRateSamples), nullable_(d.maximumSpO2), nullable_(d.spO2Samples),
    nullable_(d.averageHrvRmssdMs), nullable_(d.minimumHrvRmssdMs), nullable_(d.maximumHrvRmssdMs), nullable_(d.hrvSamples),
    nullable_(d.averageRespiratoryRate), nullable_(d.minimumRespiratoryRate), nullable_(d.maximumRespiratoryRate), nullable_(d.respiratorySamples),
    nullable_(d.vo2Max), nullable_(d.skinTempBaselineC), nullable_(d.averageSkinTempDeltaC),
    nullable_(d.minimumSkinTempDeltaC), nullable_(d.maximumSkinTempDeltaC), nullable_(d.skinTempSamples),
    nullable_(d.elevationGainedM), nullable_(d.floorsClimbed), nullable_(d.averageSpeedKmh), nullable_(d.maximumSpeedKmh),
    nullable_(d.averageStepCadence), nullable_(d.maximumStepCadence), nullable_(d.averageCyclingCadence), nullable_(d.maximumCyclingCadence),
    nullable_(d.averagePowerW), nullable_(d.maximumPowerW)
  ]);

  const workoutRows = (payload.workouts || []).map(w => [
    w.id, w.start, w.end, w.exerciseType, nullable_(w.title), Number(w.durationMinutes || 0),
    nullable_(w.sourcePackage), syncedAt, nullable_(w.notes), nullable_(w.distanceKm), nullable_(w.steps),
    nullable_(w.activeCaloriesKcal), nullable_(w.totalCaloriesKcal), nullable_(w.averageHeartRate),
    nullable_(w.minimumHeartRate), nullable_(w.maximumHeartRate), nullable_(w.averageSpeedKmh), nullable_(w.maximumSpeedKmh),
    nullable_(w.averageStepCadence), nullable_(w.maximumStepCadence), nullable_(w.averageCyclingCadence), nullable_(w.maximumCyclingCadence),
    nullable_(w.averagePowerW), nullable_(w.maximumPowerW), nullable_(w.elevationGainedM), nullable_(w.floorsClimbed),
    nullable_(w.segmentsJson), nullable_(w.lapsJson), nullable_(w.routeState), nullable_(w.sourceName), exerciseName_(w.exerciseType)
  ]);

  const sleepRows = (payload.sleepSessions || []).map(x => [
    x.id, x.start, x.end, nullable_(x.durationMinutes), nullable_(x.title), nullable_(x.notes),
    nullable_(x.deepSleepMinutes), nullable_(x.lightSleepMinutes), nullable_(x.remSleepMinutes), nullable_(x.awakeMinutes),
    nullable_(x.stageCount), nullable_(x.stagesJson), nullable_(x.sourcePackage), nullable_(x.sourceName), syncedAt
  ]);

  const measurementRows = (payload.measurements || []).map(x => [
    x.id, nullable_(x.time), nullable_(x.start), nullable_(x.end), nullable_(x.type), nullable_(x.value), nullable_(x.unit),
    nullable_(x.sourcePackage), nullable_(x.sourceName), syncedAt,
    nullable_(x.samples), nullable_(x.min), nullable_(x.max)
  ]);

  upsertByKey_(workoutsSheet, workoutRows, 1);
  workoutViews_(spreadsheet, workoutsSheet, workoutRows);
  upsertByKey_(sleepSheet, sleepRows, 1);
  upsertByKey_(measurementsSheet, measurementRows, 1);
  upsertByKey_(daysSheet, dayRows, 1);

  logSheet.appendRow([
    new Date(), payload.deviceId || '', payload.rangeStart || '', payload.rangeEnd || '',
    dayRows.length, workoutRows.length, 'OK',
    `Синхронизация v${payload.schemaVersion || 1}: сон ${sleepRows.length}; измерения ${measurementRows.length}`
  ]);

  return {
    ok: true,
    days: dayRows.length,
    workouts: workoutRows.length,
    sleepSessions: sleepRows.length,
    measurements: measurementRows.length,
    message: `Записано дней: ${dayRows.length}; тренировок: ${workoutRows.length}; сна: ${sleepRows.length}; измерений: ${measurementRows.length}`
  };
}

function importFatSecretCsv_(spreadsheet, logSheet, payload) {
  const csvText = String(payload.csvText || '');
  if (!csvText.trim()) throw new Error('CSV пустой');

  const parsed = parseFatSecretCsv_(csvText, spreadsheet);
  if (!parsed.days.length) throw new Error('В секции # Report Details не найдены дневные данные FatSecret');

  const validation = validateFatSecretParsed_(parsed);
  if (!validation.ok) {
    validation.errors.forEach(msg => {
      logSheet.appendRow([new Date(), 'FatSecret', '', '', 0, 0, 'ERROR', msg]);
    });
    return {
      ok: false,
      error: 'Проверка целостности FatSecret не пройдена',
      message: validation.errors.join(' | ')
    };
  }

  const tracker = spreadsheet.getSheetByName(FOOD_TRACKER_SHEET);
  const nutrition = spreadsheet.getSheetByName(NUTRITION_SHEET);
  if (!tracker) throw new Error(`Не найден лист ${FOOD_TRACKER_SHEET}`);
  if (!nutrition) throw new Error(`Не найден лист ${NUTRITION_SHEET}`);

  upsertFatSecretMeals_(tracker, parsed, payload.fileName || 'fatsecret.csv', spreadsheet);
  upsertNutritionDays_(nutrition, parsed.days, spreadsheet);

  validation.okMessages.forEach(msg => {
    logSheet.appendRow([new Date(), 'FatSecret', '', '', 1, 0, 'OK', msg]);
  });
  logSheet.appendRow([
    new Date(), 'FatSecret', parsed.days[0].key, parsed.days[parsed.days.length - 1].key,
    parsed.days.length, parsed.meals.length, 'OK',
    `CSV импортирован: ${payload.fileName || 'fatsecret.csv'}`
  ]);

  return {
    ok: true,
    days: parsed.days.length,
    meals: parsed.meals.length,
    message: `CSV импортирован. Дней: ${parsed.days.length}; приёмов пищи: ${parsed.meals.length}`
  };
}

function parseFatSecretCsv_(csvText, spreadsheet) {
  const rows = Utilities.parseCsv(csvText.replace(/^\uFEFF/, ''));
  const reportStart = rows.findIndex(row => String((row && row[0]) || '').trim() === '# Report Details');
  if (reportStart < 0) throw new Error('Не найдена секция # Report Details');

  const tz = spreadsheet.getSpreadsheetTimeZone();
  const dayMap = new Map();
  const meals = [];
  let currentDay = null;
  let currentMeal = null;
  let currentFood = null;

  for (let i = reportStart + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const label = String(row[0] || '').trim();
    if (!label) continue;
    if (isReportTotalLabel_(label)) break;

    const parsedDate = parseReportDate_(label, tz);
    if (parsedDate) {
      const nutrition = readFixedNutrition_(row, false, `суточный итог ${parsedDate.key}`);
      currentDay = {
        date: parsedDate.date,
        key: parsedDate.key,
        kcal: nutrition.kcal,
        fat: nutrition.fat,
        carbs: nutrition.carbs,
        protein: nutrition.protein,
        meals: []
      };
      dayMap.set(parsedDate.key, currentDay);
      currentMeal = null;
      currentFood = null;
      continue;
    }

    const mealName = normalizeMeal_(label);
    if (currentDay && mealName && MEALS.has(mealName)) {
      const nutrition = readFixedNutrition_(row, true, `${currentDay.key} ${mealName}`);
      currentMeal = {
        date: currentDay.date,
        key: currentDay.key,
        meal: mealName,
        kcal: nutrition.kcal,
        fat: nutrition.fat,
        carbs: nutrition.carbs,
        protein: nutrition.protein,
        foods: [],
        _foodObjects: []
      };
      currentDay.meals.push(currentMeal);
      meals.push(currentMeal);
      currentFood = null;
      continue;
    }

    if (!currentDay || !currentMeal) continue;
    if (isDailySubtotalLabel_(label)) {
      currentMeal = null;
      currentFood = null;
      continue;
    }

    if (hasNutritionCells_(row)) {
      currentFood = { name: label, amount: '' };
      currentMeal._foodObjects.push(currentFood);
      continue;
    }

    if (currentFood) {
      currentFood.amount = currentFood.amount ? `${currentFood.amount} ${label}` : label;
    }
  }

  const days = Array.from(dayMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  meals.forEach(m => {
    m.foods = m._foodObjects.map(f => f.amount ? `${f.name} — ${f.amount}` : f.name);
    delete m._foodObjects;
  });

  return { days, meals };
}

function readFixedNutrition_(row, blankAsZero, context) {
  if (row.length <= FATSECRET_COL.PROTEIN) {
    throw new Error(`${context}: строка короче ожидаемой структуры FatSecret`);
  }
  const values = {
    kcal: parseFixedNumber_(row[FATSECRET_COL.KCAL], blankAsZero),
    fat: parseFixedNumber_(row[FATSECRET_COL.FAT], blankAsZero),
    carbs: parseFixedNumber_(row[FATSECRET_COL.CARBS], blankAsZero),
    protein: parseFixedNumber_(row[FATSECRET_COL.PROTEIN], blankAsZero)
  };
  Object.keys(values).forEach(k => {
    if (values[k] === null) throw new Error(`${context}: не удалось прочитать ${k} в фиксированной колонке`);
  });
  return values;
}

function parseFixedNumber_(value, blankAsZero) {
  const text = String(value == null ? '' : value).trim().replace(/\s/g, '').replace(',', '.');
  if (!text) return blankAsZero ? 0 : null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function hasNutritionCells_(row) {
  const indexes = [FATSECRET_COL.KCAL, FATSECRET_COL.FAT, FATSECRET_COL.CARBS, FATSECRET_COL.PROTEIN];
  return indexes.some(i => i < row.length && String(row[i] == null ? '' : row[i]).trim() !== '');
}

function normalizeMeal_(label) {
  const trimmed = String(label || '').trim();
  if (MEALS.has(trimmed)) return trimmed;
  return MEAL_ALIASES[trimmed] || null;
}

function isReportTotalLabel_(label) {
  const v = String(label || '').trim().toLowerCase();
  return v === 'всего' || v === 'total';
}

function isDailySubtotalLabel_(label) {
  const v = String(label || '').trim().toLowerCase();
  return v === 'итого' || v === 'daily total';
}

function parseReportDate_(text, tz) {
  const months = {
    'января':1,'февраля':2,'марта':3,'апреля':4,'мая':5,'июня':6,'июля':7,'августа':8,'сентября':9,'октября':10,'ноября':11,'декабря':12,
    'january':1,'february':2,'march':3,'april':4,'may':5,'june':6,'july':7,'august':8,'september':9,'october':10,'november':11,'december':12
  };
  const lower = String(text || '').toLowerCase();
  const m = lower.match(/(?:понедельник|вторник|среда|четверг|пятница|суббота|воскресенье|monday|tuesday|wednesday|thursday|friday|saturday|sunday)?\s*,?\s*([а-яa-z]+)\s+(\d{1,2})\s*,?\s*(\d{4})/i);
  if (!m || months[m[1]] === undefined) return null;
  const date = Utilities.parseDate(`${m[2]}.${months[m[1]]}.${m[3]} 00:00`, tz, 'd.M.yyyy HH:mm');
  return { date, key: Utilities.formatDate(date, tz, 'yyyy-MM-dd') };
}

function validateFatSecretParsed_(parsed) {
  const errors = [];
  const okMessages = [];

  parsed.days.forEach(day => {
    const dayPrefix = formatKeyRu_(day.key);
    validateNutritionRange_(day, `${dayPrefix} сутки`, errors);
    day.meals.forEach(meal => validateNutritionRange_(meal, `${dayPrefix} ${meal.meal}`, errors));

    const sum = day.meals.reduce((acc, meal) => {
      acc.kcal += meal.kcal;
      acc.fat += meal.fat;
      acc.carbs += meal.carbs;
      acc.protein += meal.protein;
      return acc;
    }, { kcal: 0, fat: 0, carbs: 0, protein: 0 });

    const diffs = {
      kcal: Math.abs(sum.kcal - day.kcal),
      fat: Math.abs(sum.fat - day.fat),
      carbs: Math.abs(sum.carbs - day.carbs),
      protein: Math.abs(sum.protein - day.protein)
    };

    const dayErrors = [];
    if (diffs.kcal > KCAL_TOLERANCE) dayErrors.push(`kcal meals=${round2_(sum.kcal)}, daily=${round2_(day.kcal)}`);
    if (diffs.fat > MACRO_TOLERANCE) dayErrors.push(`fat meals=${round2_(sum.fat)}, daily=${round2_(day.fat)}`);
    if (diffs.carbs > MACRO_TOLERANCE) dayErrors.push(`carbs meals=${round2_(sum.carbs)}, daily=${round2_(day.carbs)}`);
    if (diffs.protein > MACRO_TOLERANCE) dayErrors.push(`protein meals=${round2_(sum.protein)}, daily=${round2_(day.protein)}`);

    if (dayErrors.length) {
      errors.push(`${dayPrefix}: ERROR — ${dayErrors.join('; ')} — import rejected`);
    } else {
      okMessages.push(`${dayPrefix}: OK — сумма приёмов ${round2_(sum.kcal)} kcal, суточный итог ${round2_(day.kcal)} kcal`);
    }
  });

  return { ok: errors.length === 0, errors, okMessages };
}

function validateNutritionRange_(item, context, errors) {
  const checks = [
    ['protein', item.protein, 0, 500, 'г белка'],
    ['fat', item.fat, 0, 500, 'г жиров'],
    ['carbs', item.carbs, 0, 1000, 'г углеводов'],
    ['kcal', item.kcal, 0, 10000, 'ккал']
  ];
  checks.forEach(([name, value, min, max, unit]) => {
    if (!Number.isFinite(value) || value < min || value > max) {
      errors.push(`${context}: ERROR — ${name}=${value} (${unit}), допустимо ${min}–${max}`);
    }
  });
}

function upsertFatSecretMeals_(sheet, parsed, fileName, spreadsheet) {
  const tz = spreadsheet.getSpreadsheetTimeZone();
  const importedDateKeys = new Set(parsed.days.map(d => d.key));
  const incomingKeys = new Set(parsed.meals.map(m => `${m.key}|${m.meal}`));

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
    const seen = new Set();
    const rowsToDelete = [];
    values.forEach((row, idx) => {
      const dateKey = normalizeDateWithTz_(row[0], tz);
      const meal = String(row[1] || '').trim();
      const status = String(row[7] || '').trim();
      const key = `${dateKey}|${meal}`;
      if (!importedDateKeys.has(dateKey) || !MEALS.has(meal)) return;

      if (status === IMPORT_STATUS) {
        if (!incomingKeys.has(key) || seen.has(key)) rowsToDelete.push(idx + 2);
        else seen.add(key);
      }
    });
    deleteRowRuns_(sheet, rowsToDelete);
  }

  const existing = new Map();
  const refreshedLast = sheet.getLastRow();
  if (refreshedLast >= 2) {
    const values = sheet.getRange(2, 1, refreshedLast - 1, 2).getValues();
    values.forEach((row, idx) => {
      const dateKey = normalizeDateWithTz_(row[0], tz);
      const meal = String(row[1] || '').trim();
      if (dateKey && meal) existing.set(`${dateKey}|${meal}`, idx + 2);
    });
  }

  parsed.meals.forEach(meal => {
    const key = `${meal.key}|${meal.meal}`;
    const rowValues = [[
      meal.date,
      meal.meal,
      meal.protein,
      meal.carbs,
      meal.fat,
      meal.kcal,
      sheetSafeExternalText_(meal.foods.join(' | ')),
      IMPORT_STATUS,
      `Импорт: ${fileName}; ${Utilities.formatDate(new Date(), tz, 'dd.MM.yyyy HH:mm')}`
    ]];

    const targetRow = existing.get(key);
    if (targetRow) {
      sheet.getRange(targetRow, 1, 1, 9).setValues(rowValues);
    } else {
      const newRow = sheet.getLastRow() + 1;
      copyRowFormat_(sheet, newRow, 9);
      sheet.getRange(newRow, 1, 1, 9).setValues(rowValues);
      existing.set(key, newRow);
    }
  });
}

function upsertNutritionDays_(sheet, days, spreadsheet) {
  const tz = spreadsheet.getSpreadsheetTimeZone();
  const existing = new Map();
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const values = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    values.forEach((row, idx) => {
      const key = normalizeDateWithTz_(row[0], tz);
      if (key) existing.set(key, idx + 2);
    });
  }

  days.forEach(day => {
    const values = [[day.date, day.protein, day.carbs, day.fat, day.kcal]];
    const target = existing.get(day.key);
    if (target) {
      sheet.getRange(target, 1, 1, 5).setValues(values);
    } else {
      const newRow = sheet.getLastRow() + 1;
      copyRowFormat_(sheet, newRow, 5);
      sheet.getRange(newRow, 1, 1, 5).setValues(values);
      existing.set(day.key, newRow);
    }
  });
}

function copyRowFormat_(sheet, targetRow, width) {
  if (targetRow <= 2 || sheet.getLastRow() < 2) return;
  const sourceRow = Math.max(2, targetRow - 1);
  sheet.getRange(sourceRow, 1, 1, width)
    .copyTo(sheet.getRange(targetRow, 1, 1, width), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
}

function formatKeyRu_(key) {
  const m = String(key).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : key;
}

function round2_(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function getSpreadsheet_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')
    || DEFAULT_SPREADSHEET_ID;
  return SpreadsheetApp.openById(id);
}

function ensureSheet_(spreadsheet, name, headers) {
  if (driveArchiveEnabledV1_() && DRIVE_ARCHIVE_SHEETS_V1.includes(name)) {
    return {
      archiveOnly: true,
      getName: () => name,
      getParent: () => spreadsheet,
      archiveHeaders: headers,
      appendRow: row => archiveRowsToDriveV1_(spreadsheet, name, headers, [row], 'append')
    };
  }
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
    // A new sheet is 1000×26 cells; keep only what the headers need (the workbook has a 10M-cell cap).
    try {
      if (sheet.getMaxColumns() > headers.length) sheet.deleteColumns(headers.length + 1, sheet.getMaxColumns() - headers.length);
      if (sheet.getMaxRows() > 100) sheet.deleteRows(101, sheet.getMaxRows() - 100);
    } catch (_) {}
  }
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  return sheet;
}

function upsertByKey_(sheet, rows, keyColumnOneBased) {
  if (!rows.length) return;
  if (sheet.archiveOnly) {
    archiveRowsToDriveV1_(sheet.getParent(), sheet.getName(), sheet.archiveHeaders, rows, 'upsert');
    return;
  }
  const width = rows[0].length;
  const lastRow = sheet.getLastRow();
  const keyIndex = keyColumnOneBased - 1;
  const existing = new Map();
  if (lastRow >= 2) {
    const keys = sheet.getRange(2, keyColumnOneBased, lastRow - 1, 1).getDisplayValues();
    keys.forEach((row, index) => {
      const key = String(row[0] || '').trim();
      if (key) existing.set(key, index + 2);
    });
  }

  // Updates are collected first and written as contiguous blocks: a re-synced day
  // touches thousands of adjacent rows, and one setValues per row is the main cost.
  const updates = new Map();
  const appendIndex = new Map();
  const appends = [];
  rows.forEach(row => {
    const key = String(row[keyIndex] || '').trim();
    if (!key) return;
    const existingRow = existing.get(key);
    if (existingRow) {
      updates.set(existingRow, row);
    } else if (appendIndex.has(key)) {
      // The same key twice in one payload: last value wins instead of a duplicate row.
      appends[appendIndex.get(key)] = row;
    } else {
      appendIndex.set(key, appends.length);
      appends.push(row);
    }
  });

  writeRowRuns_(sheet, updates, width);
  if (appends.length) {
    const start = sheet.getLastRow() + 1;
    ensureSheetRows_(sheet, start + appends.length - 1);
    sheet.getRange(start, 1, appends.length, width).setValues(appends);
  }
}

/** Writes rows keyed by 1-based row number, one setValues per contiguous run. */
function writeRowRuns_(sheet, rowsByNumber, width) {
  const numbers = Array.from(rowsByNumber.keys()).sort((a, b) => a - b);
  let i = 0;
  while (i < numbers.length) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
    const block = numbers.slice(i, j + 1).map(n => rowsByNumber.get(n));
    sheet.getRange(numbers[i], 1, block.length, width).setValues(block);
    i = j + 1;
  }
}

/** Deletes 1-based row numbers, one deleteRows per contiguous run, bottom-up. */
function deleteRowRuns_(sheet, rowNumbers) {
  const numbers = Array.from(new Set(rowNumbers)).sort((a, b) => b - a);
  let i = 0;
  while (i < numbers.length) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] - 1) j++;
    sheet.deleteRows(numbers[j], j - i + 1);
    i = j + 1;
  }
}

function findHeader_(sheet) {
  const rowsToScan = Math.min(10, Math.max(1, sheet.getLastRow()));
  const colsToScan = Math.min(100, Math.max(1, sheet.getLastColumn()));
  const values = sheet.getRange(1, 1, rowsToScan, colsToScan).getDisplayValues();
  for (let r = 0; r < values.length; r++) {
    const map = new Map();
    values[r].forEach((value, c) => {
      const normalized = normalizeHeader_(value);
      if (normalized) map.set(normalized, c + 1);
    });
    if (map.has('дата')) return { row: r + 1, map };
  }
  return null;
}

function findAlias_(map, aliases) {
  for (const alias of aliases) {
    const normalized = normalizeHeader_(alias);
    if (map.has(normalized)) return map.get(normalized);
  }
  return null;
}

function normalizeHeader_(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/₂/g, '2')
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/g, ' ')
    .trim();
}

function normalizeDateWithTz_(value, tz) {
  if (value instanceof Date && !isNaN(value)) {
    return Utilities.formatDate(value, tz, 'yyyy-MM-dd');
  }
  const text = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return '';
}

function setIfMapped_(sheet, row, column, value) {
  if (!column || value === null || value === undefined || value === '') return;
  sheet.getRange(row, column).setValue(value);
}

function nullable_(value) {
  return value === null || value === undefined ? '' : value;
}

function json_(object) {
  return ContentService.createTextOutput(JSON.stringify(object))
    .setMimeType(ContentService.MimeType.JSON);
}


// ===== Health Connector schema v3 integrity layer =====
const DAY_HEADERS_V3 = DAY_HEADERS.concat([
  'MainSleepHours', 'NapCount', 'NapMinutes', 'SyncComplete', 'CompletedAt',
  'StepsBySource', 'ActivitySource', 'QualityFlags', 'Quality', 'QualityChecks'
]);

const DAY_FIELD_TO_HEADER_V3 = Object.freeze({
  steps: 'Steps',
  distanceKm: 'DistanceKm',
  activeCaloriesKcal: 'ActiveCaloriesKcal',
  totalCaloriesKcal: 'TotalCaloriesKcal',
  sleepHours: 'SleepHours',
  deepSleepMinutes: 'DeepSleepMin',
  lightSleepMinutes: 'LightSleepMin',
  remSleepMinutes: 'RemSleepMin',
  awakeMinutes: 'AwakeMin',
  averageHeartRate: 'AvgHeartRate',
  minimumHeartRate: 'MinHeartRate',
  maximumHeartRate: 'MaxHeartRate',
  restingHeartRate: 'RestingHeartRate',
  averageSpO2: 'AvgSpO2',
  minimumSpO2: 'MinSpO2',
  maximumSpO2: 'MaxSpO2',
  weightKg: 'WeightKg',
  workoutCount: 'WorkoutCount',
  workoutMinutes: 'WorkoutMinutes',
  sourcePackages: 'Sources',
  sleepStart: 'SleepStart',
  sleepEnd: 'SleepEnd',
  sleepSessionCount: 'SleepSessionCount',
  sleepStageCount: 'SleepStageCount',
  heartRateSamples: 'HeartRateSamples',
  spO2Samples: 'SpO2Samples',
  averageHrvRmssdMs: 'AvgHrvRmssdMs',
  minimumHrvRmssdMs: 'MinHrvRmssdMs',
  maximumHrvRmssdMs: 'MaxHrvRmssdMs',
  hrvSamples: 'HrvSamples',
  averageRespiratoryRate: 'AvgRespiratoryRate',
  minimumRespiratoryRate: 'MinRespiratoryRate',
  maximumRespiratoryRate: 'MaxRespiratoryRate',
  respiratorySamples: 'RespiratorySamples',
  vo2Max: 'Vo2Max',
  skinTempBaselineC: 'SkinTempBaselineC',
  averageSkinTempDeltaC: 'AvgSkinTempDeltaC',
  minimumSkinTempDeltaC: 'MinSkinTempDeltaC',
  maximumSkinTempDeltaC: 'MaxSkinTempDeltaC',
  skinTempSamples: 'SkinTempSamples',
  elevationGainedM: 'ElevationGainedM',
  floorsClimbed: 'FloorsClimbed',
  averageSpeedKmh: 'AvgSpeedKmh',
  maximumSpeedKmh: 'MaxSpeedKmh',
  averageStepCadence: 'AvgStepCadence',
  maximumStepCadence: 'MaxStepCadence',
  averageCyclingCadence: 'AvgCyclingCadence',
  maximumCyclingCadence: 'MaxCyclingCadence',
  averagePowerW: 'AvgPowerW',
  maximumPowerW: 'MaxPowerW',
  mainSleepHours: 'MainSleepHours',
  napCount: 'NapCount',
  napMinutes: 'NapMinutes',
  stepsBySource: 'StepsBySource',
  activitySource: 'ActivitySource',
  qualityFlags: 'QualityFlags'
});

/**
 * V3 client compatibility for V4 file storage.
 *
 * Summary-only V3 calls still use the original fast Google Sheets path.
 * Detailed measurement batches get an archive receipt with V3-shaped count
 * fields, so Android can acknowledge them without upgrading the APK.
 * Combined summaries/sessions still preserve legacy session sheets while also
 * archiving every detailed record.
 *
 * The archive must finish before reporting any measurements as stored. If Drive
 * fails, the client gets ok:false and leaves the day incomplete for retry.
 */
function importHealthPayloadV3WithFiles_(spreadsheet, logSheet, payload) {
  const days = payload.days || [];
  const workouts = payload.workouts || [];
  const sleep = payload.sleepSessions || [];
  const measurements = payload.measurements || [];
  const details = workouts.length + sleep.length + measurements.length;
  if (!details) return importHealthPayloadV3_(spreadsheet, logSheet, payload);

  if (!days.length && !workouts.length && !sleep.length) {
    // The V4 writer rejects nonempty days. Give it only the detailed fields.
    let archived;
    try {
      archived = importHealthArchiveFilesV4_(spreadsheet, Object.assign({}, payload, {days: []}));
      noteRawArchiveWriteV4_(null);
    } catch (error) {
      noteRawArchiveWriteV4_(error);
      throw error;
    }
    // This is the common 2,000-row V3 raw batch: no expensive sheet lookups.
    try {
      logSheet.appendRow([new Date(), payload.deviceId || '', payload.rangeStart || '',
        payload.rangeEnd || '', 0, 0, 'ARCHIVED',
        'V3 → Drive: подробных измерений ' + archived.measurements]);
    } catch (_) {
      // A full journal must not turn an already verified Drive write into a retry.
    }
    return {
      ok: true, schemaVersion: 3, archiveSchemaVersion: 4, archived: true,
      days: 0, workouts: 0, sleepSessions: 0,
      measurements: archived.measurements,
      measurementsStored: archived.measurements,
      measurementsSkipped: 0,
      message: 'Подробные измерения сохранены в Google Drive'
    };
  }

  // Combined packet (day summary, workouts, sleep): the day and the low-volume session
  // sheets are written FIRST, so a Drive problem can never lose the daily summary.
  // Detailed measurements never go to HC_Измерения.
  const summaryResult = importHealthPayloadV3_(spreadsheet, logSheet,
    Object.assign({}, payload, {measurements: []}));
  try {
    const archived = importHealthArchiveFilesV4_(spreadsheet, Object.assign({}, payload, {days: []}));
    summaryResult.measurements = archived.measurements;
    summaryResult.measurementsStored = archived.measurements;
    summaryResult.measurementsSkipped = 0;
    summaryResult.archived = true;
    summaryResult.archiveSchemaVersion = 4;
    noteRawArchiveWriteV4_(null);
  } catch (error) {
    noteRawArchiveWriteV4_(error);
    summaryResult.archived = false;
    summaryResult.measurementsStored = 0;
    summaryResult.measurementsSkipped = measurements.length;
    summaryResult.warning = 'Сводка сохранена, подробные данные не записаны в Google Drive: ' + String(error && error.message || error);
  }
  return summaryResult;
}

function importHealthPayloadV3_(spreadsheet, logSheet, payload) {
  const daysSheet = ensureSheet_(spreadsheet, DAYS_SHEET, DAY_HEADERS_V3);
  const workoutsSheet = ensureSheet_(spreadsheet, WORKOUTS_SHEET, WORKOUT_HEADERS);
  const sleepSheet = ensureSheet_(spreadsheet, SLEEP_SHEET, SLEEP_HEADERS);
  const measurementsSheet = ensureSheet_(spreadsheet, MEASUREMENTS_SHEET, MEASUREMENT_HEADERS);
  const syncedAt = payload.syncedAt || new Date().toISOString();

  const workoutRows = (payload.workouts || []).map(w => [
    w.id, w.start, w.end, w.exerciseType, nullable_(w.title), Number(w.durationMinutes || 0),
    nullable_(w.sourcePackage), syncedAt, nullable_(w.notes), nullable_(w.distanceKm), nullable_(w.steps),
    nullable_(w.activeCaloriesKcal), nullable_(w.totalCaloriesKcal), nullable_(w.averageHeartRate),
    nullable_(w.minimumHeartRate), nullable_(w.maximumHeartRate), nullable_(w.averageSpeedKmh), nullable_(w.maximumSpeedKmh),
    nullable_(w.averageStepCadence), nullable_(w.maximumStepCadence), nullable_(w.averageCyclingCadence), nullable_(w.maximumCyclingCadence),
    nullable_(w.averagePowerW), nullable_(w.maximumPowerW), nullable_(w.elevationGainedM), nullable_(w.floorsClimbed),
    nullable_(w.segmentsJson), nullable_(w.lapsJson), nullable_(w.routeState), nullable_(w.sourceName), exerciseName_(w.exerciseType)
  ]);
  const sleepRows = (payload.sleepSessions || []).map(x => [
    x.id, x.start, x.end, nullable_(x.durationMinutes), nullable_(x.title), nullable_(x.notes),
    nullable_(x.deepSleepMinutes), nullable_(x.lightSleepMinutes), nullable_(x.remSleepMinutes), nullable_(x.awakeMinutes),
    nullable_(x.stageCount), nullable_(x.stagesJson), nullable_(x.sourcePackage), nullable_(x.sourceName), syncedAt
  ]);
  assertMeasurementsWritableV1_();
  const migrated = PropertiesService.getScriptProperties().getProperty(MEASUREMENT_MIGRATION_PROP.DONE) === '1';
  let droppedRawSamples = 0;
  const measurementRows = (payload.measurements || []).filter(x => {
    // After the 5-minute migration an older APK may still upload one row per sample.
    // Those rows would duplicate the bucket rows, so they are dropped; day summaries
    // from the same payload are still written.
    if (!driveArchiveEnabledV1_() && migrated && isRawHighFrequencyMeasurementV1_(x.type, x.id)) {
      droppedRawSamples++;
      return false;
    }
    return true;
  }).map(x => [
    x.id, nullable_(x.time), nullable_(x.start), nullable_(x.end), nullable_(x.type), nullable_(x.value), nullable_(x.unit),
    nullable_(x.sourcePackage), nullable_(x.sourceName), syncedAt,
    nullable_(x.samples), nullable_(x.min), nullable_(x.max)
  ]);

  upsertByKey_(workoutsSheet, workoutRows, 1);
  workoutViews_(spreadsheet, workoutsSheet, workoutRows);
  upsertByKey_(sleepSheet, sleepRows, 1);
  const raw = writeRawMeasurementsGuardedV1_(measurementsSheet, measurementRows);
  upsertDayObjectsPartialV3_(daysSheet, payload.days || [], syncedAt, spreadsheet.getSpreadsheetTimeZone(), payload.dayComplete);
  if (payload.dayFinal === true || payload.dayComplete === true) {
    // Best effort: the day itself is already stored; a quality-cell failure must not fail it.
    try {
      refreshDayQualityV1_(daysSheet, (payload.days || []).map(d => String(d.date || '')),
        spreadsheet.getSpreadsheetTimeZone());
    } catch (_) {}
  }

  // The data above is already stored. A full journal must not turn a successful
  // write into an error the client would retry until the whole day is abandoned.
  try {
    logSheet.appendRow([
      new Date(), payload.deviceId || '', payload.rangeStart || '', payload.rangeEnd || '',
      (payload.days || []).length, workoutRows.length, raw.skipped ? 'WARNING' : 'OK',
      `V3 partial sync: сон ${sleepRows.length}; измерения ${raw.stored}` +
        (droppedRawSamples ? `; отброшено посэмпловых строк старого клиента ${droppedRawSamples}` : '') +
        (raw.skipped ? `; не записано в HC_Измерения ${raw.skipped} (${raw.reason})` : '')
    ]);
  } catch (_) {}

  return {
    ok: true,
    schemaVersion: 3,
    days: (payload.days || []).length,
    workouts: workoutRows.length,
    sleepSessions: sleepRows.length,
    measurements: measurementRows.length,
    measurementsStored: raw.stored,
    measurementsSkipped: raw.skipped,
    warning: raw.skipped ? raw.reason : '',
    message: `V3: дней ${(payload.days || []).length}; тренировок ${workoutRows.length}; сна ${sleepRows.length}; измерений ${raw.stored}` +
      (raw.skipped ? `; пропущено подробных ${raw.skipped}` : '')
  };
}

// ===== Raw measurement capacity guard (v1) =====
//
// Daily values (HC_Дни) are computed on the phone from every original sample, so they
// do not depend on HC_Измерения. Per-minute rows (steps, distance, calories) and the
// high-frequency buckets are the bulk of that sheet; once it is large, every upsert
// reads hundreds of thousands of keys, requests time out and the client used to abandon
// the whole day before sending its summary. When the sheet is overloaded, high-volume
// rows are no longer written to Sheets; low-volume measurements (weight, SpO2, HRV,
// resting HR, VO2 max…) still are. Script Property SHEETS_RAW_HIGH_VOLUME_V1:
//   'keep' — always write, 'skip' — never write, unset — automatic by row count.
const RAW_HIGH_VOLUME_TYPES_V1 = new Set([
  'Steps', 'Distance', 'ActiveCalories', 'TotalCalories',
  'HeartRate', 'Speed', 'StepCadence', 'CyclingCadence', 'Power', 'SkinTemperatureDelta'
]);
const RAW_HIGH_VOLUME_ROW_LIMIT_V1 = 250000;
const RAW_HIGH_VOLUME_PROP_V1 = 'SHEETS_RAW_HIGH_VOLUME_V1';

function rawHighVolumePolicyV1_(sheet) {
  if (!sheet || sheet.archiveOnly) return { skip: false, reason: '' };
  const mode = PropertiesService.getScriptProperties().getProperty(RAW_HIGH_VOLUME_PROP_V1) || '';
  if (mode === 'keep') return { skip: false, reason: '' };
  if (mode === 'skip') return { skip: true, reason: 'подробные поминутные данные отключены' };
  const rows = typeof sheet.getLastRow === 'function' ? sheet.getLastRow() : 0;
  return rows >= RAW_HIGH_VOLUME_ROW_LIMIT_V1
    ? { skip: true, reason: `HC_Измерения переполнен (${rows} строк)` }
    : { skip: false, reason: '' };
}

function isWorkbookCellLimitError_(error) {
  const text = String(error && error.message || error);
  return /10[ ,.]?000[ ,.]?000|limit of .*cells|cells in the workbook|ячеек/i.test(text);
}

/** Writes measurement rows; returns {stored, skipped, reason}. Never blocks day summaries on capacity. */
function writeRawMeasurementsGuardedV1_(sheet, rows) {
  if (!rows.length) return { stored: 0, skipped: 0, reason: '' };
  const policy = rawHighVolumePolicyV1_(sheet);
  const kept = policy.skip
    ? rows.filter(row => !RAW_HIGH_VOLUME_TYPES_V1.has(String(row[MEASUREMENT_COL.TYPE] || '')))
    : rows;
  let skipped = rows.length - kept.length;
  let reason = skipped ? policy.reason : '';
  try {
    upsertByKey_(sheet, kept, 1);
  } catch (error) {
    // Only a full workbook is tolerated; any other failure must still fail the request.
    if (sheet.archiveOnly || !isWorkbookCellLimitError_(error)) throw error;
    skipped += kept.length;
    reason = 'в таблице закончилось место (лимит ячеек Google Sheets)';
    return { stored: 0, skipped, reason };
  }
  return { stored: kept.length, skipped, reason };
}

function upsertDayObjectsPartialV3_(sheet, days, syncedAt, tz, dayComplete) {
  if (!days.length) return;
  const headers = DAY_HEADERS_V3;
  const headerIndex = new Map(headers.map((value, index) => [value, index]));
  const existing = new Map();
  const lastRow = sheet.getLastRow();

  if (lastRow >= 2) {
    const dates = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    dates.forEach((row, index) => {
      const key = normalizeDateWithTz_(row[0], tz);
      if (key) existing.set(key, index + 2);
    });
  }

  days.forEach(day => {
    const dateKey = String(day.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return;
    const available = Array.isArray(day.availableFields) ? new Set(day.availableFields) : new Set(Object.keys(day));
    const clearFields = Array.isArray(day.clearFields) ? new Set(day.clearFields) : new Set();
    let rowNumber = existing.get(dateKey);
    let row;

    if (rowNumber) {
      // Preserve fields that this client could not read. availableFields below is
      // authoritative for fields that were actually read and may still clear a
      // stale value by sending null. This prevents a partial permission grant or
      // interrupted checkpoint from erasing a previously complete day.
      row = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0];
    } else {
      rowNumber = sheet.getLastRow() + 1;
      existing.set(dateKey, rowNumber);
      if (rowNumber > 2) copyRowFormat_(sheet, rowNumber, headers.length);
      row = Array(headers.length).fill('');
      row[0] = Utilities.parseDate(`${dateKey} 00:00`, tz, 'yyyy-MM-dd HH:mm');
    }

    available.forEach(key => {
      const header = DAY_FIELD_TO_HEADER_V3[key];
      if (!header || !headerIndex.has(header)) return;
      const index = headerIndex.get(header);
      const raw = day[key];
      const shouldClear = clearFields.has(key);
      const isEmpty = raw === null || raw === undefined || raw === '' ||
        (Array.isArray(raw) && raw.length === 0);

      // Partial syncs are additive. A readable Health Connect type may temporarily
      // return no records while the source app is still catching up. Never let that
      // transient absence erase a value already stored for the day. A caller that
      // truly needs to remove/zero a value must opt in through clearFields.
      if (isEmpty && !shouldClear) return;

      const previousNumber = Number(row[index]);
      const incomingNumber = Number(raw);
      if (!shouldClear &&
          Number.isFinite(previousNumber) && previousNumber > 0 &&
          Number.isFinite(incomingNumber) && incomingNumber === 0) {
        return;
      }

      if (key === 'sourcePackages' && Array.isArray(raw) && !shouldClear) {
        const previous = String(row[index] || '')
          .split(',')
          .map(value => value.trim())
          .filter(Boolean);
        const incoming = raw.map(String).map(value => value.trim()).filter(Boolean);
        row[index] = Array.from(new Set(previous.concat(incoming))).join(', ');
      } else {
        row[index] = shouldClear && isEmpty ? '' : nullable_(raw);
      }
    });

    row[headerIndex.get('SyncedAt')] = syncedAt;
    if (typeof dayComplete === 'boolean') {
      row[headerIndex.get('SyncComplete')] = dayComplete;
      row[headerIndex.get('CompletedAt')] = dayComplete ? syncedAt : '';
    }
    sheet.getRange(rowNumber, 1, 1, headers.length).setValues([row]);
  });
}


function getHealthSyncPlanV3_(spreadsheet, payload) {
  const sheet = ensureSheet_(spreadsheet, DAYS_SHEET, DAY_HEADERS_V3);
  const tz = spreadsheet.getSpreadsheetTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const oldestRepairable = addDaysToDateKeyV3_(today, -29, tz);
  const fallbackDays = Math.max(1, Math.min(30, Number(payload.fallbackDays || 7)));
  const fallbackStart = addDaysToDateKeyV3_(today, -(fallbackDays - 1), tz);

  if (sheet.getLastRow() < 2) {
    return {
      ok: true,
      schemaVersion: 3,
      startDate: fallbackStart,
      latestDate: '',
      today,
      reason: 'empty-table',
      message: `HC_Дни пуст: начинаю с ${fallbackStart}`
    };
  }

  const headers = sheet.getRange(1, 1, 1, DAY_HEADERS_V3.length).getDisplayValues()[0];
  const dateIndex = headers.indexOf('Date');
  const completeIndex = headers.indexOf('SyncComplete');
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, DAY_HEADERS_V3.length).getValues();
  const rows = [];

  const coreIndexes = ['Steps', 'SleepHours', 'AvgHeartRate', 'ActiveCaloriesKcal']
    .map(name => headers.indexOf(name))
    .filter(index => index >= 0);

  values.forEach(row => {
    const date = normalizeDateWithTz_(row[dateIndex], tz);
    if (!date || date < oldestRepairable || date > today) return;
    const coreCoverage = coreIndexes.reduce((count, index) => {
      const value = row[index];
      return count + (value !== '' && value !== null && value !== undefined ? 1 : 0);
    }, 0);
    rows.push({
      date,
      complete: completeIndex >= 0 ? booleanCellV3_(row[completeIndex]) : null,
      coreCoverage
    });
  });

  if (!rows.length) {
    return {
      ok: true,
      schemaVersion: 3,
      startDate: fallbackStart,
      latestDate: '',
      today,
      reason: 'no-valid-dates',
      message: `В HC_Дни нет корректных дат: начинаю с ${fallbackStart}`
    };
  }

  rows.sort((a, b) => a.date.localeCompare(b.date));
  const byDate = new Map();
  rows.forEach(row => byDate.set(row.date, row));
  const dates = Array.from(byDate.keys()).sort();
  const firstDate = dates[0];
  const latestDate = dates[dates.length - 1];

  // Interrupted syncs explicitly leave SyncComplete=false.
  let startDate = dates.find(date => byDate.get(date).complete === false) || '';
  let reason = startDate ? 'incomplete-day' : '';

  // A missing date inside existing history is also a repair point.
  if (!startDate) {
    let cursor = firstDate;
    while (cursor <= latestDate) {
      if (!byDate.has(cursor)) {
        startDate = cursor;
        reason = 'gap';
        break;
      }
      cursor = addDaysToDateKeyV3_(cursor, 1, tz);
    }
  }

  // A recent day marked complete can still be sparse when Mi Fitness/Health Connect
  // delivered records late. Re-read the earliest sparse day inside the normal
  // fallback window so newly arrived sleep/heart/activity data can repair it.
  const sparseRecent = dates.find(date =>
    date >= fallbackStart &&
    date < today &&
    byDate.get(date).complete === true &&
    byDate.get(date).coreCoverage <= 1
  );
  if (sparseRecent && (!startDate || sparseRecent < startDate)) {
    startDate = sparseRecent;
    reason = 'sparse-recent-day';
  }

  // Legacy rows do not have SyncComplete. Re-read the latest legacy day once.
  if (!startDate) {
    const latest = byDate.get(latestDate);
    if (latestDate === today) {
      startDate = today;
      reason = 'current-day';
    } else if (latest.complete === true) {
      startDate = addDaysToDateKeyV3_(latestDate, 1, tz);
      reason = 'after-last-complete';
    } else {
      startDate = latestDate;
      reason = 'legacy-latest-day';
    }
  }

  if (startDate > today) startDate = today;
  const quality = dayQualityReportV1_(sheet, tz, today);
  const measurements = spreadsheet.getSheetByName(MEASUREMENTS_SHEET);
  return {
    ok: true,
    schemaVersion: 3,
    startDate,
    latestDate,
    today,
    reason,
    // Explicit list: only these dates need re-reading (plus today/yesterday on the client).
    repairDates: quality.repairDates,
    incompleteDays: quality.incompleteDays,
    expectedMetrics: quality.expectedMetrics,
    // Every source sample now goes to bounded, verified Drive files, not the
    // overloaded HC_Измерения grid. Expose full-resolution upload availability
    // to existing V3 Android clients without requiring an APK upgrade.
    storesHighVolumeRaw: rawFilesReadyV4_().ready,
    rawArchiveMode: 'files-v4',
    message: `Dashboard: последняя дата ${latestDate}; синхронизация с ${startDate}` +
      (quality.repairDates.length ? `; к восстановлению дней: ${quality.repairDates.length}` : '')
  };
}

// ===== Day completeness / quality (v1) =====
//
// A metric is "expected" when it was recorded on most recent days, so the check adapts
// to what the bracelet really measures. A finished day that lacks an expected metric is
// re-read up to QUALITY_MAX_CHECKS_V1 times; after that the gap is recorded as
// confirmed ("в источнике нет данных") instead of being retried forever.
const QUALITY_METRICS_V1 = [
  ['Steps', 'шаги'], ['DistanceKm', 'дистанция'], ['ActiveCaloriesKcal', 'активные ккал'],
  ['TotalCaloriesKcal', 'ккал всего'], ['SleepHours', 'сон'], ['AvgHeartRate', 'пульс'],
  ['RestingHeartRate', 'пульс покоя'], ['AvgSpO2', 'SpO2'], ['AvgHrvRmssdMs', 'HRV'],
  ['AvgRespiratoryRate', 'дыхание'], ['AvgSkinTempDeltaC', 'температура кожи']
];
const QUALITY_MAX_CHECKS_V1 = 3;
const QUALITY_EXPECTED_SHARE_V1 = 0.6;
const QUALITY_MIN_HISTORY_DAYS_V1 = 5;
const QUALITY_MIN_STEPS_V1 = 300;

function qualityCellPresentV1_(header, value) {
  if (value === '' || value === null || value === undefined) return false;
  const n = Number(value);
  if (header === 'Steps') return Number.isFinite(n) && n >= QUALITY_MIN_STEPS_V1;
  if (Number.isFinite(n)) return n !== 0 || header === 'AvgSkinTempDeltaC';
  return String(value).trim() !== '';
}

function expectedMetricsV1_(rows) {
  if (rows.length < QUALITY_MIN_HISTORY_DAYS_V1) return [];
  return QUALITY_METRICS_V1.filter(([header]) => {
    const present = rows.filter(r => qualityCellPresentV1_(header, r.values[header])).length;
    return present / rows.length >= QUALITY_EXPECTED_SHARE_V1;
  }).map(([header]) => header);
}

/** Pure: evaluates one finished day. */
function evaluateDayQualityV1_(values, expected) {
  const labels = new Map(QUALITY_METRICS_V1);
  const missing = expected.filter(h => !qualityCellPresentV1_(h, values[h])).map(h => labels.get(h));
  const complete = booleanCellV3_(values.SyncComplete);
  const checks = Number(values.QualityChecks) || 0;
  return { missing, complete, checks, ok: complete !== false && !missing.length };
}

function qualityTextV1_(evaluation) {
  if (evaluation.ok) return 'OK';
  const parts = [];
  if (evaluation.missing.length) parts.push('нет: ' + evaluation.missing.join(', '));
  if (evaluation.complete === false) parts.push('день не завершён');
  return evaluation.checks >= QUALITY_MAX_CHECKS_V1
    ? `${parts.join('; ')} — проверено ${evaluation.checks} раза, в источнике нет данных`
    : `${parts.join('; ')} (проверка ${evaluation.checks} из ${QUALITY_MAX_CHECKS_V1})`;
}

function readDayRowsV1_(sheet, tz) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const width = Math.min(sheet.getLastColumn(), DAY_HEADERS_V3.length);
  const headers = sheet.getRange(1, 1, 1, width).getDisplayValues()[0];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues().map((row, index) => {
    const values = {};
    headers.forEach((h, i) => { if (h) values[h] = row[i]; });
    return { rowNumber: index + 2, date: normalizeDateWithTz_(row[0], tz), values, headers };
  }).filter(r => r.date);
}

/** Repair plan for the readable window (last 30 days, today excluded from quality). */
function dayQualityReportV1_(sheet, tz, today) {
  const oldest = addDaysToDateKeyV3_(today, -29, tz);
  const yesterday = addDaysToDateKeyV3_(today, -1, tz);
  const byDate = new Map();
  readDayRowsV1_(sheet, tz).forEach(r => byDate.set(r.date, r));
  const finished = Array.from(byDate.values()).filter(r => r.date >= oldest && r.date < today);
  const expected = expectedMetricsV1_(finished);
  const firstKnown = Array.from(byDate.keys()).sort()[0] || yesterday;

  const repairDates = [];
  const incompleteDays = [];
  for (let date = oldest > firstKnown ? oldest : firstKnown; date <= yesterday; date = addDaysToDateKeyV3_(date, 1, tz)) {
    const row = byDate.get(date);
    if (!row) {
      repairDates.push(date);
      incompleteDays.push({ date, missing: ['весь день'], checks: 0 });
      continue;
    }
    const evaluation = evaluateDayQualityV1_(row.values, expected);
    if (evaluation.ok) continue;
    incompleteDays.push({ date, missing: evaluation.missing, notComplete: evaluation.complete === false, checks: evaluation.checks });
    if (evaluation.checks < QUALITY_MAX_CHECKS_V1) repairDates.push(date);
  }
  return { repairDates, incompleteDays, expectedMetrics: expected };
}

/**
 * Called after a day's final summary: stores Quality/QualityChecks for these dates.
 * Every final sync of a day that is still not OK consumes one check.
 */
function refreshDayQualityV1_(sheet, dates, tz) {
  if (!sheet || !dates.length) return;
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const oldest = addDaysToDateKeyV3_(today, -29, tz);
  const rows = readDayRowsV1_(sheet, tz);
  const expected = expectedMetricsV1_(rows.filter(r => r.date >= oldest && r.date < today));
  const qualityIndex = DAY_HEADERS_V3.indexOf('Quality');
  rows.filter(r => dates.includes(r.date) && r.date < today).forEach(r => {
    const before = evaluateDayQualityV1_(r.values, expected);
    const checks = before.ok ? 0 : Math.min(QUALITY_MAX_CHECKS_V1, before.checks + 1);
    const text = qualityTextV1_(Object.assign({}, before, { checks }));
    sheet.getRange(r.rowNumber, qualityIndex + 1, 1, 2).setValues([[text, checks]]);
  });
}

function booleanCellV3_(value) {
  if (value === true) return true;
  if (value === false) return false;
  const text = String(value == null ? '' : value).trim().toLowerCase();
  if (text === 'true' || text === '1' || text === 'да') return true;
  if (text === 'false' || text === '0' || text === 'нет') return false;
  return null;
}

function addDaysToDateKeyV3_(dateKey, days, tz) {
  const date = Utilities.parseDate(`${dateKey} 12:00`, tz, 'yyyy-MM-dd HH:mm');
  date.setDate(date.getDate() + Number(days || 0));
  return Utilities.formatDate(date, tz, 'yyyy-MM-dd');
}

function handleHealthChangesV3_(spreadsheet, logSheet, payload) {
  assertMeasurementsWritableV1_();
  const ids = Array.isArray(payload.deletedRecordIds)
    ? Array.from(new Set(payload.deletedRecordIds.map(String).filter(Boolean)))
    : [];
  if (!ids.length) return { ok: true, schemaVersion: 3, deleted: 0, affectedDates: [] };
  if (ids.length > 10000) throw new Error('Слишком много удалений в одном пакете');

  const affected = new Set();
  if (driveArchiveEnabledV1_()) {
    // Preserve deletion events; immutable raw archives are an event history.
    // Source IDs alone do not carry a date. Conservatively invalidate all daily
    // summaries so the client's normal repair plan can refresh its readable window.
    archiveRowsToDriveV1_(spreadsheet, 'HealthConnectChanges', ['Id'], ids.map(id => [id]), 'delete');
    const daily = spreadsheet.getSheetByName(DAYS_SHEET);
    if (daily && daily.getLastRow() > 1) {
      const headers = daily.getRange(1, 1, 1, daily.getLastColumn()).getValues()[0];
      const index = headers.indexOf('SyncComplete');
      const dates = daily.getRange(2, 1, daily.getLastRow() - 1, 1).getValues();
      dates.forEach(row => { const date = normalizeDateWithTz_(row[0], spreadsheet.getSpreadsheetTimeZone()); if (date) affected.add(date); });
      if (index >= 0) daily.getRange(2, index + 1, dates.length, 1).setValues(dates.map(() => [false]));
      const completedIndex = headers.indexOf('CompletedAt');
      if (completedIndex >= 0) daily.getRange(2, completedIndex + 1, dates.length, 1).clearContent();
    }
    return { ok: true, schemaVersion: 3, deleted: 0, archivedDeletionIds: ids.length, affectedDates: Array.from(affected).sort() };
  }
  const tz = spreadsheet.getSpreadsheetTimeZone();
  // Deletion events always go to the Drive archive too: archived raw files are an event
  // history, and a replay must be able to drop deleted records. Best effort.
  let recordedInDrive = false;
  try {
    archiveRowsToDriveV1_(spreadsheet, 'HealthConnectChanges', ['Id'], ids.map(id => [id]), 'delete', rawFilesFolderV4_());
    recordedInDrive = true;
  } catch (_) {}

  let deleted = 0;
  // Scanning a huge HC_Измерения (≈960k rows → ~4M cells) took minutes, outlived the
  // client's timeout and held the server lock. Large raw sheets are not scanned: they are
  // being moved to Drive, where the deletion events above apply. The client re-reads its
  // recent days instead (affectedDatesUnknown).
  const measurements = spreadsheet.getSheetByName(MEASUREMENTS_SHEET);
  const measurementRows = measurements ? Math.max(0, measurements.getLastRow() - 1) : 0;
  const scanMeasurements = measurementRows <= DELETION_SCAN_MAX_ROWS_V1;
  if (scanMeasurements) deleted += deleteChangedRowsV3_(measurements, ids, 'measurement', affected, tz);
  deleted += deleteChangedRowsV3_(spreadsheet.getSheetByName(SLEEP_SHEET), ids, 'sleep', affected, tz);
  deleted += deleteChangedRowsV3_(spreadsheet.getSheetByName(WORKOUTS_SHEET), ids, 'workout', affected, tz);

  try {
    logSheet.appendRow([
      new Date(), 'HealthConnectChanges', '', '', affected.size, 0, 'OK',
      `Удалено строк: ${deleted}; record ids: ${ids.length}` +
        (scanMeasurements ? '' : `; HC_Измерения (${measurementRows} строк) не просматривался`) +
        (recordedInDrive ? '; события записаны в Drive' : '')
    ]);
  } catch (_) {
    // Rows are already deleted; a full journal must not turn this into a retry.
  }
  return {
    ok: true,
    schemaVersion: 3,
    deleted,
    affectedDates: Array.from(affected).sort(),
    affectedDatesUnknown: !scanMeasurements,
    archivedDeletionIds: recordedInDrive ? ids.length : 0
  };
}

const DELETION_SCAN_MAX_ROWS_V1 = 50000;

function deleteChangedRowsV3_(sheet, ids, kind, affected, tz) {
  if (!sheet || sheet.getLastRow() < 2) return 0;
  const idSet = new Set(ids);
  const width = Math.min(4, sheet.getLastColumn());
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues();
  const rows = [];

  values.forEach((row, index) => {
    const id = String(row[0] || '');
    const match = changedIdMatches_(idSet, id);
    if (!match) return;
    rows.push(index + 2);

    let dateValue = null;
    if (kind === 'sleep') dateValue = row[2];
    else if (kind === 'workout') dateValue = row[1];
    else dateValue = row[1] || row[2] || row[3];
    const dateKey = isoDateKeyV3_(dateValue, tz);
    if (dateKey) affected.add(dateKey);
  });

  deleteRowRuns_(sheet, rows);
  return rows.length;
}

/**
 * Raw measurement ids are `<recordId>|<suffix>`. Instead of testing every deleted id
 * as a prefix of every row (O(rows × ids)), test each `|`-delimited prefix of the row id
 * against a Set. Equivalent to the old startsWith(`${id}|`) check.
 */
function changedIdMatches_(idSet, id) {
  if (idSet.has(id)) return true;
  let pipe = id.indexOf('|');
  while (pipe > 0) {
    if (idSet.has(id.slice(0, pipe))) return true;
    pipe = id.indexOf('|', pipe + 1);
  }
  return false;
}

function isoDateKeyV3_(value, tz) {
  if (value instanceof Date && !isNaN(value)) return Utilities.formatDate(value, tz, 'yyyy-MM-dd');
  const text = String(value || '').trim();
  const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const d = new Date(text);
  return isNaN(d) ? '' : Utilities.formatDate(d, tz, 'yyyy-MM-dd');
}


// ===== HC_Измерения downsampling v1 =====
//
// High-frequency series are stored as buckets: 5 minutes for recent data, 1 hour for
// data older than MEASUREMENT_COARSE_AFTER_DAYS. A bucket row keeps Value = weighted
// average, Samples = number of raw samples, Min, Max, so buckets merge exactly.
// Ids: `<recordId>|5m|<epochSeconds>` / `<recordId>|1h|<epochSeconds>`; the record id stays
// the leading segment, so Health Connect deletions keep matching (changedIdMatches_).
//
// Operator functions (run from the Apps Script editor):
//   migrateMeasurementsTo5mV1()       one-time; resumes itself until done
//   installMeasurementMaintenanceV1()  daily coarsening of rows older than 90 days
//   measurementMaintenanceStatusV1()   progress / counters

const MEASUREMENT_HF_TYPES = new Set([
  'HeartRate', 'Speed', 'StepCadence', 'CyclingCadence', 'Power', 'SkinTemperatureDelta'
]);
const MEASUREMENT_COL = Object.freeze({
  ID: 0, TIME: 1, START: 2, END: 3, TYPE: 4, VALUE: 5, UNIT: 6,
  PKG: 7, NAME: 8, SYNCED: 9, SAMPLES: 10, MIN: 11, MAX: 12
});
const MEASUREMENT_WIDTH = 13;
const MEASUREMENT_BUCKET_FINE = Object.freeze({ tag: '5m', seconds: 300 });
const MEASUREMENT_BUCKET_COARSE = Object.freeze({ tag: '1h', seconds: 3600 });
const MEASUREMENT_COARSE_AFTER_DAYS = 90;
const MEASUREMENT_CHUNK_ROWS = 20000;
const MEASUREMENT_COARSEN_MAX_ROWS = 30000;
const MEASUREMENT_TIME_BUDGET_MS = 4.5 * 60 * 1000;
const MEASUREMENT_MIGRATION_TARGET_SHEET = 'HC_Измерения_5m_tmp';
const MEASUREMENT_MIGRATION_PROP = Object.freeze({
  PHASE: 'MEAS_5M_PHASE',          // '' | 'scan' | 'copyback'
  CURSOR: 'MEAS_5M_CURSOR',        // next source row (scan) / next target offset (copyback)
  SOURCE_ROWS: 'MEAS_5M_SOURCE_ROWS',
  DONE: 'MEAS_5M_DONE',
  LAST_COARSEN: 'MEAS_1H_LAST_RUN'
});

function measurementEpochMs_(value) {
  if (value instanceof Date && !isNaN(value)) return value.getTime();
  const text = String(value == null ? '' : value).trim();
  if (!text) return null;
  const ms = Date.parse(text);
  return isNaN(ms) ? null : ms;
}

/** Same text as Kotlin Instant.toString() for whole-second instants. */
function measurementIso_(ms) {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

/**
 * Classifies a measurement id:
 *   `<rec>|5m|<sec>` / `<rec>|1h|<sec>` -> bucket rows
 *   `<rec>|<index>|<sampleTime>`        -> legacy per-sample rows
 * Returns { recordId, kind: '5m' | '1h' | 'sample' } or null for anything else.
 */
function parseMeasurementId_(id) {
  const text = String(id == null ? '' : id);
  for (const bucket of [MEASUREMENT_BUCKET_FINE, MEASUREMENT_BUCKET_COARSE]) {
    const marker = `|${bucket.tag}|`;
    const at = text.lastIndexOf(marker);
    if (at > 0 && /^-?\d+$/.test(text.slice(at + marker.length))) {
      return { recordId: text.slice(0, at), kind: bucket.tag };
    }
  }
  const last = text.lastIndexOf('|');
  if (last <= 0) return null;
  const prev = text.lastIndexOf('|', last - 1);
  if (prev <= 0 || !/^\d+$/.test(text.slice(prev + 1, last))) return null;
  return { recordId: text.slice(0, prev), kind: 'sample' };
}

function isRawHighFrequencyMeasurementV1_(type, id) {
  if (!MEASUREMENT_HF_TYPES.has(String(type || ''))) return false;
  const parsed = parseMeasurementId_(id);
  return Boolean(parsed && parsed.kind === 'sample');
}

function assertMeasurementsWritableV1_() {
  const phase = PropertiesService.getScriptProperties().getProperty(MEASUREMENT_MIGRATION_PROP.PHASE);
  if (phase === 'copyback') {
    // The client treats LOCK_BUSY as retryable, so syncs resume after the migration.
    throw new Error('LOCK_BUSY: идёт перезапись HC_Измерения после миграции, повторите позже');
  }
}

function padMeasurementRow_(row) {
  const out = row.slice(0, MEASUREMENT_WIDTH);
  while (out.length < MEASUREMENT_WIDTH) out.push('');
  return out;
}

function measurementNumber_(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Folds a row (raw sample or bucket) into `groups` at the given bucket size. */
function accumulateMeasurementBucket_(groups, row, bucket) {
  const C = MEASUREMENT_COL;
  const parsed = parseMeasurementId_(row[C.ID]);
  const value = measurementNumber_(row[C.VALUE]);
  const ms = measurementEpochMs_(row[C.TIME]) != null
    ? measurementEpochMs_(row[C.TIME])
    : measurementEpochMs_(row[C.START]);
  if (!parsed || value == null || ms == null) return false;

  const samples = measurementNumber_(row[C.SAMPLES]);
  const n = samples != null && samples > 0 ? samples : 1;
  const lo = measurementNumber_(row[C.MIN]);
  const hi = measurementNumber_(row[C.MAX]);
  const startSec = Math.floor(ms / 1000 / bucket.seconds) * bucket.seconds;
  const key = `${parsed.recordId}|${bucket.tag}|${startSec}`;
  let g = groups.get(key);
  if (!g) {
    g = {
      id: key, startSec, seconds: bucket.seconds,
      type: row[C.TYPE], unit: row[C.UNIT], pkg: row[C.PKG], name: row[C.NAME],
      synced: '', n: 0, sum: 0, min: Infinity, max: -Infinity
    };
    groups.set(key, g);
  }
  g.n += n;
  g.sum += value * n;
  g.min = Math.min(g.min, lo != null ? lo : value);
  g.max = Math.max(g.max, hi != null ? hi : value);
  const synced = row[C.SYNCED] instanceof Date ? row[C.SYNCED].toISOString() : String(row[C.SYNCED] || '');
  if (synced > g.synced) g.synced = synced;
  return true;
}

function measurementGroupRow_(g) {
  const start = g.startSec * 1000;
  return [
    g.id, measurementIso_(start), measurementIso_(start), measurementIso_(start + g.seconds * 1000),
    g.type, g.sum / g.n, g.unit, g.pkg, g.name, g.synced, g.n, g.min, g.max
  ];
}

/** Weighted merge of two bucket rows with the same id. */
function mergeMeasurementBucketRows_(a, b) {
  const C = MEASUREMENT_COL;
  const groups = new Map();
  const bucket = parseMeasurementId_(a[C.ID]).kind === MEASUREMENT_BUCKET_COARSE.tag
    ? MEASUREMENT_BUCKET_COARSE
    : MEASUREMENT_BUCKET_FINE;
  accumulateMeasurementBucket_(groups, a, bucket);
  accumulateMeasurementBucket_(groups, b, bucket);
  const merged = Array.from(groups.values());
  if (merged.length !== 1) return padMeasurementRow_(b);
  return measurementGroupRow_(merged[0]);
}

/**
 * Upsert for measurement rows where bucket rows (5m/1h) are MERGED with an existing row
 * of the same id instead of replacing it. Other rows replace, like upsertByKey_.
 */
function mergeMeasurementRows_(sheet, rows) {
  if (!rows.length) return;
  const isBucket = id => {
    const parsed = parseMeasurementId_(id);
    return Boolean(parsed && parsed.kind !== 'sample');
  };
  const existing = new Map();
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues().forEach((row, index) => {
      const key = String(row[0] || '').trim();
      if (key) existing.set(key, index + 2);
    });
  }
  const width = Math.min(sheet.getMaxColumns(), MEASUREMENT_WIDTH);
  const updates = new Map();
  const appendIndex = new Map();
  const appends = [];
  rows.forEach(raw => {
    const row = padMeasurementRow_(raw);
    const key = String(row[0] || '').trim();
    if (!key) return;
    const at = existing.get(key);
    if (at) {
      if (isBucket(key)) {
        const current = updates.get(at) || padMeasurementRow_(sheet.getRange(at, 1, 1, width).getValues()[0]);
        updates.set(at, mergeMeasurementBucketRows_(current, row));
      } else {
        updates.set(at, row);
      }
    } else if (appendIndex.has(key)) {
      const index = appendIndex.get(key);
      appends[index] = isBucket(key) ? mergeMeasurementBucketRows_(appends[index], row) : row;
    } else {
      appendIndex.set(key, appends.length);
      appends.push(row);
    }
  });
  writeRowRuns_(sheet, updates, MEASUREMENT_WIDTH);
  if (appends.length) {
    const start = sheet.getLastRow() + 1;
    ensureSheetRows_(sheet, start + appends.length - 1);
    sheet.getRange(start, 1, appends.length, MEASUREMENT_WIDTH).setValues(appends);
  }
}

function ensureSheetRows_(sheet, lastNeededRow) {
  const maxRows = sheet.getMaxRows();
  if (maxRows < lastNeededRow) sheet.insertRowsAfter(maxRows, lastNeededRow - maxRows);
}

function ensureMeasurementColumns_(sheet) {
  if (sheet.getMaxColumns() < MEASUREMENT_WIDTH) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), MEASUREMENT_WIDTH - sheet.getMaxColumns());
  }
}

function scheduleMeasurementMigrationContinuation_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'migrateMeasurementsTo5mV1')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('migrateMeasurementsTo5mV1').timeBased().after(60 * 1000).create();
}

/**
 * One-time migration of legacy per-sample HF rows into 5-minute buckets.
 *
 * Phase "scan": reads HC_Измерения in chunks; legacy HF sample rows become buckets,
 * everything else (spot values, intervals, rows already bucketed by the 1.6.35 client)
 * is copied unchanged into a temporary sheet. Rows the clients append meanwhile are
 * picked up because the cursor runs to the current last row.
 * Phase "copyback": the temporary sheet is written back into HC_Измерения (same sheet,
 * so formulas that reference it keep working), surplus rows are deleted to free cells,
 * and the temporary sheet is removed. Writes to measurements are refused with
 * LOCK_BUSY during this phase; clients retry automatically.
 *
 * Resumes itself via a one-off time trigger until finished. Safe to run again.
 */
function migrateMeasurementsTo5mV1() {
  // Copyback blocks all writes, so it is finished even when jobs are paused.
  if (serverJobsPausedV1_() && PropertiesService.getScriptProperties().getProperty(MEASUREMENT_MIGRATION_PROP.PHASE) !== 'copyback') {
    return { ok: true, status: 'paused' };
  }
  if (driveArchiveEnabledV1_()) return { ok: true, status: 'drive-archive-enabled' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    scheduleMeasurementMigrationContinuation_();
    return { ok: true, status: 'lock-busy-rescheduled' };
  }
  markLockHolderV1_('фоновая задача: migrateMeasurementsTo5mV1', '', 'сервер');
  try {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(MEASUREMENT_MIGRATION_PROP.DONE) === '1' &&
        !props.getProperty(MEASUREMENT_MIGRATION_PROP.PHASE)) {
      return { ok: true, status: 'already-migrated' };
    }
    const spreadsheet = getSpreadsheet_();
    const source = ensureSheet_(spreadsheet, MEASUREMENTS_SHEET, MEASUREMENT_HEADERS);
    ensureMeasurementColumns_(source);
    const startedAt = Date.now();
    let phase = props.getProperty(MEASUREMENT_MIGRATION_PROP.PHASE) || '';

    if (!phase) {
      const stale = spreadsheet.getSheetByName(MEASUREMENT_MIGRATION_TARGET_SHEET);
      if (stale) spreadsheet.deleteSheet(stale);
      phase = 'scan';
      props.setProperty(MEASUREMENT_MIGRATION_PROP.PHASE, phase);
      props.setProperty(MEASUREMENT_MIGRATION_PROP.CURSOR, '2');
      props.setProperty(MEASUREMENT_MIGRATION_PROP.SOURCE_ROWS, String(Math.max(0, source.getLastRow() - 1)));
    }
    const target = spreadsheet.getSheetByName(MEASUREMENT_MIGRATION_TARGET_SHEET) ||
      ensureSheet_(spreadsheet, MEASUREMENT_MIGRATION_TARGET_SHEET, MEASUREMENT_HEADERS);
    ensureMeasurementColumns_(target);

    if (phase === 'scan') {
      let cursor = Number(props.getProperty(MEASUREMENT_MIGRATION_PROP.CURSOR) || 2);
      const width = Math.min(source.getMaxColumns(), MEASUREMENT_WIDTH);
      while (cursor <= source.getLastRow() && Date.now() - startedAt < MEASUREMENT_TIME_BUDGET_MS) {
        const count = Math.min(MEASUREMENT_CHUNK_ROWS, source.getLastRow() - cursor + 1);
        const values = source.getRange(cursor, 1, count, width).getValues().map(padMeasurementRow_);
        const groups = new Map();
        const passthrough = [];
        values.forEach(row => {
          const isRawHf = isRawHighFrequencyMeasurementV1_(row[MEASUREMENT_COL.TYPE], row[MEASUREMENT_COL.ID]);
          if (!isRawHf || !accumulateMeasurementBucket_(groups, row, MEASUREMENT_BUCKET_FINE)) {
            passthrough.push(row);
          }
        });
        // Buckets from legacy samples first, then pass-through rows: a bucket uploaded by the
        // 1.6.35 client is authoritative and must replace, not be merged with, legacy samples.
        mergeMeasurementRows_(target, Array.from(groups.values()).map(measurementGroupRow_));
        upsertByKey_(target, passthrough, 1);
        cursor += count;
        props.setProperty(MEASUREMENT_MIGRATION_PROP.CURSOR, String(cursor));
      }
      if (cursor <= source.getLastRow()) {
        scheduleMeasurementMigrationContinuation_();
        return { ok: true, status: 'scan', cursor, sourceRows: source.getLastRow() - 1 };
      }
      phase = 'copyback';
      props.setProperty(MEASUREMENT_MIGRATION_PROP.PHASE, phase);
      props.setProperty(MEASUREMENT_MIGRATION_PROP.CURSOR, '0');
      if (source.getLastRow() >= 2) {
        source.getRange(2, 1, source.getLastRow() - 1, source.getMaxColumns()).clearContent();
      }
    }

    // phase === 'copyback'
    let offset = Number(props.getProperty(MEASUREMENT_MIGRATION_PROP.CURSOR) || 0);
    const total = Math.max(0, target.getLastRow() - 1);
    while (offset < total && Date.now() - startedAt < MEASUREMENT_TIME_BUDGET_MS) {
      const count = Math.min(MEASUREMENT_CHUNK_ROWS, total - offset);
      const values = target.getRange(2 + offset, 1, count, MEASUREMENT_WIDTH).getValues();
      ensureSheetRows_(source, 1 + offset + count);
      source.getRange(2 + offset, 1, count, MEASUREMENT_WIDTH).setValues(values);
      offset += count;
      props.setProperty(MEASUREMENT_MIGRATION_PROP.CURSOR, String(offset));
    }
    if (offset < total) {
      scheduleMeasurementMigrationContinuation_();
      return { ok: true, status: 'copyback', offset, total };
    }

    // Free the cells of the old raw rows; keep at least one (empty) data row because
    // Sheets refuses to delete every non-frozen row.
    const keepRows = Math.max(total + 1, 2);
    const surplus = source.getMaxRows() - keepRows;
    if (surplus > 0) source.deleteRows(keepRows + 1, surplus);
    spreadsheet.deleteSheet(target);
    const sourceRows = Number(props.getProperty(MEASUREMENT_MIGRATION_PROP.SOURCE_ROWS) || 0);
    props.deleteProperty(MEASUREMENT_MIGRATION_PROP.PHASE);
    props.deleteProperty(MEASUREMENT_MIGRATION_PROP.CURSOR);
    props.deleteProperty(MEASUREMENT_MIGRATION_PROP.SOURCE_ROWS);
    props.setProperty(MEASUREMENT_MIGRATION_PROP.DONE, '1');
    ScriptApp.getProjectTriggers()
      .filter(t => t.getHandlerFunction() === 'migrateMeasurementsTo5mV1')
      .forEach(t => ScriptApp.deleteTrigger(t));
    ensureSheet_(spreadsheet, LOG_SHEET, LOG_HEADERS).appendRow([
      new Date(), 'Maintenance', '', '', 0, 0, 'OK',
      `HC_Измерения → 5-минутные корзины: было строк ${sourceRows}, стало ${total}`
    ]);
    return { ok: true, status: 'done', rowsBefore: sourceRows, rowsAfter: total };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/**
 * Daily job: HF rows (5-minute buckets or stray raw samples) older than
 * MEASUREMENT_COARSE_AFTER_DAYS are merged into 1-hour buckets. Day aggregates in
 * HC_Дни are not touched. New hourly rows are written before the source rows are
 * deleted, so an interrupted run can only inflate Samples, never lose data.
 */
function compactOldMeasurementsV1() {
  if (serverJobsPausedV1_()) return { ok: true, status: 'paused' };
  if (driveArchiveEnabledV1_()) return archiveDashboardHistoryV1();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: true, status: 'lock-busy' };
  markLockHolderV1_('фоновая задача: compactOldMeasurementsV1', '', 'сервер');
  try {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(MEASUREMENT_MIGRATION_PROP.PHASE)) {
      return { ok: true, status: 'migration-in-progress' };
    }
    const spreadsheet = getSpreadsheet_();
    const sheet = spreadsheet.getSheetByName(MEASUREMENTS_SHEET);
    if (!sheet || sheet.getLastRow() < 2) return { ok: true, status: 'empty' };
    ensureMeasurementColumns_(sheet);
    const cutoffMs = Date.now() - MEASUREMENT_COARSE_AFTER_DAYS * 24 * 3600 * 1000;
    const startedAt = Date.now();

    const candidates = [];
    const lastRow = sheet.getLastRow();
    for (let row = 2; row <= lastRow && candidates.length < MEASUREMENT_COARSEN_MAX_ROWS &&
         Date.now() - startedAt < MEASUREMENT_TIME_BUDGET_MS / 3; row += MEASUREMENT_CHUNK_ROWS) {
      const count = Math.min(MEASUREMENT_CHUNK_ROWS, lastRow - row + 1);
      sheet.getRange(row, 1, count, 5).getValues().forEach((v, i) => {
        if (candidates.length >= MEASUREMENT_COARSEN_MAX_ROWS) return;
        if (!MEASUREMENT_HF_TYPES.has(String(v[MEASUREMENT_COL.TYPE] || ''))) return;
        const parsed = parseMeasurementId_(v[MEASUREMENT_COL.ID]);
        if (!parsed || parsed.kind === MEASUREMENT_BUCKET_COARSE.tag) return;
        const ms = measurementEpochMs_(v[MEASUREMENT_COL.TIME]) != null
          ? measurementEpochMs_(v[MEASUREMENT_COL.TIME])
          : measurementEpochMs_(v[MEASUREMENT_COL.START]);
        if (ms != null && ms < cutoffMs) candidates.push(row + i);
      });
    }
    if (!candidates.length) {
      props.setProperty(MEASUREMENT_MIGRATION_PROP.LAST_COARSEN, `${new Date().toISOString()} · 0`);
      return { ok: true, status: 'nothing-to-do' };
    }

    const groups = new Map();
    let i = 0;
    while (i < candidates.length) {
      let j = i;
      while (j + 1 < candidates.length && candidates[j + 1] === candidates[j] + 1) j++;
      sheet.getRange(candidates[i], 1, j - i + 1, MEASUREMENT_WIDTH).getValues()
        .forEach(row => accumulateMeasurementBucket_(groups, padMeasurementRow_(row), MEASUREMENT_BUCKET_COARSE));
      i = j + 1;
    }
    mergeMeasurementRows_(sheet, Array.from(groups.values()).map(measurementGroupRow_));
    deleteRowRuns_(sheet, candidates);
    props.setProperty(MEASUREMENT_MIGRATION_PROP.LAST_COARSEN,
      `${new Date().toISOString()} · ${candidates.length} → ${groups.size}`);
    ensureSheet_(spreadsheet, LOG_SHEET, LOG_HEADERS).appendRow([
      new Date(), 'Maintenance', '', '', 0, 0, 'OK',
      `HC_Измерения: старше ${MEASUREMENT_COARSE_AFTER_DAYS} дн. ${candidates.length} строк → ${groups.size} часовых`
    ]);
    return { ok: true, status: 'compacted', rows: candidates.length, hourly: groups.size };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function installMeasurementMaintenanceV1() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'compactOldMeasurementsV1')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('compactOldMeasurementsV1').timeBased().everyDays(1).atHour(4).create();
  return { ok: true, installed: 'compactOldMeasurementsV1 daily at ~04:00' };
}

function measurementMaintenanceStatusV1() {
  const props = PropertiesService.getScriptProperties();
  const sheet = getSpreadsheet_().getSheetByName(MEASUREMENTS_SHEET);
  const status = {
    rows: sheet ? Math.max(0, sheet.getLastRow() - 1) : 0,
    maxRows: sheet ? sheet.getMaxRows() : 0,
    migrated: props.getProperty(MEASUREMENT_MIGRATION_PROP.DONE) === '1',
    phase: props.getProperty(MEASUREMENT_MIGRATION_PROP.PHASE) || '',
    cursor: props.getProperty(MEASUREMENT_MIGRATION_PROP.CURSOR) || '',
    lastCoarsen: props.getProperty(MEASUREMENT_MIGRATION_PROP.LAST_COARSEN) || ''
  };
  console.log(JSON.stringify(status));
  return status;
}


// ===== Google Health API connector v1 =====
//
// Primary cloud fallback for new integrations. The legacy Fitbit Web API is
// retained only for existing credentials during the migration window.
const GOOGLE_HEALTH_V1 = Object.freeze({
  AUTH_URL: 'https://accounts.google.com/o/oauth2/v2/auth',
  TOKEN_URL: 'https://oauth2.googleapis.com/token',
  API_BASE: 'https://health.googleapis.com/v4',
  SOURCE_PACKAGE: 'google.health.api',
  SOURCE_NAME: 'Google Health API',
  SLEEP_SCOPE: 'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  TOKEN_SKEW_MS: 120000,
  OAUTH_STATE_TTL_MS: 20 * 60 * 1000
});

const GOOGLE_HEALTH_PROP = Object.freeze({
  CLIENT_ID: 'GOOGLE_HEALTH_CLIENT_ID',
  CLIENT_SECRET: 'GOOGLE_HEALTH_CLIENT_SECRET',
  REDIRECT_URI: 'GOOGLE_HEALTH_REDIRECT_URI',
  ACCESS_TOKEN: 'GOOGLE_HEALTH_ACCESS_TOKEN',
  REFRESH_TOKEN: 'GOOGLE_HEALTH_REFRESH_TOKEN',
  EXPIRES_AT: 'GOOGLE_HEALTH_TOKEN_EXPIRES_AT',
  SCOPE: 'GOOGLE_HEALTH_SCOPE',
  OAUTH_STATE: 'GOOGLE_HEALTH_OAUTH_STATE',
  OAUTH_STATE_AT: 'GOOGLE_HEALTH_OAUTH_STATE_AT',
  LAST_SYNC_AT: 'GOOGLE_HEALTH_LAST_SYNC_AT',
  LAST_STATUS: 'GOOGLE_HEALTH_LAST_STATUS'
});

function googleHealthRedirectUriV1_() {
  const serviceUrl = String(ScriptApp.getService().getUrl() || '').trim();
  if (!/^https:\/\//i.test(serviceUrl)) {
    throw new Error('Сначала разверни Apps Script как Web App');
  }
  return serviceUrl;
}

function configureGoogleHealthOAuthV1_(clientId, clientSecret) {
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  if (!id || !secret) throw new Error('Нужны Google OAuth Client ID и Client Secret');
  if (id.length > 512 || secret.length > 1024) throw new Error('Некорректные Google OAuth credentials');

  const props = PropertiesService.getScriptProperties();
  const previousId = String(props.getProperty(GOOGLE_HEALTH_PROP.CLIENT_ID) || '');
  const previousSecret = String(props.getProperty(GOOGLE_HEALTH_PROP.CLIENT_SECRET) || '');
  if ((previousId && previousId !== id) || (previousSecret && previousSecret !== secret)) {
    [
      GOOGLE_HEALTH_PROP.ACCESS_TOKEN,
      GOOGLE_HEALTH_PROP.REFRESH_TOKEN,
      GOOGLE_HEALTH_PROP.EXPIRES_AT,
      GOOGLE_HEALTH_PROP.SCOPE,
      GOOGLE_HEALTH_PROP.OAUTH_STATE,
      GOOGLE_HEALTH_PROP.OAUTH_STATE_AT,
      GOOGLE_HEALTH_PROP.LAST_SYNC_AT,
      GOOGLE_HEALTH_PROP.LAST_STATUS
    ].forEach(key => props.deleteProperty(key));
  }

  const redirectUri = googleHealthRedirectUriV1_();
  props.setProperties({
    [GOOGLE_HEALTH_PROP.CLIENT_ID]: id,
    [GOOGLE_HEALTH_PROP.CLIENT_SECRET]: secret,
    [GOOGLE_HEALTH_PROP.REDIRECT_URI]: redirectUri
  }, false);

  return {
    ok: true,
    redirectUri: redirectUri,
    authorizationUrl: getGoogleHealthAuthorizationUrlV1_(),
    status: googleHealthStatusV1_(),
    message: 'Google Health OAuth сохранён. Открой authorizationUrl и разреши доступ ко сну.'
  };
}

function getGoogleHealthAuthorizationUrlV1_() {
  const props = PropertiesService.getScriptProperties();
  const clientId = String(props.getProperty(GOOGLE_HEALTH_PROP.CLIENT_ID) || '').trim();
  if (!clientId) throw new Error('Сначала настрой Google OAuth Client ID и Client Secret');
  const redirectUri = String(props.getProperty(GOOGLE_HEALTH_PROP.REDIRECT_URI) || '').trim() || googleHealthRedirectUriV1_();

  const state = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props.setProperty(GOOGLE_HEALTH_PROP.OAUTH_STATE, state);
  props.setProperty(GOOGLE_HEALTH_PROP.OAUTH_STATE_AT, String(Date.now()));

  const query = [
    ['client_id', clientId],
    ['redirect_uri', redirectUri],
    ['response_type', 'code'],
    ['scope', GOOGLE_HEALTH_V1.SLEEP_SCOPE],
    ['access_type', 'offline'],
    ['prompt', 'consent'],
    ['include_granted_scopes', 'true'],
    ['state', state]
  ].map(pair => encodeURIComponent(pair[0]) + '=' + encodeURIComponent(pair[1])).join('&');

  return GOOGLE_HEALTH_V1.AUTH_URL + '?' + query;
}

function googleHealthIsOAuthCallbackV1_(e) {
  const params = e && e.parameter || {};
  if (!params.code || !params.state) return false;
  const expected = String(PropertiesService.getScriptProperties().getProperty(GOOGLE_HEALTH_PROP.OAUTH_STATE) || '');
  return Boolean(expected && String(params.state) === expected);
}

function googleHealthHandleOAuthCallbackV1_(e) {
  const params = e && e.parameter || {};
  const props = PropertiesService.getScriptProperties();
  const expectedState = String(props.getProperty(GOOGLE_HEALTH_PROP.OAUTH_STATE) || '');
  const receivedState = String(params.state || '');
  const stateAt = Number(props.getProperty(GOOGLE_HEALTH_PROP.OAUTH_STATE_AT) || 0);

  if (params.error) {
    return json_({ ok: false, googleHealth: true, error: String(params.error), message: String(params.error_description || params.error) });
  }
  if (!expectedState || !receivedState || expectedState !== receivedState ||
      !stateAt || Date.now() - stateAt > GOOGLE_HEALTH_V1.OAUTH_STATE_TTL_MS) {
    return json_({ ok: false, googleHealth: true, error: 'oauth_state_invalid', message: 'Google Health OAuth state недействителен или устарел' });
  }

  const code = String(params.code || '').trim();
  if (!code) return json_({ ok: false, googleHealth: true, error: 'oauth_code_missing', message: 'Google OAuth не вернул authorization code' });

  try {
    googleHealthExchangeTokenV1_({
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: String(props.getProperty(GOOGLE_HEALTH_PROP.REDIRECT_URI) || googleHealthRedirectUriV1_())
    });
    props.deleteProperty(GOOGLE_HEALTH_PROP.OAUTH_STATE);
    props.deleteProperty(GOOGLE_HEALTH_PROP.OAUTH_STATE_AT);
    props.setProperty(GOOGLE_HEALTH_PROP.LAST_STATUS, 'OAuth подключён; Google Health готов к синхронизации сна');
    return json_({
      ok: true,
      googleHealth: true,
      message: 'Google Health подключён. Вернись в Health Connector и запусти восстановление сна.',
      status: googleHealthStatusV1_()
    });
  } catch (error) {
    return json_({
      ok: false,
      googleHealth: true,
      error: String(error && error.message || error),
      message: String(error && error.message || error)
    });
  }
}

function googleHealthStatusV1_() {
  const props = PropertiesService.getScriptProperties();
  const expiresAt = Number(props.getProperty(GOOGLE_HEALTH_PROP.EXPIRES_AT) || 0);
  let redirectUri = '';
  try {
    redirectUri = String(props.getProperty(GOOGLE_HEALTH_PROP.REDIRECT_URI) || '').trim() || googleHealthRedirectUriV1_();
  } catch (_) {}
  return {
    configured: Boolean(props.getProperty(GOOGLE_HEALTH_PROP.CLIENT_ID) && props.getProperty(GOOGLE_HEALTH_PROP.CLIENT_SECRET)),
    authorized: Boolean(props.getProperty(GOOGLE_HEALTH_PROP.REFRESH_TOKEN) || props.getProperty(GOOGLE_HEALTH_PROP.ACCESS_TOKEN)),
    redirectUri: redirectUri,
    scope: props.getProperty(GOOGLE_HEALTH_PROP.SCOPE) || '',
    tokenExpiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    lastSyncAt: props.getProperty(GOOGLE_HEALTH_PROP.LAST_SYNC_AT) || null,
    lastStatus: props.getProperty(GOOGLE_HEALTH_PROP.LAST_STATUS) || ''
  };
}

function googleHealthExchangeTokenV1_(grantPayload) {
  const props = PropertiesService.getScriptProperties();
  const clientId = String(props.getProperty(GOOGLE_HEALTH_PROP.CLIENT_ID) || '').trim();
  const clientSecret = String(props.getProperty(GOOGLE_HEALTH_PROP.CLIENT_SECRET) || '').trim();
  if (!clientId || !clientSecret) throw new Error('Google Health OAuth credentials не настроены');

  const response = UrlFetchApp.fetch(GOOGLE_HEALTH_V1.TOKEN_URL, {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    payload: Object.assign({
      client_id: clientId,
      client_secret: clientSecret
    }, grantPayload || {}),
    muteHttpExceptions: true
  });
  const code = response.getResponseCode();
  const text = response.getContentText();
  let json = {};
  try { json = JSON.parse(text || '{}'); } catch (_) {}
  if (code < 200 || code >= 300 || !json.access_token) {
    throw new Error('Google OAuth HTTP ' + code + ': ' + String(json.error_description || json.error || text || 'unknown error').slice(0, 500));
  }

  const values = {};
  values[GOOGLE_HEALTH_PROP.ACCESS_TOKEN] = String(json.access_token);
  values[GOOGLE_HEALTH_PROP.EXPIRES_AT] = String(Date.now() + Math.max(60, Number(json.expires_in || 3600)) * 1000);
  if (json.refresh_token) values[GOOGLE_HEALTH_PROP.REFRESH_TOKEN] = String(json.refresh_token);
  if (json.scope) values[GOOGLE_HEALTH_PROP.SCOPE] = String(json.scope);
  props.setProperties(values, false);
  return json;
}

function googleHealthAccessTokenV1_() {
  const props = PropertiesService.getScriptProperties();
  let token = String(props.getProperty(GOOGLE_HEALTH_PROP.ACCESS_TOKEN) || '').trim();
  const expiresAt = Number(props.getProperty(GOOGLE_HEALTH_PROP.EXPIRES_AT) || 0);
  if (!token || !expiresAt || Date.now() + GOOGLE_HEALTH_V1.TOKEN_SKEW_MS >= expiresAt) {
    const refreshToken = String(props.getProperty(GOOGLE_HEALTH_PROP.REFRESH_TOKEN) || '').trim();
    if (!refreshToken) throw new Error('Нет Google Health refresh token; нужна повторная авторизация');
    const refreshed = googleHealthExchangeTokenV1_({
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    });
    token = String(refreshed.access_token || '');
  }
  if (!token) throw new Error('Google Health access token отсутствует');
  return token;
}

function googleHealthFetchJsonV1_(url, allowRefresh) {
  const token = googleHealthAccessTokenV1_();
  const response = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    muteHttpExceptions: true
  });
  const code = response.getResponseCode();
  const text = response.getContentText();
  let json = {};
  try { json = JSON.parse(text || '{}'); } catch (_) {}

  if (code === 401 && allowRefresh !== false) {
    PropertiesService.getScriptProperties().setProperty(GOOGLE_HEALTH_PROP.EXPIRES_AT, '0');
    return googleHealthFetchJsonV1_(url, false);
  }
  if (code === 429) throw new Error('Google Health API rate limit');
  if (code < 200 || code >= 300) {
    const detail = json && json.error && (json.error.message || json.error.status) || text || 'unknown error';
    throw new Error('Google Health API HTTP ' + code + ': ' + String(detail).slice(0, 700));
  }
  return json;
}

function googleHealthListSleepForDateV1_(date) {
  const next = addDaysToDateKeyV3_(date, 1, Session.getScriptTimeZone());
  const filter = 'sleep.interval.civil_end_time >= "' + date + '" AND sleep.interval.civil_end_time < "' + next + '"';
  const base = GOOGLE_HEALTH_V1.API_BASE + '/users/me/dataTypes/sleep/dataPoints';
  const all = [];
  let pageToken = '';
  let pages = 0;
  do {
    let url = base + '?pageSize=25&filter=' + encodeURIComponent(filter);
    if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
    const json = googleHealthFetchJsonV1_(url, true);
    const points = Array.isArray(json.dataPoints) ? json.dataPoints : [];
    points.forEach(point => all.push(point));
    pageToken = String(json.nextPageToken || '');
    pages++;
  } while (pageToken && pages < 20);
  return all;
}

function googleHealthRepairSleepV1_(spreadsheet, logSheet, payload) {
  const date = String(payload && payload.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('googleHealthRepairSleepV1: некорректная дата');

  const status = googleHealthStatusV1_();
  if (!status.configured || !status.authorized) {
    return {
      ok: true,
      attempted: false,
      repaired: false,
      date: date,
      reason: !status.configured ? 'google-health-not-configured' : 'google-health-not-authorized',
      message: 'Google Health Cloud пока не подключён'
    };
  }

  const points = googleHealthListSleepForDateV1_(date);
  const syncedAt = new Date().toISOString();
  const sleepSessions = [];
  let totalAsleepMinutes = 0;
  let deep = 0, light = 0, rem = 0, awake = 0, stageCount = 0;
  let earliestStart = null, latestEnd = null;
  let mainMinutes = null, napMinutes = 0, napCount = 0;

  points.forEach(point => {
    const sleep = point && point.sleep || null;
    const interval = sleep && sleep.interval || {};
    const start = String(interval.startTime || '');
    const end = String(interval.endTime || '');
    if (!sleep || !start || !end) return;

    const summary = sleep.summary || {};
    const metadata = sleep.metadata || {};
    const stages = Array.isArray(sleep.stages) ? sleep.stages : [];
    const summaries = Array.isArray(summary.stagesSummary) ? summary.stagesSummary : [];

    const perType = {};
    summaries.forEach(item => {
      const type = String(item && item.type || '').toUpperCase();
      const minutes = Number(item && item.minutes || 0);
      if (type && Number.isFinite(minutes)) perType[type] = (perType[type] || 0) + minutes;
    });
    if (!summaries.length && stages.length) {
      stages.forEach(stage => {
        const type = String(stage && stage.type || '').toUpperCase();
        const a = Date.parse(String(stage && stage.startTime || ''));
        const b = Date.parse(String(stage && stage.endTime || ''));
        const minutes = Number.isFinite(a) && Number.isFinite(b) && b > a ? (b - a) / 60000 : 0;
        if (type && minutes > 0) perType[type] = (perType[type] || 0) + minutes;
      });
    }

    const asleepMinutesRaw = Number(summary.minutesAsleep);
    const asleepMinutes = Number.isFinite(asleepMinutesRaw)
      ? asleepMinutesRaw
      : (perType.LIGHT || 0) + (perType.DEEP || 0) + (perType.REM || 0) + (perType.ASLEEP || 0);
    const durationMinutes = (() => {
      const a = Date.parse(start), b = Date.parse(end);
      return Number.isFinite(a) && Number.isFinite(b) && b > a ? (b - a) / 60000 : null;
    })();

    totalAsleepMinutes += asleepMinutes;
    deep += perType.DEEP || 0;
    light += perType.LIGHT || 0;
    rem += perType.REM || 0;
    awake += Number.isFinite(Number(summary.minutesAwake)) ? Number(summary.minutesAwake) : (perType.AWAKE || 0);
    stageCount += stages.length;

    if (!earliestStart || start < earliestStart) earliestStart = start;
    if (!latestEnd || end > latestEnd) latestEnd = end;

    const isNap = metadata.nap === true;
    if (isNap) {
      napCount++;
      napMinutes += asleepMinutes;
    } else if (mainMinutes == null || asleepMinutes > mainMinutes) {
      mainMinutes = asleepMinutes;
    }

    const pointName = String(point.name || metadata.externalId || (start + '|' + end));
    sleepSessions.push({
      id: 'google-health|sleep|' + Utilities.base64EncodeWebSafe(
        Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pointName)
      ).replace(/=+$/g, '').slice(0, 40),
      start: start,
      end: end,
      durationMinutes: durationMinutes,
      title: isNap ? 'Nap' : 'Main sleep',
      notes: metadata.processed === false ? 'Google Health: stages processing' : '',
      deepSleepMinutes: deep === 0 && (perType.DEEP || 0) === 0 ? (perType.DEEP || 0) : (perType.DEEP || 0),
      lightSleepMinutes: perType.LIGHT || 0,
      remSleepMinutes: perType.REM || 0,
      awakeMinutes: Number.isFinite(Number(summary.minutesAwake)) ? Number(summary.minutesAwake) : (perType.AWAKE || 0),
      stageCount: stages.length,
      stagesJson: JSON.stringify(stages.map(stage => ({
        start: stage.startTime || '',
        end: stage.endTime || '',
        stageName: stage.type || ''
      }))),
      sourcePackage: GOOGLE_HEALTH_V1.SOURCE_PACKAGE,
      sourceName: GOOGLE_HEALTH_V1.SOURCE_NAME
    });
  });

  const repaired = sleepSessions.length > 0 && totalAsleepMinutes > 0;
  if (sleepSessions.length) {
    const day = {
      date: date,
      sleepHours: totalAsleepMinutes / 60,
      deepSleepMinutes: deep,
      lightSleepMinutes: light,
      remSleepMinutes: rem,
      awakeMinutes: awake,
      sleepStart: earliestStart,
      sleepEnd: latestEnd,
      sleepSessionCount: sleepSessions.length,
      sleepStageCount: stageCount,
      mainSleepHours: mainMinutes != null ? mainMinutes / 60 : null,
      napCount: napCount,
      napMinutes: napMinutes,
      sourcePackages: [GOOGLE_HEALTH_V1.SOURCE_PACKAGE],
      availableFields: [
        'sleepHours','deepSleepMinutes','lightSleepMinutes','remSleepMinutes','awakeMinutes',
        'sleepStart','sleepEnd','sleepSessionCount','sleepStageCount','mainSleepHours',
        'napCount','napMinutes','sourcePackages'
      ]
    };
    importHealthPayloadV3_(spreadsheet, logSheet, {
      action: 'healthSyncV3',
      deviceId: 'GoogleHealthAPI',
      rangeStart: date,
      rangeEnd: date,
      syncedAt: syncedAt,
      days: [day],
      workouts: [],
      sleepSessions: sleepSessions,
      measurements: [],
      sources: [{ packageName: GOOGLE_HEALTH_V1.SOURCE_PACKAGE, name: GOOGLE_HEALTH_V1.SOURCE_NAME }]
    });
  }

  const props = PropertiesService.getScriptProperties();
  props.setProperty(GOOGLE_HEALTH_PROP.LAST_SYNC_AT, new Date().toISOString());
  props.setProperty(
    GOOGLE_HEALTH_PROP.LAST_STATUS,
    repaired
      ? 'OK: сон ' + date + '; сессий ' + sleepSessions.length
      : 'Нет сна Google Health за ' + date
  );

  return {
    ok: true,
    attempted: true,
    repaired: repaired,
    date: date,
    sleepSessions: sleepSessions.length,
    sleepHours: repaired ? totalAsleepMinutes / 60 : null,
    message: repaired
      ? 'Сон восстановлен из Google Health API'
      : 'Google Health API не вернул сон за эту дату'
  };
}

// ===== Fitbit Web API connector v1 =====
//
// Google Health currently writes sleep to Health Connect but does not write
// heart rate, HRV, SpO2, respiratory rate or resting heart rate there.
// This server-side connector is therefore an additive, independent source for
// Fitbit vitals. It remains dormant until OAuth credentials are configured.
const FITBIT_V1 = Object.freeze({
  AUTH_URL: 'https://www.fitbit.com/oauth2/authorize',
  TOKEN_URL: 'https://api.fitbit.com/oauth2/token',
  API_BASE: 'https://api.fitbit.com',
  SOURCE_PACKAGE: 'fitbit.webapi',
  SOURCE_NAME: 'Fitbit Web API',
  SCHEDULED_DAYS: 3,
  MAX_MANUAL_DAYS: 30,
  TOKEN_SKEW_MS: 120000,
  OAUTH_STATE_TTL_MS: 20 * 60 * 1000,
  SCOPES: [
    'activity',
    'heartrate',
    'sleep',
    'oxygen_saturation',
    'respiratory_rate',
    'profile'
  ]
});

const FITBIT_PROP = Object.freeze({
  CLIENT_ID: 'FITBIT_CLIENT_ID',
  CLIENT_SECRET: 'FITBIT_CLIENT_SECRET',
  REDIRECT_URI: 'FITBIT_REDIRECT_URI',
  ACCESS_TOKEN: 'FITBIT_ACCESS_TOKEN',
  REFRESH_TOKEN: 'FITBIT_REFRESH_TOKEN',
  EXPIRES_AT: 'FITBIT_TOKEN_EXPIRES_AT',
  USER_ID: 'FITBIT_USER_ID',
  SCOPE: 'FITBIT_SCOPE',
  OAUTH_STATE: 'FITBIT_OAUTH_STATE',
  OAUTH_STATE_AT: 'FITBIT_OAUTH_STATE_AT',
  LAST_SYNC_AT: 'FITBIT_LAST_SYNC_AT',
  LAST_STATUS: 'FITBIT_LAST_STATUS'
});

/**
 * Run once from the Apps Script editor after creating a Personal Fitbit app.
 * The returned redirectUri must be registered EXACTLY in the Fitbit developer app.
 * Client secrets remain only in Script Properties and never go to Android/Sheets.
 */
function configureFitbitOAuthV1(clientId, clientSecret) {
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  if (!id || !secret) throw new Error('Нужны Fitbit clientId и clientSecret');
  if (id.length > 128 || secret.length > 512) throw new Error('Некорректные Fitbit OAuth credentials');

  const props = PropertiesService.getScriptProperties();
  const previousId = String(props.getProperty(FITBIT_PROP.CLIENT_ID) || '');
  const previousSecret = String(props.getProperty(FITBIT_PROP.CLIENT_SECRET) || '');
  const redirectUri = fitbitRedirectUriV1_();

  if ((previousId && previousId !== id) || (previousSecret && previousSecret !== secret)) {
    [
      FITBIT_PROP.ACCESS_TOKEN,
      FITBIT_PROP.REFRESH_TOKEN,
      FITBIT_PROP.EXPIRES_AT,
      FITBIT_PROP.USER_ID,
      FITBIT_PROP.SCOPE,
      FITBIT_PROP.OAUTH_STATE,
      FITBIT_PROP.OAUTH_STATE_AT,
      FITBIT_PROP.LAST_SYNC_AT,
      FITBIT_PROP.LAST_STATUS
    ].forEach(key => props.deleteProperty(key));
  }

  props.setProperties({
    [FITBIT_PROP.CLIENT_ID]: id,
    [FITBIT_PROP.CLIENT_SECRET]: secret,
    [FITBIT_PROP.REDIRECT_URI]: redirectUri
  }, false);

  return {
    ok: true,
    redirectUri,
    authorizationUrl: getFitbitAuthorizationUrlV1(),
    status: fitbitStatusV1_(),
    message: 'Fitbit OAuth сохранён. Открой authorizationUrl и разреши доступ.'
  };
}

function fitbitRedirectUriV1_() {
  const serviceUrl = String(ScriptApp.getService().getUrl() || '').trim();
  if (!/^https:\/\//i.test(serviceUrl)) {
    throw new Error('Сначала разверни Apps Script как Web App');
  }
  return serviceUrl + '?fitbit=callback';
}

function getFitbitAuthorizationUrlV1() {
  const props = PropertiesService.getScriptProperties();
  const clientId = String(props.getProperty(FITBIT_PROP.CLIENT_ID) || '').trim();
  const redirectUri = String(props.getProperty(FITBIT_PROP.REDIRECT_URI) || '').trim() || fitbitRedirectUriV1_();
  if (!clientId) {
    throw new Error('Сначала настрой Fitbit clientId и clientSecret');
  }

  const state = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  props.setProperty(FITBIT_PROP.OAUTH_STATE, state);
  props.setProperty(FITBIT_PROP.OAUTH_STATE_AT, String(Date.now()));

  const query = [
    ['response_type', 'code'],
    ['client_id', clientId],
    ['redirect_uri', redirectUri],
    ['scope', FITBIT_V1.SCOPES.join(' ')],
    ['state', state]
  ].map(pair => encodeURIComponent(pair[0]) + '=' + encodeURIComponent(pair[1])).join('&');

  return FITBIT_V1.AUTH_URL + '?' + query;
}

function fitbitHandleOAuthCallbackV1_(e) {
  const params = e && e.parameter || {};
  if (params.error) {
    return json_({ ok: false, fitbit: true, error: String(params.error), message: String(params.error_description || params.error) });
  }

  const props = PropertiesService.getScriptProperties();
  const expectedState = String(props.getProperty(FITBIT_PROP.OAUTH_STATE) || '');
  const stateAt = Number(props.getProperty(FITBIT_PROP.OAUTH_STATE_AT) || 0);
  const receivedState = String(params.state || '');
  if (!expectedState || !receivedState || expectedState !== receivedState ||
      !stateAt || Date.now() - stateAt > FITBIT_V1.OAUTH_STATE_TTL_MS) {
    return json_({ ok: false, fitbit: true, error: 'oauth_state_invalid', message: 'Fitbit OAuth state недействителен или устарел' });
  }

  const code = String(params.code || '').trim();
  if (!code) {
    return json_({ ok: false, fitbit: true, error: 'oauth_code_missing', message: 'Fitbit не вернул authorization code' });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return json_({ ok: false, fitbit: true, error: 'lock_busy', message: 'Сервер занят; повтори авторизацию' });
  }
  try {
    fitbitExchangeTokenV1_({
      grant_type: 'authorization_code',
      code: code,
      redirect_uri: String(props.getProperty(FITBIT_PROP.REDIRECT_URI) || '')
    });
    props.deleteProperty(FITBIT_PROP.OAUTH_STATE);
    props.deleteProperty(FITBIT_PROP.OAUTH_STATE_AT);
    fitbitInstallTriggerV1();
    props.setProperty(FITBIT_PROP.LAST_STATUS, 'OAuth подключён; ожидается синхронизация');
    return json_({
      ok: true,
      fitbit: true,
      message: 'Fitbit подключён. Автосинхронизация установлена.',
      status: fitbitStatusV1_()
    });
  } catch (error) {
    return json_({
      ok: false,
      fitbit: true,
      error: String(error && error.message || error),
      message: String(error && error.message || error)
    });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function fitbitStatusV1_() {
  const props = PropertiesService.getScriptProperties();
  const expiresAt = Number(props.getProperty(FITBIT_PROP.EXPIRES_AT) || 0);
  let redirectUri = '';
  try {
    redirectUri = String(props.getProperty(FITBIT_PROP.REDIRECT_URI) || '').trim() || fitbitRedirectUriV1_();
  } catch (_) {}
  return {
    configured: Boolean(props.getProperty(FITBIT_PROP.CLIENT_ID) && props.getProperty(FITBIT_PROP.CLIENT_SECRET)),
    authorized: Boolean(props.getProperty(FITBIT_PROP.REFRESH_TOKEN) || props.getProperty(FITBIT_PROP.ACCESS_TOKEN)),
    redirectUri: redirectUri,
    userId: props.getProperty(FITBIT_PROP.USER_ID) || '',
    scope: props.getProperty(FITBIT_PROP.SCOPE) || '',
    tokenExpiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    lastSyncAt: props.getProperty(FITBIT_PROP.LAST_SYNC_AT) || null,
    lastStatus: props.getProperty(FITBIT_PROP.LAST_STATUS) || ''
  };
}

function fitbitExchangeTokenV1_(grantPayload) {
  const props = PropertiesService.getScriptProperties();
  const clientId = String(props.getProperty(FITBIT_PROP.CLIENT_ID) || '').trim();
  const clientSecret = String(props.getProperty(FITBIT_PROP.CLIENT_SECRET) || '').trim();
  if (!clientId || !clientSecret) throw new Error('Fitbit OAuth credentials не настроены');

  const payload = Object.assign({ client_id: clientId }, grantPayload || {});
  const response = UrlFetchApp.fetch(FITBIT_V1.TOKEN_URL, {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    headers: {
      Authorization: 'Basic ' + Utilities.base64Encode(clientId + ':' + clientSecret)
    },
    payload: payload,
    muteHttpExceptions: true
  });
  const code = response.getResponseCode();
  const text = response.getContentText();
  let json = {};
  try { json = JSON.parse(text || '{}'); } catch (_) {}
  if (code < 200 || code >= 300 || !json.access_token) {
    throw new Error('Fitbit OAuth HTTP ' + code + ': ' + fitbitSafeErrorV1_(json, text));
  }

  const expiresIn = Math.max(60, Number(json.expires_in || 28800));
  const values = {};
  values[FITBIT_PROP.ACCESS_TOKEN] = String(json.access_token);
  values[FITBIT_PROP.EXPIRES_AT] = String(Date.now() + expiresIn * 1000);
  if (json.refresh_token) values[FITBIT_PROP.REFRESH_TOKEN] = String(json.refresh_token);
  if (json.user_id) values[FITBIT_PROP.USER_ID] = String(json.user_id);
  if (json.scope) values[FITBIT_PROP.SCOPE] = Array.isArray(json.scope) ? json.scope.join(' ') : String(json.scope);
  props.setProperties(values, false);
  return json;
}

function fitbitRefreshAccessTokenV1_() {
  const props = PropertiesService.getScriptProperties();
  const refreshToken = String(props.getProperty(FITBIT_PROP.REFRESH_TOKEN) || '').trim();
  if (!refreshToken) throw new Error('Нет Fitbit refresh token; нужна повторная OAuth-авторизация');
  return fitbitExchangeTokenV1_({
    grant_type: 'refresh_token',
    refresh_token: refreshToken
  });
}

function fitbitAccessTokenV1_() {
  const props = PropertiesService.getScriptProperties();
  let token = String(props.getProperty(FITBIT_PROP.ACCESS_TOKEN) || '').trim();
  const expiresAt = Number(props.getProperty(FITBIT_PROP.EXPIRES_AT) || 0);
  if (!token || !expiresAt || Date.now() + FITBIT_V1.TOKEN_SKEW_MS >= expiresAt) {
    const refreshed = fitbitRefreshAccessTokenV1_();
    token = String(refreshed.access_token || '');
  }
  if (!token) throw new Error('Fitbit access token отсутствует');
  return token;
}

function fitbitFetchJsonV1_(path, allowRefresh) {
  const token = fitbitAccessTokenV1_();
  const response = UrlFetchApp.fetch(FITBIT_V1.API_BASE + path, {
    method: 'get',
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/json'
    },
    muteHttpExceptions: true
  });
  const code = response.getResponseCode();
  const text = response.getContentText();
  let json = {};
  try { json = JSON.parse(text || '{}'); } catch (_) {}

  if (code === 401 && allowRefresh !== false) {
    fitbitRefreshAccessTokenV1_();
    return fitbitFetchJsonV1_(path, false);
  }
  if (code === 429) {
    const headers = response.getAllHeaders ? response.getAllHeaders() : {};
    const reset = headers['fitbit-rate-limit-reset'] || headers['Fitbit-Rate-Limit-Reset'] || '';
    throw new Error('Fitbit API rate limit' + (reset ? '; retry через ' + reset + ' сек.' : ''));
  }
  if (code === 404) return null;
  if (code < 200 || code >= 300) {
    throw new Error('Fitbit API HTTP ' + code + ' ' + path + ': ' + fitbitSafeErrorV1_(json, text));
  }
  return json;
}

function fitbitSafeErrorV1_(json, text) {
  const errors = json && Array.isArray(json.errors) ? json.errors : [];
  if (errors.length) {
    return errors.map(item => String(item.message || item.errorType || 'Fitbit error')).join('; ').slice(0, 500);
  }
  return String(text || 'unknown error').replace(/[\r\n]+/g, ' ').slice(0, 500);
}

function fitbitTryFetchV1_(path, warnings, label) {
  try {
    return fitbitFetchJsonV1_(path, true);
  } catch (error) {
    warnings.push(label + ': ' + String(error && error.message || error));
    return null;
  }
}

function fitbitInstallTriggerV1() {
  ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === 'fitbitScheduledSyncV1')
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger('fitbitScheduledSyncV1').timeBased().everyHours(6).create();
  return { ok: true, message: 'Fitbit sync trigger: каждые 6 часов' };
}

function fitbitRemoveTriggerV1() {
  let removed = 0;
  ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === 'fitbitScheduledSyncV1')
    .forEach(trigger => { ScriptApp.deleteTrigger(trigger); removed++; });
  return { ok: true, removed };
}

function fitbitRepairSleepV1_(spreadsheet, logSheet, payload) {
  const date = String(payload && payload.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('fitbitRepairSleepV1: некорректная дата');
  }

  const status = fitbitStatusV1_();
  if (!status.configured || !status.authorized) {
    return {
      ok: true,
      attempted: false,
      repaired: false,
      date: date,
      reason: !status.configured ? 'fitbit-not-configured' : 'fitbit-not-authorized',
      message: 'Fitbit Cloud fallback пока не подключён'
    };
  }

  const result = fitbitSyncDateV1_(spreadsheet, logSheet, date);
  const repaired = Number(result && result.sleepSessions || 0) > 0;
  return {
    ok: true,
    attempted: true,
    repaired: repaired,
    date: date,
    sleepSessions: Number(result && result.sleepSessions || 0),
    warnings: result && result.warnings || [],
    message: repaired
      ? 'Сон восстановлен из Fitbit Cloud'
      : 'Fitbit Cloud не вернул сон за эту дату'
  };
}

function fitbitScheduledSyncV1() {
  try {
    return fitbitSyncRecentV1(FITBIT_V1.SCHEDULED_DAYS);
  } catch (error) {
    PropertiesService.getScriptProperties().setProperty(
      FITBIT_PROP.LAST_STATUS,
      'ERROR: ' + String(error && error.message || error)
    );
    throw error;
  }
}

/**
 * Public manual repair entry point. Safe to run repeatedly: all writes are
 * idempotent and additive. It never clears a Health Connect value merely because
 * Fitbit did not return a metric.
 */
function fitbitSyncRecentV1(days) {
  if (serverJobsPausedV1_()) return { ok: true, status: 'paused' };
  const safeDays = Math.max(1, Math.min(FITBIT_V1.MAX_MANUAL_DAYS, Number(days || 3)));
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Fitbit sync: сервер занят другой синхронизацией');
  markLockHolderV1_('фоновая задача: fitbitSyncRecentV1', '', 'сервер');

  try {
    // Force token validation/refresh before mutating Sheets.
    fitbitAccessTokenV1_();

    const spreadsheet = getSpreadsheet_();
    const logSheet = ensureSheet_(spreadsheet, LOG_SHEET, LOG_HEADERS);
    const tz = spreadsheet.getSpreadsheetTimeZone();
    const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    const results = [];

    for (let offset = safeDays - 1; offset >= 0; offset--) {
      const date = addDaysToDateKeyV3_(today, -offset, tz);
      results.push(fitbitSyncDateV1_(spreadsheet, logSheet, date));
      if (offset > 0) Utilities.sleep(150);
    }

    const warnings = results.reduce((sum, item) => sum + item.warnings.length, 0);
    const props = PropertiesService.getScriptProperties();
    props.setProperty(FITBIT_PROP.LAST_SYNC_AT, new Date().toISOString());
    props.setProperty(
      FITBIT_PROP.LAST_STATUS,
      'OK: ' + results.length + ' дн.; предупреждений ' + warnings
    );
    return { ok: true, days: results.length, warnings, results };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function fitbitSyncDateV1_(spreadsheet, logSheet, date) {
  const warnings = [];
  const day = { date: date, availableFields: [], sourcePackages: [FITBIT_V1.SOURCE_PACKAGE] };
  const fields = new Set();
  const measurements = [];
  const sleepSessions = [];
  const syncedAt = new Date().toISOString();

  function field(name, value) {
    if (value === null || value === undefined || value === '' ||
        (typeof value === 'number' && !Number.isFinite(value))) return;
    day[name] = value;
    fields.add(name);
  }

  // Heart rate: daily summary + 1-minute intraday. Google Health does not write
  // this Fitbit vital back into Health Connect, so Fitbit Web API is authoritative.
  const heart = fitbitTryFetchV1_(
    '/1/user/-/activities/heart/date/' + encodeURIComponent(date) + '/1d/1min.json',
    warnings,
    'heart'
  );
  if (heart) {
    const heartSummary = Array.isArray(heart['activities-heart']) ? heart['activities-heart'][0] : null;
    const heartValue = heartSummary && heartSummary.value || {};
    const dataset = heart['activities-heart-intraday'] && Array.isArray(heart['activities-heart-intraday'].dataset)
      ? heart['activities-heart-intraday'].dataset : [];
    const values = dataset.map(item => Number(item && item.value)).filter(Number.isFinite);
    const stats = fitbitStatsV1_(values);
    field('averageHeartRate', stats.avg);
    field('minimumHeartRate', stats.min);
    field('maximumHeartRate', stats.max);
    field('heartRateSamples', stats.count);
    field('restingHeartRate', fitbitFiniteNumberV1_(heartValue.restingHeartRate));
    if (stats.avg != null) {
      measurements.push(fitbitDailyMeasurementV1_(date, 'HeartRateDailyAvg', stats.avg, 'bpm', syncedAt));
    }
    if (fitbitFiniteNumberV1_(heartValue.restingHeartRate) != null) {
      measurements.push(fitbitDailyMeasurementV1_(date, 'RestingHeartRate', Number(heartValue.restingHeartRate), 'bpm', syncedAt));
    }
  }

  const hrv = fitbitTryFetchV1_(
    '/1/user/-/hrv/date/' + encodeURIComponent(date) + '.json',
    warnings,
    'hrv'
  );
  if (hrv && Array.isArray(hrv.hrv) && hrv.hrv.length) {
    const values = hrv.hrv
      .map(item => fitbitFiniteNumberV1_(item && item.value && item.value.dailyRmssd))
      .filter(value => value != null);
    const stats = fitbitStatsV1_(values);
    field('averageHrvRmssdMs', stats.avg);
    field('minimumHrvRmssdMs', stats.min);
    field('maximumHrvRmssdMs', stats.max);
    field('hrvSamples', stats.count);
    if (stats.avg != null) {
      measurements.push(fitbitDailyMeasurementV1_(date, 'HRV_RMSSD_Daily', stats.avg, 'ms', syncedAt));
    }
  }

  const spo2 = fitbitTryFetchV1_(
    '/1/user/-/spo2/date/' + encodeURIComponent(date) + '.json',
    warnings,
    'spo2'
  );
  if (spo2 && spo2.value) {
    const avg = fitbitFiniteNumberV1_(spo2.value.avg);
    const min = fitbitFiniteNumberV1_(spo2.value.min);
    const max = fitbitFiniteNumberV1_(spo2.value.max);
    field('averageSpO2', avg);
    field('minimumSpO2', min);
    field('maximumSpO2', max);
    field('spO2Samples', avg != null ? 1 : null);
    if (avg != null) measurements.push(fitbitDailyMeasurementV1_(date, 'SpO2DailyAvg', avg, '%', syncedAt));
  }

  const breathing = fitbitTryFetchV1_(
    '/1/user/-/br/date/' + encodeURIComponent(date) + '.json',
    warnings,
    'respiratory'
  );
  if (breathing && Array.isArray(breathing.br) && breathing.br.length) {
    const rates = breathing.br
      .map(item => fitbitFiniteNumberV1_(item && item.value && item.value.breathingRate))
      .filter(value => value != null);
    const stats = fitbitStatsV1_(rates);
    field('averageRespiratoryRate', stats.avg);
    field('minimumRespiratoryRate', stats.min);
    field('maximumRespiratoryRate', stats.max);
    field('respiratorySamples', stats.count);
    if (stats.avg != null) {
      measurements.push(fitbitDailyMeasurementV1_(date, 'RespiratoryRateDaily', stats.avg, 'breaths/min', syncedAt));
    }
  }

  // Cloud sleep is a fallback/repair path for Health Connect and also gives us
  // the original Fitbit logId, which makes repeated imports idempotent.
  const sleep = fitbitTryFetchV1_(
    '/1.2/user/-/sleep/date/' + encodeURIComponent(date) + '.json',
    warnings,
    'sleep'
  );
  if (sleep && Array.isArray(sleep.sleep) && sleep.sleep.length) {
    const logs = sleep.sleep.filter(Boolean);
    let deep = 0, light = 0, rem = 0, awake = 0, stageCount = 0;
    let earliestStart = null, latestEnd = null;
    let mainMinutes = null, napMinutes = 0, napCount = 0;

    logs.forEach(log => {
      const levelSummary = log.levels && log.levels.summary || {};
      const d = fitbitFiniteNumberV1_(levelSummary.deep && levelSummary.deep.minutes) || 0;
      const l = fitbitFiniteNumberV1_(levelSummary.light && levelSummary.light.minutes) || 0;
      const r = fitbitFiniteNumberV1_(levelSummary.rem && levelSummary.rem.minutes) || 0;
      const w = fitbitFiniteNumberV1_(levelSummary.wake && levelSummary.wake.minutes);
      const awakeMinutes = w != null ? w : (fitbitFiniteNumberV1_(log.minutesAwake) || 0);
      deep += d; light += l; rem += r; awake += awakeMinutes;

      const stages = log.levels && Array.isArray(log.levels.data) ? log.levels.data : [];
      stageCount += stages.length;
      const start = String(log.startTime || '');
      const end = String(log.endTime || '');
      if (start && (!earliestStart || start < earliestStart)) earliestStart = start;
      if (end && (!latestEnd || end > latestEnd)) latestEnd = end;

      const asleepMinutes = fitbitFiniteNumberV1_(log.minutesAsleep);
      const durationMinutes = fitbitFiniteNumberV1_(log.duration) != null
        ? Number(log.duration) / 60000
        : fitbitFiniteNumberV1_(log.timeInBed);
      if (log.isMainSleep === true) {
        if (asleepMinutes != null && (mainMinutes == null || asleepMinutes > mainMinutes)) mainMinutes = asleepMinutes;
      } else {
        napCount++;
        napMinutes += asleepMinutes != null ? asleepMinutes : (durationMinutes || 0);
      }

      const logId = String(log.logId || (start + '|' + end));
      sleepSessions.push({
        id: 'fitbit-web|sleep|' + logId,
        start: start,
        end: end,
        durationMinutes: durationMinutes,
        title: log.isMainSleep === true ? 'Main sleep' : 'Nap',
        notes: '',
        deepSleepMinutes: d,
        lightSleepMinutes: l,
        remSleepMinutes: r,
        awakeMinutes: awakeMinutes,
        stageCount: stages.length,
        stagesJson: JSON.stringify(stages),
        sourcePackage: FITBIT_V1.SOURCE_PACKAGE,
        sourceName: FITBIT_V1.SOURCE_NAME
      });
    });

    const totalMinutes = fitbitFiniteNumberV1_(sleep.summary && sleep.summary.totalMinutesAsleep);
    const fallbackTotal = logs.reduce((sum, log) => sum + (fitbitFiniteNumberV1_(log.minutesAsleep) || 0), 0);
    const sleepMinutes = totalMinutes != null ? totalMinutes : fallbackTotal;
    field('sleepHours', sleepMinutes / 60);
    field('deepSleepMinutes', deep);
    field('lightSleepMinutes', light);
    field('remSleepMinutes', rem);
    field('awakeMinutes', awake);
    field('sleepStart', earliestStart);
    field('sleepEnd', latestEnd);
    field('sleepSessionCount', logs.length);
    field('sleepStageCount', stageCount);
    field('mainSleepHours', mainMinutes != null ? mainMinutes / 60 : null);
    field('napCount', napCount);
    field('napMinutes', napMinutes);
  }

  fields.add('sourcePackages');
  day.availableFields = Array.from(fields);

  const payload = {
    action: 'healthSyncV3',
    deviceId: 'FitbitWebAPI',
    rangeStart: date,
    rangeEnd: date,
    syncedAt: syncedAt,
    days: [day],
    workouts: [],
    sleepSessions: sleepSessions,
    measurements: measurements,
    sources: [{ packageName: FITBIT_V1.SOURCE_PACKAGE, name: FITBIT_V1.SOURCE_NAME }]
    // Deliberately omit dayComplete: cloud enrichment must not change the
    // Health Connect reconciliation state of the day.
  };
  const imported = importHealthPayloadV3_(spreadsheet, logSheet, payload);
  if (warnings.length) {
    logSheet.appendRow([
      new Date(), 'FitbitWebAPI', date, date, 1, 0, 'WARNING',
      sheetSafeExternalText_('Fitbit partial: ' + warnings.join(' | ').slice(0, 1500))
    ]);
  }
  return {
    date: date,
    fields: day.availableFields.length,
    sleepSessions: sleepSessions.length,
    measurements: measurements.length,
    warnings: warnings,
    imported: imported && imported.ok === true
  };
}

function fitbitDailyMeasurementV1_(date, type, value, unit, syncedAt) {
  return {
    id: 'fitbit-web|' + type + '|' + date,
    time: date + 'T12:00:00',
    start: null,
    end: null,
    type: type,
    value: value,
    unit: unit,
    sourcePackage: FITBIT_V1.SOURCE_PACKAGE,
    sourceName: FITBIT_V1.SOURCE_NAME,
    syncedAt: syncedAt
  };
}

function fitbitFiniteNumberV1_(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function fitbitStatsV1_(values) {
  const clean = (values || []).map(Number).filter(Number.isFinite);
  if (!clean.length) return { count: 0, avg: null, min: null, max: null };
  const sum = clean.reduce((a, b) => a + b, 0);
  return {
    count: clean.length,
    avg: sum / clean.length,
    min: Math.min.apply(null, clean),
    max: Math.max.apply(null, clean)
  };
}

function disconnectFitbitOAuthV1() {
  fitbitRemoveTriggerV1();
  const props = PropertiesService.getScriptProperties();
  [
    FITBIT_PROP.ACCESS_TOKEN,
    FITBIT_PROP.REFRESH_TOKEN,
    FITBIT_PROP.EXPIRES_AT,
    FITBIT_PROP.USER_ID,
    FITBIT_PROP.SCOPE,
    FITBIT_PROP.OAUTH_STATE,
    FITBIT_PROP.OAUTH_STATE_AT,
    FITBIT_PROP.LAST_SYNC_AT,
    FITBIT_PROP.LAST_STATUS
  ].forEach(key => props.deleteProperty(key));
  return { ok: true, message: 'Fitbit OAuth tokens удалены; client credentials сохранены' };
}


// ===== V4 simple, on-demand raw file storage =====
// This path deliberately does not invoke installDriveArchiveV1, legacy migration,
// raw-sheet adapters, or the old migration state. Google Drive is only the
// persistent storage location for independent read-back-verified JSON.gz files.
const RAW_FILES_V4_FOLDER_PROP = 'RAW_FILES_V4_FOLDER_ID';

function rawFilesFolderV4_() {
  const props = PropertiesService.getScriptProperties();
  const configured = props.getProperty(RAW_FILES_V4_FOLDER_PROP);
  if (configured) return DriveApp.getFolderById(configured);
  // doPost holds a script-wide lock, so concurrent first uploads cannot create
  // competing folders. Never create or delete existing spreadsheet sheets.
  const folder = DriveApp.createFolder('HealthConnector — подробные данные v4');
  props.setProperty(RAW_FILES_V4_FOLDER_PROP, folder.getId());
  return folder;
}

/** Optional one-time manual authorization from Apps Script editor; never migrates data. */
function installRawFilesV4() {
  const folder = rawFilesFolderV4_();
  return { ok: true, folderUrl: folder.getUrl() };
}

function rawFilesReadyV4_() {
  try {
    // Read-only probe; no folder creation or change to existing data.
    DriveApp.getRootFolder().getId();
    return { ready: true, mode: 'on-demand-files' };
  } catch (_) {
    return { ready: false, mode: 'on-demand-files', reason: 'Google Drive authorization required for Apps Script deployment owner' };
  }
}

/** Store full-resolution sessions/samples in private gzip files, never in Sheets. */
function importHealthArchiveFilesV4_(spreadsheet, payload) {
  const syncedAt = payload.syncedAt || new Date().toISOString();
  const workoutRows = (payload.workouts || []).map(w => [
    w.id, w.start, w.end, w.exerciseType, nullable_(w.title), Number(w.durationMinutes || 0),
    nullable_(w.sourcePackage), syncedAt, nullable_(w.notes), nullable_(w.distanceKm), nullable_(w.steps),
    nullable_(w.activeCaloriesKcal), nullable_(w.totalCaloriesKcal), nullable_(w.averageHeartRate),
    nullable_(w.minimumHeartRate), nullable_(w.maximumHeartRate), nullable_(w.averageSpeedKmh), nullable_(w.maximumSpeedKmh),
    nullable_(w.averageStepCadence), nullable_(w.maximumStepCadence), nullable_(w.averageCyclingCadence), nullable_(w.maximumCyclingCadence),
    nullable_(w.averagePowerW), nullable_(w.maximumPowerW), nullable_(w.elevationGainedM), nullable_(w.floorsClimbed),
    nullable_(w.segmentsJson), nullable_(w.lapsJson), nullable_(w.routeState), nullable_(w.sourceName), exerciseName_(w.exerciseType)
  ]);
  const sleepRows = (payload.sleepSessions || []).map(x => [
    x.id, x.start, x.end, nullable_(x.durationMinutes), nullable_(x.title), nullable_(x.notes),
    nullable_(x.deepSleepMinutes), nullable_(x.lightSleepMinutes), nullable_(x.remSleepMinutes), nullable_(x.awakeMinutes),
    nullable_(x.stageCount), nullable_(x.stagesJson), nullable_(x.sourcePackage), nullable_(x.sourceName), syncedAt
  ]);

  const measurementRows = (payload.measurements || []).map(x => [
    x.id, nullable_(x.time), nullable_(x.start), nullable_(x.end), nullable_(x.type), nullable_(x.value), nullable_(x.unit),
    nullable_(x.sourcePackage), nullable_(x.sourceName), syncedAt,
    nullable_(x.samples), nullable_(x.min), nullable_(x.max)
  ]);
  // Resolve the folder only when there is data to write. An empty archive call
  // is valid and needs no access to Drive.
  const total = workoutRows.length + sleepRows.length + measurementRows.length;
  const folder = total ? rawFilesFolderV4_() : null;
  if (folder) {
    archiveRowsToDriveV1_(spreadsheet, WORKOUTS_SHEET, WORKOUT_HEADERS, workoutRows, 'upsert', folder);
    archiveRowsToDriveV1_(spreadsheet, SLEEP_SHEET, SLEEP_HEADERS, sleepRows, 'upsert', folder);
    archiveRowsToDriveV1_(spreadsheet, MEASUREMENTS_SHEET, MEASUREMENT_HEADERS, measurementRows, 'upsert', folder);
  }
  // Each write above verifies persisted bytes before returning successfully.
  return {
    ok: true, schemaVersion: 4, archiveSchemaVersion: 4, archived: true,
    workouts: workoutRows.length, sleepSessions: sleepRows.length, measurements: measurementRows.length,
    days: 0, message: 'Подробные данные сохранены в отдельных файлах Google Drive'
  };
}

// ===== Daily results in Sheets, immutable raw events in Google Drive =====
const DRIVE_ARCHIVE_SHEETS_V1 = [
  MEASUREMENTS_SHEET, WORKOUTS_SHEET, SLEEP_SHEET, BODY_COMPOSITION_SHEET, LOG_SHEET
];
const DRIVE_ARCHIVE_HISTORY_V1 = DRIVE_ARCHIVE_SHEETS_V1.concat([
  'Тренировки_данные', 'Данные Mi Fitness', 'Сегменты сна'
]);

function driveArchiveEnabledV1_() {
  return PropertiesService.getScriptProperties().getProperty('DRIVE_ARCHIVE_ENABLED_V1') === '1';
}

function archiveDigestV1_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join('');
}

function archiveFolderV1_() {
  const id = PropertiesService.getScriptProperties().getProperty('DRIVE_ARCHIVE_FOLDER_V1');
  if (!id) throw new Error('Run installDriveArchiveV1 in Apps Script first');
  return DriveApp.getFolderById(id);
}

function archiveDayKeyV1_(headers, row, tz) {
  for (const field of ['Date', 'Time', 'Timestamp', 'Start', 'Дата']) {
    const index = headers.indexOf(field);
    if (index < 0 || row[index] === '' || row[index] == null) continue;
    const value = row[index];
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const instant = value instanceof Date ? value : new Date(String(value));
    if (!isNaN(instant.getTime())) return Utilities.formatDate(instant, tz, 'yyyy-MM-dd');
  }
  // Never invent a date or discard a legacy record with an unknown date format.
  return 'undated';
}

function archiveRowsToDriveV1_(spreadsheet, source, headers, rows, operation, targetFolder) {
  if (!rows.length) return [];
  const folder = targetFolder || archiveFolderV1_();
  const tz = spreadsheet.getSpreadsheetTimeZone();
  const days = new Map();
  rows.forEach(row => {
    const day = archiveDayKeyV1_(headers, row, tz);
    const key = source === WORKOUTS_SHEET && operation === 'upsert'
      ? day + '__sport_' + Number(row[3]) : day;
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(row);
  });
  const files = [];
  days.forEach((dailyRows, fileKey) => {
    const day = fileKey.split("__sport_")[0];
    // A day can have arbitrarily many parts. The bound is only a per-file chunk,
    // never a daily cap; it keeps Apps Script memory and verification bounded.
    for (let offset = 0; offset < dailyRows.length; offset += 2000) {
      const document = {
        schemaVersion: 1, spreadsheetId: spreadsheet.getId(), timeZone: tz,
        source, day, operation, headers, rows: dailyRows.slice(offset, offset + 2000)
      };
      const text = JSON.stringify(document);
      const digest = archiveDigestV1_(text);
      const filename = day + '__' + source + (fileKey.includes('__sport_') ? fileKey.slice(day.length) : '') + '__' + digest + '.json.gz';
      const existing = folder.getFilesByName(filename);
      let file = null;
      while (existing.hasNext()) {
        const candidate = existing.next();
        if (archiveDigestV1_(Utilities.ungzip(candidate.getBlob()).getDataAsString('UTF-8')) === digest) {
          file = candidate;
          break;
        }
      }
      if (!file) {
        file = folder.createFile(Utilities.gzip(Utilities.newBlob(text, 'application/json'), filename));
        // Read the stored bytes back, not the in-memory blob passed to createFile.
        const restored = Utilities.ungzip(file.getBlob()).getDataAsString('UTF-8');
        if (archiveDigestV1_(restored) !== digest) throw new Error('Archive verification failed: ' + filename);
      }
      files.push(file.getId());
    }
  });
  return files;
}

/** Run once in the Apps Script editor as the owner to grant Drive/trigger access. */
function installDriveArchiveV1() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(MEASUREMENT_MIGRATION_PROP.PHASE)) {
      throw new Error('Finish the existing 5-minute migration before enabling Drive archives');
    }
    let folderId = props.getProperty('DRIVE_ARCHIVE_FOLDER_V1');
    if (!folderId) {
      folderId = DriveApp.createFolder('HealthConnector — архив сырых данных').getId();
      props.setProperty('DRIVE_ARCHIVE_FOLDER_V1', folderId);
    }
    archiveRowsToDriveV1_(getSpreadsheet_(), 'ArchiveSetup', ['Date'],
      [[Utilities.formatDate(new Date(), getSpreadsheet_().getSpreadsheetTimeZone(), 'yyyy-MM-dd')]], 'check');
    // Install a recurring continuation before enabling the new writer. If trigger
    // authorization fails the old write path remains enabled.
    const triggers = ScriptApp.getProjectTriggers();
    if (!triggers.some(t => t.getHandlerFunction() === 'archiveDashboardHistoryV1')) {
      ScriptApp.newTrigger('archiveDashboardHistoryV1').timeBased().everyMinutes(5).create();
    }
    props.setProperty('DRIVE_ARCHIVE_ENABLED_V1', '1');
    triggers.filter(t => ['migrateMeasurementsTo5mV1', 'compactOldMeasurementsV1'].includes(t.getHandlerFunction()))
      .forEach(t => ScriptApp.deleteTrigger(t));
    return { ok: true, folderUrl: archiveFolderV1_().getUrl(), enabled: true, migration: 'scheduled' };
  } finally { lock.releaseLock(); }
}

function archiveDependentSheetsV1_(spreadsheet, source) {
  const dependents = new Set();
  spreadsheet.getSheets().forEach(sheet => {
    if (DRIVE_ARCHIVE_HISTORY_V1.includes(sheet.getName())) return;
    // Formula references include indirect strings too: false positives are safer
    // than silently blanking a report. Process only populated rows in small reads.
    for (let start = 1; start <= sheet.getLastRow(); start += 500) {
      const formulas = sheet.getRange(start, 1, Math.min(500, sheet.getLastRow() - start + 1),
        Math.max(1, sheet.getLastColumn())).getFormulas();
      if (formulas.some(row => row.some(formula => formula.includes(source)))) dependents.add(sheet.getName());
    }
    sheet.getCharts().forEach(chart => {
      if (chart.getRanges().some(range => range.getSheet().getName() === source)) dependents.add(sheet.getName());
    });
  });
  return Array.from(dependents);
}

/** Reentrant, bounded migration. No cursor/delete ambiguity after a crash:
 * always archive the current leading block, verify it, then delete that block.
 * Retried blocks find their verified content-addressed files and do not duplicate.
 * New uploads go directly to Drive while this trigger drains legacy sheets.
 */
function archiveDashboardHistoryV1() {
  if (serverJobsPausedV1_()) return { ok: true, status: 'paused' };
  if (!driveArchiveEnabledV1_()) return { ok: false, status: 'not-enabled' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: true, status: 'busy' };
  markLockHolderV1_('фоновая задача: archiveDashboardHistoryV1', '', 'сервер');
  try {
    const started = Date.now();
    const spreadsheet = getSpreadsheet_();
    const blocked = [];
    let archivedRows = 0;
    for (const name of DRIVE_ARCHIVE_HISTORY_V1) {
      if (Date.now() - started > 120000) break;
      const sheet = spreadsheet.getSheetByName(name);
      if (!sheet || sheet.getLastRow() < 2) continue;
      const dependencies = archiveDependentSheetsV1_(spreadsheet, name);
      if (dependencies.length) { blocked.push({ source: name, dependents: dependencies }); continue; }
      // Different historical sheets have multirow headers; preserve them verbatim
      // in the archive and retain their original header rows in the workbook.
      const headerRows = Math.max(1, sheet.getFrozenRows());
      const width = sheet.getLastColumn();
      const headers = sheet.getRange(1, 1, 1, width).getValues()[0];
      archiveRowsToDriveV1_(spreadsheet, name, headers,
        sheet.getRange(1, 1, headerRows, width).getValues(), 'legacy-headers');
      while (sheet.getLastRow() > headerRows && Date.now() - started < 120000) {
        const count = Math.min(2000, sheet.getLastRow() - headerRows);
        const range = sheet.getRange(headerRows + 1, 1, count, width);
        if (range.getFormulas().some(row => row.some(Boolean))) {
          blocked.push({ source: name, reason: 'source-contains-formulas' });
          break;
        }
        const rows = range.getValues();
        archiveRowsToDriveV1_(spreadsheet, name, headers, rows, 'legacy-snapshot');
        // Sheets requires a non-frozen row to remain.
        if (sheet.getMaxRows() <= headerRows + count) sheet.insertRowsAfter(sheet.getMaxRows(), 1);
        sheet.deleteRows(headerRows + 1, count);
        archivedRows += count;
      }
      if (sheet.getLastRow() <= headerRows) {
        const surplus = sheet.getMaxRows() - headerRows - 1;
        if (surplus > 0) sheet.deleteRows(headerRows + 2, surplus);
        sheet.hideSheet();
      }
    }
    const remaining = DRIVE_ARCHIVE_HISTORY_V1.reduce((sum, name) => {
      const sheet = spreadsheet.getSheetByName(name);
      return sum + (sheet ? Math.max(0, sheet.getLastRow() - Math.max(1, sheet.getFrozenRows())) : 0);
    }, 0);
    const status = { at: new Date().toISOString(), archivedRows, remaining, blocked, folderUrl: archiveFolderV1_().getUrl() };
    PropertiesService.getScriptProperties().setProperty('DRIVE_ARCHIVE_STATUS_V1', JSON.stringify(status));
    if (!remaining) ScriptApp.getProjectTriggers()
      .filter(t => t.getHandlerFunction() === 'archiveDashboardHistoryV1')
      .forEach(t => ScriptApp.deleteTrigger(t));
    return status;
  } finally { lock.releaseLock(); }
}

function driveArchiveStatusV1() {
  const props = PropertiesService.getScriptProperties();
  return { enabled: driveArchiveEnabledV1_(), migration: JSON.parse(props.getProperty('DRIVE_ARCHIVE_STATUS_V1') || '{}') };
}


// ===== Water and wellbeing entered in the app (v1) =====
//
// The phone keeps every entry in a local database and uploads idempotent snapshots:
// the same id may arrive again (retry, undo), so rows are upserted by id. Day totals
// are then copied into Дневник ("Вода, л", "Самочувствие 1-5") only where that cell
// holds no formula, so hand-built reports are never overwritten.
const HYDRATION_SHEET = 'HC_Вода';
const HYDRATION_HEADERS = ['Id', 'Time', 'Date', 'Ml', 'Deleted', 'SyncedAt'];
const WELLBEING_SHEET = 'HC_Самочувствие';
const WELLBEING_HEADERS = ['Id', 'Time', 'Date', 'Slot', 'Energy', 'Mood', 'Soreness', 'Stress', 'Tags', 'Note', 'SyncedAt'];
const WELLBEING_TAG_TITLES = Object.freeze({
  late_caffeine: 'Кофе поздно', alcohol: 'Алкоголь', sick: 'Болею',
  poor_sleep: 'Плохо спал', heavy_dinner: 'Тяжёлый ужин', workout_sore: 'Крепатура'
});

function appEntriesV1_(payload, limit) {
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  if (entries.length > limit) throw new Error('Слишком много записей в одном запросе');
  return entries.filter(x => x && /^[A-Za-z0-9_-]{1,80}$/.test(String(x.id || '')) &&
    /^\d{4}-\d{2}-\d{2}$/.test(String(x.date || '')));
}

function score15V1_(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : '';
}

function importHydrationV1_(spreadsheet, payload) {
  const entries = appEntriesV1_(payload, 500);
  const syncedAt = new Date().toISOString();
  const rows = entries.map(x => {
    const ml = Math.round(Number(x.ml));
    if (!(ml > 0 && ml <= 3000)) throw new Error('Некорректный объём воды: ' + x.ml);
    return [String(x.id), String(x.time || ''), String(x.date), ml, x.deleted === true, syncedAt];
  });
  const sheet = ensureSheet_(spreadsheet, HYDRATION_SHEET, HYDRATION_HEADERS);
  upsertByKey_(sheet, rows, 1);

  const dates = new Set(rows.map(r => r[2]));
  const totals = new Map(Array.from(dates).map(d => [d, 0]));
  if (sheet.getLastRow && sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, HYDRATION_HEADERS.length).getValues().forEach(r => {
      const date = normalizeDateWithTz_(r[2], spreadsheet.getSpreadsheetTimeZone());
      const deleted = r[4] === true || String(r[4]).toUpperCase() === 'TRUE';
      if (totals.has(date) && !deleted) totals.set(date, totals.get(date) + Number(r[3] || 0));
    });
  }
  const diary = {};
  totals.forEach((ml, date) => {
    diary[date] = writeDiaryValueV1_(spreadsheet, date, ['Вода, л', 'Вода л', 'Вода'],
      ml ? Math.round(ml / 10) / 100 : '');
  });
  return { ok: true, schemaVersion: 1, accepted: rows.map(r => r[0]), totalsMl: Object.fromEntries(totals), diary };
}

function importWellbeingV1_(spreadsheet, payload) {
  const entries = appEntriesV1_(payload, 200);
  const syncedAt = new Date().toISOString();
  const rows = entries.map(x => {
    const slot = x.slot === 'evening' ? 'evening' : 'morning';
    const tags = (Array.isArray(x.tags) ? x.tags : [])
      .map(t => WELLBEING_TAG_TITLES[String(t)]).filter(Boolean).join(', ');
    return [String(x.id), String(x.time || ''), String(x.date), slot,
      score15V1_(x.energy), score15V1_(x.mood), score15V1_(x.soreness), score15V1_(x.stress),
      tags, sheetSafeExternalText_(String(x.note || '').slice(0, 500)), syncedAt];
  });
  const sheet = ensureSheet_(spreadsheet, WELLBEING_SHEET, WELLBEING_HEADERS);
  upsertByKey_(sheet, rows, 1);

  const dates = new Set(rows.map(r => r[2]));
  const scores = new Map();
  if (sheet.getLastRow && sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, WELLBEING_HEADERS.length).getValues().forEach(r => {
      const date = normalizeDateWithTz_(r[2], spreadsheet.getSpreadsheetTimeZone());
      if (!dates.has(date)) return;
      const parts = [r[4], r[5]].map(Number).filter(n => n >= 1 && n <= 5);
      if (!parts.length) return;
      if (!scores.has(date)) scores.set(date, []);
      scores.get(date).push(parts.reduce((a, b) => a + b, 0) / parts.length);
    });
  }
  const diary = {};
  dates.forEach(date => {
    const list = scores.get(date) || [];
    const value = list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length * 10) / 10 : '';
    diary[date] = writeDiaryValueV1_(spreadsheet, date, ['Самочувствие 1-5', 'Самочувствие'], value);
  });
  return { ok: true, schemaVersion: 1, accepted: rows.map(r => r[0]), diary };
}

/** Returns 'written' | 'formula' | 'no-row' | 'no-column' | 'no-sheet'. Never inserts rows. */
function writeDiaryValueV1_(spreadsheet, date, aliases, value) {
  const sheet = spreadsheet.getSheetByName(DIARY_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return 'no-sheet';
  const header = findHeader_(sheet);
  if (!header) return 'no-column';
  const column = findAlias_(header.map, aliases);
  const dateColumn = header.map.get('дата');
  if (!column || !dateColumn) return 'no-column';
  const first = header.row + 1;
  if (sheet.getLastRow() < first) return 'no-row';
  const tz = spreadsheet.getSpreadsheetTimeZone();
  const dates = sheet.getRange(first, dateColumn, sheet.getLastRow() - first + 1, 1).getValues();
  const index = dates.findIndex(r => normalizeDateWithTz_(r[0], tz) === date);
  if (index < 0) return 'no-row';
  const cell = sheet.getRange(first + index, column);
  if (cell.getFormula()) return 'formula';
  cell.setValue(value);
  return 'written';
}


// ===== Sync control: who holds the lock, abort, pause server jobs (v1) =====
const LOCK_WAIT_MS_V1 = 20000;
const LOCK_HOLDER_PROP_V1 = 'LOCK_HOLDER_V1';
const ABORT_BEFORE_PROP_V1 = 'SYNC_ABORT_BEFORE_MS_V1';
const SERVER_JOBS_PAUSED_PROP_V1 = 'SERVER_JOBS_PAUSED_V1';
const SERVER_JOB_HANDLERS_V1 = [
  'migrateMeasurementsTo5mV1', 'compactOldMeasurementsV1', 'archiveDashboardHistoryV1', 'fitbitSyncRecentV1',
  'archiveRawMeasurementsV4'
];

/** Records who acquired the script lock. Overwritten by the next holder. */
function markLockHolderV1_(action, runId, deviceId) {
  try {
    PropertiesService.getScriptProperties().setProperty(LOCK_HOLDER_PROP_V1, JSON.stringify({
      action: String(action || '').slice(0, 80), runId: String(runId || '').slice(0, 80),
      deviceId: String(deviceId || '').slice(0, 80), since: Date.now()
    }));
  } catch (_) {}
}

function lastLockHolderV1_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(LOCK_HOLDER_PROP_V1) || 'null'); }
  catch (_) { return null; }
}

function activeHolderTextV1_() {
  const holder = lastLockHolderV1_();
  if (!holder) return 'неизвестный процесс';
  const seconds = Math.round((Date.now() - Number(holder.since || 0)) / 1000);
  return `${holder.action || 'запрос'}${holder.deviceId ? ' с ' + holder.deviceId : ''}, ${seconds} с`;
}

/** Requests of a run started before the last abort are rejected without waiting for the lock. */
function isAbortedRunV1_(payload) {
  const startedAt = Number(payload && payload.runStartedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return false;
  const abortBefore = Number(PropertiesService.getScriptProperties().getProperty(ABORT_BEFORE_PROP_V1) || 0);
  return abortBefore > 0 && startedAt < abortBefore;
}

function serverJobsPausedV1_() {
  const props = PropertiesService.getScriptProperties();
  return props.getProperty(SERVER_JOBS_PAUSED_PROP_V1) === '1' ||
    Number(props.getProperty('PHONE_PRIORITY_UNTIL') || 0) > Date.now();
}

function abortSyncV1_(payload) {
  const props = PropertiesService.getScriptProperties();
  const now = Date.now();
  // abortRuns:false only toggles the job pause and leaves running syncs alone.
  if (payload.abortRuns !== false) props.setProperty(ABORT_BEFORE_PROP_V1, String(now));
  if (payload.pauseServerJobs === true) props.setProperty(SERVER_JOBS_PAUSED_PROP_V1, '1');
  if (payload.pauseServerJobs === false) props.deleteProperty(SERVER_JOBS_PAUSED_PROP_V1);
  return {
    ok: true, abortedBefore: new Date(now).toISOString(), serverJobsPaused: serverJobsPausedV1_(),
    message: 'Все запущенные синхронизации будут остановлены на следующем запросе. ' +
      'Запрос, который уже выполняется на сервере, завершится сам (до 6 минут).'
  };
}

/** Lock-free diagnostics: is the lock busy, by whom, which background jobs exist. */
function serverStatusV1_() {
  const props = PropertiesService.getScriptProperties();
  let lockFree = false;
  try {
    const lock = LockService.getScriptLock();
    lockFree = lock.tryLock(0);
    if (lockFree) lock.releaseLock();
  } catch (_) {}
  const holder = lastLockHolderV1_();
  const ageSec = holder ? Math.round((Date.now() - Number(holder.since || 0)) / 1000) : null;
  let triggers = [];
  try {
    triggers = ScriptApp.getProjectTriggers().map(t => ({
      handler: t.getHandlerFunction(), source: String(t.getEventType())
    }));
  } catch (error) { triggers = [{ handler: 'нет доступа: ' + error.message }]; }
  let measurementRows = null;
  try {
    const sheet = getSpreadsheet_().getSheetByName(MEASUREMENTS_SHEET);
    measurementRows = sheet ? Math.max(0, sheet.getLastRow() - 1) : 0;
  } catch (_) {}
  const migrationPhase = props.getProperty(MEASUREMENT_MIGRATION_PROP.PHASE) || '';
  const abortBefore = Number(props.getProperty(ABORT_BEFORE_PROP_V1) || 0);
  return {
    ok: true,
    schemaVersion: 1,
    time: new Date().toISOString(),
    lock: {
      busy: !lockFree,
      holder: holder ? Object.assign({}, holder, { ageSec, stale: !lockFree && ageSec > 360 }) : null,
      text: lockFree ? 'свободен' + (holder ? ` (последним был ${holder.action}, ${ageSec} с назад)` : '')
        : 'занят: ' + activeHolderTextV1_()
    },
    serverJobsPaused: serverJobsPausedV1_(),
    triggers,
    measurementMigration: {
      phase: migrationPhase,
      blocksWrites: migrationPhase === 'copyback',
      done: props.getProperty(MEASUREMENT_MIGRATION_PROP.DONE) === '1'
    },
    measurementRows,
    rawHighVolumeStored: measurementRows === null ? null : measurementRows < RAW_HIGH_VOLUME_ROW_LIMIT_V1,
    driveArchiveEnabled: driveArchiveEnabledV1_(),
    rawArchive: rawArchiveStatusV4_(),
    abortBefore: abortBefore ? new Date(abortBefore).toISOString() : ''
  };
}


// ===== Automatic archive of HC_Измерения into Google Drive (v4) =====
//
// The workbook has a hard cap of 10M cells. HC_Измерения grew to ~960k rows, after which
// Google Sheets refused to add rows anywhere (new days in HC_Дни included). New detailed
// data already goes to Drive files; this job moves the old rows out of the sheet.
//
// Safety: a block is read, written to a gzip JSON file, read back and hash-verified
// (archiveRowsToDriveV1_) and only then deleted from the sheet. A crash between the two
// steps leaves the rows in the sheet; the retry produces the same content-addressed file
// and reuses it. Blocks are taken from the END of the sheet (no row shifting, fast) and
// the script lock is held only for one block, so syncs keep working meanwhile.
const RAW_ARCHIVE_HANDLER_V4 = 'archiveRawMeasurementsV4';
const RAW_ARCHIVE_STATUS_PROP_V4 = 'RAW_ARCHIVE_STATUS_V4';
const RAW_ARCHIVE_CHECKED_PROP_V4 = 'RAW_ARCHIVE_CHECKED_AT_V4';
const RAW_ARCHIVE_WRITE_PROP_V4 = 'RAW_ARCHIVE_LAST_WRITE_V4';
const RAW_ARCHIVE_START_ROWS_V4 = 50000;
const RAW_ARCHIVE_BLOCK_ROWS_V4 = 4000;
const RAW_ARCHIVE_BUDGET_MS_V4 = 4 * 60 * 1000;

function rawArchiveStatusV4_() {
  const props = PropertiesService.getScriptProperties();
  let status = {};
  try { status = JSON.parse(props.getProperty(RAW_ARCHIVE_STATUS_PROP_V4) || '{}'); } catch (_) {}
  try { status.lastWrite = JSON.parse(props.getProperty(RAW_ARCHIVE_WRITE_PROP_V4) || 'null'); } catch (_) {}
  return status;
}

function saveRawArchiveStatusV4_(patch) {
  const props = PropertiesService.getScriptProperties();
  let status = {};
  try { status = JSON.parse(props.getProperty(RAW_ARCHIVE_STATUS_PROP_V4) || '{}'); } catch (_) {}
  Object.assign(status, patch, { updatedAt: new Date().toISOString() });
  props.setProperty(RAW_ARCHIVE_STATUS_PROP_V4, JSON.stringify(status));
  return status;
}

/** Remembers the outcome of the last live write of detailed data into Drive. */
function noteRawArchiveWriteV4_(error) {
  try {
    PropertiesService.getScriptProperties().setProperty(RAW_ARCHIVE_WRITE_PROP_V4, JSON.stringify(error
      ? { ok: false, at: new Date().toISOString(), error: String(error && error.message || error).slice(0, 300) }
      : { ok: true, at: new Date().toISOString() }));
  } catch (_) {}
}

/**
 * Starts the 5-minute archive trigger when HC_Измерения is large or the workbook is full.
 * Throttled to one check per 10 minutes unless [reason] forces it.
 */
function ensureRawArchiveScheduledV4_(spreadsheet, reason) {
  const props = PropertiesService.getScriptProperties();
  const now = Date.now();
  if (!reason && now - Number(props.getProperty(RAW_ARCHIVE_CHECKED_PROP_V4) || 0) < 10 * 60 * 1000) return false;
  props.setProperty(RAW_ARCHIVE_CHECKED_PROP_V4, String(now));
  const sheet = spreadsheet.getSheetByName(MEASUREMENTS_SHEET);
  const rows = sheet ? Math.max(0, sheet.getLastRow() - 1) : 0;
  if (!reason && rows < RAW_ARCHIVE_START_ROWS_V4) return false;
  if (!rows) return false;
  const exists = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === RAW_ARCHIVE_HANDLER_V4);
  if (!exists) ScriptApp.newTrigger(RAW_ARCHIVE_HANDLER_V4).timeBased().everyMinutes(5).create();
  const status = rawArchiveStatusV4_();
  if (!exists || status.state !== 'running') {
    saveRawArchiveStatusV4_({ state: 'scheduled', reason: reason || 'rows', remaining: rows,
      scheduledAt: status.scheduledAt || new Date().toISOString() });
  }
  return true;
}

/** Time-trigger handler. Safe to run repeatedly and concurrently with syncs. */
function archiveRawMeasurementsV4() {
  if (serverJobsPausedV1_()) return { ok: true, status: 'paused' };
  const started = Date.now();
  const spreadsheet = getSpreadsheet_();
  const sheet = spreadsheet.getSheetByName(MEASUREMENTS_SHEET);
  let status = rawArchiveStatusV4_();
  if (!sheet) return finishRawArchiveV4_(spreadsheet, 0);

  if (!status.dependenciesChecked) {
    // Reports built on HC_Измерения would go blank; never delete rows they read.
    const dependents = archiveDependentSheetsV1_(spreadsheet, MEASUREMENTS_SHEET);
    if (dependents.length) {
      saveRawArchiveStatusV4_({ state: 'blocked', blockedBy: dependents,
        message: 'HC_Измерения используют листы: ' + dependents.join(', ') });
      return { ok: false, status: 'blocked', dependents };
    }
    status = saveRawArchiveStatusV4_({ dependenciesChecked: true });
  }

  const folder = rawFilesFolderV4_();
  let archivedNow = 0;
  let lastError = '';
  while (Date.now() - started < RAW_ARCHIVE_BUDGET_MS_V4) {
    if (serverJobsPausedV1_()) break;
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) break;
    try {
      markLockHolderV1_('фоновая задача: автоархивация HC_Измерения', '', 'сервер');
      archivedNow += archiveRawMeasurementsBlockV4_(spreadsheet, sheet, folder);
      if (sheet.getLastRow() <= 1) break;
    } catch (error) {
      lastError = String(error && error.message || error).slice(0, 300);
      break;
    } finally {
      lock.releaseLock();
    }
  }

  const remaining = Math.max(0, sheet.getLastRow() - 1);
  const total = Number(status.archivedRows || 0) + archivedNow;
  if (!remaining) return finishRawArchiveV4_(spreadsheet, total);
  saveRawArchiveStatusV4_({ state: lastError ? 'error' : 'running', archivedRows: total, remaining,
    lastRunAt: new Date().toISOString(), lastError, folderUrl: folder.getUrl() });
  return { ok: !lastError, status: lastError ? 'error' : 'running', archivedNow, archivedRows: total, remaining, lastError };
}

/** Moves one trailing block; returns the number of rows removed from the sheet. */
function archiveRawMeasurementsBlockV4_(spreadsheet, sheet, folder) {
  const frozen = Math.max(1, sheet.getFrozenRows());
  // Empty rows below the data cost cells too: release them first (instant, no shifting).
  const lastRow = sheet.getLastRow();
  if (sheet.getMaxRows() > Math.max(lastRow, frozen + 1)) {
    sheet.deleteRows(Math.max(lastRow, frozen + 1) + 1, sheet.getMaxRows() - Math.max(lastRow, frozen + 1));
  }
  const dataRows = lastRow - frozen;
  if (dataRows <= 0) return 0;
  const count = Math.min(RAW_ARCHIVE_BLOCK_ROWS_V4, dataRows);
  const start = lastRow - count + 1;
  const width = Math.max(1, Math.min(sheet.getLastColumn(), MEASUREMENT_HEADERS.length));
  const range = sheet.getRange(start, 1, count, width);
  const rows = range.getValues();
  const headers = MEASUREMENT_HEADERS.slice(0, width);
  // Throws if the stored file cannot be read back with the same SHA-256: rows stay.
  archiveRowsToDriveV1_(spreadsheet, MEASUREMENTS_SHEET, headers, rows, 'sheet-archive', folder);
  if (start <= frozen + 1) {
    // Sheets keeps at least one non-frozen row: clear the last one instead of deleting it.
    if (count > 1) sheet.deleteRows(frozen + 2, count - 1);
    sheet.getRange(frozen + 1, 1, 1, width).clearContent();
  } else {
    sheet.deleteRows(start, count);
  }
  return count;
}

function finishRawArchiveV4_(spreadsheet, total) {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === RAW_ARCHIVE_HANDLER_V4)
    .forEach(t => ScriptApp.deleteTrigger(t));
  let folderUrl = '';
  try { folderUrl = rawFilesFolderV4_().getUrl(); } catch (_) {}
  const status = saveRawArchiveStatusV4_({ state: 'done', archivedRows: total, remaining: 0,
    finishedAt: new Date().toISOString(), lastError: '', folderUrl });
  try { updateArchiveNoteV4_(spreadsheet, status); } catch (_) {}
  return { ok: true, status: 'done', archivedRows: total };
}

/** Updates the existing human-readable "Архив" sheet, if it has the expected labels. */
function updateArchiveNoteV4_(spreadsheet, status) {
  const sheet = spreadsheet.getSheetByName('Архив');
  if (!sheet || sheet.getLastRow() < 1) return;
  const values = sheet.getRange(1, 1, sheet.getLastRow(), 2).getValues();
  const tz = spreadsheet.getSpreadsheetTimeZone();
  const set = (label, text) => {
    const index = values.findIndex(r => String(r[0]).trim() === label);
    if (index >= 0 && !sheet.getRange(index + 1, 2).getFormula()) sheet.getRange(index + 1, 2).setValue(text);
  };
  set('HC_Измерения', 'Сырые измерения перенесены в Google Drive (папка «HealthConnector — подробные данные v4»); новые подробные данные пишутся туда же.');
  set('Способ хранения', `Google Drive, файлы JSON.gz с проверкой. Перенесено строк: ${status.archivedRows}.`);
  set('Обновлено', Utilities.formatDate(new Date(), tz, 'dd.MM.yyyy'));
}

/** Manual entry point (Apps Script editor): starts the archive immediately. */
function startRawArchiveV4() {
  ensureRawArchiveScheduledV4_(getSpreadsheet_(), 'manual');
  return archiveRawMeasurementsV4();
}


// ===== Adaptive energy balance (v1) =====
//
// Real daily energy expenditure is estimated from what was eaten (FatSecret →
// Трекер_питания) and how body weight actually changed, instead of a formula:
//   expenditure ≈ average intake − (weight slope, kg/day × 7700 kcal/kg).
// Weigh-ins are sparse (every 1–2 weeks), so the trend is a Theil–Sen line (median of
// pairwise slopes), which one odd weigh-in cannot tilt. Days with an obviously
// incomplete food log are left out of the average and reported.
const ENERGY_SHEET_V1 = 'HC_Энергобаланс';
const ENERGY_HEADERS_V1 = [
  'WeekStart', 'CalculatedAt', 'TrendWeightKg', 'ActualRateKgWeek', 'AvgIntakeKcal', 'LoggedDays',
  'WindowDays', 'WeighIns', 'ExpenditureKcal', 'TargetRateKgWeek', 'TargetIntakeKcal',
  'GoalWeightKg', 'GoalDateAtTarget', 'GoalDateAtActual', 'Confidence', 'Notes'
];
const ENERGY_KCAL_PER_KG_V1 = 7700;
const ENERGY_MIN_LOGGED_KCAL_V1 = 900;
const ENERGY_WINDOWS_V1 = [56, 84, 120];

function energyDayIndexV1_(dateKey) {
  return Math.round(Date.UTC(+dateKey.slice(0, 4), +dateKey.slice(5, 7) - 1, +dateKey.slice(8, 10)) / 86400000);
}

function energyDateFromIndexV1_(index) {
  return new Date(index * 86400000).toISOString().slice(0, 10);
}

function median_(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Pure. weights: [{date:'yyyy-MM-dd', kg}], intakes: [{date, kcal}] (one per day),
 * opts: {today, goalWeightKg, targetRateKgWeek, currentPlanKcal}.
 */
function computeEnergyBalanceV1_(weights, intakes, opts) {
  const today = opts.today;
  const todayIndex = energyDayIndexV1_(today);
  const byDay = new Map();
  weights.forEach(w => {
    const kg = Number(w.kg);
    if (!w.date || !(kg >= 30 && kg <= 300) || w.date > today) return;
    if (!byDay.has(w.date)) byDay.set(w.date, []);
    byDay.get(w.date).push(kg);
  });
  const points = Array.from(byDay.entries())
    .map(([date, list]) => ({ x: energyDayIndexV1_(date), y: median_(list), date }))
    .sort((a, b) => a.x - b.x);

  // Smallest window with enough weigh-ins spread over enough time.
  let windowDays = 0;
  let used = [];
  for (const days of ENERGY_WINDOWS_V1) {
    const inWindow = points.filter(p => p.x > todayIndex - days);
    if (inWindow.length >= 3 && inWindow[inWindow.length - 1].x - inWindow[0].x >= 14) {
      windowDays = days; used = inWindow; break;
    }
  }
  const notes = [];
  if (!used.length) {
    return { ok: true, status: 'insufficient', confidence: 'none', weighIns: points.length,
      message: 'Мало взвешиваний: нужно минимум 3 за последние 4 месяца с разбросом от 2 недель.' };
  }

  // Theil–Sen slope (kg/day) and intercept.
  const slopes = [];
  for (let i = 0; i < used.length; i++) {
    for (let j = i + 1; j < used.length; j++) {
      if (used[j].x !== used[i].x) slopes.push((used[j].y - used[i].y) / (used[j].x - used[i].x));
    }
  }
  const slope = median_(slopes);
  const intercept = median_(used.map(p => p.y - slope * p.x));
  const trendWeight = intercept + slope * todayIndex;

  // Intake over the same span, today excluded (not finished).
  const startIndex = todayIndex - windowDays + 1;
  const spanStart = Math.max(startIndex, used[0].x);
  const inSpan = intakes.filter(r => {
    const x = energyDayIndexV1_(r.date);
    return x >= spanStart && x < todayIndex;
  });
  const logged = inSpan.filter(r => Number(r.kcal) >= ENERGY_MIN_LOGGED_KCAL_V1);
  const partial = inSpan.length - logged.length;
  const spanDays = Math.max(1, todayIndex - spanStart);
  const coverage = logged.length / spanDays;
  if (logged.length < 7) {
    return { ok: true, status: 'insufficient', confidence: 'none', weighIns: used.length,
      trendWeightKg: round1_(trendWeight), actualRateKgWeek: round2_(slope * 7),
      message: `Мало дней с записью питания: ${logged.length} за ${spanDays} дн. (нужно от 7).` };
  }
  const avgIntake = logged.reduce((sum, r) => sum + Number(r.kcal), 0) / logged.length;
  const expenditure = avgIntake - slope * ENERGY_KCAL_PER_KG_V1;
  if (partial) notes.push(`дней с неполной записью питания (< ${ENERGY_MIN_LOGGED_KCAL_V1} ккал) не учтено: ${partial}`);
  if (coverage < 0.8) notes.push(`питание записано в ${Math.round(coverage * 100)}% дней — оценка грубее`);

  const confidence = used.length >= 5 && (used[used.length - 1].x - used[0].x) >= 28 && coverage >= 0.8 ? 'high'
    : used.length >= 3 && coverage >= 0.6 ? 'medium' : 'low';

  // Target: requested pace, capped at 1% of body weight per week; never below
  // max(1500, expenditure − 1000) kcal/day.
  const goal = Number(opts.goalWeightKg) || null;
  const requested = Math.abs(Number(opts.targetRateKgWeek) || 0.5);
  const maxRate = trendWeight * 0.01;
  let targetRate = Math.min(requested, maxRate);
  if (targetRate < requested) notes.push(`темп ограничен 1% веса в неделю (${round2_(maxRate)} кг)`);
  const losing = goal == null || goal < trendWeight;
  let targetIntake = expenditure + (losing ? -1 : 1) * targetRate * ENERGY_KCAL_PER_KG_V1 / 7;
  const floor = Math.max(1500, expenditure - 1000);
  if (losing && targetIntake < floor) {
    targetIntake = floor;
    targetRate = (expenditure - floor) * 7 / ENERGY_KCAL_PER_KG_V1;
    notes.push('норма ограничена снизу: не меньше 1500 ккал и не больше 1000 ккал ниже расхода');
  }
  if (goal != null && Math.abs(goal - trendWeight) < 0.5) {
    targetIntake = expenditure;
    targetRate = 0;
    notes.push('цель достигнута — норма на поддержание');
  }

  const goalDate = rate => {
    if (goal == null || !(rate > 0.01)) return '';
    const weeks = Math.abs(trendWeight - goal) / rate;
    return weeks > 260 ? '' : energyDateFromIndexV1_(todayIndex + Math.round(weeks * 7));
  };
  const actualRate = slope * 7;
  const movingTowardGoal = goal != null && (goal - trendWeight) * actualRate > 0;

  const plan = Number(opts.currentPlanKcal) || null;
  return {
    ok: true,
    status: 'ok',
    confidence,
    windowDays,
    weighIns: used.length,
    firstWeighIn: used[0].date,
    lastWeighIn: used[used.length - 1].date,
    trendWeightKg: round1_(trendWeight),
    actualRateKgWeek: round2_(actualRate),
    avgIntakeKcal: Math.round(avgIntake),
    loggedDays: logged.length,
    spanDays,
    expenditureKcal: Math.round(expenditure / 10) * 10,
    targetRateKgWeek: round2_(targetRate),
    targetIntakeKcal: Math.round(targetIntake / 10) * 10,
    goalWeightKg: goal,
    goalDateAtTarget: goalDate(targetRate),
    goalDateAtActual: movingTowardGoal ? goalDate(Math.abs(actualRate)) : '',
    currentPlanKcal: plan,
    planDifferenceKcal: plan ? Math.round(targetIntake / 10) * 10 - plan : null,
    notes
  };
}

function round1_(v) { return Math.round(v * 10) / 10; }
function round2_(v) { return Math.round(v * 100) / 100; }

/** All weigh-ins the workbook knows: scale, HC_Дни, Дневник «Вес утро», Замеры «Вес, кг». */
function collectWeightsV1_(spreadsheet, tz) {
  const out = [];
  const add = (date, kg) => { const n = Number(kg); if (date && n > 0) out.push({ date, kg: n }); };
  const byHeaders = (name, dateAliases, valueAliases) => {
    const sheet = spreadsheet.getSheetByName(name);
    if (!sheet || sheet.getLastRow() < 2) return;
    const header = findHeader_(sheet);
    if (!header) return;
    const dateCol = findAlias_(header.map, dateAliases);
    const valueCol = findAlias_(header.map, valueAliases);
    if (!dateCol || !valueCol) return;
    const first = header.row + 1;
    if (sheet.getLastRow() < first) return;
    const n = sheet.getLastRow() - first + 1;
    const dates = sheet.getRange(first, dateCol, n, 1).getValues();
    const values = sheet.getRange(first, valueCol, n, 1).getValues();
    dates.forEach((r, i) => add(normalizeDateWithTz_(r[0], tz), values[i][0]));
  };
  byHeaders('Дневник', ['Дата'], ['Вес утро', 'Вес']);
  byHeaders('Замеры', ['Дата'], ['Вес, кг', 'Вес']);
  const days = spreadsheet.getSheetByName(DAYS_SHEET);
  if (days && days.getLastRow() >= 2) {
    const headers = days.getRange(1, 1, 1, days.getLastColumn()).getValues()[0];
    const w = headers.indexOf('WeightKg');
    if (w >= 0) {
      const rows = days.getRange(2, 1, days.getLastRow() - 1, w + 1).getValues();
      rows.forEach(r => add(normalizeDateWithTz_(r[0], tz), r[w]));
    }
  }
  const scale = spreadsheet.getSheetByName(BODY_COMPOSITION_SHEET);
  if (scale && scale.getLastRow() >= 2) {
    const headers = scale.getRange(1, 1, 1, scale.getLastColumn()).getValues()[0];
    const d = headers.indexOf('Date'), w = headers.indexOf('WeightKg');
    if (d >= 0 && w >= 0) {
      scale.getRange(2, 1, scale.getLastRow() - 1, Math.max(d, w) + 1).getValues()
        .forEach(r => add(normalizeDateWithTz_(r[d], tz), r[w]));
    }
  }
  return out;
}

/** Daily calories from the FatSecret import (sum of meals per date). */
function collectIntakesV1_(spreadsheet, tz) {
  const sheet = spreadsheet.getSheetByName(FOOD_TRACKER_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const header = findHeader_(sheet);
  if (!header) return [];
  const dateCol = header.map.get('дата');
  const kcalCol = findAlias_(header.map, ['Калории', 'Ккал', 'kcal']);
  if (!dateCol || !kcalCol) return [];
  const first = header.row + 1;
  if (sheet.getLastRow() < first) return [];
  const n = sheet.getLastRow() - first + 1;
  const dates = sheet.getRange(first, dateCol, n, 1).getValues();
  const kcal = sheet.getRange(first, kcalCol, n, 1).getValues();
  const totals = new Map();
  dates.forEach((r, i) => {
    const date = normalizeDateWithTz_(r[0], tz);
    const value = Number(kcal[i][0]);
    if (date && Number.isFinite(value)) totals.set(date, (totals.get(date) || 0) + value);
  });
  return Array.from(totals.entries()).map(([date, total]) => ({ date, kcal: total }));
}

function profileValueV1_(spreadsheet, labels) {
  const sheet = spreadsheet.getSheetByName('Профиль');
  if (!sheet || sheet.getLastRow() < 1) return null;
  const rows = sheet.getRange(1, 1, Math.min(sheet.getLastRow(), 200), 2).getValues();
  const wanted = labels.map(l => normalizeHeader_(l));
  const row = rows.find(r => wanted.includes(normalizeHeader_(r[0])));
  const value = row ? Number(row[1]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Action energyBalanceV1 {goalWeightKg?, targetRateKgWeek?}. Goal and current plan
 * default to Профиль. Stores one row per week (upsert by Monday) in HC_Энергобаланс.
 */
function energyBalanceV1_(spreadsheet, payload) {
  const tz = spreadsheet.getSpreadsheetTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const goal = Number(payload.goalWeightKg) > 0 ? Number(payload.goalWeightKg)
    : profileValueV1_(spreadsheet, ['Целевой вес для расчётов, кг', 'Целевой вес, кг', 'Целевой вес']);
  const plan = profileValueV1_(spreadsheet, ['Калории, ккал/день', 'Калории']);
  const result = computeEnergyBalanceV1_(collectWeightsV1_(spreadsheet, tz), collectIntakesV1_(spreadsheet, tz), {
    today, goalWeightKg: goal, targetRateKgWeek: Number(payload.targetRateKgWeek) || 0.5, currentPlanKcal: plan
  });
  result.today = today;
  if (result.status === 'ok' && payload.write !== false) {
    try {
      const sheet = ensureSheet_(spreadsheet, ENERGY_SHEET_V1, ENERGY_HEADERS_V1);
      const weekStart = energyDateFromIndexV1_(energyDayIndexV1_(today) - ((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7));
      // Leading apostrophe keeps the key as text, so Sheets does not turn it into a date
      // and the next upsert of the same week finds it.
      upsertByKey_(sheet, [[
        "'" + weekStart, new Date().toISOString(), result.trendWeightKg, result.actualRateKgWeek, result.avgIntakeKcal,
        result.loggedDays, result.spanDays, result.weighIns, result.expenditureKcal, result.targetRateKgWeek,
        result.targetIntakeKcal, result.goalWeightKg || '', result.goalDateAtTarget, result.goalDateAtActual,
        result.confidence, result.notes.join('; ')
      ]], 1);
      result.storedWeek = weekStart;
    } catch (error) {
      result.notes.push('не удалось записать в ' + ENERGY_SHEET_V1 + ': ' + String(error && error.message || error));
    }
  }
  return result;
}

