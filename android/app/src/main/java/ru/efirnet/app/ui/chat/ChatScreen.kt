package ru.efirnet.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import ru.efirnet.app.data.MessageEntity
import ru.efirnet.app.proto.Channels
import ru.efirnet.app.proto.Proto
import ru.efirnet.app.ui.components.*
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.edgeGlow
import ru.efirnet.app.ui.theme.efirBackground
import ru.efirnet.app.ui.theme.glow
import java.text.SimpleDateFormat
import java.util.*

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(
    channel: Int,
    groupName: String?,
    messages: List<MessageEntity>,
    nodeNames: Map<Int, String>,
    online: Boolean,
    battery: Int,
    rssi: Int,
    modeLabel: String,
    blockReason: String?,          // null — писать можно
    hasPosition: Boolean,
    onBack: () -> Unit,
    onSend: (String) -> Unit,
    onSendGeo: () -> Unit,
    onSos: () -> Unit,
    onGeoClick: (Double, Double) -> Unit,
    onPeerClick: (Int) -> Unit = {},
) {
    var text by remember { mutableStateOf("") }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current

    // Новое сообщение — сразу прокручиваем вниз, как в мессенджере.
    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) scope.launch { listState.animateScrollToItem(messages.lastIndex) }
    }

    val isSosChannel = channel == Proto.CH_SOS
    val accent = if (isSosChannel) Efir.Danger else Efir.Accent

    Scaffold(
        // imePadding именно здесь, а не на панели ввода: если сдвигать снизу сам bottomBar,
        // Scaffold не знает о его новой высоте, лента наезжает на поле и остаются артефакты.
        modifier = Modifier.imePadding(),
        containerColor = Color.Transparent,
        topBar = {
            Column(Modifier.background(Efir.Bg.copy(alpha = 0.94f))) {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
                    navigationIcon = {
                        IconButton(onClick = onBack) {
                            Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg)
                        }
                    },
                    title = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            // Отступ обязателен: у аватарки есть свечение, и без него
                            // оно наползает на стрелку «назад».
                            Spacer(Modifier.width(4.dp))
                            ChannelAvatar(
                                groupName?.let { "🔐" } ?: Channels.icon(channel),
                                accent, 32.dp,
                            )
                            Spacer(Modifier.width(12.dp))
                            Column {
                                Text(
                                    groupName ?: Channels.title(channel),
                                    color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 16.sp,
                                )
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    StatusDot(online, size = 6.dp)
                                    Mono(
                                        if (online) "$modeLabel · $battery% · $rssi дБм"
                                        else "модуль не подключён",
                                        if (online) Efir.FgMute else Efir.Warn, 11,
                                    )
                                }
                            }
                        }
                    },
                    actions = {
                        if (isSosChannel) SosButton(onLongPress = onSos)
                    },
                )
                HorizontalDivider(color = Efir.Line)
            }
        },
        bottomBar = {
            InputBar(
                text = text,
                onText = { text = it },
                blockReason = blockReason,
                hasPosition = hasPosition,
                accent = accent,
                onSend = {
                    if (text.isNotBlank()) {
                        onSend(text.trim())
                        text = ""
                        // Клавиатура должна закрываться сама: иначе после отправки
                        // она остаётся висеть и закрывает половину переписки.
                        keyboard?.hide()
                    }
                },
                onGeo = onSendGeo,
            )
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().efirBackground().padding(pad)) {
            // Живой граф сети виден и под перепиской, а не только на пустом экране:
            // пузыри непрозрачные, читаемости он не мешает, зато экран не выглядит
            // мёртвым, когда связь есть.
            MeshBackdrop(Modifier.fillMaxSize())

            if (messages.isEmpty()) {
                EmptyChat(blockReason, emptyHintFor(channel, groupName != null))
            } else {
                LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
                    var lastDay = ""
                    items(messages.size) { i ->
                        val m = messages[i]
                        val day = dayLabel(m.ts)
                        if (day != lastDay) { lastDay = day; DayDivider(day) }
                        MessageBubble(
                            m = m,
                            senderName = nodeNames[m.src] ?: "%08X".format(m.src),
                            onGeoClick = onGeoClick,
                            onNameClick = { onPeerClick(m.src) },
                        )
                    }
                    item { Spacer(Modifier.height(8.dp)) }
                }
            }
        }
    }
}

/**
 * Подсказка в пустом чате зависит от того, куда именно уйдёт сообщение.
 * Обещать «всем, кто в радиусе» в личной переписке — прямая дезинформация
 * о том, кто это прочитает.
 */
private fun emptyHintFor(channel: Int, isGroup: Boolean): String = when {
    channel == Proto.CH_DM ->
        "Напишите первым — сообщение уйдёт только этому собеседнику и будет зашифровано."
    isGroup || channel == Proto.CH_GROUP ->
        "Напишите первым — сообщение прочитают только участники группы."
    channel == Proto.CH_SOS ->
        "Этот канал для тревоги. Обычную переписку ведите в других каналах."
    else ->
        "Напишите первым — сообщение уйдёт в эфир всем, кто в радиусе."
}

@Composable
private fun EmptyChat(blockReason: String?, hint: String) {
    // Сам граф рисуется уровнем выше, под всей лентой — здесь только текст.
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(32.dp)) {
            Text("Здесь пока тихо", color = Efir.FgDim, fontSize = 16.sp)
            Spacer(Modifier.height(6.dp))
            Text(
                blockReason ?: hint,
                color = if (blockReason != null) Efir.Warn else Efir.FgMute,
                fontSize = 13.sp,
            )
        }
    }
}

@Composable
private fun InputBar(
    text: String,
    onText: (String) -> Unit,
    blockReason: String?,
    hasPosition: Boolean,
    accent: Color,
    onSend: () -> Unit,
    onGeo: () -> Unit,
) {
    val enabled = blockReason == null
    Row(
        Modifier
            .fillMaxWidth()
            .edgeGlow(accent, 0.10f)
            // Непрозрачный фон: полупрозрачный размазывал под собой прокручивающийся
            // список, и это выглядело как графический мусор.
            .background(Efir.Bg)
            .navigationBarsPadding()
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onGeo, enabled = enabled && hasPosition) {
            Icon(
                Icons.Default.LocationOn,
                "Отправить координаты",
                tint = if (hasPosition) Efir.Accent2 else Efir.FgMute,
            )
        }

        TextField(
            value = text,
            onValueChange = onText,
            enabled = enabled,
            modifier = Modifier.weight(1f),
            placeholder = {
                Text(
                    blockReason ?: "Сообщение…",
                    color = if (blockReason != null) Efir.Warn else Efir.FgMute,
                    fontSize = 15.sp,
                )
            },
            shape = RoundedCornerShape(22.dp),
            colors = TextFieldDefaults.colors(
                focusedContainerColor = Efir.Bg2,
                unfocusedContainerColor = Efir.Bg2,
                disabledContainerColor = Efir.Bg2,
                focusedIndicatorColor = Color.Transparent,
                unfocusedIndicatorColor = Color.Transparent,
                disabledIndicatorColor = Color.Transparent,
                focusedTextColor = Efir.Fg,
                unfocusedTextColor = Efir.Fg,
            ),
            // Без ImeAction.Send кнопка Enter вставляла перевод строки: поле разрасталось
            // до четырёх строк и выглядело несоразмерно, а сообщение не уходило.
            keyboardOptions = KeyboardOptions(
                imeAction = ImeAction.Send,
                capitalization = KeyboardCapitalization.Sentences,
            ),
            keyboardActions = KeyboardActions(onSend = { onSend() }),
            singleLine = true,
        )

        Spacer(Modifier.width(8.dp))
        val active = enabled && text.isNotBlank()
        FilledIconButton(
            onClick = onSend,
            enabled = active,
            modifier = Modifier
                .size(46.dp)
                .then(if (active) Modifier.glow(accent, 16.dp, 0.45f) else Modifier),
            shape = CircleShape,
            colors = IconButtonDefaults.filledIconButtonColors(
                containerColor = if (active) accent else Efir.Line,
                contentColor = if (active) Color(0xFF04121B) else Efir.FgMute,
            ),
        ) {
            Icon(Icons.Default.Send, "Отправить")
        }
    }
}

private val dayFmt = SimpleDateFormat("d MMMM", Locale("ru"))

fun dayLabel(ts: Long): String {
    val cal = Calendar.getInstance().apply { timeInMillis = ts }
    val now = Calendar.getInstance()
    fun same(a: Calendar, b: Calendar) =
        a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR)
    if (same(cal, now)) return "Сегодня"
    now.add(Calendar.DAY_OF_YEAR, -1)
    if (same(cal, now)) return "Вчера"
    return dayFmt.format(Date(ts))
}
