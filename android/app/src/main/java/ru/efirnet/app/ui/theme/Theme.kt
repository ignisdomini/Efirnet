package ru.efirnet.app.ui.theme

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Палитра совпадает с сайтом: графит, сигнальный циан, тревожный красный. */
object Efir {
    val Bg = Color(0xFF0A0E14)
    val Bg2 = Color(0xFF0E141D)
    val Panel = Color(0xFF111925)
    val Line = Color(0xFF1E2A3A)
    val Fg = Color(0xFFE6EDF5)
    val FgDim = Color(0xFF8FA3B8)
    val FgMute = Color(0xFF5A6B80)
    val Accent = Color(0xFF00E5D0)
    val Accent2 = Color(0xFF0093FF)
    val Danger = Color(0xFFFF3B3B)
    val Warn = Color(0xFFFFB020)

    // Пузыри плотные и однотонные, как в привычных мессенджерах: градиент на них
    // мешает читать текст при ярком свете, а именно в поле его и читают.
    val BubbleMine = Color(0xFF0B5A4E)
    val BubbleOther = Color(0xFF1C2830)

    /** Время и галочки. Заметно светлее подписей — их читают мельком, боковым зрением. */
    val Meta = Color(0xFFA8BCC8)
}

private val EfirScheme = darkColorScheme(
    primary = Efir.Accent,
    onPrimary = Color(0xFF04121B),
    secondary = Efir.Accent2,
    background = Efir.Bg,
    onBackground = Efir.Fg,
    surface = Efir.Panel,
    onSurface = Efir.Fg,
    surfaceVariant = Efir.Bg2,
    onSurfaceVariant = Efir.FgDim,
    error = Efir.Danger,
    outline = Efir.Line,
)

@Composable
fun EfirnetTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    // Тема всегда тёмная: приложением пользуются в поле и ночью, а светлая
    // заливка экрана в темноте слепит и выдаёт положение.
    MaterialTheme(colorScheme = EfirScheme, typography = EfirTypography, content = content)
}

/**
 * Мягкое свечение под элементом. Не тень: рисуем радиальный градиент за границами,
 * поэтому эффект виден и на API ниже 31, где Modifier.blur недоступен.
 */
fun Modifier.glow(
    color: Color = Efir.Accent,
    radius: Dp = 24.dp,
    alpha: Float = 0.45f,
): Modifier = drawBehind {
    val r = radius.toPx()
    drawCircle(
        brush = Brush.radialGradient(
            colors = listOf(color.copy(alpha = alpha), Color.Transparent),
            center = Offset(size.width / 2f, size.height / 2f),
            radius = maxOf(size.width, size.height) / 2f + r,
        ),
        radius = maxOf(size.width, size.height) / 2f + r,
        center = Offset(size.width / 2f, size.height / 2f),
        style = Fill,
    )
}

/**
 * Свечение по контуру скруглённого прямоугольника.
 *
 * Круглый вариант выше годится для кнопок и точек, но на широком пузыре сообщения
 * даёт пятно посередине вместо ореола по краю. Здесь рисуем несколько
 * увеличивающихся контуров с затуханием — свет повторяет форму элемента.
 */
fun Modifier.glowShape(
    color: Color = Efir.Accent,
    corner: Dp = 14.dp,
    spread: Dp = 10.dp,
    alpha: Float = 0.30f,
    steps: Int = 6,
): Modifier = drawBehind {
    val c = corner.toPx()
    val s = spread.toPx()
    for (i in steps downTo 1) {
        val f = i / steps.toFloat()               // 1.0 — самый внешний слой
        val grow = s * f
        drawRoundRect(
            color = color.copy(alpha = alpha * (1f - f + 1f / steps) * 0.5f),
            topLeft = Offset(-grow, -grow),
            size = Size(size.width + grow * 2, size.height + grow * 2),
            cornerRadius = CornerRadius(c + grow, c + grow),
        )
    }
}

/** Свечение вдоль нижней кромки — для панелей ввода и шапок. */
fun Modifier.edgeGlow(color: Color = Efir.Accent, alpha: Float = 0.22f): Modifier = drawBehind {
    drawRect(
        brush = Brush.verticalGradient(
            colors = listOf(Color.Transparent, color.copy(alpha = alpha)),
            startY = size.height * 0.55f,
            endY = size.height,
        )
    )
}

/** Фон экрана с двумя приглушёнными пятнами света — как на сайте. */
fun Modifier.efirBackground(): Modifier = this
    .background(Efir.Bg)
    .drawBehind {
        drawRect(
            Brush.radialGradient(
                colors = listOf(Efir.Accent.copy(alpha = 0.09f), Color.Transparent),
                center = Offset(size.width * 0.85f, size.height * 0.05f),
                radius = size.maxDimension * 0.6f,
            )
        )
        drawRect(
            Brush.radialGradient(
                colors = listOf(Efir.Accent2.copy(alpha = 0.07f), Color.Transparent),
                center = Offset(size.width * 0.05f, size.height * 0.35f),
                radius = size.maxDimension * 0.5f,
            )
        )
    }
