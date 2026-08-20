package ru.efirnet.app.ui.settings

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Edit
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import ru.efirnet.app.ui.theme.glow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.efirnet.app.ble.ModuleStatus
import ru.efirnet.app.proto.Channels
import ru.efirnet.app.ui.components.GlowCard
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.efirBackground

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    status: ModuleStatus,
    nickname: String,
    onNickname: (String) -> Unit,
    channelPass: (Int) -> String,
    onChannelPass: (Int, String) -> Unit,
    txPower: Int,
    legalMaxPower: Int,
    chipMaxPower: Int,
    onTxPower: (Int) -> Unit,
    beaconSec: Int,
    onBeacon: (Int) -> Unit,
    hiddenChannels: Set<Int>,
    onShowAllChannels: () -> Unit,
    onReboot: () -> Unit,
    onScanner: () -> Unit,
    onPairCode: (Int) -> Unit,
    hasSavedDevice: Boolean,
    onDisconnect: () -> Unit,
    onReconnect: () -> Unit,
    onFindModule: () -> Unit,
    onBack: () -> Unit,
) {
    var nick by remember { mutableStateOf(nickname) }

    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Efir.Bg),
                navigationIcon = { IconButton(onBack) { Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg) } },
                title = { Text("Настройки", color = Efir.Fg, fontWeight = FontWeight.SemiBold) },
            )
        },
    ) { pad ->
        Column(
            Modifier.fillMaxSize().efirBackground().padding(pad)
                .verticalScroll(rememberScrollState()).padding(16.dp),
        ) {
            GlowCard(glowing = status.connected) {
                Text("Модуль чрезвычайной связи", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                Spacer(Modifier.height(8.dp))
                if (status.connected) {
                    Mono("модель: ${status.board.ifEmpty { "—" }}", Efir.FgDim, 12)
                    Mono("радиочип: ${status.chip.ifEmpty { "—" }}", Efir.FgDim, 12)
                    Mono("прошивка: ${status.fw.ifEmpty { "—" }}", Efir.FgDim, 12)
                    Mono("идентификатор: %08X".format(status.nodeId), Efir.FgDim, 12)
                    Mono(
                        if (status.externalPower) "питание: внешнее (аккумулятор не установлен)"
                        else "батарея: ${status.battery}%",
                        Efir.FgDim, 12,
                    )
                    Mono("соседей: ${status.neighbors}", Efir.FgDim, 12)
                    Mono("отправлено ${status.tx} · принято ${status.rx}", Efir.FgDim, 12)
                } else {
                    Text("Не подключён", color = Efir.Warn, fontSize = 13.sp)
                }

                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (status.connected) {
                        OutlinedButton(
                            onClick = onDisconnect,
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.Warn),
                        ) { Text("Отключить") }
                    } else if (hasSavedDevice) {
                        Button(
                            onClick = onReconnect,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Efir.Accent, contentColor = Color(0xFF04121B),
                            ),
                        ) { Text("Подключить снова") }
                    }
                    OutlinedButton(
                        onClick = onFindModule,
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.FgDim),
                    ) { Text("Выбрать модуль") }
                }

                if (status.connected) {
                    Spacer(Modifier.height(8.dp))
                    var askReboot by remember { mutableStateOf(false) }
                    OutlinedButton(
                        onClick = { askReboot = true },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.FgDim),
                    ) { Text("Перезагрузить модуль") }

                    // Спрашиваем подтверждение: модуль может стоять на мачте
                    // или в другом помещении, и случайное нажатие оставит группу
                    // без связи на те полминуты, что он поднимается.
                    if (askReboot) {
                        AlertDialog(
                            onDismissRequest = { askReboot = false },
                            containerColor = Efir.Panel,
                            title = { Text("Перезагрузить модуль?", color = Efir.Fg) },
                            text = {
                                Text(
                                    "Настройки, ключи и подписки сохранятся — это обычный " +
                                        "перезапуск. Связь пропадёт примерно на полминуты, " +
                                        "и всё это время узел не будет переносить чужие сообщения.",
                                    color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp,
                                )
                            },
                            confirmButton = {
                                TextButton(onClick = { askReboot = false; onReboot() }) {
                                    Text("Перезагрузить", color = Efir.Warn)
                                }
                            },
                            dismissButton = {
                                TextButton(onClick = { askReboot = false }) {
                                    Text("Отмена", color = Efir.FgDim)
                                }
                            },
                        )
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
            EditableField(
                label = "Как вас видят другие",
                value = nick,
                placeholder = "имя не задано",
                hint = "Имя генерируется автоматически из идентификатора модуля — менять не обязательно.",
                onSave = { nick = it; onNickname(it) },
            )

            // Раздел нужен только модулям без экрана: тем, у кого экран есть,
            // код показывается на нём и задавать его вручную незачем.
            if (status.connected && !status.hasDisplay) {
                Spacer(Modifier.height(22.dp))
                PairCodeSection(codeSet = status.pairCodeSet, onSave = onPairCode)
            }

            Spacer(Modifier.height(22.dp))
            Text("ЭФИР", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
            Spacer(Modifier.height(8.dp))
            GlowCard(accent = Efir.Accent) {
                Text("Сканер эфира", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                Spacer(Modifier.height(4.dp))
                Text(
                    "Посмотреть, насколько занят участок и слышно ли рядом чужие сети. " +
                        "На время обзора связь приостанавливается.",
                    color = Efir.FgDim, fontSize = 12.sp, lineHeight = 17.sp,
                )
                Spacer(Modifier.height(10.dp))
                OutlinedButton(onClick = onScanner, enabled = status.connected) { Text("Открыть сканер") }
            }

            Spacer(Modifier.height(22.dp))
            BeaconSection(current = beaconSec, hasModule = status.connected, onBeacon = onBeacon)

            if (hiddenChannels.isNotEmpty()) {
                Spacer(Modifier.height(22.dp))
                HiddenChannelsSection(hidden = hiddenChannels, onShowAll = onShowAllChannels)
            }

            Spacer(Modifier.height(22.dp))
            PowerSection(
                current = txPower,
                legalMax = legalMaxPower,
                chipMax = chipMaxPower,
                onPower = onTxPower,
            )

            Spacer(Modifier.height(22.dp))
            Text("КЛЮЧИ ШИФРОВАННЫХ КАНАЛОВ", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
            Text(
                "Пока ключ не задан, канал не подписан: модуль не копит то, что не может прочитать. " +
                    "Одна и та же фраза должна быть введена у всех участников.",
                color = Efir.FgMute, fontSize = 12.sp, modifier = Modifier.padding(vertical = 6.dp),
            )

            Channels.ALL.filter { it.encrypted }.forEach { ch ->
                var pass by remember(ch.n) { mutableStateOf(channelPass(ch.n)) }
                EditableField(
                    label = "${ch.icon} ${ch.title}",
                    value = pass,
                    placeholder = "ключ не задан — канал недоступен",
                    secret = true,
                    hint = "Одна и та же фраза должна быть введена у всех участников канала.",
                    onSave = { pass = it; onChannelPass(ch.n, it) },
                )
            }

            Spacer(Modifier.height(26.dp))
            Text(
                "ЭФИРНЕТ не является средством связи с экстренными службами и не заменяет вызов 112.",
                color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
            )

            Spacer(Modifier.height(22.dp))
            DeveloperCard()
            Spacer(Modifier.height(40.dp))
        }
    }
}

/**
 * Контакты разработчика. Почта и телефон кликабельны: если человек дошёл до них,
 * ему обычно нужно связаться прямо сейчас, а не переписывать номер вручную.
 */
@Composable
private fun DeveloperCard() {
    val ctx = LocalContext.current

    GlowCard {
        Text(
            "РАЗРАБОТЧИК СЕТИ ЭФИРНЕТ",
            color = Efir.FgMute, fontSize = 10.sp, letterSpacing = 1.4.sp,
        )
        Spacer(Modifier.height(8.dp))
        Text("Апостол А.В.", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)

        Spacer(Modifier.height(10.dp))
        // Строки контактов тоже во всю ширину: так у них большая область нажатия,
        // а не узкая полоска по длине текста.
        Text(
            DEV_EMAIL,
            color = Efir.Accent,
            fontSize = 14.sp,
            modifier = Modifier
                .fillMaxWidth()
                .clickable { openSafely(ctx, Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:$DEV_EMAIL"))) }
                .padding(vertical = 6.dp),
        )
        Text(
            DEV_PHONE,
            color = Efir.Accent,
            fontSize = 14.sp,
            modifier = Modifier
                .fillMaxWidth()
                .clickable { openSafely(ctx, Intent(Intent.ACTION_DIAL, Uri.parse("tel:$DEV_PHONE_RAW"))) }
                .padding(vertical = 6.dp),
        )

        Spacer(Modifier.height(12.dp))
        // Версию берём у системы, а не из строковой константы: константа неизбежно
        // разъезжается со сборкой, и тогда экран уверенно врёт о том, что установлено.
        Mono("приложение ЭФИРНЕТ ${appVersion(ctx)}", Efir.FgMute, 12)
    }
}

/** Версия установленного пакета: «1.1 (2)». Ошибки быть не может, но падать из-за неё незачем. */
private fun appVersion(ctx: android.content.Context): String = runCatching {
    val p = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
    val code = if (android.os.Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
    "${p.versionName} ($code)"
}.getOrDefault("—")

private const val DEV_EMAIL = "apostolgroup@gmail.com"
private const val DEV_PHONE = "+7 925 888-08-66"
private const val DEV_PHONE_RAW = "+79258880866"

/** Почтового клиента или звонилки может не быть — падать из-за этого приложение не должно. */
private fun openSafely(ctx: android.content.Context, intent: Intent) {
    runCatching { ctx.startActivity(intent) }
}

/**
 * Поле настройки, которое закрыто, пока его не тронули.
 *
 * Раньше значения сохранялись на каждое нажатие клавиши, и человек не понимал,
 * применилось ли изменение: поле выглядело одинаково до и после. Теперь правка —
 * осознанное действие: открыл, изменил, сохранил, поле свернулось и подтвердило.
 */
@Composable
private fun EditableField(
    label: String,
    value: String,
    placeholder: String = "не задано",
    secret: Boolean = false,
    numeric: Boolean = false,
    hint: String? = null,
    onSave: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    var draft by remember(value, expanded) { mutableStateOf(value) }
    var savedAt by remember { mutableStateOf(0L) }
    val justSaved = savedAt > 0

    LaunchedEffect(savedAt) {
        if (savedAt > 0) { kotlinx.coroutines.delay(2500); savedAt = 0 }
    }

    Column(
        Modifier.fillMaxWidth().padding(vertical = 4.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(Efir.Bg2)
            .border(
                1.dp,
                if (expanded) Efir.Accent.copy(alpha = 0.5f) else Efir.Line,
                RoundedCornerShape(12.dp),
            )
            .clickable(enabled = !expanded) { expanded = true }
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(label, color = Efir.FgMute, fontSize = 12.sp)
                if (!expanded) {
                    val shown = when {
                        value.isEmpty() -> placeholder
                        secret -> "•".repeat(value.length.coerceAtMost(12))
                        else -> value
                    }
                    Text(
                        shown,
                        color = if (value.isEmpty()) Efir.FgMute else Efir.Fg,
                        fontSize = 15.sp,
                        maxLines = 1,
                    )
                }
            }
            when {
                justSaved -> Text("✓ сохранено", color = Efir.Accent, fontSize = 13.sp)
                !expanded -> Icon(Icons.Default.Edit, "Изменить", tint = Efir.FgDim,
                    modifier = Modifier.size(18.dp))
                else -> Unit
            }
        }

        if (expanded) {
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = draft,
                onValueChange = { draft = it },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                keyboardOptions = if (numeric)
                    KeyboardOptions(keyboardType = KeyboardType.NumberPassword)
                else KeyboardOptions.Default,
            )
            hint?.let {
                Spacer(Modifier.height(6.dp))
                Text(it, color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp)
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // Кнопка намеренно яркая: это единственное подтверждение,
                // что значение применилось.
                Button(
                    onClick = { onSave(draft.trim()); expanded = false; savedAt = System.currentTimeMillis() },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Efir.Accent, contentColor = Color(0xFF04121B),
                    ),
                    modifier = Modifier.glow(Efir.Accent, 14.dp, 0.35f),
                ) {
                    Icon(Icons.Default.Check, null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Сохранить", fontWeight = FontWeight.SemiBold)
                }
                OutlinedButton(
                    onClick = { draft = value; expanded = false },
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.FgDim),
                ) { Text("Отмена") }
            }
        }
    }
}

/**
 * Код подключения для модуля без экрана.
 *
 * Показать случайный код такому модулю негде, поэтому первая связь идёт по заводскому
 * значению, а постоянный код назначает владелец отсюда. Пока он не назначен, к модулю
 * может подключиться любой, кто знает заводской код, — об этом сказано прямо.
 */
@Composable
private fun PairCodeSection(codeSet: Boolean, onSave: (Int) -> Unit) {
    val code = ""

    Text("КОД ПОДКЛЮЧЕНИЯ", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
    Spacer(Modifier.height(8.dp))

    GlowCard(accent = if (codeSet) Efir.Accent else Efir.Warn, glowing = !codeSet) {
        Text(
            if (codeSet) "Свой код задан" else "Код не задан — действует заводской",
            color = if (codeSet) Efir.Fg else Efir.Warn,
            fontWeight = FontWeight.SemiBold, fontSize = 15.sp,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            "У этого модуля нет экрана, показать случайный код ему негде. Задайте свой — " +
                "он сохранится в модуле и будет запрашиваться при подключении с любого телефона.",
            color = Efir.FgDim, fontSize = 12.sp, lineHeight = 17.sp,
        )

        Spacer(Modifier.height(12.dp))
        EditableField(
            label = "Новый код (шесть цифр)",
            value = code,
            placeholder = "нажмите, чтобы задать",
            secret = true,
            numeric = true,
            hint = "Код сохранится в самом модуле и будет запрашиваться при подключении.",
            onSave = { v -> if (v.length == 6 && v.all(Char::isDigit)) onSave(v.toInt()) },
        )

        Spacer(Modifier.height(8.dp))
        Text(
            "Новый код подействует при следующем сопряжении. Чтобы он спросился сразу, " +
                "удалите модуль в настройках Bluetooth телефона и подключитесь заново.",
            color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
        )
    }
}

/**
 * Период маяка.
 *
 * Маяк — самый частый пакет в сети: это по нему узел появляется на карте
 * и попадает в списки соседей. Настройка редкая по надобности, но важная
 * по последствиям: она разом задаёт заметность узла, расход батареи и долю
 * занятого эфира, поэтому варианты заданы списком, а не свободным вводом.
 */
@Composable
private fun BeaconSection(current: Int, hasModule: Boolean, onBeacon: (Int) -> Unit) {
    Text("МАЯК", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
    Spacer(Modifier.height(8.dp))

    GlowCard(accent = Efir.Accent) {
        Text("Как часто узел объявляет о себе", color = Efir.Fg, fontSize = 14.sp)
        Spacer(Modifier.height(4.dp))
        Text(
            "Раз в этот срок модуль отправляет «я здесь» с именем, зарядом и позицией. " +
                "По этим посылкам вас видят соседи и карта сети.",
            color = Efir.FgDim, fontSize = 12.sp, lineHeight = 17.sp,
        )
        Spacer(Modifier.height(12.dp))

        val options = listOf(
            0 to "выкл",
            15 to "15 с",
            30 to "30 с",
            60 to "1 мин",
            300 to "5 мин",
            900 to "15 мин",
            1800 to "30 мин",
        )
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            options.forEach { (sec, label) ->
                val active = sec == current
                Text(
                    label,
                    color = if (active) Color.Black else Efir.Fg,
                    fontSize = 13.sp,
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (active) Efir.Accent else Efir.Panel)
                        .clickable(enabled = hasModule) { onBeacon(sec) }
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                )
            }
        }

        Spacer(Modifier.height(10.dp))
        Text(
            when {
                current == 0 ->
                    "Маяк выключен. Узел продолжает переносить чужие сообщения, но сам " +
                        "о себе не объявляет: на карте его не будет, и соседи не узнают, " +
                        "что он рядом."
                current <= 30 ->
                    "Частый маяк заметно греет эфир и батарею. На общей частоте десяток " +
                        "узлов с таким периодом займут канал одними приветствиями — " +
                        "разумно только для короткой отладки."
                current >= 900 ->
                    "Редкий маяк экономит батарею, но узел успевает выпасть из списка " +
                        "соседей между посылками и выглядит пропавшим, хотя работает."
                else ->
                    "Разумный баланс: узел уверенно держится на карте, эфир почти не " +
                        "занят, батарея тратится на приём, а не на объявления."
            },
            color = if (current == 0 || current <= 30) Efir.Warn else Efir.FgMute,
            fontSize = 11.sp, lineHeight = 15.sp,
        )

        if (!hasModule) {
            Spacer(Modifier.height(8.dp))
            Text("Подключите модуль, чтобы изменить период.", color = Efir.FgMute, fontSize = 11.sp)
        }
    }
}

/** Каналы, убранные с главного экрана. Возвращаются отсюда — все разом. */
@Composable
private fun HiddenChannelsSection(hidden: Set<Int>, onShowAll: () -> Unit) {
    Text("УБРАННЫЕ КАНАЛЫ", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
    Spacer(Modifier.height(8.dp))
    GlowCard(accent = Efir.Accent) {
        Text(
            hidden.sorted().joinToString(", ") { Channels.title(it) },
            color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp,
        )
        Spacer(Modifier.height(4.dp))
        Text(
            "Переписка этих каналов цела — скрыт только сам канал в списке.",
            color = Efir.FgMute, fontSize = 11.sp,
        )
        Spacer(Modifier.height(10.dp))
        OutlinedButton(onClick = onShowAll) { Text("Вернуть все (${hidden.size})") }
    }
}

/**
 * Мощность передатчика.
 *
 * До предела диапазона ползунок свободный. Выше — только через отдельный переключатель
 * с подтверждением: превышение разрешённой мощности в эфире запрещено, и такой режим
 * существует исключительно для проверки оборудования на эквивалент нагрузки.
 * Прятать эту границу за красивым UI нельзя — человек должен видеть, где она проходит.
 */
@Composable
private fun PowerSection(current: Int, legalMax: Int, chipMax: Int, onPower: (Int) -> Unit) {
    var testMode by remember { mutableStateOf(current > legalMax) }
    var showWarning by remember { mutableStateOf(false) }
    var value by remember(current) { mutableFloatStateOf(current.toFloat()) }

    val upper = if (testMode) chipMax else legalMax
    val overLimit = value > legalMax

    Text("МОЩНОСТЬ ПЕРЕДАТЧИКА", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
    Spacer(Modifier.height(8.dp))

    GlowCard(accent = if (overLimit) Efir.Danger else Efir.Accent, glowing = overLimit) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "${value.toInt()} дБм",
                color = if (overLimit) Efir.Danger else Efir.Accent,
                fontWeight = FontWeight.Bold, fontSize = 22.sp,
            )
            Spacer(Modifier.width(10.dp))
            Mono("≈ ${dbmToMw(value.toInt())} мВт", if (overLimit) Efir.Danger else Efir.FgDim, 12)
            Spacer(Modifier.weight(1f))
            if (overLimit) Text("ВНЕ НОРМЫ", color = Efir.Danger, fontSize = 10.sp, letterSpacing = 1.sp)
        }

        Slider(
            value = value,
            onValueChange = { value = it },
            onValueChangeFinished = { onPower(value.toInt()) },
            valueRange = 2f..upper.toFloat(),
            steps = (upper - 2 - 1).coerceAtLeast(0),
            colors = SliderDefaults.colors(
                thumbColor = if (overLimit) Efir.Danger else Efir.Accent,
                activeTrackColor = if (overLimit) Efir.Danger else Efir.Accent,
                inactiveTrackColor = Efir.Line,
            ),
        )
        Row {
            Mono("2 дБм", Efir.FgMute, 10)
            Spacer(Modifier.weight(1f))
            Mono("предел диапазона: $legalMax дБм", Efir.FgDim, 10)
        }

        Spacer(Modifier.height(6.dp))
        Text(
            "Меньшая мощность экономит батарею и снижает помехи соседям. " +
                "На дальность сильнее влияет высота антенны, а не ватты.",
            color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
        )

        Spacer(Modifier.height(12.dp))
        HorizontalDivider(color = Efir.Line)
        Spacer(Modifier.height(10.dp))

        Row(verticalAlignment = Alignment.CenterVertically) {
            Switch(
                checked = testMode,
                onCheckedChange = { on -> if (on) showWarning = true else { testMode = false; if (value > legalMax) { value = legalMax.toFloat(); onPower(legalMax) } } },
                colors = SwitchDefaults.colors(checkedThumbColor = Efir.Danger, checkedTrackColor = Efir.Danger.copy(alpha = 0.4f)),
            )
            Spacer(Modifier.width(10.dp))
            Column {
                Text("Режим испытаний оборудования", color = Efir.Fg, fontSize = 14.sp)
                Text(
                    "Открывает мощность до предела чипа ($chipMax дБм)",
                    color = Efir.FgMute, fontSize = 11.sp,
                )
            }
        }

        if (testMode) {
            Spacer(Modifier.height(10.dp))
            Text(
                "Передача выше $legalMax дБм в эфир запрещена. Режим предназначен только для " +
                    "проверки оборудования на эквивалент антенны (нагрузку) или в экранированной камере. " +
                    "Ответственность за нарушение несёт владелец модуля.",
                color = Efir.Danger, fontSize = 12.sp, lineHeight = 16.sp,
            )
        }
    }

    if (showWarning) {
        AlertDialog(
            onDismissRequest = { showWarning = false },
            containerColor = Efir.Panel,
            title = { Text("Режим испытаний оборудования", color = Efir.Danger) },
            text = {
                Column {
                    Text(
                        "Вы собираетесь снять ограничение мощности.",
                        color = Efir.Fg, fontSize = 14.sp,
                    )
                    Spacer(Modifier.height(10.dp))
                    Text(
                        "Передача в эфир с мощностью выше $legalMax дБм в выбранном диапазоне " +
                            "запрещена. Этот режим существует только для проверки оборудования: " +
                            "измерений на эквивалент нагрузки, работы в экранированной камере, " +
                            "калибровки. Использование его в эфире — нарушение правил " +
                            "использования радиочастот, и отвечает за это владелец модуля.",
                        color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp,
                    )
                }
            },
            confirmButton = {
                TextButton({ testMode = true; showWarning = false }) {
                    Text("Понимаю, включить", color = Efir.Danger)
                }
            },
            dismissButton = {
                TextButton({ showWarning = false }) { Text("Отмена", color = Efir.FgMute) }
            },
        )
    }
}

/** дБм в милливатты — чтобы цифра на ползунке была понятна без калькулятора. */
private fun dbmToMw(dbm: Int): String {
    val mw = Math.pow(10.0, dbm / 10.0)
    return if (mw < 10) "%.1f".format(mw) else mw.toInt().toString()
}
