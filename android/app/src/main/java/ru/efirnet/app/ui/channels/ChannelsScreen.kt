package ru.efirnet.app.ui.channels

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ru.efirnet.app.data.CryptoNetwork
import ru.efirnet.app.data.EfirGroup
import ru.efirnet.app.proto.ChannelDef
import ru.efirnet.app.proto.Channels
import ru.efirnet.app.proto.Proto
import ru.efirnet.app.ui.components.*
import ru.efirnet.app.ui.theme.Efir
import ru.efirnet.app.ui.theme.efirBackground
import ru.efirnet.app.ui.theme.glow

data class ChatRow(
    val channel: Int,
    val groupId: Int = 0,
    val icon: String,
    val title: String,
    val subtitle: String,
    val locked: Boolean = false,
    val encrypted: Boolean = false,
    val accent: Color = Efir.Accent,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChannelsScreen(
    moduleName: String,
    online: Boolean,
    battery: Int,
    neighbors: Int,
    externalPower: Boolean,
    activeNetwork: CryptoNetwork?,
    groups: List<EfirGroup>,
    lastTexts: Map<String, String>,
    unread: Map<String, Int>,
    showHidden: Boolean,
    onOpen: (channel: Int, groupId: Int) -> Unit,
    onScan: () -> Unit,
    onDm: () -> Unit,
    onMap: () -> Unit,
    onNetworks: () -> Unit,
    onGroups: () -> Unit,
    onSettings: () -> Unit,
) {
    Box(Modifier.fillMaxSize().efirBackground()) {
        MeshBackdrop(Modifier.fillMaxWidth().height(190.dp))

        Scaffold(
            containerColor = Color.Transparent,
            topBar = { Header(moduleName, online, battery, externalPower, neighbors, activeNetwork, onScan, onSettings) },
            bottomBar = { BottomBar(onDm, onMap, onGroups, onNetworks) },
        ) { pad ->
            LazyColumn(Modifier.fillMaxSize().padding(pad)) {
                item { SectionLabel("Тревога") }
                item {
                    val ch = Channels.byNumber(Proto.CH_SOS)!!
                    ChatRowItem(
                        ChatRow(ch.n, 0, ch.icon, ch.title, "подписан всегда · отключить нельзя",
                            accent = Efir.Danger),
                        lastTexts["1:0"], unread["1:0"] ?: 0, onOpen,
                    )
                }

                if (groups.isNotEmpty()) {
                    item { SectionLabel("Мои группы") }
                    items(groups) { g ->
                        ChatRowItem(
                            ChatRow(Proto.CH_GROUP, g.id, "🔐", g.name,
                                if (g.etherOnly) "приватная · только эфир" else "приватная · с выходом в интернет",
                                encrypted = true),
                            lastTexts["26:${g.id}"], unread["26:${g.id}"] ?: 0, onOpen,
                        )
                    }
                }

                item { SectionLabel("Каналы") }
                items(Channels.ALL.filter { it.n != Proto.CH_SOS && (showHidden || !it.hidden) }) { c ->
                    ChatRowItem(rowFor(c), lastTexts["${c.n}:0"], unread["${c.n}:0"] ?: 0, onOpen)
                }
                item { Spacer(Modifier.height(20.dp)) }
            }
        }
    }
}

private fun rowFor(c: ChannelDef) = ChatRow(
    channel = c.n,
    icon = c.icon,
    title = c.title,
    subtitle = when {
        c.encrypted -> "шифрованный · нужен ключ"
        c.noRelay -> "только прямая слышимость"
        c.online -> "открытый · работает и через интернет"
        else -> "открытый · только эфир"
    },
    encrypted = c.encrypted,
)

@Composable
private fun SectionLabel(text: String) {
    Text(
        text.uppercase(),
        color = Efir.FgMute,
        fontSize = 11.sp,
        letterSpacing = 1.6.sp,
        modifier = Modifier.padding(start = 18.dp, top = 18.dp, bottom = 6.dp),
    )
}

@Composable
private fun ChatRowItem(row: ChatRow, lastText: String?, unread: Int, onOpen: (Int, Int) -> Unit) {
    // Строка с новыми сообщениями выделяется тремя способами сразу: подложкой,
    // жирным названием и счётчиком справа. Одного счётчика мало — глаз ищет
    // нужную строку по общему виду, а не по мелкой цифре у края экрана.
    val hot = unread > 0
    val accent = if (row.accent != Efir.Fg) row.accent else Efir.Accent

    Row(
        Modifier
            .fillMaxWidth()
            .clickable { onOpen(row.channel, row.groupId) }
            .then(
                if (hot) Modifier.background(
                    Brush.horizontalGradient(
                        listOf(accent.copy(alpha = 0.14f), Color.Transparent),
                    )
                ) else Modifier
            )
            .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ChannelAvatar(row.icon, row.accent)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    row.title,
                    color = Efir.Fg,
                    fontWeight = if (hot) FontWeight.Bold else FontWeight.SemiBold,
                    fontSize = 15.sp,
                )
                if (row.encrypted) { Spacer(Modifier.width(6.dp)); Text("🔒", fontSize = 11.sp) }
            }
            Text(
                lastText ?: row.subtitle,
                color = when {
                    hot -> Efir.Fg
                    lastText != null -> Efir.FgDim
                    else -> Efir.FgMute
                },
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (hot) {
            Text(
                if (unread > 99) "99+" else "$unread",
                color = Color(0xFF04121B),
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier
                    .clip(RoundedCornerShape(11.dp))
                    .background(accent)
                    .padding(horizontal = 7.dp, vertical = 1.dp),
            )
        } else if (row.channel != Proto.CH_SOS) {
            Mono("CH${row.channel}", Efir.FgMute, 10)
        }
    }
    HorizontalDivider(color = Efir.Line.copy(alpha = 0.5f), modifier = Modifier.padding(start = 70.dp))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Header(
    moduleName: String,
    online: Boolean,
    battery: Int,
    externalPower: Boolean,
    neighbors: Int,
    net: CryptoNetwork?,
    onScan: () -> Unit,
    onSettings: () -> Unit,
) {
    // Шапка нарисована вручную, поэтому отступ под часами и сигналом ставим сами:
    // TopAppBar сделал бы это за нас, но здесь своя вёрстка со свечением.
    Column(
        Modifier
            .statusBarsPadding()
            .padding(horizontal = 16.dp, vertical = 10.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier.size(14.dp).glow(Efir.Accent, 12.dp, 0.5f)
                    .background(Efir.Accent, CircleShape)
            )
            Spacer(Modifier.width(10.dp))
            Text("ЭФИРНЕТ", color = Efir.Fg, fontWeight = FontWeight.ExtraBold,
                fontSize = 17.sp, letterSpacing = 2.sp)
            Spacer(Modifier.weight(1f))
            IconButton(onClick = onScan) { Icon(Icons.Default.Bluetooth, "Модуль", tint = Efir.Fg) }
            IconButton(onClick = onSettings) { Icon(Icons.Default.Settings, "Настройки", tint = Efir.Fg) }
        }

        Spacer(Modifier.height(8.dp))
        GlowCard(glowing = online, accent = if (net != null) Efir.Accent2 else Efir.Accent) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                StatusDot(online)
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    Text(
                        if (online) moduleName.ifEmpty { "Модуль чрезвычайной связи" }
                        else "Модуль не подключён",
                        color = Efir.Fg, fontWeight = FontWeight.SemiBold, fontSize = 15.sp,
                    )
                    Mono(
                        when {
                            !online -> "нажмите значок Bluetooth"
                            // «100%» при отсутствующем аккумуляторе — обман, который
                            // в поле стоит дорого. Пишем, как есть.
                            externalPower -> "внешнее питание · соседей $neighbors"
                            else -> "батарея $battery% · соседей $neighbors"
                        },
                        Efir.FgMute, 11,
                    )
                }
                if (net != null) {
                    Column(horizontalAlignment = Alignment.End) {
                        Text("КРИПТОСЕТЬ", color = Efir.Accent2, fontSize = 9.sp, letterSpacing = 1.2.sp)
                        Mono("${net.name} · ${"%.3f".format(net.frequency)}", Efir.Accent2, 11)
                    }
                }
            }
        }
    }
}

@Composable
private fun BottomBar(
    onDm: () -> Unit,
    onMap: () -> Unit,
    onGroups: () -> Unit,
    onNetworks: () -> Unit,
) {
    // Пять вкладок — предел, при котором подписи ещё читаются на узких экранах.
    val unselected = NavigationBarItemDefaults.colors(
        unselectedIconColor = Efir.FgMute, unselectedTextColor = Efir.FgMute,
    )
    NavigationBar(containerColor = Efir.Bg2, contentColor = Efir.Fg) {
        NavigationBarItem(
            selected = true, onClick = {},
            icon = { Icon(Icons.Default.Forum, null) }, label = { Text("Чаты", fontSize = 10.sp) },
            colors = NavigationBarItemDefaults.colors(
                selectedIconColor = Efir.Accent, selectedTextColor = Efir.Accent,
                indicatorColor = Efir.Accent.copy(alpha = 0.12f),
                unselectedIconColor = Efir.FgMute, unselectedTextColor = Efir.FgMute,
            ),
        )
        NavigationBarItem(
            selected = false, onClick = onDm,
            icon = { Icon(Icons.Default.MailOutline, null) }, label = { Text("ЛС", fontSize = 10.sp) },
            colors = unselected,
        )
        NavigationBarItem(
            selected = false, onClick = onMap,
            icon = { Icon(Icons.Default.Map, null) }, label = { Text("Карта", fontSize = 10.sp) },
            colors = unselected,
        )
        NavigationBarItem(
            selected = false, onClick = onGroups,
            icon = { Icon(Icons.Default.Lock, null) }, label = { Text("Группы", fontSize = 10.sp) },
            colors = unselected,
        )
        NavigationBarItem(
            selected = false, onClick = onNetworks,
            icon = { Icon(Icons.Default.Shield, null) }, label = { Text("Сеть", fontSize = 10.sp) },
            colors = unselected,
        )
    }
}
