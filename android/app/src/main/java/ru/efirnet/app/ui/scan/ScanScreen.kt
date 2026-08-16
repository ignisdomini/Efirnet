package ru.efirnet.app.ui.scan

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.ParcelUuid
import android.util.Log
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.efirnet.app.ble.Uuids
import ru.efirnet.app.ui.components.ChannelAvatar
import ru.efirnet.app.ui.components.MeshBackdrop
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.efirBackground

private const val TAG = "EFIRNET-SCAN"

data class FoundDevice(val device: BluetoothDevice, val name: String, val rssi: Int)

/**
 * Сглаживание уровня сигнала. Сканер отдаёт результаты по нескольку раз в секунду,
 * и «сырой» RSSI прыгает на 10–15 дБ. Без усреднения цифра мельтешит, а если ещё
 * и сортировать по ней список — строки скачут местами, и попасть по нужной нельзя.
 */
private fun smoothRssi(old: Int?, new: Int): Int =
    if (old == null) new else ((old * 3 + new) / 4)

/** Поиск модуля по рекламируемому сервису — чужие BLE-устройства в список не попадают. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScanScreen(onBack: () -> Unit, onPick: (BluetoothDevice) -> Unit) {
    val ctx = LocalContext.current
    val found = remember { mutableStateListOf<FoundDevice>() }
    var scanning by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    // Сопряжённые модули обязаны быть в списке отдельно: пока к устройству BLE
    // кто-то подключён, оно не рекламирует себя и в сканировании не появляется.
    // Без этого списка модуль, однажды сопряжённый через настройки телефона,
    // становится недоступен приложению.
    val bonded = remember { bondedModules(ctx) }

    DisposableEffect(Unit) {
        val cb = startScan(
            ctx,
            onFound = { dev ->
                val i = found.indexOfFirst { it.device.address == dev.device.address }
                if (i >= 0) {
                    // Обновляем на месте и сглаживаем уровень: порядок строк
                    // не меняется, поэтому по нужной можно спокойно попасть.
                    found[i] = dev.copy(rssi = smoothRssi(found[i].rssi, dev.rssi))
                } else {
                    found.add(dev)
                }
            },
            onError = { error = it },
        )
        scanning = cb != null
        onDispose { cb?.let { stopScan(ctx, it) } }
    }

    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Efir.Bg),
                navigationIcon = { IconButton(onBack) { Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg) } },
                title = { Text("Модуль чрезвычайной связи", color = Efir.Fg, fontWeight = FontWeight.SemiBold) },
            )
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().efirBackground().padding(pad)) {
            MeshBackdrop(Modifier.fillMaxSize())
            Column(Modifier.fillMaxSize().padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (scanning) {
                        CircularProgressIndicator(Modifier.size(16.dp), color = Efir.Accent, strokeWidth = 2.dp)
                        Spacer(Modifier.width(10.dp))
                    }
                    Text(
                        error ?: if (scanning) "Ищу модуль поблизости…" else "Сканирование не идёт",
                        color = if (error != null) Efir.Danger else if (scanning) Efir.FgDim else Efir.Warn,
                        fontSize = 14.sp,
                    )
                }
                Spacer(Modifier.height(14.dp))
                Text(
                    "При первом подключении телефон попросит шестизначный код — он показан " +
                        "на экране модуля. Без кода подключиться к вашему модулю нельзя.",
                    color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp,
                )
                Spacer(Modifier.height(16.dp))

                if (bonded.isNotEmpty()) {
                    Text(
                        "ПОМНИТ ТЕЛЕФОН", color = Efir.FgMute, fontSize = 11.sp,
                        letterSpacing = 1.4.sp, modifier = Modifier.padding(bottom = 4.dp),
                    )
                    Text(
                        "Эти модули сопряжены в настройках Bluetooth. Это не значит, " +
                            "что приложение с ними связано — нажмите, чтобы подключиться.",
                        color = Efir.FgMute, fontSize = 12.sp,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                    bonded.forEach { dev ->
                        DeviceRow(
                            title = runCatching { dev.name }.getOrNull() ?: "Модуль",
                            subtitle = dev.address,
                            badge = "подключить",
                            onClick = { onPick(dev) },
                        )
                    }
                    Spacer(Modifier.height(18.dp))
                    Text(
                        "НАЙДЕНЫ В ЭФИРЕ", color = Efir.FgMute, fontSize = 11.sp,
                        letterSpacing = 1.4.sp, modifier = Modifier.padding(bottom = 8.dp),
                    )
                }

                // Порядок — по адресу, а не по уровню сигнала: адрес не меняется,
                // поэтому строки стоят на месте, даже когда сигнал скачет.
                // Уже сопряжённые не дублируем во втором списке.
                val bondedAddrs = bonded.map { it.address }.toSet()
                found.filter { it.device.address !in bondedAddrs }
                    .sortedBy { it.device.address }
                    .forEach { d ->
                        DeviceRow(
                            title = d.name,
                            subtitle = d.device.address,
                            badge = "${d.rssi} дБм",
                            onClick = { onPick(d.device) },
                        )
                    }

                if (found.isEmpty()) {
                    Spacer(Modifier.height(16.dp))
                    Text(
                        if (bonded.isEmpty())
                            "Модуль не найден. Проверьте, что он включён и что до него меньше десяти метров."
                        else
                            "В эфире ничего нового. Если модуль уже сопряжён, он не рекламирует себя — " +
                                "выберите его в списке выше.",
                        color = Efir.FgMute, fontSize = 13.sp,
                    )
                }
            }
        }
    }
}

@Composable
private fun DeviceRow(title: String, subtitle: String, badge: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(bottom = 8.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Efir.Panel)
            .border(1.dp, Efir.Line, RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ChannelAvatar("📡", Efir.Accent, 40.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            Mono(subtitle, Efir.FgMute, 11)
        }
        Mono(badge, Efir.Accent, 12)
    }
}

/** Уже сопряжённые модули: их не найти сканированием, пока к ним кто-то подключён. */
@SuppressLint("MissingPermission")
private fun bondedModules(ctx: Context): List<BluetoothDevice> {
    val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return emptyList()
    return runCatching {
        mgr.adapter?.bondedDevices.orEmpty().filter { dev ->
            val n = dev.name ?: return@filter false
            n.startsWith("EFIRNET", ignoreCase = true) || n.startsWith("Узел")
        }
    }.getOrDefault(emptyList())
}

/**
 * Сканируем БЕЗ системного фильтра и отбираем сами.
 *
 * Фильтр по 128-битному UUID кажется правильным решением, но он проверяет только
 * основной рекламный пакет. В 31 байт помещается либо UUID, либо имя, поэтому часть
 * данных уезжает в scan response — и на многих телефонах фильтр перестаёт совпадать,
 * а модуль просто не появляется в списке.
 */
@SuppressLint("MissingPermission")
private fun startScan(
    ctx: Context,
    onFound: (FoundDevice) -> Unit,
    onError: (String) -> Unit,
): ScanCallback? {
    val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        ?: return null.also { onError("Bluetooth недоступен на этом телефоне") }
    val adapter = mgr.adapter ?: return null.also { onError("Адаптер Bluetooth не найден") }
    if (!adapter.isEnabled) { onError("Bluetooth выключен — включите его"); return null }
    val scanner = adapter.bluetoothLeScanner
        ?: return null.also { onError("Сканер BLE недоступен") }

    val cb = object : ScanCallback() {
        override fun onScanResult(type: Int, result: ScanResult) {
            val rec = result.scanRecord
            val name = runCatching { result.device.name }.getOrNull() ?: rec?.deviceName ?: ""
            val uuids = rec?.serviceUuids?.map { it.uuid.toString() } ?: emptyList()

            // В лог пишем всё подряд: когда модуль «не виден», это единственный способ
            // понять, видит ли его телефон вообще и под каким именем.
            Log.d(TAG, "виден ${result.device.address} «$name» ${result.rssi} дБм uuids=$uuids")

            val ours = uuids.any { it.equals(Uuids.SERVICE.toString(), ignoreCase = true) } ||
                name.startsWith("EFIRNET", ignoreCase = true) ||
                name.startsWith("Узел")
            if (ours) onFound(FoundDevice(result.device, name.ifEmpty { "Модуль" }, result.rssi))
        }

        override fun onScanFailed(errorCode: Int) {
            // Раньше отказ сканирования проходил молча, и экран просто оставался пустым.
            val reason = when (errorCode) {
                SCAN_FAILED_ALREADY_STARTED -> "сканирование уже запущено"
                SCAN_FAILED_APPLICATION_REGISTRATION_FAILED -> "система отклонила регистрацию"
                SCAN_FAILED_FEATURE_UNSUPPORTED -> "телефон не поддерживает такой режим"
                SCAN_FAILED_INTERNAL_ERROR -> "внутренняя ошибка Bluetooth"
                else -> "код $errorCode"
            }
            Log.w(TAG, "сканирование не запустилось: $reason")
            onError("Сканирование не запустилось: $reason")
        }
    }

    return runCatching {
        scanner.startScan(
            null,   // фильтруем в коде, см. комментарий выше
            ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
                .build(),
            cb,
        )
        Log.d(TAG, "сканирование запущено")
        cb
    }.onFailure { onError("Не удалось запустить сканирование: ${it.message}") }.getOrNull()
}

@SuppressLint("MissingPermission")
private fun stopScan(ctx: Context, cb: ScanCallback) {
    val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return
    runCatching { mgr.adapter?.bluetoothLeScanner?.stopScan(cb) }
}
