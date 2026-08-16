package ru.efirnet.app.proto

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.SecretKeySpec

/**
 * ЭФИРНЕТ — криптография. Два режима:
 *
 *  1. Обычная сеть   — AES-128-CTR, ключ = SHA-256 от парольной фразы.
 *     Скрывает содержимое, но подлинность не проверяет: от подмены защищает
 *     только CRC16, а она рассчитана на помехи, а не на злой умысел.
 *
 *  2. Криптосеть     — AES-256-GCM, ключ через PBKDF2 (100 000 итераций).
 *     Аутентифицированное шифрование плюс монотонный счётчик против повторов.
 *
 * Заголовок пакета не шифруется никогда: без него ретранслятор не сможет
 * принять решение о пересылке, и mesh перестанет работать.
 */
object EfirCrypto {

    const val PBKDF2_ITERATIONS = 100_000
    const val GCM_TAG_BYTES = 8      // урезанный тег: полные 16 стоили бы ещё 8 байт эфира
    const val COUNTER_BYTES = 4

    // ---------------------------------------------------------------- вывод ключей
    private fun sha256(s: String): ByteArray =
        MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8))

    /** Ключ обычного канала: SHA-256("EFIRNET/1|канал|фраза")[0..15]. */
    fun channelKey(channel: Int, passphrase: String): ByteArray =
        sha256("EFIRNET/1|$channel|$passphrase").copyOf(16)

    /** Идентификатор и ключ приватной группы. Префиксы разные, чтобы одна фраза
     *  в двух ролях не давала связанных значений. */
    fun groupId(name: String, passphrase: String): Int {
        val h = sha256("EFIRNET/GRP|$name|$passphrase")
        val id = ByteBuffer.wrap(h, 0, 4).order(ByteOrder.LITTLE_ENDIAN).int or 0x80000000.toInt()
        return if (id == Proto.BROADCAST) 0x80000000.toInt() else id
    }

    fun groupKey(name: String, passphrase: String): ByteArray =
        sha256("EFIRNET/GKY|$name|$passphrase").copyOf(16)

    /**
     * Мастер-ключ криптосети. Тяжёлый вывод намеренно: полторы секунды один раз
     * при настройке против стотысячекратного удорожания перебора слабой фразы.
     */
    fun networkKey(name: String, passphrase: String): ByteArray {
        val spec = PBEKeySpec(
            passphrase.toCharArray(),
            "EFIRNET/NET|$name".toByteArray(Charsets.UTF_8),
            PBKDF2_ITERATIONS,
            256,
        )
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }

    /** Синхрослово радиомодуля из мастер-ключа: чужая сеть такие пакеты не примет вовсе. */
    fun networkSyncword(netKey: ByteArray): Int =
        ((netKey[0].toInt() and 0xFF) shl 8) or (netKey[1].toInt() and 0xFF)

    /** HKDF-подобный вывод подключа внутри криптосети. */
    fun deriveInNetwork(netKey: ByteArray, info: String): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(netKey, "HmacSHA256"))
        return mac.doFinal(info.toByteArray(Charsets.UTF_8))
    }

    fun networkChannelKey(netKey: ByteArray, channel: Int, pass: String): ByteArray =
        deriveInNetwork(netKey, "CH|$channel|$pass")

    fun networkGroupKey(netKey: ByteArray, name: String, pass: String): ByteArray =
        deriveInNetwork(netKey, "GRP|$name|$pass")

    // ---------------------------------------------------------------- обычный режим
    /** AES-128-CTR: шифрование и расшифровка — одна и та же операция. */
    fun ctr(key: ByteArray, p: EfirPacket, data: ByteArray): ByteArray {
        val nonce = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(p.src)
            putShort(p.msgId.toShort())
            put(p.channel.toByte())
            putInt(p.dst)          // разводит потоки разных групп на канале 26
        }.array()
        val c = Cipher.getInstance("AES/CTR/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(nonce))
        return c.doFinal(data)
    }

    // ---------------------------------------------------------------- криптосеть
    private fun gcmNonce(src: Int, counter: Int, channel: Int, dst: Int): ByteArray =
        ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(src)
            putInt(counter)
            put(channel.toByte())
            put((dst and 0xFF).toByte())
            put(((dst shr 8) and 0xFF).toByte())
            put(((dst shr 16) and 0xFF).toByte())
        }.array()

    /**
     * Нагрузка криптосети: [счётчик 4 Б, открыто][шифртекст][тег 8 Б].
     * Счётчик передаётся открыто, потому что он нужен приёмнику до расшифровки,
     * и он же — защита от повтора: приёмник помнит последний счётчик отправителя.
     */
    fun sealGcm(key: ByteArray, src: Int, counter: Int, channel: Int, dst: Int, plain: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(
            Cipher.ENCRYPT_MODE,
            SecretKeySpec(key, "AES"),
            GCMParameterSpec(GCM_TAG_BYTES * 8, gcmNonce(src, counter, channel, dst)),
        )
        val ct = c.doFinal(plain)
        return ByteBuffer.allocate(COUNTER_BYTES + ct.size).order(ByteOrder.LITTLE_ENDIAN)
            .putInt(counter).put(ct).array()
    }

    /** Возвращает null, если тег не сошёлся: пакет подделан или повреждён. */
    fun openGcm(key: ByteArray, src: Int, channel: Int, dst: Int, sealed: ByteArray): Pair<Int, ByteArray>? {
        if (sealed.size < COUNTER_BYTES + GCM_TAG_BYTES) return null
        val counter = ByteBuffer.wrap(sealed, 0, COUNTER_BYTES).order(ByteOrder.LITTLE_ENDIAN).int
        val ct = sealed.copyOfRange(COUNTER_BYTES, sealed.size)
        return try {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(key, "AES"),
                GCMParameterSpec(GCM_TAG_BYTES * 8, gcmNonce(src, counter, channel, dst)),
            )
            counter to c.doFinal(ct)
        } catch (e: Exception) {
            null
        }
    }

    /** Сколько байт текста влезает: у криптосети 12 байт съедают счётчик и тег. */
    fun maxTextBytes(cryptoNetwork: Boolean): Int =
        if (cryptoNetwork) Proto.MAX_PAYLOAD - COUNTER_BYTES - GCM_TAG_BYTES else Proto.MAX_PAYLOAD
}

/**
 * Парольные фразы из шести русских слов. Их реально продиктовать голосом по рации,
 * а словарь на 256 слов даёт 8 бит на слово — 48 бит на фразу; для группы этого
 * достаточно, для криптосети фраза дополнительно защищена 100 000 итераций PBKDF2.
 */
object Passphrase {
    private val WORDS = listOf(
        "азимут", "антенна", "берег", "болото", "буря", "вершина", "ветер", "вода",
        "восход", "гора", "гроза", "долина", "дорога", "дым", "запад", "заря",
        "звезда", "земля", "искра", "камень", "карта", "кедр", "ключ", "компас",
        "костёр", "круг", "лавина", "лёд", "лес", "луна", "маяк", "метель",
        "море", "мороз", "мост", "небо", "низина", "овраг", "озеро", "октябрь",
        "остров", "перевал", "песок", "пик", "поле", "порог", "поток", "прилив",
        "пурга", "радуга", "река", "роса", "рубеж", "рудник", "русло", "сигнал",
        "скала", "снег", "солнце", "сопка", "степь", "стужа", "тайга", "туман",
        "тундра", "ущелье", "холм", "хребет", "шторм", "юг", "якорь", "ясень",
    )

    fun generate(words: Int = 6): String {
        val rnd = java.security.SecureRandom()
        return (1..words).joinToString(" ") { WORDS[rnd.nextInt(WORDS.size)] }
    }

    fun normalize(s: String): String =
        s.trim().lowercase().replace(Regex("\\s+"), " ")
}
