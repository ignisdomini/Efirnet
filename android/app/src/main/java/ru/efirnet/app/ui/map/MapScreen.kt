package ru.efirnet.app.ui.map

import android.content.Context
import android.preference.PreferenceManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.sp
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.MapView
import org.osmdroid.events.MapEventsReceiver
import org.osmdroid.views.overlay.MapEventsOverlay
import org.osmdroid.views.overlay.Marker
import ru.efirnet.app.data.MessageEntity
import ru.efirnet.app.data.NodeEntity
import ru.efirnet.app.proto.EfirGeo
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir

/**
 * Карта сети. osmdroid, а не Google Maps: приложение должно работать на телефонах
 * без сервисов Google, а тайлы обязаны кэшироваться на диск — в лесу интернета нет.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MapScreen(
    nodes: List<NodeEntity>,
    alarms: List<MessageEntity>,
    myPosition: EfirGeo?,
    focus: Pair<Double, Double>?,
    /** Отправить точку в текущий канал. Пусто — модуль не подключён. */
    onSendPoint: ((lat: Double, lon: Double) -> Unit)?,
    onWriteTo: (nodeId: Int) -> Unit,
    onBack: () -> Unit,
) {
    val ctx = LocalContextCompat()
    var mapRef by remember { mutableStateOf<MapView?>(null) }
    var listMode by remember { mutableStateOf(false) }

    // Выбранная на карте точка. Отдельно от своей позиции намеренно: показать
    // чужое место — родная задача для связи в поле («иди сюда», «мы стоим тут»),
    // и подменять этим собственные координаты нельзя.
    var picked by remember { mutableStateOf<GeoPoint?>(null) }

    Scaffold(
        containerColor = Efir.Bg,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Efir.Bg),
                navigationIcon = { IconButton(onBack) { Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg) } },
                title = {
                    Column {
                        Text("Карта сети", color = Efir.Fg, fontWeight = FontWeight.SemiBold)
                        Text("узлов с позицией: ${nodes.count { it.lat != null }}",
                            color = Efir.FgMute, style = MaterialTheme.typography.labelSmall)
                    }
                },
                actions = {
                    IconButton({ listMode = !listMode }) {
                        Icon(
                            if (listMode) Icons.Default.Map else Icons.AutoMirrored.Filled.List,
                            if (listMode) "На карту" else "Списком",
                            tint = Efir.Accent,
                        )
                    }
                    IconButton({
                        myPosition?.let { mapRef?.controller?.animateTo(GeoPoint(it.lat, it.lon)) }
                    }) { Icon(Icons.Default.MyLocation, "Я", tint = Efir.Accent) }
                },
            )
        },
    ) { pad ->
        if (listMode) {
            NodeList(nodes, myPosition, onWriteTo, Modifier.padding(pad))
            return@Scaffold
        }

        Box(Modifier.fillMaxSize().padding(pad)) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { c ->
                // Кэш тайлов включается до создания карты, иначе osmdroid ругается на пути.
                Configuration.getInstance().load(c, PreferenceManager.getDefaultSharedPreferences(c))
                Configuration.getInstance().userAgentValue = "EFIRNET/1.0"
                MapView(c).apply {
                    setTileSource(TileSourceFactory.MAPNIK)
                    setMultiTouchControls(true)
                    setUseDataConnection(true)
                    controller.setZoom(5.0)
                    controller.setCenter(GeoPoint(55.75, 37.62))
                    mapRef = this
                }
            },
            update = { map ->
                map.overlays.clear()

                nodes.filter { it.lat != null && it.lon != null }.forEach { n ->
                    val fresh = System.currentTimeMillis() - n.lastSeen < 15 * 60_000L
                    val label = n.name.ifEmpty { "%08X".format(n.id) }
                    map.overlays.add(
                        Marker(map).apply {
                            position = GeoPoint(n.lat!!, n.lon!!)
                            title = label
                            snippet = "батарея ${n.battery}% · RSSI ${n.rssi} · SNR ${"%.1f".format(n.snr)}" +
                                if (fresh) "\nв сети" else "\nдавно не выходил"
                            // Имя подписано прямо на карте, а не только во всплывашке:
                            // на карте ищут конкретного человека, и тыкать в каждую точку,
                            // чтобы узнать, кто это, — ровно та работа, которую карта должна снять.
                            val pin = nodePin(map.context, label, if (fresh) Efir.Warn else StaleAmber, fresh)
                            icon = pin.drawable
                            setAnchor(Marker.ANCHOR_CENTER, pin.anchorV)
                        }
                    )
                }

                alarms.filter { it.lat != null }.forEach { a ->
                    map.overlays.add(
                        Marker(map).apply {
                            position = GeoPoint(a.lat!!, a.lon!!)
                            title = "🆘 ТРЕВОГА от %08X".format(a.src)
                            snippet = a.text
                            setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
                            icon = dotDrawable(map.context, Efir.Danger, 34)
                        }
                    )
                }

                myPosition?.let { me ->
                    map.overlays.add(
                        Marker(map).apply {
                            position = GeoPoint(me.lat, me.lon)
                            title = "Я"
                            val pin = nodePin(map.context, "Я", MeWhite, fresh = true)
                            icon = pin.drawable
                            setAnchor(Marker.ANCHOR_CENTER, pin.anchorV)
                        }
                    )
                }

                picked?.let { p ->
                    map.overlays.add(
                        Marker(map).apply {
                            position = p
                            title = "Выбранная точка"
                            setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
                            icon = dotDrawable(map.context, Efir.Accent, 30)
                        }
                    )
                }

                // Долгое нажатие ставит точку. Одиночное оставлено карте:
                // им её двигают и открывают метки, и перехват сделал бы
                // обычную работу с картой невозможной.
                map.overlays.add(
                    MapEventsOverlay(object : MapEventsReceiver {
                        override fun singleTapConfirmedHelper(p: GeoPoint?) = false
                        override fun longPressHelper(p: GeoPoint?): Boolean {
                            p ?: return false
                            picked = GeoPoint(p.latitude, p.longitude)
                            map.invalidate()
                            return true
                        }
                    })
                )

                focus?.let { (lat, lon) ->
                    map.controller.setZoom(14.0)
                    map.controller.setCenter(GeoPoint(lat, lon))
                }
                map.invalidate()
            },
        )

        PickedPointBar(
            picked = picked,
            canSend = onSendPoint != null,
            onSend = { p -> onSendPoint?.invoke(p.latitude, p.longitude); picked = null },
            onClear = { picked = null },
            modifier = Modifier.align(Alignment.BottomCenter),
        )
        }
    }
}

/**
 * Панель выбранной точки. Пока точки нет — только подсказка, как её поставить:
 * долгое нажатие по карте догадкой не берётся, а прятать функцию в меню значит
 * похоронить её.
 */
@Composable
private fun PickedPointBar(
    picked: GeoPoint?,
    canSend: Boolean,
    onSend: (GeoPoint) -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier
            .fillMaxWidth()
            .padding(12.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Efir.Panel.copy(alpha = 0.94f))
            .padding(14.dp),
    ) {
        if (picked == null) {
            Text(
                "Долгое нажатие по карте — поставить точку и отправить её в чат.",
                color = Efir.FgMute, fontSize = 12.sp, lineHeight = 16.sp,
            )
            return@Column
        }

        Text("Выбранная точка", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        Mono("%.5f, %.5f".format(picked.latitude, picked.longitude), Efir.FgDim, 12)
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = { onSend(picked) },
                enabled = canSend,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Efir.Accent, contentColor = Color(0xFF04121B),
                ),
            ) { Text("Отправить в чат") }
            OutlinedButton(
                onClick = onClear,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.FgDim),
            ) { Text("Убрать") }
        }
        if (!canSend) {
            Spacer(Modifier.height(6.dp))
            Text("Модуль не подключён — отправить некуда.", color = Efir.Warn, fontSize = 11.sp)
        }
    }
}

/**
 * Узлы списком. Карта отвечает на вопрос «где», список — на вопрос «кто и как
 * слышно»: узел без позиции на карте вообще не появляется, хотя связь с ним есть.
 */
@Composable
private fun NodeList(
    nodes: List<NodeEntity>,
    myPosition: EfirGeo?,
    onWriteTo: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val now = System.currentTimeMillis()
    val sorted = remember(nodes) { nodes.sortedByDescending { it.lastSeen } }

    LazyColumn(modifier.fillMaxSize()) {
        if (sorted.isEmpty()) {
            item {
                Text(
                    "Узлов пока не слышно. Модуль сообщает о соседе, когда поймает его маяк.",
                    color = Efir.FgMute, fontSize = 13.sp, lineHeight = 18.sp,
                    modifier = Modifier.padding(20.dp),
                )
            }
        }
        items(sorted) { n ->
            val ageMin = ((now - n.lastSeen) / 60_000L).toInt()
            val fresh = ageMin < 15
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        n.name.ifEmpty { "%08X".format(n.id) },
                        color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp,
                    )
                    Mono(
                        buildString {
                            append("RSSI ${n.rssi} · SNR %.1f".format(n.snr))
                            if (n.battery > 0) append(" · ${n.battery}%")
                            append(if (fresh) " · в сети" else " · $ageMin мин назад")
                            if (n.lat == null) append(" · без позиции")
                        },
                        if (fresh) Efir.FgDim else Efir.FgMute, 11,
                    )
                }
                TextButton(onClick = { onWriteTo(n.id) }) { Text("Написать", color = Efir.Accent) }
            }
            HorizontalDivider(color = Efir.Line.copy(alpha = 0.5f))
        }
    }
}

/**
 * Узел, давно не выходивший в эфир: тот же янтарь, только приглушённый.
 * Прежний серо-синий FgMute на карте читался как «маркер другого типа»,
 * а разница тут одна — свежесть, и цветовая семья должна остаться той же.
 */
private val StaleAmber = Color(0xFF9A7526)

/** Метка «я»: белая, чтобы не спорить с янтарными узлами и красной тревогой. */
private val MeWhite = Color(0xFFF2EDE3)

/** Готовая метка узла: картинка плюс доля высоты, на которой стоит сама точка. */
private class NodePin(val drawable: android.graphics.drawable.Drawable, val anchorV: Float)

/**
 * Метка узла с подписью: точка сверху, имя под ней на тёмной плашке.
 * Рисуется кодом, потому что имя у каждого узла своё, а высота метки зависит
 * от длины имени — заранее нарисованной картинкой такое не покрыть.
 */
private fun nodePin(ctx: Context, label: String, color: Color, fresh: Boolean): NodePin {
    val d = ctx.resources.displayMetrics.density
    val dot = 22f * d
    val gap = 3f * d
    val padX = 6f * d
    val padY = 3f * d

    val text = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 13f * d
        typeface = android.graphics.Typeface.create(
            android.graphics.Typeface.DEFAULT,
            if (fresh) android.graphics.Typeface.BOLD else android.graphics.Typeface.NORMAL,
        )
        textAlign = android.graphics.Paint.Align.CENTER
    }
    val fm = text.fontMetrics
    val textH = fm.descent - fm.ascent
    val plateH = textH + padY * 2
    val plateW = text.measureText(label) + padX * 2

    val w = maxOf(dot, plateW)
    val h = dot + gap + plateH
    val bmp = android.graphics.Bitmap.createBitmap(
        Math.ceil(w.toDouble()).toInt(), Math.ceil(h.toDouble()).toInt(),
        android.graphics.Bitmap.Config.ARGB_8888,
    )
    val canvas = android.graphics.Canvas(bmp)
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    val cx = w / 2f
    val r = dot / 2f

    // Ореол, ядро и тёмная обводка — точку видно и на светлой, и на тёмной подложке карты.
    paint.color = color.copy(alpha = if (fresh) 0.30f else 0.18f).toArgb()
    canvas.drawCircle(cx, r, r, paint)
    paint.color = color.toArgb()
    canvas.drawCircle(cx, r, r * 0.55f, paint)
    paint.color = android.graphics.Color.parseColor("#0B0B0D")
    paint.style = android.graphics.Paint.Style.STROKE
    paint.strokeWidth = 2f * d * 0.7f
    canvas.drawCircle(cx, r, r * 0.55f, paint)
    paint.style = android.graphics.Paint.Style.FILL

    val plateTop = dot + gap
    paint.color = android.graphics.Color.parseColor(if (fresh) "#F20B0B0D" else "#C00B0B0D")
    canvas.drawRoundRect(
        cx - plateW / 2f, plateTop, cx + plateW / 2f, plateTop + plateH,
        4f * d, 4f * d, paint,
    )
    if (fresh) {
        paint.color = color.copy(alpha = 0.75f).toArgb()
        paint.style = android.graphics.Paint.Style.STROKE
        paint.strokeWidth = 1f * d
        canvas.drawRoundRect(
            cx - plateW / 2f, plateTop, cx + plateW / 2f, plateTop + plateH,
            4f * d, 4f * d, paint,
        )
        paint.style = android.graphics.Paint.Style.FILL
    }

    text.color = color.toArgb()
    canvas.drawText(label, cx, plateTop + padY - fm.ascent, text)

    return NodePin(android.graphics.drawable.BitmapDrawable(ctx.resources, bmp), r / h)
}

/** Маркер рисуем кодом: так не нужно тащить в проект картинки под все плотности экрана. */
private fun dotDrawable(ctx: Context, color: Color, sizePx: Int = 26): android.graphics.drawable.Drawable {
    val bmp = android.graphics.Bitmap.createBitmap(sizePx, sizePx, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bmp)
    val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
    val r = sizePx / 2f
    paint.color = color.copy(alpha = 0.25f).toArgb()
    canvas.drawCircle(r, r, r, paint)
    paint.color = color.toArgb()
    canvas.drawCircle(r, r, r * 0.55f, paint)
    paint.color = android.graphics.Color.parseColor("#0B0B0D")
    paint.style = android.graphics.Paint.Style.STROKE
    paint.strokeWidth = 2f
    canvas.drawCircle(r, r, r * 0.55f, paint)
    return android.graphics.drawable.BitmapDrawable(ctx.resources, bmp)
}

@Composable
private fun LocalContextCompat(): Context = androidx.compose.ui.platform.LocalContext.current
