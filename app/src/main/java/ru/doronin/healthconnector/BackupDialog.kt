package ru.doronin.healthconnector

import android.app.Activity
import android.app.AlertDialog
import android.text.InputType
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume

internal suspend fun backupPassword(activity: Activity, creating: Boolean): CharArray? =
    withContext(Dispatchers.Main.immediate) {
        suspendCancellableCoroutine { continuation ->
            fun field(label: String) = EditText(activity).apply {
                hint = label
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
                isSaveEnabled = false
            }
            val first = field("Пароль копии")
            val second = field("Повторите пароль")
            val layout = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(48, 8, 48, 8)
                addView(first)
                if (creating) addView(second)
            }
            val dialog = AlertDialog.Builder(activity)
                .setTitle(if (creating) "Копия с API-ключом" else "Открыть резервную копию")
                .setMessage(if (creating) "Придумайте пароль от 10 символов и сохраните его. Без него восстановить ключ из файла нельзя."
                    else "Введите пароль, заданный при сохранении файла.")
                .setView(layout).setNegativeButton("Отмена", null)
                .setPositiveButton(if (creating) "Сохранить" else "Открыть", null).create()
            dialog.setOnDismissListener {
                first.text.clear()
                second.text.clear()
                if (continuation.isActive) continuation.resume(null)
            }
            dialog.show()
            continuation.invokeOnCancellation { layout.post { dialog.dismiss() } }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                when {
                    creating && first.length() < 10 -> first.error = "Минимум 10 символов"
                    creating && !android.text.TextUtils.equals(first.text, second.text) -> second.error = "Пароли различаются"
                    continuation.isActive -> {
                        val password = CharArray(first.length()) { first.text[it] }
                        continuation.resume(password)
                        dialog.dismiss()
                    }
                }
            }
        }
    }
