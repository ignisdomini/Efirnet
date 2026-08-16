package ru.efirnet.app.ui.network

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import ru.efirnet.app.data.CryptoNetwork
import ru.efirnet.app.data.SecureStore
import ru.efirnet.app.proto.BandPreset
import ru.efirnet.app.proto.Bands
import ru.efirnet.app.ui.components.GlowCard
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.efirBackground
import ru.efirnet.app.ui.theme.glow

/**
 * Криптосеть — отдельная сеть на своей частоте: чужие модули её не слышат вообще,
 * а не просто не читают. Здесь она создаётся, включается и раздаётся по QR.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NetworkScreen(
    networks: List<CryptoNetwork>,
    active: CryptoNetwork?,
    onBack: () -> Unit,
    onCreate: (CryptoNetwork) -> Unit,
    onActivate: (CryptoNetwork?) -> Unit,
    onDelete: (String) -> Unit,
    onShare: (CryptoNetwork) -> Unit,
    onScanInvite: () -> Unit,
) {
    var showCreate by remember { mutableStateOf(false) }

    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Efir.Bg),
                navigationIcon = { IconButton(onBack) { Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg) } },
                title = { Text("Криптосети", color = Efir.Fg, fontWeight = FontWeight.SemiBold) },
                actions = {
                    IconButton(onScanInvite) { Icon(Icons.Default.QrCodeScanner, "Сканировать", tint = Efir.Fg) }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { showCreate = true },
                containerColor = Efir.Accent2,
                contentColor = Color(0xFF04121B),
                modifier = Modifier.glow(Efir.Accent2, 22.dp, 0.4f),
            ) {
                Icon(Icons.Default.Add, null); Spacer(Modifier.width(8.dp)); Text("Создать сеть")
            }
        },
    ) { pad ->
        Column(
            Modifier.fillMaxSize().efirBackground().padding(pad)
                .verticalScroll(rememberScrollState()).padding(16.dp),
        ) {
            Explainer()

            Spacer(Modifier.height(16.dp))
            if (active != null) {
                ActiveNetworkCard(active, onDisable = { onActivate(null) }, onShare = { onShare(active) })
                Spacer(Modifier.height(16.dp))
            }

            if (networks.isEmpty()) {
                Text("Сетей пока нет.", color = Efir.FgMute, fontSize = 14.sp)
            } else {
                Text("МОИ СЕТИ", color = Efir.FgMute, fontSize = 11.sp, letterSpacing = 1.4.sp)
                Spacer(Modifier.height(8.dp))
                networks.forEach { net ->
                    NetworkRow(
                        net = net,
                        isActive = net.name == active?.name,
                        onActivate = { onActivate(net) },
                        onShare = { onShare(net) },
                        onDelete = { onDelete(net.name) },
                    )
                    Spacer(Modifier.height(8.dp))
                }
            }
            Spacer(Modifier.height(90.dp))
        }
    }

    if (showCreate) {
        CreateNetworkDialog(
            onDismiss = { showCreate = false },
            onCreate = { showCreate = false; onCreate(it) },
        )
    }
}

@Composable
private fun Explainer() {
    GlowCard(accent = Efir.Accent2, glowing = true) {
        Text("Что даёт криптосеть", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
        Spacer(Modifier.height(8.dp))
        Bullet("Своя частота из разрешённых — сеть уходит из общего эфира")
        Bullet("Своё синхрослово — чужой модуль такие пакеты просто не примет")
        Bullet("AES-256-GCM: не только скрытие, но и проверка подлинности")
        Bullet("Счётчик сообщений: записанный вчера пакет не повторить")
        Spacer(Modifier.height(10.dp))
        Text(
            "Цена изоляции: модуль в криптосети не участвует в общей сети — он не услышит " +
                "общий канал ЧС и не будет ретранслировать чужие сообщения.",
            color = Efir.Warn, fontSize = 12.sp, lineHeight = 17.sp,
        )
    }
}

@Composable
private fun Bullet(text: String) {
    Row(Modifier.padding(vertical = 2.dp)) {
        Text("•", color = Efir.Accent2, fontSize = 13.sp)
        Spacer(Modifier.width(8.dp))
        Text(text, color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp)
    }
}

@Composable
private fun ActiveNetworkCard(net: CryptoNetwork, onDisable: () -> Unit, onShare: () -> Unit) {
    GlowCard(accent = Efir.Accent2, glowing = true) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("СЕТЬ АКТИВНА", color = Efir.Accent2, fontSize = 10.sp, letterSpacing = 1.4.sp)
                Text(net.name, color = Efir.Fg, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Mono("${"%.3f".format(net.frequency)} МГц · ${net.band.title} · ${net.band.powerDbm} дБм", Efir.FgDim, 12)
            }
            IconButton(onShare) { Icon(Icons.Default.QrCode2, "Поделиться", tint = Efir.Accent) }
        }
        Spacer(Modifier.height(10.dp))
        OutlinedButton(
            onClick = onDisable,
            colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.Warn),
        ) { Text("Вернуться в общую сеть") }
    }
}

@Composable
private fun NetworkRow(
    net: CryptoNetwork,
    isActive: Boolean,
    onActivate: () -> Unit,
    onShare: () -> Unit,
    onDelete: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Efir.Panel)
            .border(1.dp, if (isActive) Efir.Accent2.copy(alpha = 0.5f) else Efir.Line, RoundedCornerShape(14.dp))
            .clickable(enabled = !isActive) { onActivate() }
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(net.name, color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            Mono("${"%.3f".format(net.frequency)} МГц · ${net.bandId}", Efir.FgMute, 11)
        }
        IconButton(onShare) { Icon(Icons.Default.QrCode2, "QR", tint = Efir.FgDim) }
        IconButton(onDelete) { Icon(Icons.Default.Delete, "Удалить", tint = Efir.FgMute) }
    }
}

@Composable
private fun CreateNetworkDialog(onDismiss: () -> Unit, onCreate: (CryptoNetwork) -> Unit) {
    var name by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf(SecureStore.suggestPassphrase()) }
    val band = Bands.ALL.first()
    var freqIdx by remember { mutableIntStateOf(1) }   // 1 — центр участка, 868.950 МГц

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Efir.Panel,
        title = { Text("Новая криптосеть", color = Efir.Fg) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(
                    value = name, onValueChange = { name = it },
                    label = { Text("Название сети") },
                    singleLine = true,
                    colors = fieldColors(),
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "Имя участвует в выводе ключа: две сети с одной фразой, но разными именами — разные сети.",
                    color = Efir.FgMute, fontSize = 11.sp,
                )

                Spacer(Modifier.height(14.dp))
                OutlinedTextField(
                    value = pass, onValueChange = { pass = it },
                    label = { Text("Парольная фраза") },
                    colors = fieldColors(),
                    trailingIcon = {
                        IconButton({ pass = SecureStore.suggestPassphrase() }) {
                            Icon(Icons.Default.Refresh, "Другая фраза", tint = Efir.Accent)
                        }
                    },
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "Запишите фразу на бумаге. Восстановить её невозможно, а без неё сеть недоступна.",
                    color = Efir.Warn, fontSize = 11.sp,
                )

                Spacer(Modifier.height(16.dp))
                Text("ДИАПАЗОН", color = Efir.FgMute, fontSize = 10.sp, letterSpacing = 1.2.sp)
                // Выбора диапазона нет: в РФ для таких устройств открыт ровно один участок.
                // Список из одного пункта только притворялся бы выбором.
                BandOption(band)

                Spacer(Modifier.height(12.dp))
                Text("ЧАСТОТА", color = Efir.FgMute, fontSize = 10.sp, letterSpacing = 1.2.sp)
                Row(Modifier.fillMaxWidth().padding(top = 6.dp)) {
                    band.freqs.forEachIndexed { i, f ->
                        FilterChip(
                            selected = i == freqIdx,
                            onClick = { freqIdx = i },
                            label = { Text("%.3f".format(f), fontSize = 12.sp) },
                            modifier = Modifier.padding(end = 6.dp),
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = Efir.Accent2.copy(alpha = 0.25f),
                                selectedLabelColor = Efir.Accent2,
                                labelColor = Efir.FgDim,
                            ),
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                Text(
                    "Свободный ввод частоты не предусмотрен: так проще случайно выйти за пределы " +
                        "разрешённого. Ответственность за соблюдение местных правил — на владельце модуля.",
                    color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { if (name.isNotBlank() && pass.isNotBlank()) onCreate(CryptoNetwork(name.trim(), pass.trim(), band.id, freqIdx)) },
                enabled = name.isNotBlank() && pass.isNotBlank(),
            ) { Text("Создать", color = Efir.Accent) }
        },
        dismissButton = { TextButton(onDismiss) { Text("Отмена", color = Efir.FgMute) } },
    )
}

@Composable
private fun BandOption(b: BandPreset) {
    Row(
        Modifier.fillMaxWidth().padding(top = 6.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Efir.Accent.copy(alpha = 0.10f))
            .border(1.dp, Efir.Accent.copy(alpha = 0.45f), RoundedCornerShape(10.dp))
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column {
            Text(b.title, color = Efir.Fg, fontSize = 14.sp, fontWeight = FontWeight.Medium)
            Text(b.note, color = Efir.FgMute, fontSize = 11.sp)
            if (b.needs433Chip) {
                Text("нужен модуль на SX1268 или SX1278", color = Efir.Warn, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = Efir.Accent,
    unfocusedBorderColor = Efir.Line,
    focusedLabelColor = Efir.Accent,
    unfocusedLabelColor = Efir.FgMute,
    focusedTextColor = Efir.Fg,
    unfocusedTextColor = Efir.Fg,
    cursorColor = Efir.Accent,
)
