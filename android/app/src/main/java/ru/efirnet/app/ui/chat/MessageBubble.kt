package ru.efirnet.app.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.efirnet.app.data.Delivery
import ru.efirnet.app.data.MessageEntity
import ru.efirnet.app.proto.Proto
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir
import java.text.SimpleDateFormat
import java.util.*

/**
 * Цвет имени собеседника — тот же янтарный, что уже используется в предупреждениях
 * и подписях приложения. Единый цвет вместо прежнего разнобоя: в интерфейсе и так
 * достаточно смыслов, закреплённых за цветом, и заводить ещё один незачем.
 */
fun colorForNode(id: Int): Color = Efir.Warn

private val timeFmt = SimpleDateFormat("HH:mm", Locale("ru"))

@Composable
fun MessageBubble(
    m: MessageEntity,
    senderName: String,
    onGeoClick: (Double, Double) -> Unit = { _, _ -> },
    onNameClick: () -> Unit = {},
) {
    val isSos = m.type == Proto.T_SOS
    val mine = m.mine

    Row(
        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp),
        horizontalArrangement = when {
            isSos -> Arrangement.Center
            mine -> Arrangement.End
            else -> Arrangement.Start
        },
    ) {
        Column(
            Modifier
                .fillMaxWidth(if (isSos) 0.92f else 0.85f)
                .wrapContentWidth(if (mine) Alignment.End else Alignment.Start)
                // Свечения у пузырей нет: на плотной ленте оно сливается в ореол
                // вокруг всего экрана и мешает читать. Тревогу выделяем цветом и рамкой.
                // Уголок «хвостиком» со стороны отправителя — привычная подсказка,
                // кто написал, читаемая быстрее цвета.
                .clip(
                    RoundedCornerShape(
                        topStart = if (mine) 14.dp else 4.dp,
                        topEnd = if (mine) 4.dp else 14.dp,
                        bottomStart = 14.dp, bottomEnd = 14.dp,
                    )
                )
                .background(
                    when {
                        isSos -> Color(0xFF3A1416)
                        mine -> Efir.BubbleMine
                        else -> Efir.BubbleOther
                    }
                )
                .then(
                    if (isSos) Modifier.border(
                        1.dp, Efir.Danger.copy(alpha = 0.55f), RoundedCornerShape(14.dp),
                    ) else Modifier
                )
                .padding(start = 10.dp, end = 10.dp, top = 6.dp, bottom = 5.dp),
        ) {
            if (!mine) {
                // Имя кликабельно: отсюда открывается меню с личным сообщением
                // и чёрным списком — привычный жест из мессенджеров.
                // В скобках — сколько ретрансляций прошло сообщение. У прямой
                // слышимости вместо нуля слово: «(0)» читается как «ничего нет»,
                // хотя означает ровно обратное — собеседник в прямом радиусе.
                Text(
                    text = (if (isSos) "🆘 " else "") + senderName +
                        (if (m.hops == 0) " (Direct)" else " (${m.hops})"),
                    color = if (isSos) Efir.Danger else colorForNode(m.src),
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                    modifier = Modifier
                        .clickable(onClick = onNameClick)
                        .padding(bottom = 1.dp, end = 8.dp),
                )
            }

            if (m.lat != null && m.lon != null) {
                Column(
                    Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(Efir.Accent2.copy(alpha = 0.12f))
                        .border(1.dp, Efir.Accent2.copy(alpha = 0.35f), RoundedCornerShape(10.dp))
                        .clickable { onGeoClick(m.lat, m.lon) }
                        .padding(10.dp),
                ) {
                    Text("📍 точка на карте", color = Efir.Fg, fontSize = 13.sp)
                    Mono("%.5f, %.5f".format(m.lat, m.lon), Efir.Accent, 12)
                    m.accM?.let { Mono("точность ±$it м", Efir.Meta, 11) }
                }
                Spacer(Modifier.height(4.dp))
            }

            // Текст и время в одной строке: для короткого сообщения время встаёт
            // сразу за словами, для длинного — прижимается к нижнему правому углу.
            // Время и служебные цифры заметно светлее прежнего: их читают мельком,
            // и приглушённый серый на цветном пузыре просто пропадал.
            Row(verticalAlignment = Alignment.Bottom) {
                val body = when {
                    !m.readable -> "🔒 зашифровано — нет ключа"
                    m.text.isNotEmpty() -> m.text
                    m.lat != null -> ""
                    else -> ""
                }
                if (body.isNotEmpty()) {
                    Text(
                        body,
                        color = if (m.readable) Color(0xFFE9EDEF) else Efir.FgMute,
                        fontSize = 16.sp,
                        lineHeight = 22.sp,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    Spacer(Modifier.width(8.dp))
                }

                // Хопы переехали к имени отправителя — здесь их больше не дублируем.
                if (m.rssi != 0) { Mono("${m.rssi} дБм", Efir.Meta, 11); Spacer(Modifier.width(6.dp)) }
                Text(timeFmt.format(Date(m.ts)), color = Efir.Meta, fontSize = 12.sp)
                if (mine) {
                    Spacer(Modifier.width(4.dp))
                    DeliveryTicks(m.delivery)
                }
            }
        }
    }
}

/** Галочки статуса: ушло в эфир, пришло подтверждение, доставлено через интернет. */
@Composable
private fun DeliveryTicks(d: Delivery) {
    // Синяя двойная галочка — узнаваемый знак «дошло до адресата»,
    // серая одинарная — «ушло в эфир, подтверждения ещё нет».
    val (text, color) = when (d) {
        Delivery.PENDING -> "◌" to Efir.Meta
        Delivery.SENT_AIR -> "✓" to Efir.Meta
        Delivery.ACKED -> "✓✓" to Color(0xFF53BDEB)
        Delivery.ONLINE -> "✓✓" to Color(0xFF53BDEB)
        Delivery.FAILED -> "✕" to Efir.Danger
    }
    Text(text, color = color, fontSize = 13.sp)
}

@Composable
fun DayDivider(label: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.Center) {
        Text(
            label,
            color = Efir.Meta,
            fontSize = 12.sp,
            modifier = Modifier
                .clip(RoundedCornerShape(20.dp))
                .background(Efir.BubbleOther)
                .padding(horizontal = 14.dp, vertical = 4.dp),
        )
    }
}
