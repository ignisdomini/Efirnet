package ru.efirnet.app.ui.components

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.glow
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin

/** Пульсирующая точка состояния связи с модулем — как «в сети» в мессенджере. */
@Composable
fun StatusDot(online: Boolean, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 10.dp) {
    val color = if (online) Efir.Accent else Efir.FgMute
    val transition = rememberInfiniteTransition(label = "dot")
    val scale by transition.animateFloat(
        initialValue = 1f, targetValue = if (online) 1.35f else 1f,
        animationSpec = infiniteRepeatable(tween(1400, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "scale",
    )
    Box(modifier.size(size * 2.4f), contentAlignment = Alignment.Center) {
        if (online) {
            Box(
                Modifier.size(size * 2.2f).scale(scale)
                    .background(color.copy(alpha = 0.16f), CircleShape)
            )
        }
        Box(Modifier.size(size).background(color, CircleShape))
    }
}

/** Карточка со свечением по краю — базовый «кирпич» интерфейса. */
@Composable
fun GlowCard(
    modifier: Modifier = Modifier,
    accent: Color = Efir.Accent,
    glowing: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier
            // По ширине карточки всегда тянутся на всю доступную область: они стоят
            // в вертикальных списках, и разная ширина у соседних блоков выглядит как брак.
            .fillMaxWidth()
            .then(if (glowing) Modifier.glow(accent, 26.dp, 0.20f) else Modifier)
            .clip(RoundedCornerShape(16.dp))
            .background(
                Brush.verticalGradient(listOf(Efir.Panel, Efir.Panel.copy(alpha = 0.72f)))
            )
            .border(1.dp, if (glowing) accent.copy(alpha = 0.45f) else Efir.Line, RoundedCornerShape(16.dp))
            .padding(16.dp),
        content = content,
    )
}

/** Кружок-аватар канала с эмодзи и светящимся кольцом. */
@Composable
fun ChannelAvatar(icon: String, accent: Color = Efir.Accent, size: androidx.compose.ui.unit.Dp = 44.dp) {
    Box(
        Modifier.size(size)
            .glow(accent, size / 2, 0.18f)
            .clip(CircleShape)
            .background(Brush.linearGradient(listOf(accent.copy(alpha = 0.22f), Efir.Bg2)))
            .border(1.dp, accent.copy(alpha = 0.45f), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(icon, fontSize = (size.value * 0.44f).sp)
    }
}

/** Моноширинная техническая подпись: RSSI, хопы, время. */
@Composable
fun Mono(text: String, color: Color = Efir.FgMute, size: Int = 11) {
    Text(text, color = color, fontFamily = FontFamily.Monospace, fontSize = size.sp, letterSpacing = 0.3.sp)
}

/**
 * Живой фон-граф: узлы и пробегающие между ними пакеты.
 * Тот же приём, что в шапке сайта — он показывает саму идею mesh,
 * а не просто украшает экран.
 */
@Composable
fun MeshBackdrop(modifier: Modifier = Modifier, nodes: Int = 14, accent: Color = Efir.Accent) {
    val transition = rememberInfiniteTransition(label = "mesh")
    val t by transition.animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(14000, easing = LinearEasing)),
        label = "t",
    )
    val seeds = remember(nodes) {
        List(nodes) { i ->
            Triple(
                (i * 37 % 100) / 100f,
                (i * 61 % 100) / 100f,
                0.5f + (i * 17 % 50) / 100f,
            )
        }
    }
    Canvas(modifier) {
        val pts = seeds.map { (fx, fy, sp) ->
            Offset(
                x = (fx + 0.06f * sin(2 * Math.PI * (t * sp + fx)).toFloat()) * size.width,
                y = (fy + 0.06f * cos(2 * Math.PI * (t * sp + fy)).toFloat()) * size.height,
            )
        }
        val link = size.minDimension * 0.34f
        for (i in pts.indices) for (j in i + 1 until pts.size) {
            val d = hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)
            if (d > link) continue
            drawLine(accent.copy(alpha = 0.13f * (1 - d / link)), pts[i], pts[j], strokeWidth = 1f)
        }
        pts.forEachIndexed { i, p ->
            val pulse = 0.6f + 0.4f * sin(2 * Math.PI * (t * 2 + i * 0.13f)).toFloat()
            drawCircle(accent.copy(alpha = 0.05f), radius = 16f * pulse, center = p)
            drawCircle(accent.copy(alpha = 0.55f), radius = 2.4f * pulse, center = p)
        }
    }
}

/** Красная кнопка тревоги с пульсирующим ореолом. */
/**
 * Кнопка тревоги. В шапке чата (compact) она обязана помещаться в её высоту:
 * иначе пульсирующий ореол обрезается краем панели и выглядит сломанным.
 */
@Composable
fun SosButton(onLongPress: () -> Unit, modifier: Modifier = Modifier, compact: Boolean = false) {
    val box = if (compact) 48.dp else 58.dp
    val halo = if (compact) 40.dp else 52.dp
    val btn = if (compact) 36.dp else 46.dp

    val transition = rememberInfiniteTransition(label = "sos")
    val pulse by transition.animateFloat(
        initialValue = 1f, targetValue = if (compact) 1.15f else 1.5f,
        animationSpec = infiniteRepeatable(tween(1100, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "pulse",
    )
    Box(modifier.size(box), contentAlignment = Alignment.Center) {
        Box(Modifier.size(halo).scale(pulse).background(Efir.Danger.copy(alpha = 0.14f), CircleShape))
        // Тревога отправляется по долгому нажатию: случайный тап не должен
        // поднимать всю сеть.
        FilledIconButton(
            onClick = onLongPress,
            modifier = Modifier.size(btn).glow(Efir.Danger, if (compact) 12.dp else 18.dp, 0.45f),
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = Efir.Danger),
            shape = CircleShape,
        ) {
            Text("SOS", color = Color.White, fontWeight = FontWeight.Bold,
                fontSize = if (compact) 11.sp else 13.sp)
        }
    }
}
