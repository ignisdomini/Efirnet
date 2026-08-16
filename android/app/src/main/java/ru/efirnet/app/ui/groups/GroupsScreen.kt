package ru.efirnet.app.ui.groups

import android.graphics.Bitmap
import androidx.compose.foundation.Image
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
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.journeyapps.barcodescanner.BarcodeEncoder
import ru.efirnet.app.data.EfirGroup
import ru.efirnet.app.data.SecureStore
import ru.efirnet.app.ui.components.GlowCard
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.efirBackground
import ru.efirnet.app.ui.theme.glow

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GroupsScreen(
    groups: List<EfirGroup>,
    onBack: () -> Unit,
    onCreate: (name: String, pass: String, etherOnly: Boolean) -> Unit,
    onDelete: (Int) -> Unit,
    onScanInvite: () -> Unit,
) {
    var showCreate by remember { mutableStateOf(false) }
    var shareGroup by remember { mutableStateOf<EfirGroup?>(null) }

    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Efir.Bg),
                navigationIcon = { IconButton(onBack) { Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg) } },
                title = { Text("Приватные группы", color = Efir.Fg, fontWeight = FontWeight.SemiBold) },
                actions = {
                    IconButton(onScanInvite) { Icon(Icons.Default.QrCodeScanner, "Войти по QR", tint = Efir.Fg) }
                },
            )
        },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { showCreate = true },
                containerColor = Efir.Accent,
                contentColor = Color(0xFF04121B),
                modifier = Modifier.glow(Efir.Accent, 22.dp, 0.4f),
            ) { Icon(Icons.Default.Add, null); Spacer(Modifier.width(8.dp)); Text("Создать группу") }
        },
    ) { pad ->
        Column(
            Modifier.fillMaxSize().efirBackground().padding(pad)
                .verticalScroll(rememberScrollState()).padding(16.dp),
        ) {
            GlowCard {
                Text("Группа и криптосеть — разное", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                Spacer(Modifier.height(8.dp))
                Text(
                    "Группа живёт в общем эфире: чужие модули её переносят дальше, но прочитать не могут. " +
                        "Криптосеть уходит на свою частоту, и чужие модули её не слышат вообще.",
                    color = Efir.FgDim, fontSize = 13.sp, lineHeight = 18.sp,
                )
            }

            Spacer(Modifier.height(16.dp))
            if (groups.isEmpty()) {
                Text("Групп пока нет.", color = Efir.FgMute, fontSize = 14.sp)
            } else {
                groups.forEach { g ->
                    Row(
                        Modifier.fillMaxWidth().padding(bottom = 8.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(Efir.Panel)
                            .border(1.dp, Efir.Line, RoundedCornerShape(14.dp))
                            .padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text("🔐 ${g.name}", color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                            Mono(
                                "#%08X · %s".format(g.id, if (g.etherOnly) "только эфир" else "с выходом в интернет"),
                                Efir.FgMute, 11,
                            )
                        }
                        IconButton({ shareGroup = g }) { Icon(Icons.Default.QrCode2, "Пригласить", tint = Efir.Accent) }
                        IconButton({ onDelete(g.id) }) { Icon(Icons.Default.Delete, "Удалить", tint = Efir.FgMute) }
                    }
                }
            }
            Spacer(Modifier.height(90.dp))
        }
    }

    if (showCreate) {
        CreateGroupDialog(
            onDismiss = { showCreate = false },
            onCreate = { n, p, e -> showCreate = false; onCreate(n, p, e) },
        )
    }
    shareGroup?.let { g ->
        InviteDialog(title = "Пригласить в «${g.name}»", uri = g.inviteUri(), phrase = g.passphrase) {
            shareGroup = null
        }
    }
}

@Composable
private fun CreateGroupDialog(onDismiss: () -> Unit, onCreate: (String, String, Boolean) -> Unit) {
    var name by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf(SecureStore.suggestPassphrase()) }
    var etherOnly by remember { mutableStateOf(true) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Efir.Panel,
        title = { Text("Новая группа", color = Efir.Fg) },
        text = {
            Column {
                OutlinedTextField(name, { name = it }, label = { Text("Название") }, singleLine = true)
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    pass, { pass = it }, label = { Text("Парольная фраза") },
                    trailingIcon = {
                        IconButton({ pass = SecureStore.suggestPassphrase() }) {
                            Icon(Icons.Default.Refresh, "Другая", tint = Efir.Accent)
                        }
                    },
                )
                Spacer(Modifier.height(12.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Switch(
                        etherOnly, { etherOnly = it },
                        colors = SwitchDefaults.colors(checkedThumbColor = Efir.Accent),
                    )
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text("Только эфир", color = Efir.Fg, fontSize = 14.sp)
                        Text(
                            "Сообщения группы не выходят в интернет ни через один шлюз",
                            color = Efir.FgMute, fontSize = 11.sp,
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { if (name.isNotBlank()) onCreate(name.trim(), pass.trim(), etherOnly) },
                enabled = name.isNotBlank(),
            ) { Text("Создать", color = Efir.Accent) }
        },
        dismissButton = { TextButton(onDismiss) { Text("Отмена", color = Efir.FgMute) } },
    )
}

/**
 * Приглашение — QR на экране. Ключами нельзя обмениваться через интернет,
 * если вся идея в том, что интернета нет.
 */
@Composable
fun InviteDialog(title: String, uri: String, phrase: String, onDismiss: () -> Unit) {
    val qr: Bitmap? = remember(uri) {
        runCatching { BarcodeEncoder().encodeBitmap(uri, BarcodeFormat.QR_CODE, 640, 640) }.getOrNull()
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Efir.Panel,
        title = { Text(title, color = Efir.Fg) },
        text = {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                qr?.let {
                    Image(
                        it.asImageBitmap(), "QR-код приглашения",
                        Modifier.size(240.dp).clip(RoundedCornerShape(12.dp)),
                    )
                }
                Spacer(Modifier.height(14.dp))
                Text("Или продиктуйте фразу:", color = Efir.FgMute, fontSize = 12.sp)
                Text(
                    phrase, color = Efir.Accent, fontSize = 15.sp, fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(top = 4.dp),
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    "Ни фраза, ни ключ никогда не уходят в эфир и на сервер.",
                    color = Efir.FgMute, fontSize = 11.sp,
                )
            }
        },
        confirmButton = { TextButton(onDismiss) { Text("Готово", color = Efir.Accent) } },
    )
}
