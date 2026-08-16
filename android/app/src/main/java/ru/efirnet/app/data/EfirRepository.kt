package ru.efirnet.app.data

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.content.Context
import android.location.Location
import android.location.LocationManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject
import ru.efirnet.app.ble.EfirBleManager
import ru.efirnet.app.ble.ModuleStatus
import ru.efirnet.app.net.OnlineClient
import ru.efirnet.app.net.OnlineMessage
import ru.efirnet.app.proto.*
import ru.efirnet.app.proto.DmCrypto
import kotlin.random.Random

/**
 * Единая точка правды для UI: собирает BLE, шифрование, историю и координаты.
 * Экраны про транспорт ничего не знают — они видят одну ленту сообщений.
 */
class EfirRepository(private val context: Context) {

    val store = SecureStore(context)
    private val db = AppDb.get(context)
    val messages: MessageDao get() = db.messages()
    val nodes: NodeDao get() = db.nodes()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val ble = EfirBleManager(context)

    private val _position = MutableStateFlow<EfirGeo?>(null)
    val position = _position.asStateFlow()

    val status: MutableStateFlow<ModuleStatus> = MutableStateFlow(ModuleStatus())

    /** Входящие для уведомлений: служба слушает этот поток. */
    private val _incoming = MutableSharedFlow<MessageEntity>(extraBufferCapacity = 32)
    val incoming = _incoming.asSharedFlow()

    /** Какой разговор сейчас открыт на экране — по нему уведомление не показываем. */
    @Volatile var openThread: Pair<Int, Int> = 2 to 0
    @Volatile var appVisible: Boolean = false

    // ------------------------------------------------------------------ онлайн
    val online = OnlineClient(store.serverUrl)

    /** Онлайн-контур работает или нет: включён пользователем и сервер отвечает. */
    private val _onlineUp = MutableStateFlow(false)
    val onlineUp = _onlineUp.asStateFlow()

    private var pollJob: Job? = null
    private val onlineCursor = HashMap<Int, Long>()
    private var watchedChannel = 2

    /** Последний счётчик каждого отправителя в криптосети — защита от повтора. */
    private val lastCounters = HashMap<Int, Int>()

    init {
        // Наследие прежних сборок: карточка «узел 0» с чужим ключом, объявленным
        // до того, как модуль сообщил приложению идентификатор. Переписке она
        // не мешает, но висит в списках и путает.
        scope.launch { runCatching { nodes.forget(0) } }

        if (store.onlineEnabled) startPolling(watchedChannel)
        scope.launch { ble.packets.collect { onPacket(it) } }
        scope.launch { ble.status.collect { status.value = it } }
        scope.launch {
            ble.events.collect { ev ->
                if (ev.optString("ev") == "rx") {
                    // ACK приходит отдельным типом пакета; здесь только метаданные приёма.
                }
            }
        }
    }

    @SuppressLint("MissingPermission")
    fun connect(device: BluetoothDevice) {
        store.lastDeviceAddress = device.address

        // Связь может быть только одна. Если уже подключены к другому модулю,
        // сначала рвём старую и только по факту её разрыва поднимаем новую:
        // одновременный connect поверх живого соединения молча не срабатывает,
        // и со стороны это выглядит как «кнопка не работает».
        if (ble.isConnected) {
            ble.setAutoConnect(false)
            ble.disconnect().done { ble.connectTo(device) }.enqueue()
        } else {
            ble.connectTo(device)
        }
    }

    fun disconnect() {
        // Автоподключение надо снять явно, иначе Nordic BleManager поднимет связь
        // обратно через секунду, и кнопка «отключить» будет выглядеть сломанной.
        ble.setAutoConnect(false)
        ble.disconnect().enqueue()
    }

    /** Подключиться к последнему модулю: адрес запомнен, сканировать заново незачем. */
    @SuppressLint("MissingPermission")
    fun reconnectLast(): Boolean {
        val addr = store.lastDeviceAddress ?: return false
        val mgr = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager ?: return false
        val dev = runCatching { mgr.adapter?.getRemoteDevice(addr) }.getOrNull() ?: return false
        ble.connectTo(dev)
        return true
    }

    fun hasSavedDevice(): Boolean = store.lastDeviceAddress != null

    // ------------------------------------------------------------------ онлайн-режим
    /**
     * Приложение работает и без модуля: сообщения открытых каналов идут через сервер.
     * Шифрованные каналы, приватные группы и криптосети онлайн недоступны — ключей
     * у сервера нет и не будет, поэтому расшифровать он ничего не может.
     */
    fun setOnline(enabled: Boolean, serverUrl: String? = null) {
        serverUrl?.let { store.serverUrl = it; online.baseUrl = store.serverUrl }
        store.onlineEnabled = enabled
        if (enabled) startPolling(watchedChannel) else stopPolling()
    }

    fun watchChannel(channel: Int) {
        watchedChannel = channel
        if (store.onlineEnabled) startPolling(channel)
    }

    private fun stopPolling() {
        pollJob?.cancel()
        pollJob = null
        _onlineUp.value = false
    }

    private fun startPolling(channel: Int) {
        pollJob?.cancel()
        // Через интернет ходят только каналы с флагом online — тревога и поиск.
        // Остальные шлюз наружу не выносит, и опрашивать сервер по ним бессмысленно.
        val def = Channels.byNumber(channel)
        if (channel == Proto.CH_GROUP || def == null || def.encrypted || !def.online) {
            _onlineUp.value = false
            return
        }
        pollJob = scope.launch {
            while (isActive) {
                val since = onlineCursor[channel] ?: 0L
                val res = online.poll(channel, since, wait = true)
                if (res == null) {
                    _onlineUp.value = false
                    delay(10_000)                 // сервер недоступен — не долбим его в цикле
                    continue
                }
                _onlineUp.value = true
                onlineCursor[channel] = res.last
                res.messages.forEach { m -> storeOnline(channel, m) }
                delay(300)
            }
        }
    }

    private suspend fun storeOnline(channel: Int, m: OnlineMessage) {
        // Один и тот же пакет мог прийти и из эфира, и через сервер.
        // Уникальный индекс (src, msgId) отсекает дубль на уровне базы.
        messages.insert(
            MessageEntity(
                channel = channel,
                groupId = 0,
                src = m.src,
                dst = Proto.BROADCAST,
                type = m.type,
                // У серверных сообщений своего msgId нет — берём идентификатор строки,
                // урезанный до 16 бит: этого хватает, чтобы дедупликация работала.
                msgId = (m.id % 0xFFFF).toInt(),
                hops = m.hops,
                text = m.text,
                encrypted = m.encrypted,
                readable = !m.encrypted,
                lat = m.lat, lon = m.lon,
                mine = m.src == store.webId && store.webId != 0,
                delivery = Delivery.ONLINE,
                ts = m.ts,
            )
        )
        if (m.name.isNotEmpty() && m.src != 0) {
            nodes.insertIfAbsent(NodeEntity(id = m.src, name = m.name))
        }
    }

    /** Отправка через сервер, когда модуль не подключён. */
    private suspend fun sendOnline(channel: Int, text: String): Result<Unit> {
        val r = online.send(channel, text, store.nickname.ifEmpty { "Гость" }, store.webId)
        return r.mapCatching { who ->
            if (store.webId == 0) store.webId = who
            messages.insert(
                MessageEntity(
                    channel = channel, groupId = 0, src = who, dst = Proto.BROADCAST,
                    type = Proto.T_TEXT, msgId = kotlin.random.Random.nextInt(1, 0xFFFF),
                    text = text, mine = true, delivery = Delivery.ONLINE,
                )
            )
            Unit
        }
    }

    // ------------------------------------------------------------------ приём
    private suspend fun onPacket(p: EfirPacket) {
        val net = store.activeNetworkObj()
        var text = ""
        var readable = true
        var geo: EfirGeo? = null
        var body = p.payload

        if (p.isEncrypted && p.channel == Proto.CH_DM) {
            // Личное сообщение: ключ считается из публичного ключа отправителя.
            val key = dmKeyFor(p.src)
            val opened = key?.let { EfirCrypto.openGcm(it, p.src, p.channel, p.dst, p.payload) }
            if (opened == null) {
                readable = false
            } else {
                val (counter, plain) = opened
                val last = lastCounters[p.src] ?: 0
                if (counter <= last) return              // повтор записанного
                lastCounters[p.src] = counter
                body = plain
            }
        } else if (p.isEncrypted) {
            val key = keyFor(p, net)
            if (key == null) {
                readable = false
            } else if (net != null) {
                val opened = EfirCrypto.openGcm(key, p.src, p.channel, p.dst, p.payload)
                if (opened == null) {
                    readable = false          // тег не сошёлся: подделка или чужой ключ
                } else {
                    val (counter, plain) = opened
                    val last = lastCounters[p.src] ?: 0
                    if (counter <= last) return   // повтор записанного — молча выбрасываем
                    lastCounters[p.src] = counter
                    body = plain
                }
            } else {
                body = EfirCrypto.ctr(key, p, p.payload)
            }
        }

        if (readable) {
            when (p.type) {
                Proto.T_TEXT -> text = String(body, Charsets.UTF_8)
                Proto.T_GEO, Proto.T_SOS -> {
                    geo = EfirGeo.fromBytes(body)
                    if (body.size > 12) text = String(body.copyOfRange(12, body.size), Charsets.UTF_8)
                }
                Proto.T_BEACON -> { onBeacon(p, body); return }
                Proto.T_NODEINFO -> { onNodeInfo(p, body); return }
                Proto.T_ACK -> {
                    if (body.size >= 2) {
                        val acked = ((body[1].toInt() and 0xFF) shl 8) or (body[0].toInt() and 0xFF)
                        messages.setDelivery(status.value.nodeId, acked, Delivery.ACKED)
                    }
                    return
                }
                else -> return
            }
        }

        // Чёрный список. Тревогу пропускаем всегда: заблокировать чужой сигнал
        // бедствия в сети, созданной ради чрезвычайных ситуаций, недопустимо.
        if (p.type != Proto.T_SOS && store.isBlocked(p.src)) return

        val entity = MessageEntity(
            channel = p.channel,
            // Личная переписка хранится по собеседнику, как группа — по адресу группы.
            groupId = when (p.channel) {
                Proto.CH_GROUP -> p.dst
                Proto.CH_DM -> p.src
                else -> 0
            },
            src = p.src, dst = p.dst, type = p.type, msgId = p.msgId, hops = p.hops,
            text = text, encrypted = p.isEncrypted, readable = readable,
            lat = geo?.lat, lon = geo?.lon, accM = geo?.accM,
            rssi = p.rssi, snr = p.snr, mine = false, delivery = Delivery.SENT_AIR,
        )
        messages.insert(entity)
        _incoming.tryEmit(entity)
    }

    private suspend fun onBeacon(p: EfirPacket, body: ByteArray) {
        if (body.size < 4) return
        val batt = body[0].toInt() and 0xFF
        val fw = "${body[1].toInt() and 0xFF}.${body[2].toInt() and 0xFF}"
        val flags = body[3].toInt() and 0xFF
        var off = 4
        var lat: Double? = null
        var lon: Double? = null
        if (flags and 0x01 != 0) {
            EfirGeo.fromBytes(body, off)?.let { lat = it.lat; lon = it.lon }
            off += 12
        }
        var name = ""
        if (body.size > off) {
            val nl = body[off].toInt() and 0xFF
            if (body.size >= off + 1 + nl) name = String(body, off + 1, nl, Charsets.UTF_8)
        }
        // Сначала заводим запись, если её нет, потом обновляем только поля маяка.
        // Замена строки целиком стирала бы публичный ключ узла.
        nodes.insertIfAbsent(NodeEntity(id = p.src))
        nodes.updateFromBeacon(
            id = p.src, name = name, battery = batt, rssi = p.rssi, snr = p.snr,
            fw = fw, lat = lat, lon = lon, lastSeen = System.currentTimeMillis(),
        )
    }

    /**
     * Карточка узла с его публичным ключом. Ключ открытый, скрывать его не нужно:
     * из него нельзя вычислить общий секрет, не имея приватной части собеседника.
     */
    private suspend fun onNodeInfo(p: EfirPacket, body: ByteArray) {
        // Пустая карточка — это запрос: собеседник просит наш ключ. Отвечаем,
        // иначе обмен состоялся бы только по расписанию, раз в пять минут.
        if (body.isEmpty()) {
            announceIdentity()
            return
        }
        // Узел 0 — не узел. Такие карточки приходили от приложений, успевших
        // объявить ключ до того, как модуль сообщил им свой идентификатор.
        if (p.src == 0) return
        if (body.size < DmCrypto.PUBLIC_KEY_BYTES) return
        val key = body.copyOfRange(0, DmCrypto.PUBLIC_KEY_BYTES)
        if (DmCrypto.decodePublic(key) == null) return          // мусор, а не ключ
        nodes.insertIfAbsent(NodeEntity(id = p.src))
        nodes.setPubKey(p.src, key)
    }

    /**
     * Рассылка своего публичного ключа: без него нам никто не сможет написать закрыто.
     *
     * Идентификатор узла приходит от модуля отдельным сообщением о состоянии, уже после
     * установления связи. Отправить ключ раньше — значит объявить его от имени узла 0:
     * получатель сохранит его под несуществующим собеседником, и переписка не заработает.
     */
    fun announceIdentity() = scope.launch {
        if (status.value.nodeId == 0) return@launch
        send(Proto.T_NODEINFO, Proto.CH_SYSTEM, 0, store.myPublicKeyBytes(), "")
    }

    /** Запрос ключа у конкретного узла — когда писать нужно сейчас, а не через пять минут. */
    fun requestIdentity(peerId: Int) = scope.launch {
        if (status.value.nodeId == 0) return@launch
        send(Proto.T_NODEINFO, Proto.CH_SYSTEM, 0, ByteArray(0), "")
        // Заодно объявляем свой: собеседнику он тоже понадобится, чтобы ответить.
        send(Proto.T_NODEINFO, Proto.CH_SYSTEM, 0, store.myPublicKeyBytes(), "")
        // Чистим мусорную запись «узел 0», если она осталась от прежних сборок.
        runCatching { nodes.byId(0)?.let { nodes.forget(0) } }
    }

    /** Ключ переписки с конкретным узлом, если его публичный ключ уже получен. */
    private suspend fun dmKeyFor(peerId: Int): ByteArray? {
        val peer = nodes.byId(peerId)?.pubKey ?: return null
        val pub = DmCrypto.decodePublic(peer) ?: return null
        return runCatching {
            DmCrypto.dmKey(store.identityKeyPair().private, pub, status.value.nodeId, peerId)
        }.getOrNull()
    }

    suspend fun dmFingerprint(peerId: Int): String? {
        val peer = nodes.byId(peerId)?.pubKey ?: return null
        return DmCrypto.fingerprint(store.myPublicKeyBytes(), peer)
    }

    suspend fun hasDmKey(peerId: Int): Boolean = nodes.byId(peerId)?.pubKey != null

    private fun keyFor(p: EfirPacket, net: CryptoNetwork?): ByteArray? {
        if (net != null) {
            val nk = store.networkKey(net)
            return if (p.channel == Proto.CH_GROUP) {
                store.groups().firstOrNull { it.id == p.dst }
                    ?.let { EfirCrypto.networkGroupKey(nk, it.name, it.passphrase) }
            } else {
                EfirCrypto.networkChannelKey(nk, p.channel, store.channelPass(p.channel))
            }
        }
        return if (p.channel == Proto.CH_GROUP) {
            store.groups().firstOrNull { it.id == p.dst }?.key
        } else {
            val pass = store.channelPass(p.channel)
            val def = Channels.byNumber(p.channel)
            if (def?.encrypted == true && pass.isNotEmpty()) EfirCrypto.channelKey(p.channel, pass) else null
        }
    }

    // ------------------------------------------------------------------ отправка
    /**
     * Маршрут выбирается сам: есть модуль — уходит в эфир, нет модуля, но включён
     * онлайн — уходит через сервер. Пользователю про это думать не нужно,
     * он видит один список сообщений.
     */
    suspend fun sendText(channel: Int, groupId: Int, text: String): Result<Unit> {
        if (status.value.connected) {
            send(Proto.T_TEXT, channel, groupId, text.toByteArray(Charsets.UTF_8), text)
            return Result.success(Unit)
        }
        if (store.onlineEnabled && groupId == 0) {
            val def = Channels.byNumber(channel)
            if (def != null && def.online && !def.encrypted) return sendOnline(channel, text)
            return Result.failure(
                Exception("Этот канал работает только в эфире — подключите модуль")
            )
        }
        return Result.failure(Exception("Модуль не подключён, а онлайн-режим выключен"))
    }

    suspend fun sendGeo(channel: Int, groupId: Int, comment: String) {
        val geo = _position.value ?: return
        val body = geo.toBytes() + comment.toByteArray(Charsets.UTF_8)
        send(Proto.T_GEO, channel, groupId, body, comment, geo)
    }

    suspend fun sendSos(text: String) {
        val geo = _position.value ?: EfirGeo(0.0, 0.0, accM = null, ageMin = 255)
        val body = geo.toBytes() + text.toByteArray(Charsets.UTF_8)
        send(Proto.T_SOS, Proto.CH_SOS, 0, body, text, geo)
    }

    /**
     * Личное сообщение. Шифруется ключом, вычисленным из публичного ключа собеседника.
     * Если ключа ещё нет — не отправляем открытым текстом молча: человек считает,
     * что пишет закрыто, и такое молчаливое понижение защиты недопустимо.
     */
    suspend fun sendDm(peerId: Int, text: String): Result<Unit> {
        val key = dmKeyFor(peerId)
            ?: return Result.failure(
                Exception("Ключ собеседника ещё не получен. Он придёт, когда модуль услышит его в эфире.")
            )

        val myId = status.value.nodeId
        val p = EfirPacket(
            type = Proto.T_TEXT, channel = Proto.CH_DM, src = myId, dst = peerId,
            msgId = Random.nextInt(1, 0xFFFF), ttl = Proto.TTL_DEFAULT,
        )
        p.payload = EfirCrypto.sealGcm(
            key, myId, store.nextCounter(), Proto.CH_DM, peerId, text.toByteArray(Charsets.UTF_8),
        )
        p.flags = p.flags or Proto.FLAG_ENC

        messages.insert(
            MessageEntity(
                channel = Proto.CH_DM, groupId = peerId, src = myId, dst = peerId,
                type = Proto.T_TEXT, msgId = p.msgId, text = text,
                encrypted = true, readable = true, mine = true,
                delivery = if (status.value.connected) Delivery.SENT_AIR else Delivery.PENDING,
            )
        )
        ble.sendPacket(p)
        return Result.success(Unit)
    }

    private suspend fun send(
        type: Int, channel: Int, groupId: Int, body: ByteArray, shownText: String, geo: EfirGeo? = null,
    ) {
        val net = store.activeNetworkObj()
        val myId = status.value.nodeId
        val p = EfirPacket(
            type = type,
            channel = channel,
            src = myId,
            // У группы и личного сообщения адресат конкретный, у канала — все.
            dst = if (channel == Proto.CH_GROUP || channel == Proto.CH_DM) groupId
                  else Proto.BROADCAST,
            msgId = Random.nextInt(1, 0xFFFF),
            ttl = if (type == Proto.T_SOS) Proto.TTL_SOS else Proto.TTL_DEFAULT,
        )

        // Канал ЧС не шифруется намеренно: тревогу должен прочитать любой приёмник,
        // включая тот, у которого нет ни одного нашего ключа.
        var payload = body
        if (type != Proto.T_SOS && channel != Proto.CH_SOS) {
            val key = keyFor(p, net)
            if (key != null) {
                payload = if (net != null) {
                    EfirCrypto.sealGcm(key, p.src, store.nextCounter(), p.channel, p.dst, body)
                } else {
                    EfirCrypto.ctr(key, p, body)
                }
                p.flags = p.flags or Proto.FLAG_ENC
            }
        }
        if (channel == Proto.CH_GROUP) {
            val g = store.groups().firstOrNull { it.id == groupId }
            if (g?.etherOnly == true) p.flags = p.flags or Proto.FLAG_NOGW
        }
        p.payload = payload

        // Служебные пакеты в переписке не показываем: обмен ключами — не сообщение.
        if (type != Proto.T_NODEINFO && type != Proto.T_BEACON) {
            messages.insert(
                MessageEntity(
                    channel = channel, groupId = groupId, src = myId, dst = p.dst, type = type,
                    msgId = p.msgId, text = shownText, encrypted = p.isEncrypted, readable = true,
                    lat = geo?.lat, lon = geo?.lon, mine = true,
                    delivery = if (status.value.connected) Delivery.SENT_AIR else Delivery.PENDING,
                )
            )
        }
        ble.sendPacket(p)
    }

    // ------------------------------------------------------------------ модуль
    fun applyNetworkToModule(net: CryptoNetwork?) {
        val cmd = JSONObject().put("cmd", "net")
        if (net == null) {
            cmd.put("off", true)
        } else {
            cmd.put("name", net.name)
                .put("pass", net.passphrase)
                .put("freq", net.frequency)
                .put("pwr", net.band.powerDbm)
        }
        ble.sendCommand(cmd)
    }

    /** Модуль выполняет команду как есть; предел и предупреждение — в интерфейсе приложения. */
    fun setTxPower(dbm: Int) = ble.sendCommand(JSONObject().put("cmd", "pwr").put("dbm", dbm))

    /** Постоянный код подключения для модуля без экрана. */
    fun setPairCode(code: Int) =
        ble.sendCommand(JSONObject().put("cmd", "paircode").put("code", code))

    fun setChannel(ch: Int, groupId: Int = 0) =
        ble.sendCommand(JSONObject().put("cmd", "cfg").put("ch", ch).put("group", groupId))

    fun pushGroupToModule(g: EfirGroup) = ble.sendCommand(
        JSONObject().put("cmd", "group").put("name", g.name).put("pass", g.passphrase).put("ether", g.etherOnly)
    )

    fun setNickname(name: String) {
        store.nickname = name
        ble.sendCommand(JSONObject().put("cmd", "cfg").put("name", name))
    }

    // ------------------------------------------------------------------ координаты
    /**
     * Системный LocationManager, а не FusedLocationProvider: приложение должно
     * работать на телефонах без сервисов Google, иначе обещание независимости пустое.
     */
    @SuppressLint("MissingPermission")
    fun startLocation() {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
        val listener = android.location.LocationListener { loc -> publish(loc) }
        runCatching {
            lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)?.let { publish(it) }
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 15_000L, 20f, listener)
            lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 30_000L, 50f, listener)
        }
    }

    private fun publish(loc: Location) {
        val geo = EfirGeo(loc.latitude, loc.longitude,
            if (loc.hasAltitude()) loc.altitude.toInt() else null,
            if (loc.hasAccuracy()) loc.accuracy.toInt() else null, 0)
        _position.value = geo
        // Модуль кладёт позицию в NVS и подмешивает в маяк: так узлы видны
        // на карте даже когда телефон отключён.
        ble.sendCommand(
            JSONObject().put("cmd", "pos").put("lat", geo.lat).put("lon", geo.lon)
                .put("alt", geo.altM ?: -32768).put("acc", geo.accM ?: 255)
        )
    }

    companion object {
        @Volatile private var inst: EfirRepository? = null
        fun get(ctx: Context): EfirRepository = inst ?: synchronized(this) {
            inst ?: EfirRepository(ctx.applicationContext).also { inst = it }
        }
    }
}
