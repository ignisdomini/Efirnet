package ru.efirnet.app

import android.Manifest
import android.app.Application
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.launch
import ru.efirnet.app.data.EfirRepository
import ru.efirnet.app.ui.EfirViewModel
import ru.efirnet.app.ui.channels.ChannelsScreen
import ru.efirnet.app.ui.chat.ChatScreen
import ru.efirnet.app.ui.groups.GroupsScreen
import ru.efirnet.app.ui.groups.InviteDialog
import ru.efirnet.app.ui.map.MapScreen
import ru.efirnet.app.ui.network.NetworkScreen
import ru.efirnet.app.ui.scan.ScanScreen
import ru.efirnet.app.ui.settings.SettingsScreen
import ru.efirnet.app.ui.theme.EfirnetTheme

class EfirApp : Application()

class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Начиная с targetSdk 35 приложение рисуется от края до края принудительно.
        // Объявляем это явно и дальше сами раздаём отступы под системные панели.
        enableEdgeToEdge()
        setContent { EfirnetTheme { Root(intent) } }
    }
}

@Composable
private fun Root(startIntent: Intent?) {
    val ctx = LocalContext.current
    val vm: EfirViewModel = viewModel()
    val nav = rememberNavController()
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    var shareUri by remember { mutableStateOf<Triple<String, String, String>?>(null) }
    var mapFocus by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    var peerMenu by remember { mutableStateOf<Int?>(null) }

    // Разрешения спрашиваем по одному и в момент нужды, а не пачкой на старте:
    // экран из шести запросов на первом запуске отпугивает сильнее, чем помогает.
    val perms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { res ->
        if (res.values.any { it }) vm.startLocation()
    }
    LaunchedEffect(Unit) {
        val need = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(Manifest.permission.BLUETOOTH_SCAN); add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            add(Manifest.permission.ACCESS_FINE_LOCATION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
        }.filter { ContextCompat.checkSelfPermission(ctx, it) != android.content.pm.PackageManager.PERMISSION_GRANTED }
        if (need.isNotEmpty()) perms.launch(need.toTypedArray()) else vm.startLocation()

        // Приглашение, открытое ссылкой efirnet://
        startIntent?.data?.let { uri ->
            vm.handleInvite(uri)?.let { snackbar.showSnackbar(it) }
        }
    }

    val qrScanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        val text = result.contents ?: return@rememberLauncherForActivityResult
        val msg = runCatching { vm.handleInvite(android.net.Uri.parse(text)) }.getOrNull()
        scope.launch { snackbar.showSnackbar(msg ?: "Это не приглашение ЭФИРНЕТ") }
    }
    fun scanQr() = qrScanner.launch(
        ScanOptions().setPrompt("Наведите на QR-код приглашения").setBeepEnabled(false)
    )

    val status by vm.status.collectAsState()

    // Рассылаем свой публичный ключ сразу, как только появилась связь с модулем.
    // Раньше первая рассылка приходилась на момент запуска приложения, когда модуль
    // ещё не подключён, — и ключ не уходил вообще, а следующая попытка была
    // только через пять минут. Собеседник при этом «не видел ключ».
    // Ждём не только связи, но и идентификатора узла: он приходит от модуля
    // отдельным сообщением о состоянии, уже после установления связи.
    LaunchedEffect(status.connected, status.nodeId) {
        if (status.connected && status.nodeId != 0) {
            vm.announceIdentity()
            while (true) {
                kotlinx.coroutines.delay(5 * 60_000L)
                vm.announceIdentity()
            }
        }
    }
    val groups by vm.groups.collectAsState()
    val lastTexts by vm.lastTexts.collectAsState()
    val unread by vm.unread.collectAsState()
    val networks by vm.networks.collectAsState()
    val activeNet by vm.activeNetwork.collectAsState()

    // Внешний Scaffold нужен только ради снекбара. Отступы под системные панели он
    // забирать не должен: иначе внутренние экраны получают нули и лезут под часы.
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { _ ->
        NavHost(nav, startDestination = "channels", modifier = Modifier.fillMaxSize()) {

            composable("channels") {
                val hiddenChannels by vm.hiddenChannels.collectAsState()
                val muted by vm.muted.collectAsState()
                ChannelsScreen(
                    moduleName = status.name,
                    online = status.connected,
                    battery = status.battery,
                    externalPower = status.externalPower,
                    neighbors = status.neighbors,
                    activeNetwork = activeNet,
                    groups = groups,
                    lastTexts = lastTexts,
                    unread = unread,
                    showHidden = false,
                    hiddenChannels = hiddenChannels,
                    isMuted = { ch, grp -> muted.contains("$ch:$grp") || vm.isMuted(ch, grp) },
                    onToggleMute = { ch, grp -> vm.toggleMute(ch, grp) },
                    onHideChannel = { vm.hideChannel(it) },
                    onOpen = { ch, grp -> vm.openChat(ch, grp); nav.navigate("chat") },
                    onScan = { nav.navigate("scan") },
                    onDm = { nav.navigate("dm") },
                    onMap = { nav.navigate("map") },
                    onNetworks = { nav.navigate("networks") },
                    onGroups = { nav.navigate("groups") },
                    onSettings = { nav.navigate("settings") },
                )
            }

            composable("chat") {
                val messages by vm.messages.collectAsState()
                val names by vm.nodeNames.collectAsState()
                val ch by vm.openChannel.collectAsState()
                val grp by vm.openGroup.collectAsState()
                val pos by vm.position.collectAsState()
                val sendErr by vm.sendError.collectAsState()
                // Не отправилось — говорим почему, а не молча роняем сообщение.
                LaunchedEffect(sendErr) {
                    sendErr?.let { snackbar.showSnackbar(it); vm.clearSendError() }
                }
                ChatScreen(
                    channel = ch,
                    groupName = groups.firstOrNull { it.id == grp }?.name,
                    messages = messages,
                    nodeNames = names,
                    online = status.connected,
                    battery = status.battery,
                    rssi = status.lastRssi,
                    modeLabel = vm.transportLabel(),
                    blockReason = vm.sendBlockReason(),
                    hasPosition = pos != null,
                    onBack = { nav.popBackStack() },
                    onSend = { vm.send(it) },
                    onSendGeo = { vm.sendGeo() },
                    onSos = { vm.sos() },
                    onGeoClick = { lat, lon -> mapFocus = lat to lon; nav.navigate("map") },
                    onPeerClick = { peer -> peerMenu = peer },
                )
            }

            composable("scan") {
                ScanScreen(
                    onBack = { nav.popBackStack() },
                    onPick = { dev ->
                        vm.connect(dev)
                        ContextCompat.startForegroundService(ctx, Intent(ctx, EfirService::class.java))
                        nav.popBackStack()
                    },
                )
            }

            composable("dm") {
                val threads by vm.dmThreads.collectAsState()
                val names by vm.nodeNames.collectAsState()
                ru.efirnet.app.ui.dm.DmScreen(
                    threads = threads,
                    nodeNames = names,
                    onOpen = { peer -> vm.openDm(peer); nav.navigate("chat") },
                    onBack = { nav.popBackStack() },
                )
            }

            composable("map") {
                val nodes by vm.nodes.collectAsState()
                val alarms by vm.alarms.collectAsState()
                val pos by vm.position.collectAsState()
                val connected = status.connected
                MapScreen(
                    nodes = nodes,
                    alarms = alarms,
                    myPosition = pos,
                    focus = mapFocus,
                    onSendPoint = if (connected) { lat, lon -> vm.sendPoint(lat, lon) } else null,
                    onWriteTo = { peer -> vm.openDm(peer); nav.navigate("chat") },
                    onBack = { mapFocus = null; nav.popBackStack() },
                )
            }

            composable("scanner") {
                val scanMode by vm.scanMode.collectAsState()
                val scanRssi by vm.scanRssi.collectAsState()
                val scanNets by vm.scanNets.collectAsState()
                ru.efirnet.app.ui.scanner.ScannerScreen(
                    mode = scanMode,
                    rssi = scanRssi,
                    nets = scanNets,
                    hasModule = status.connected,
                    onStart = { vm.startScan(it) },
                    onStop = { vm.stopScan() },
                    onBack = { nav.popBackStack() },
                )
            }

            composable("groups") {
                GroupsScreen(
                    groups = groups,
                    onBack = { nav.popBackStack() },
                    onCreate = { n, p, e -> vm.createGroup(n, p, e) },
                    onDelete = { vm.deleteGroup(it) },
                    onScanInvite = { scanQr() },
                )
            }

            composable("networks") {
                NetworkScreen(
                    networks = networks,
                    active = activeNet,
                    onBack = { nav.popBackStack() },
                    onCreate = { vm.createNetwork(it) },
                    onActivate = { vm.activateNetwork(it) },
                    onDelete = { vm.deleteNetwork(it) },
                    onShare = { shareUri = Triple("Пригласить в «${it.name}»", it.inviteUri(), it.passphrase) },
                    onScanInvite = { scanQr() },
                )
            }

            composable("settings") {
                val power by vm.txPower.collectAsState()
                val beaconSec by vm.beaconSec.collectAsState()
                val hiddenSet by vm.hiddenChannels.collectAsState()
                SettingsScreen(
                    beaconSec = beaconSec,
                    onBeacon = { vm.setBeacon(it) },
                    hiddenChannels = hiddenSet,
                    onShowAllChannels = { vm.showAllChannels() },
                    onReboot = { vm.rebootModule() },
                    onScanner = { nav.navigate("scanner") },
                    onPairCode = { vm.setPairCode(it) },
                    hasSavedDevice = vm.hasSavedDevice(),
                    onDisconnect = { vm.disconnect() },
                    onReconnect = {
                        if (!vm.reconnect()) scope.launch { snackbar.showSnackbar("Модуль ещё ни разу не выбирали") }
                    },
                    onFindModule = { nav.navigate("scan") },
                    status = status,
                    nickname = vm.nickname,
                    onNickname = { vm.nickname = it },
                    channelPass = { vm.channelPass(it) },
                    onChannelPass = { ch, p -> vm.setChannelPass(ch, p) },
                    txPower = power,
                    legalMaxPower = vm.legalMaxPower,
                    chipMaxPower = vm.chipMaxPower,
                    onTxPower = { vm.setTxPower(it) },
                    onBack = { nav.popBackStack() },
                )
            }
        }
    }

    shareUri?.let { (title, uri, phrase) ->
        InviteDialog(title, uri, phrase) { shareUri = null }
    }

    peerMenu?.let { peer ->
        val names by vm.nodeNames.collectAsState()
        val blockedSet by vm.blocked.collectAsState()
        val fp by vm.fingerprint.collectAsState()
        LaunchedEffect(peer) { vm.loadFingerprint(peer) }
        ru.efirnet.app.ui.dm.PeerActionsDialog(
            peerId = peer,
            peerName = names[peer] ?: "%08X".format(peer),
            blocked = peer in blockedSet,
            fingerprint = fp,
            onRequestKey = {
                vm.loadFingerprint(peer)
                scope.launch { snackbar.showSnackbar("Запрос отправлен. Собеседник должен быть подключён к своему модулю.") }
            },
            onDm = { peerMenu = null; vm.openDm(peer) },
            onBlock = {
                peerMenu = null
                vm.block(peer)
                scope.launch { snackbar.showSnackbar("Заблокирован. Сигналы бедствия продолжат приходить.") }
            },
            onUnblock = { peerMenu = null; vm.unblock(peer) },
            onDismiss = { peerMenu = null },
        )
    }

    // Уведомления не нужны по тому чату, который человек и так смотрит.
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val obs = androidx.lifecycle.LifecycleEventObserver { _, event ->
            when (event) {
                androidx.lifecycle.Lifecycle.Event.ON_RESUME -> vm.setAppVisible(true)
                androidx.lifecycle.Lifecycle.Event.ON_PAUSE -> vm.setAppVisible(false)
                else -> Unit
            }
        }
        lifecycle.addObserver(obs)
        onDispose { lifecycle.removeObserver(obs) }
    }
}
