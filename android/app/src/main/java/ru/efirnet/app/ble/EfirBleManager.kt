package ru.efirnet.app.ble

import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.content.Context
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import no.nordicsemi.android.ble.BleManager
import org.json.JSONObject
import ru.efirnet.app.proto.EfirPacket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID

object Uuids {
    val SERVICE: UUID = UUID.fromString("e71a0001-5e17-4b1e-9f1a-000000000001")
    val TX: UUID = UUID.fromString("e71a0002-5e17-4b1e-9f1a-000000000002")   // модуль -> телефон
    val RX: UUID = UUID.fromString("e71a0003-5e17-4b1e-9f1a-000000000003")   // телефон -> модуль
    val STATUS: UUID = UUID.fromString("e71a0004-5e17-4b1e-9f1a-000000000004")

    const val KIND_PACKET: Byte = 0x01
    const val KIND_JSON: Byte = 0x02
}

/** Состояние модуля чрезвычайной связи, как его видит приложение. */
data class ModuleStatus(
    val connected: Boolean = false,
    val nodeId: Int = 0,
    val name: String = "",
    val board: String = "",
    val chip: String = "",
    val fw: String = "",
    val battery: Int = 0,
    /** Аккумулятора в модуле нет, он работает от внешнего питания. */
    val externalPower: Boolean = false,
    /** У модуля есть экран: код подключения он показывает сам. */
    val hasDisplay: Boolean = true,
    /** Постоянный код задан владельцем (актуально только для модулей без экрана). */
    val pairCodeSet: Boolean = true,
    val channel: Int = 2,
    val mode: Int = 2,
    val neighbors: Int = 0,
    val tx: Long = 0,
    val rx: Long = 0,
    val hasPosition: Boolean = false,
    val lastRssi: Int = 0,
    val lastSnr: Float = 0f,
)

/**
 * Сборка BLE-фреймов: [uint16 длина][uint8 вид][данные].
 * Нужна потому, что на части телефонов MTU остаётся 23 байта, и запись приходит кусками.
 */
class BleFramer {
    private var need = 0
    private var buf = ByteArray(0)

    fun feed(chunk: ByteArray, onFrame: (kind: Byte, data: ByteArray) -> Unit) {
        var data = chunk
        while (data.isNotEmpty()) {
            if (need == 0) {
                if (data.size < 2) return
                need = ((data[1].toInt() and 0xFF) shl 8) or (data[0].toInt() and 0xFF)
                if (need <= 0 || need > 4096) { need = 0; return }
                data = data.copyOfRange(2, data.size)
                buf = ByteArray(0)
            }
            val take = minOf(need - buf.size, data.size)
            buf += data.copyOfRange(0, take)
            data = data.copyOfRange(take, data.size)
            if (buf.size == need) {
                onFrame(buf[0], buf.copyOfRange(1, buf.size))
                need = 0
                buf = ByteArray(0)
            }
        }
    }

    fun reset() { need = 0; buf = ByteArray(0) }

    companion object {
        fun wrap(kind: Byte, data: ByteArray): ByteArray {
            val total = data.size + 1
            return ByteBuffer.allocate(total + 2).order(ByteOrder.LITTLE_ENDIAN)
                .putShort(total.toShort()).put(kind).put(data).array()
        }
    }
}

/**
 * Клиент модуля. Nordic BleManager взят не для красоты: он держит очередь GATT-операций
 * и корректно согласует MTU, а на голом BluetoothGattCallback это превращается
 * в гонки, из-за которых половина записей теряется на реальных телефонах.
 */
class EfirBleManager(context: Context) : BleManager(context) {

    private var txChar: BluetoothGattCharacteristic? = null
    private var rxChar: BluetoothGattCharacteristic? = null
    private var stChar: BluetoothGattCharacteristic? = null

    private val framer = BleFramer()

    private val _packets = MutableSharedFlow<EfirPacket>(extraBufferCapacity = 64)
    val packets = _packets.asSharedFlow()

    private val _status = MutableStateFlow(ModuleStatus())
    val status = _status.asStateFlow()

    private val _events = MutableSharedFlow<JSONObject>(extraBufferCapacity = 32)
    val events = _events.asSharedFlow()

    override fun getMinLogPriority(): Int = android.util.Log.VERBOSE
    override fun log(priority: Int, message: String) = Unit

    override fun isRequiredServiceSupported(gatt: BluetoothGatt): Boolean {
        val svc = gatt.getService(Uuids.SERVICE) ?: return false
        txChar = svc.getCharacteristic(Uuids.TX)
        rxChar = svc.getCharacteristic(Uuids.RX)
        stChar = svc.getCharacteristic(Uuids.STATUS)
        return txChar != null && rxChar != null
    }

    override fun initialize() {
        // 247 — максимум, при котором кадр в 218 байт уходит одной записью.
        requestMtu(247).enqueue()

        setNotificationCallback(txChar).with { _, data ->
            data.value?.let { bytes -> framer.feed(bytes) { kind, payload -> onFrame(kind, payload) } }
        }
        enableNotifications(txChar).enqueue()

        setNotificationCallback(stChar).with { _, data ->
            data.value?.let { onStatusJson(String(it, Charsets.UTF_8)) }
        }
        enableNotifications(stChar).enqueue()

        _status.value = _status.value.copy(connected = true)
    }

    override fun onServicesInvalidated() {
        txChar = null; rxChar = null; stChar = null
        framer.reset()
        _status.value = ModuleStatus(connected = false)
    }

    private fun onFrame(kind: Byte, data: ByteArray) {
        when (kind) {
            Uuids.KIND_PACKET -> EfirPacket.parse(data)?.let { _packets.tryEmit(it) }
            Uuids.KIND_JSON -> runCatching { JSONObject(String(data, Charsets.UTF_8)) }
                .getOrNull()?.let { json ->
                    // Метаданные приёма приходят отдельным событием: в самом кадре их нет.
                    if (json.optString("ev") == "rx") {
                        _status.value = _status.value.copy(
                            lastRssi = json.optInt("rssi"),
                            lastSnr = json.optDouble("snr", 0.0).toFloat(),
                        )
                    }
                    _events.tryEmit(json)
                }
        }
    }

    private fun onStatusJson(text: String) {
        val j = runCatching { JSONObject(text) }.getOrNull() ?: return
        _status.value = _status.value.copy(
            connected = true,
            nodeId = j.optInt("id"),
            name = j.optString("name"),
            board = j.optString("board"),
            chip = j.optString("chip"),
            fw = j.optString("fw"),
            battery = j.optInt("batt"),
            externalPower = j.optBoolean("ext"),
            hasDisplay = j.optBoolean("disp", true),
            pairCodeSet = j.optBoolean("codeSet", true),
            channel = j.optInt("ch", 2),
            mode = j.optInt("mode", 2),
            neighbors = j.optInt("nodes"),
            tx = j.optLong("tx"),
            rx = j.optLong("rx"),
            hasPosition = j.optBoolean("hasPos"),
        )
    }

    // ------------------------------------------------------------------ отправка
    fun sendPacket(p: EfirPacket) {
        val ch = rxChar ?: return
        writeCharacteristic(ch, BleFramer.wrap(Uuids.KIND_PACKET, p.serialize()),
            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT).enqueue()
    }

    fun sendCommand(json: JSONObject) {
        val ch = rxChar ?: return
        writeCharacteristic(ch, BleFramer.wrap(Uuids.KIND_JSON, json.toString().toByteArray(Charsets.UTF_8)),
            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT).enqueue()
    }

    private var autoConnect = true

    /** Отключение пользователем не должно тут же отменяться автоподключением. */
    fun setAutoConnect(enabled: Boolean) { autoConnect = enabled }

    fun connectTo(device: BluetoothDevice) {
        autoConnect = true
        connect(device)
            .retry(3, 300)
            .useAutoConnect(autoConnect)   // модуль в кармане переподключится сам
            .timeout(15_000)
            .enqueue()
    }
}
