package ru.efirnet.app.ui.dm

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.efirnet.app.data.MessageEntity
import ru.efirnet.app.ui.chat.colorForNode
import ru.efirnet.app.ui.components.ChannelAvatar
import ru.efirnet.app.ui.components.GlowCard
import ru.efirnet.app.ui.components.Mono
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.efirBackground

/**
 * Личные переписки. Отдельная вкладка, потому что смешивать адресные сообщения
 * с каналами — верный способ их не заметить.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DmScreen(
    threads: List<MessageEntity>,
    nodeNames: Map<Int, String>,
    onOpen: (peerId: Int) -> Unit,
    onBack: () -> Unit,
) {
    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Efir.Bg),
                navigationIcon = { IconButton(onBack) { Icon(Icons.Default.ArrowBack, "Назад", tint = Efir.Fg) } },
                title = { Text("Личные сообщения", color = Efir.Fg, fontWeight = FontWeight.SemiBold) },
            )
        },
    ) { pad ->
        Column(Modifier.fillMaxSize().efirBackground().padding(pad)) {

            Box(Modifier.padding(16.dp)) {
                GlowCard(accent = Efir.Accent) {
                    Text("🔒 Личные сообщения шифруются", color = Efir.Fg,
                        fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Ключ переписки вычисляется из публичного ключа собеседника — сам ключ " +
                            "в эфир не передаётся, поэтому посторонний приёмник прочитать сообщение " +
                            "не сможет. Написать получится только тому, чей публичный ключ уже " +
                            "услышан в эфире.",
                        color = Efir.FgDim, fontSize = 12.sp, lineHeight = 17.sp,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Чего это не даёт: тот, кто перехватит эфир, может назваться вашим " +
                            "собеседником и подсунуть свой ключ. Чтобы это исключить, сверьте " +
                            "отпечаток переписки — он показан в меню собеседника.",
                        color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                    )
                }
            }

            if (threads.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(32.dp)) {
                        Text("Переписок пока нет", color = Efir.FgDim, fontSize = 16.sp)
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Нажмите на имя собеседника в любом канале и выберите «Написать в ЛС».",
                            color = Efir.FgMute, fontSize = 13.sp,
                        )
                    }
                }
            } else {
                LazyColumn(Modifier.fillMaxSize()) {
                    items(threads) { m ->
                        val peer = m.groupId
                        Row(
                            Modifier.fillMaxWidth()
                                .clickable { onOpen(peer) }
                                .padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            ChannelAvatar("✉️", colorForNode(peer))
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(
                                    nodeNames[peer] ?: "%08X".format(peer),
                                    color = colorForNode(peer),
                                    fontWeight = FontWeight.SemiBold, fontSize = 15.sp,
                                )
                                Text(
                                    (if (m.mine) "вы: " else "") +
                                        (if (m.readable) m.text else "зашифровано"),
                                    color = Efir.FgDim, fontSize = 13.sp, maxLines = 1,
                                )
                            }
                            Mono("%08X".format(peer), Efir.FgMute, 10)
                        }
                        HorizontalDivider(
                            color = Efir.Line.copy(alpha = 0.5f),
                            modifier = Modifier.padding(start = 70.dp),
                        )
                    }
                }
            }
        }
    }
}

/** Меню по нажатию на имя собеседника в чате. */
@Composable
fun PeerActionsDialog(
    peerId: Int,
    peerName: String,
    blocked: Boolean,
    fingerprint: String?,
    onRequestKey: () -> Unit,
    onDm: () -> Unit,
    onBlock: () -> Unit,
    onUnblock: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Efir.Panel,
        title = {
            Column {
                Text(peerName, color = colorForNode(peerId), fontWeight = FontWeight.SemiBold)
                Mono("%08X".format(peerId), Efir.FgMute, 11)
            }
        },
        text = {
            Column {
                Row(
                    Modifier.fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(enabled = !blocked) { onDm() }
                        .padding(vertical = 12.dp, horizontal = 8.dp),
                ) {
                    Text("✉️", fontSize = 18.sp)
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(
                            "Написать в ЛС",
                            color = if (blocked) Efir.FgMute else Efir.Fg, fontSize = 15.sp,
                        )
                        Text(
                            if (fingerprint != null) "Зашифровано, читает только адресат"
                            else "Ключ собеседника ещё не получен — дождитесь его в эфире",
                            color = if (fingerprint != null) Efir.Accent else Efir.Warn,
                            fontSize = 11.sp, lineHeight = 15.sp,
                        )
                    }
                }

                if (fingerprint == null) {
                    HorizontalDivider(color = Efir.Line)
                    Column(Modifier.padding(vertical = 12.dp, horizontal = 8.dp)) {
                        Text("Почему ключа нет", color = Efir.Warn, fontSize = 14.sp)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Ключ рассылает приложение собеседника, а не его модуль. Если его " +
                                "телефон не подключён к своему модулю по Bluetooth, отправить " +
                                "ключ ему нечем — сколько ни запрашивай.",
                            color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                        )
                        Spacer(Modifier.height(10.dp))
                        OutlinedButton(
                            onClick = onRequestKey,
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Efir.Accent),
                        ) { Text("Запросить ключ ещё раз") }
                    }
                }

                if (fingerprint != null) {
                    HorizontalDivider(color = Efir.Line)
                    Column(Modifier.padding(vertical = 12.dp, horizontal = 8.dp)) {
                        Text("Отпечаток переписки", color = Efir.Fg, fontSize = 14.sp)
                        Spacer(Modifier.height(4.dp))
                        Mono(fingerprint, Efir.Accent, 14)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            "Продиктуйте эти числа собеседнику. Совпали у обоих — переписку " +
                                "никто не подменил.",
                            color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                        )
                    }
                }

                HorizontalDivider(color = Efir.Line)

                Row(
                    Modifier.fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable { if (blocked) onUnblock() else onBlock() }
                        .padding(vertical = 12.dp, horizontal = 8.dp),
                ) {
                    Text(if (blocked) "🔈" else "🚫", fontSize = 18.sp)
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(
                            if (blocked) "Убрать из чёрного списка" else "Заблокировать",
                            color = if (blocked) Efir.Accent else Efir.Danger, fontSize = 15.sp,
                        )
                        Text(
                            if (blocked) "Сообщения снова будут показываться"
                            else "Его сообщения перестанут показываться. Сигналы бедствия " +
                                "продолжат приходить, и ретрансляцию это не отключает.",
                            color = Efir.FgMute, fontSize = 11.sp, lineHeight = 15.sp,
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onDismiss) { Text("Закрыть", color = Efir.FgMute) } },
    )
}
