package ru.efirnet.app.ui.scanner

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.efirnet.app.ui.ScanNet
import ru.efirnet.app.ui.components.GlowCard
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.efirBackground

/**
 * Сканер эфира.
 *
 * Отвечает на два вопроса, которые из чата не видны: «здесь вообще кто-нибудь
 * есть» и «куда увести криптосеть, чтобы не мешали». Пока сканер работает,
 * модуль перестроен на чужие параметры и собственную сеть НЕ слышит — об этом
 * сказано на экране прямо, а не сноской: человек должен понимать, что связь
 * на это время выключена.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScannerScreen(
    mode: String,
    rssi: Map<Double, Int>,
    nets: List<ScanNet>,
    hasModule: Boolean,
    onStart: (String) -> Unit,
    onStop: () -> Unit,
    onBack: () -> Unit,
) {
    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Efir.Bg),
                navigationIcon = {
                    IconButton({ if (mode != "off") onStop(); onBack() }) {
                        Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg)
                    }
                },
                title = { Text("Сканер эфира", color = Efir.Fg, fontWeight = FontWeight.SemiBold) },
            )
        },
    ) { pad ->
        Column(Modifier.fillMaxSize().efirBackground().padding(pad).padding(horizontal = 16.dp)) {

            if (!hasModule) {
                GlowCard(accent = Efir.Warn) {
                    Text("Модуль не подключён", color = Efir.Fg, fontWeight = FontWeight.SemiBold)
                    Spacer(Modifier.height(4.dp))
                    Text("Смотрит в эфир модуль, а не телефон — без него сканировать нечем.",
                        color = Efir.FgDim, fontSize = 13.sp)
                }
                return@Column
            }

            if (mode != "off") {
                Spacer(Modifier.height(8.dp))
                Column(
                    Modifier.fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(Efir.Danger.copy(alpha = 0.14f))
                        .padding(12.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(14.dp), color = Efir.Danger, strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                        Text("СВЯЗЬ ПРИОСТАНОВЛЕНА", color = Efir.Danger,
                            fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Пока идёт обзор, модуль перестроен на чужие частоты: сообщения своей " +
                            "сети он не примет и чужие переносить не будет. Сканер сам " +
                            "остановится через три минуты.",
                        color = Efir.Fg, fontSize = 12.sp, lineHeight = 16.sp,
                    )
                }
            }

            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ModeButton("Занятость", mode == "rssi") {
                    if (mode == "rssi") onStop() else onStart("rssi")
                }
                ModeButton("Кто в эфире", mode == "nets") {
                    if (mode == "nets") onStop() else onStart("nets")
                }
            }

            Spacer(Modifier.height(16.dp))
            when (mode) {
                "rssi" -> RssiView(rssi)
                "nets" -> NetsView(nets)
                else -> Idle(rssi, nets)
            }
        }
    }
}

@Composable
private fun ModeButton(title: String, active: Boolean, onClick: () -> Unit) {
    if (active) {
        Button(
            onClick = onClick,
            colors = ButtonDefaults.buttonColors(containerColor = Efir.Accent, contentColor = Color(0xFF04121B)),
        ) { Text("Стоп: $title") }
    } else {
        OutlinedButton(
            onClick = onClick,
            colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.Fg),
        ) { Text(title) }
    }
}

@Composable
private fun Idle(rssi: Map<Double, Int>, nets: List<ScanNet>) {
    Column {
        Text(
            "«Занятость» проходит разрешённый участок 868.7–869.2 МГц и меряет уровень " +
                "на каждой частоте. Модуляция при этом не важна — видно любую помеху, " +
                "не только LoRa. Это то, что нужно перед выбором частоты для криптосети.",
            color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp,
        )
        Spacer(Modifier.height(10.dp))
        Text(
            "«Кто в эфире» перебирает параметры известных сетей — ЭФИРНЕТ, Meshtastic, " +
                "MeshCore — и считает, сколько посылок слышно от каждой. Отвечает на вопрос, " +
                "есть ли рядом вообще хоть кто-нибудь.",
            color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp,
        )
        if (rssi.isNotEmpty() || nets.isNotEmpty()) {
            Spacer(Modifier.height(16.dp))
            Text("ПРОШЛЫЙ ОБЗОР", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
            Spacer(Modifier.height(8.dp))
            if (rssi.isNotEmpty()) RssiView(rssi) else NetsView(nets)
        }
    }
}

/**
 * Уровень по частотам столбиками. Шкала подписана в дБм, а не «условными
 * единицами»: по этим числам человек принимает решение, и они должны быть теми,
 * что он увидит в любом другом приборе.
 */
@Composable
private fun RssiView(points: Map<Double, Int>) {
    if (points.isEmpty()) {
        Text("Замеры пойдут через пару секунд…", color = Efir.FgMute, fontSize = 13.sp)
        return
    }
    val sorted = points.toSortedMap()
    val values = sorted.values.toList()
    val floor = -130
    val ceil = -40
    val quietest = sorted.minByOrNull { it.value }

    Column {
        Canvas(Modifier.fillMaxWidth().height(170.dp)) {
            val n = values.size
            if (n == 0) return@Canvas
            val slot = size.width / n
            val w = slot * 0.7f
            values.forEachIndexed { i, v ->
                val norm = ((v - floor).toFloat() / (ceil - floor)).coerceIn(0f, 1f)
                val h = size.height * norm
                // Тихо — жёлтым, шумно — красным: решение принимается по цвету
                // раньше, чем взгляд доходит до чисел.
                val color = if (v > -95) Efir.Danger else Efir.Accent
                drawRect(
                    color = color,
                    topLeft = Offset(i * slot + (slot - w) / 2, size.height - h),
                    size = androidx.compose.ui.geometry.Size(w, h),
                )
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Mono("868.700", Efir.FgMute, 10)
            Mono("869.200 МГц", Efir.FgMute, 10)
        }
        Spacer(Modifier.height(12.dp))
        quietest?.let { (f, v) ->
            GlowCard(accent = Efir.Accent) {
                Text("Самая тихая частота", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Mono("%.3f МГц · %d дБм".format(f, v), Efir.Accent, 13)
                Spacer(Modifier.height(6.dp))
                Text(
                    "Здесь меньше всего помех прямо сейчас. Замер мгновенный: " +
                        "источник, включающийся раз в минуту, в один проход может и не попасться — " +
                        "перед решением стоит посмотреть на картину подольше.",
                    color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                )
            }
        }
    }
}

@Composable
private fun NetsView(nets: List<ScanNet>) {
    if (nets.isEmpty()) {
        Text(
            "Обходим профили по очереди, на каждый по две секунды. Первые итоги " +
                "появятся секунд через десять.",
            color = Efir.FgMute, fontSize = 13.sp, lineHeight = 18.sp,
        )
        return
    }
    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(nets) { n ->
            Row(
                Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(Efir.Panel)
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(n.name, color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Mono("%.3f МГц".format(n.freq), Efir.FgMute, 11)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        if (n.hits > 0) "${n.hits} посылок" else "тихо",
                        color = if (n.hits > 0) Efir.Accent else Efir.FgMute,
                        fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                    )
                    if (n.hits > 0) Mono("${n.rssi} дБм", Efir.FgDim, 11)
                }
            }
        }
        item {
            Column(Modifier.padding(top = 8.dp)) {
                Text(
                    "«Тихо» не значит «никого нет»: узлы объявляют о себе раз в минуты, " +
                        "а на каждый профиль приходится две секунды из цикла. Оставьте " +
                        "обзор на пару минут — картина накопится.",
                    color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "И наоборот: сильный передатчик рядом может отметиться сразу " +
                        "у нескольких сетей. Полосы у них разные и перекрываются, " +
                        "поэтому соседний профиль иногда ловит чужую посылку краем. " +
                        "Верить стоит той строке, где уровень выше.",
                    color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                )
            }
        }
    }
}
