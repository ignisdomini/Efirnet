package ru.efirnet.app.ui

import android.app.Application
import android.bluetooth.BluetoothDevice
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import ru.efirnet.app.data.*
import ru.efirnet.app.proto.Channels
import ru.efirnet.app.proto.EfirCrypto
import ru.efirnet.app.proto.Proto

/** Строка сканера: сколько посылок услышано от чужой сети и с каким уровнем. */
data class ScanNet(
    val id: String,
    val name: String,
    val freq: Double,
    val hits: Int,
    val rssi: Int,
)

class EfirViewModel(app: Application) : AndroidViewModel(app) {

    private val repo = EfirRepository.get(app)

    val status = repo.status
    val position = repo.position
    val nodes = repo.nodes.all().stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    val alarms = repo.messages.alarms().stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    private val _groups = MutableStateFlow(repo.store.groups())
    val groups = _groups.asStateFlow()

    private val _networks = MutableStateFlow(repo.store.networks())
    val networks = _networks.asStateFlow()

    private val _activeNetwork = MutableStateFlow(repo.store.activeNetworkObj())
    val activeNetwork = _activeNetwork.asStateFlow()

    private val _openChannel = MutableStateFlow(2)
    private val _openGroup = MutableStateFlow(0)
    val openChannel = _openChannel.asStateFlow()
    val openGroup = _openGroup.asStateFlow()

    val messages: StateFlow<List<MessageEntity>> =
        combine(_openChannel, _openGroup) { ch, grp -> ch to grp }
            .flatMapLatest { (ch, grp) -> repo.messages.byChannel(ch, grp) }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(3000), emptyList())

    val nodeNames: StateFlow<Map<Int, String>> = nodes
        .map { list -> list.associate { it.id to (it.name.ifEmpty { "%08X".format(it.id) }) } }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyMap())

    // ------------------------------------------------------ непрочитанное
    // Ключ строки списка — «канал:группа», как и у подписей: у приватных групп
    // номер канала общий (26), различает их только адрес группы.
    private val _seenBump = MutableStateFlow(0)   // «отметки просмотра изменились»

    /** Последнее сообщение каждого чата — подпись под названием канала. */
    val lastTexts: StateFlow<Map<String, String>> = repo.messages.lastPerChat()
        .map { list ->
            list.associate { b ->
                val body = when {
                    !b.readable -> "🔒 зашифровано"
                    b.text.isNotBlank() -> b.text
                    else -> "точка на карте"
                }
                "${b.channel}:${b.groupId}" to (if (b.mine) "вы: $body" else body)
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(3000), emptyMap())

    /** Сколько чужих сообщений пришло в каждый чат после последнего просмотра. */
    val unread: StateFlow<Map<String, Int>> =
        combine(
            repo.messages.incomingSince(repo.store.earliestSeen()),
            _seenBump,
        ) { list, _ ->
            list.groupBy { "${it.channel}:${it.groupId}" }
                .mapValues { (key, stamps) ->
                    val (ch, grp) = key.split(':').map(String::toInt)
                    stamps.count { it.ts > repo.store.seenAt(ch, grp) }
                }
                .filterValues { it > 0 }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(3000), emptyMap())

    fun openChat(channel: Int, groupId: Int) {
        _openChannel.value = channel
        _openGroup.value = groupId
        // Открыли чат — значит всё, что в нём было, прочитано.
        repo.store.markSeen(channel, groupId)
        _seenBump.value++
        repo.openThread = channel to groupId    // по открытому чату уведомление не шлём
        repo.setChannel(channel, groupId)
    }

    fun setAppVisible(visible: Boolean) { repo.appVisible = visible }

    // ------------------------------------------------------------------ личные сообщения
    val dmThreads = repo.messages.dmThreads()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(3000), emptyList())

    fun openDm(peerId: Int) = openChat(Proto.CH_DM, peerId)

    /** Отпечаток переписки — то, что участники сверяют между собой голосом. */
    private val _fingerprint = MutableStateFlow<String?>(null)
    val fingerprint = _fingerprint.asStateFlow()

    fun loadFingerprint(peerId: Int) = viewModelScope.launch {
        val fp = repo.dmFingerprint(peerId)
        _fingerprint.value = fp
        // Ключа нет — просим его сразу, а не ждём очередной рассылки по расписанию.
        if (fp == null) repo.requestIdentity(peerId)
    }

    fun announceIdentity() = repo.announceIdentity()

    // ------------------------------------------------------------------ чёрный список
    private val _blocked = MutableStateFlow(repo.store.blocked())
    val blocked = _blocked.asStateFlow()

    fun isBlocked(nodeId: Int) = nodeId in _blocked.value

    fun block(nodeId: Int) = viewModelScope.launch {
        repo.store.block(nodeId)
        _blocked.value = repo.store.blocked()
        // Уже полученные сообщения тоже убираем: оставлять их было бы странно —
        // человек блокирует, чтобы больше их не видеть.
        repo.messages.purgeFrom(nodeId)
    }

    fun unblock(nodeId: Int) {
        repo.store.unblock(nodeId)
        _blocked.value = repo.store.blocked()
    }

    /** Как сейчас доставляются сообщения — это видно в шапке чата. */
    fun transportLabel(): String = when {
        status.value.connected && activeNetwork.value != null -> "криптосеть"
        status.value.connected -> "эфир"
        else -> "нет связи"
    }

    fun connect(device: BluetoothDevice) = repo.connect(device)
    fun disconnect() = repo.disconnect()
    fun reconnect(): Boolean = repo.reconnectLast()
    fun hasSavedDevice(): Boolean = repo.hasSavedDevice()
    fun startLocation() = repo.startLocation()

    private val _sendError = MutableStateFlow<String?>(null)
    val sendError = _sendError.asStateFlow()

    fun send(text: String) = viewModelScope.launch {
        val r = if (_openChannel.value == Proto.CH_DM) {
            repo.sendDm(_openGroup.value, text)
        } else {
            repo.sendText(_openChannel.value, _openGroup.value, text)
        }
        _sendError.value = r.exceptionOrNull()?.message
    }

    fun clearSendError() { _sendError.value = null }

    /** Точка, выбранная на карте, уходит в тот чат, что открыт сейчас. */
    fun sendPoint(lat: Double, lon: Double) = viewModelScope.launch {
        repo.sendPoint(_openChannel.value, _openGroup.value, lat, lon)
    }

    fun sendGeo() = viewModelScope.launch {
        repo.sendGeo(_openChannel.value, _openGroup.value, "")
    }

    fun sos() = viewModelScope.launch { repo.sendSos("SOS") }

    /**
     * Почему нельзя писать в текущий чат, или null — если можно.
     *
     * Возвращаем именно причину, а не да/нет: раньше экран на любой отказ показывал
     * «нет ключа от канала», и в открытом канале без модуля человек шёл искать
     * несуществующий ключ вместо того, чтобы подключить модуль.
     */
    fun sendBlockReason(): String? {
        val ch = _openChannel.value
        val hasModule = status.value.connected

        if (ch == Proto.CH_GROUP) {
            if (_openGroup.value == 0) return "Группа не выбрана"
            return if (hasModule) null else "Приватные группы работают только через модуль"
        }

        if (ch == Proto.CH_DM) {
            return if (hasModule) null else "Личные сообщения идут по радио — подключите модуль"
        }

        val def = Channels.byNumber(ch) ?: return "Неизвестный канал"

        if (def.encrypted) {
            if (repo.store.channelPass(ch).isEmpty()) return "Задайте ключ канала в настройках"
            return if (hasModule) null else "Шифрованный канал работает только через модуль"
        }

        return if (hasModule) null else "Подключите модуль — сеть работает только в эфире"
    }

    // ------------------------------------------------------------------ группы
    fun createGroup(name: String, pass: String, etherOnly: Boolean) {
        val g = repo.store.addGroup(name, pass, etherOnly)
        repo.pushGroupToModule(g)
        _groups.value = repo.store.groups()
    }

    fun deleteGroup(id: Int) {
        repo.store.removeGroup(id)
        _groups.value = repo.store.groups()
    }

    // ------------------------------------------------------------------ криптосети
    fun createNetwork(net: CryptoNetwork) {
        repo.store.addNetwork(net)
        _networks.value = repo.store.networks()
    }

    fun deleteNetwork(name: String) {
        repo.store.removeNetwork(name)
        _networks.value = repo.store.networks()
        _activeNetwork.value = repo.store.activeNetworkObj()
    }

    /**
     * Включение сети — не мгновенная операция: мастер-ключ считается PBKDF2
     * в 100 000 итераций, это около полутора секунд. Считаем в фоне.
     */
    fun activateNetwork(net: CryptoNetwork?) = viewModelScope.launch {
        repo.store.activeNetwork = net?.name
        if (net != null) repo.store.networkKey(net)
        _activeNetwork.value = net
        repo.applyNetworkToModule(net)
    }

    fun setChannelPass(ch: Int, pass: String) = repo.store.setChannelPass(ch, pass)
    fun channelPass(ch: Int) = repo.store.channelPass(ch)

    var nickname: String
        get() = repo.store.nickname
        set(v) = repo.setNickname(v)

    /** Разбор приглашения из QR: efirnet://join?t=g|n&... */
    fun handleInvite(uri: android.net.Uri): String? {
        if (uri.scheme != "efirnet") return null
        val name = uri.getQueryParameter("n") ?: return null
        val pass = uri.getQueryParameter("k") ?: return null
        return when (uri.getQueryParameter("t")) {
            "n" -> {
                val net = CryptoNetwork(
                    name, pass,
                    uri.getQueryParameter("b") ?: "RU-869",
                    uri.getQueryParameter("f")?.toIntOrNull() ?: 1,
                )
                createNetwork(net)
                "Криптосеть «$name» добавлена"
            }
            else -> {
                createGroup(name, pass, uri.getQueryParameter("e") != "0")
                "Группа «$name» добавлена"
            }
        }
    }

    fun maxTextBytes(): Int = EfirCrypto.maxTextBytes(_activeNetwork.value != null)

    // ------------------------------------------------------------------ мощность
    private val _txPower = MutableStateFlow(repo.store.txPower)
    val txPower = _txPower.asStateFlow()

    /** Предел выбранного диапазона: у 433 МГц он ниже, чем у 868. */
    val legalMaxPower: Int
        get() = _activeNetwork.value?.band?.powerDbm ?: 14

    /** Потолок самого чипа — выше него аппаратура просто не умеет. */
    val chipMaxPower: Int get() = 22

    fun setPairCode(code: Int) = repo.setPairCode(code)

    // ------------------------------------------------------ уведомления и список
    private val _muted = MutableStateFlow(emptySet<String>())
    val muted = _muted.asStateFlow()

    private val _hiddenChannels = MutableStateFlow(repo.store.hiddenChannels())
    val hiddenChannels = _hiddenChannels.asStateFlow()

    private fun muteKey(ch: Int, grp: Int) = "$ch:$grp"

    fun isMuted(ch: Int, grp: Int): Boolean = repo.store.isMuted(ch, grp)

    fun toggleMute(ch: Int, grp: Int) {
        val now = !repo.store.isMuted(ch, grp)
        repo.store.setMuted(ch, grp, now)
        // Пересобираем множество целиком: подписка на StateFlow не заметит
        // изменения внутри того же объекта.
        _muted.value = if (now) _muted.value + muteKey(ch, grp) else _muted.value - muteKey(ch, grp)
    }

    /**
     * Убрать канал с главного экрана. Переписка остаётся в базе, снимается
     * только подписка на модуле — иначе он продолжал бы копить то, чего
     * человек видеть не хочет.
     */
    fun hideChannel(n: Int) {
        repo.store.setChannelHidden(n, true)
        _hiddenChannels.value = repo.store.hiddenChannels()
        repo.subscribe(n, false)
    }

    fun showAllChannels() {
        val was = repo.store.hiddenChannels()
        repo.store.showAllChannels()
        _hiddenChannels.value = emptySet()
        was.forEach { repo.subscribe(it, true) }
    }

    // ------------------------------------------------------ сканер эфира
    /** Уровень по частотам: ключ — частота в МГц, значение — дБм. */
    private val _scanRssi = MutableStateFlow(emptyMap<Double, Int>())
    val scanRssi = _scanRssi.asStateFlow()

    /** Что услышано от чужих сетей. */
    private val _scanNets = MutableStateFlow(emptyList<ScanNet>())
    val scanNets = _scanNets.asStateFlow()

    private val _scanMode = MutableStateFlow("off")
    val scanMode = _scanMode.asStateFlow()

    init {
        viewModelScope.launch {
            repo.ble.events.collect { ev ->
                if (ev.optString("ev") != "scan") return@collect
                when {
                    ev.has("state") -> {
                        val st = ev.optString("state")
                        if (st == "stop") _scanMode.value = "off"
                        if (st == "start") {
                            _scanMode.value = ev.optString("mode")
                            // Прошлый проход стираем: смешивать замеры разных
                            // запусков нельзя, обстановка между ними меняется.
                            _scanRssi.value = emptyMap()
                            _scanNets.value = emptyList()
                        }
                    }
                    ev.optString("mode") == "rssi" -> {
                        // Весь проход приходит одним сообщением: массив уровней
                        // плюс начальная частота и шаг. По одной точке за раз
                        // модуль слал раньше — этот поток и ронял связь.
                        val arr = ev.optJSONArray("r") ?: return@collect
                        val from = ev.optDouble("from", 868.7)
                        val step = ev.optDouble("step", 0.025)
                        val map = LinkedHashMap<Double, Int>(arr.length())
                        for (i in 0 until arr.length()) {
                            map[from + step * i] = arr.optInt(i, -128)
                        }
                        _scanRssi.value = map
                    }
                    ev.optString("mode") == "nets" -> {
                        val id = ev.optString("id")
                        val row = ScanNet(
                            id = id,
                            name = ev.optString("name", id),
                            freq = ev.optDouble("freq", 0.0),
                            hits = ev.optInt("hits"),
                            rssi = ev.optInt("rssi", -128),
                        )
                        _scanNets.value = (_scanNets.value.filter { it.id != id } + row)
                            .sortedByDescending { it.hits }
                    }
                }
            }
        }
    }

    fun startScan(mode: String) {
        _scanMode.value = mode
        repo.setScan(mode)
    }

    fun stopScan() {
        _scanMode.value = "off"
        repo.setScan("off")
    }

    // ------------------------------------------------------ модуль
    private val _beaconSec = MutableStateFlow(repo.store.beaconSec)
    val beaconSec = _beaconSec.asStateFlow()

    fun setBeacon(sec: Int) {
        repo.store.beaconSec = sec
        _beaconSec.value = sec
        repo.setBeacon(sec)
    }

    fun rebootModule() = repo.rebootModule()

    fun setTxPower(dbm: Int) {
        val clamped = dbm.coerceIn(2, chipMaxPower)
        repo.store.txPower = clamped
        _txPower.value = clamped
        repo.setTxPower(clamped)
    }
}
