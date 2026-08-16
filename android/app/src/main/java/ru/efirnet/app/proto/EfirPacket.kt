package ru.efirnet.app.proto

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * ЭФИРНЕТ — зеркало firmware/include/efirnet_proto.h.
 * Любое изменение протокола обязано быть повторено здесь и в inc/EfirPacket.php,
 * иначе стороны начнут молча выбрасывать пакеты друг друга как «битые».
 * Порядок байтов — little-endian, как у ESP32.
 */
object Proto {
    const val MAGIC = 0xE7
    const val VERSION = 0x01
    const val HDR_SIZE = 16
    const val TAIL_SIZE = 2
    const val MAX_PAYLOAD = 200
    const val FRAME_MAX = HDR_SIZE + MAX_PAYLOAD + TAIL_SIZE

    // 0xFFFFFFFF в знаковом Int — это -1. Пишем именно так: .toInt() не является
    // константой времени компиляции, и const val с ним не собирается.
    const val BROADCAST: Int = -1
    const val CH_SYSTEM = 0
    const val CH_SOS = 1
    const val CH_MAX = 25
    const val CH_GROUP = 26

    /**
     * Личные сообщения. Адресуются конкретному узлу через поле dst, поэтому на чужих
     * экранах не появляются. Но в открытой сети они НЕ шифруются: общего секрета
     * у двух произвольных узлов нет, и приёмник рядом их прочитает. Для закрытой
     * переписки существуют приватные группы — там ключ есть у участников.
     */
    const val CH_DM = 27

    const val T_BEACON = 0x0
    const val T_TEXT = 0x1
    const val T_ACK = 0x2
    const val T_NODEINFO = 0x3
    const val T_CHANINFO = 0x4
    const val T_ADMIN = 0x5
    const val T_OTA = 0x6
    const val T_PING = 0x7
    const val T_PONG = 0x8
    const val T_GEO = 0x9
    const val T_SOS = 0xA
    const val T_RAW = 0xF

    const val FLAG_ENC = 0x01
    const val FLAG_ACK_REQ = 0x02
    const val FLAG_GW = 0x04
    const val FLAG_NORELAY = 0x08
    const val FLAG_NOGW = 0x10

    const val TTL_DEFAULT = 3
    const val TTL_SOS = 7

    fun isGroupAddr(a: Int): Boolean = (a.toLong() and 0x80000000L) != 0L && a != BROADCAST
}

/** Компактная координата: 12 байт. */
data class EfirGeo(
    val lat: Double,
    val lon: Double,
    val altM: Int? = null,
    val accM: Int? = null,
    val ageMin: Int = 0,
) {
    fun toBytes(): ByteArray = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN).apply {
        putInt(Math.round(lat * 1e7).toInt())
        putInt(Math.round(lon * 1e7).toInt())
        putShort((altM ?: -32768).toShort())
        put((accM ?: 255).coerceIn(0, 255).toByte())
        put(ageMin.coerceIn(0, 255).toByte())
    }.array()

    companion object {
        fun fromBytes(b: ByteArray, off: Int = 0): EfirGeo? {
            if (b.size < off + 12) return null
            val bb = ByteBuffer.wrap(b, off, 12).order(ByteOrder.LITTLE_ENDIAN)
            val lat = bb.int / 1e7
            val lon = bb.int / 1e7
            val alt = bb.short.toInt()
            val acc = bb.get().toInt() and 0xFF
            val age = bb.get().toInt() and 0xFF
            return EfirGeo(lat, lon, if (alt == -32768) null else alt, if (acc == 255) null else acc, age)
        }
    }
}

data class EfirPacket(
    var type: Int = Proto.T_TEXT,
    var channel: Int = 2,
    var ttl: Int = Proto.TTL_DEFAULT,
    var flags: Int = 0,
    var src: Int = 0,
    var dst: Int = Proto.BROADCAST,
    var msgId: Int = 0,
    var hops: Int = 0,
    var payload: ByteArray = ByteArray(0),
    // Метаданные приёма: по эфиру не передаются, приходят отдельным JSON от модуля.
    var rssi: Int = 0,
    var snr: Float = 0f,
) {
    val isEncrypted: Boolean get() = (flags and Proto.FLAG_ENC) != 0

    fun serialize(): ByteArray {
        require(payload.size <= Proto.MAX_PAYLOAD) { "payload > ${Proto.MAX_PAYLOAD}" }
        val body = ByteBuffer.allocate(Proto.HDR_SIZE + payload.size).order(ByteOrder.LITTLE_ENDIAN).apply {
            put(Proto.MAGIC.toByte())
            put((((Proto.VERSION shl 4) or (type and 0x0F))).toByte())
            put(channel.toByte())
            put((((ttl and 0x07) shl 5) or (flags and 0x1F)).toByte())
            putInt(src)
            putInt(dst)
            putShort(msgId.toShort())
            put(payload.size.toByte())
            put(hops.toByte())
            put(payload)
        }.array()
        val crc = Crc16.ccitt(body)
        return body + byteArrayOf((crc and 0xFF).toByte(), ((crc shr 8) and 0xFF).toByte())
    }

    // equals/hashCode переопределены из-за ByteArray: иначе Compose считает
    // любые два пакета разными и перерисовывает список целиком.
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is EfirPacket) return false
        return src == other.src && msgId == other.msgId && type == other.type &&
            channel == other.channel && payload.contentEquals(other.payload)
    }

    override fun hashCode(): Int = (src * 31 + msgId) * 31 + type

    companion object {
        fun parse(raw: ByteArray): EfirPacket? {
            val n = raw.size
            if (n < Proto.HDR_SIZE + Proto.TAIL_SIZE || n > Proto.FRAME_MAX) return null
            val bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN)

            val magic = bb.get().toInt() and 0xFF
            if (magic != Proto.MAGIC) return null
            val verType = bb.get().toInt() and 0xFF
            if ((verType shr 4) != Proto.VERSION) return null
            val channel = bb.get().toInt() and 0xFF
            val ttlFlags = bb.get().toInt() and 0xFF
            val src = bb.int
            val dst = bb.int
            val msgId = bb.short.toInt() and 0xFFFF
            val len = bb.get().toInt() and 0xFF
            val hops = bb.get().toInt() and 0xFF

            if (len > Proto.MAX_PAYLOAD) return null
            if (Proto.HDR_SIZE + len + Proto.TAIL_SIZE != n) return null

            val got = ((raw[n - 1].toInt() and 0xFF) shl 8) or (raw[n - 2].toInt() and 0xFF)
            if (got != Crc16.ccitt(raw.copyOfRange(0, n - Proto.TAIL_SIZE))) return null

            return EfirPacket(
                type = verType and 0x0F,
                channel = channel,
                ttl = (ttlFlags shr 5) and 0x07,
                flags = ttlFlags and 0x1F,
                src = src,
                dst = dst,
                msgId = msgId,
                hops = hops,
                payload = if (len > 0) raw.copyOfRange(Proto.HDR_SIZE, Proto.HDR_SIZE + len) else ByteArray(0),
            )
        }
    }
}

object Crc16 {
    /** CRC16-CCITT (0x1021, init 0xFFFF) — тот же алгоритм, что в прошивке и на сервере. */
    fun ccitt(data: ByteArray): Int {
        var crc = 0xFFFF
        for (b in data) {
            crc = crc xor ((b.toInt() and 0xFF) shl 8)
            repeat(8) {
                crc = if (crc and 0x8000 != 0) ((crc shl 1) xor 0x1021) and 0xFFFF else (crc shl 1) and 0xFFFF
            }
        }
        return crc and 0xFFFF
    }
}
