package ru.efirnet.app.proto

import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import java.security.interfaces.ECPublicKey
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/**
 * Шифрование личных сообщений.
 *
 * Задача: два модуля, которые никогда не встречались, должны переписываться так,
 * чтобы посторонний приёмник не прочитал. Общего пароля у них нет и взяться ему
 * неоткуда — значит, ключ надо не передавать, а вычислить.
 *
 * Каждый узел один раз заводит постоянную пару ключей. Публичную часть он рассылает
 * в эфир открыто (её и не нужно скрывать), приватная не покидает телефон. Услышав
 * чужой публичный ключ, обе стороны независимо считают один и тот же общий секрет
 * по протоколу Диффи — Хеллмана на эллиптической кривой. В эфир при этом не уходит
 * ничего, из чего этот секрет можно восстановить.
 *
 * Кривая P-256, а не более современная X25519, по одной причине: XDH в Android
 * появился только с 13-й версии, а приложение работает с 8-й.
 *
 * Чего эта схема НЕ даёт, и это сказано пользователю прямо:
 *  • нет прямой секретности — ключи постоянные, поэтому утечка телефона раскрывает
 *    и старую переписку;
 *  • публичный ключ никем не заверен. Тот, кто перехватит эфир, может назваться
 *    вашим собеседником и подсунуть свой ключ. Защита от этого — отпечаток:
 *    два человека сверяют шесть групп цифр голосом или глядя в экраны.
 */
object DmCrypto {

    private const val CURVE = "secp256r1"
    const val PUBLIC_KEY_BYTES = 65      // 0x04 + X(32) + Y(32), несжатая точка

    fun generateKeyPair(): KeyPair =
        KeyPairGenerator.getInstance("EC").apply {
            initialize(ECGenParameterSpec(CURVE))
        }.generateKeyPair()

    /** Публичный ключ в виде сырой точки — в таком виде он летит в эфир. */
    fun encodePublic(key: PublicKey): ByteArray {
        val w = (key as ECPublicKey).w
        val out = ByteArray(PUBLIC_KEY_BYTES)
        out[0] = 0x04
        put32(w.affineX, out, 1)
        put32(w.affineY, out, 33)
        return out
    }

    fun decodePublic(raw: ByteArray): PublicKey? {
        if (raw.size != PUBLIC_KEY_BYTES || raw[0] != 0x04.toByte()) return null
        return runCatching {
            val x = BigInteger(1, raw.copyOfRange(1, 33))
            val y = BigInteger(1, raw.copyOfRange(33, 65))
            // Параметры кривой берём у свежесозданного ключа: отдельного способа
            // получить ECParameterSpec по имени кривой в Java нет.
            val params = (generateKeyPair().public as ECPublicKey).params
            KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), params))
        }.getOrNull()
    }

    fun decodePrivate(pkcs8: ByteArray): PrivateKey? = runCatching {
        KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(pkcs8))
    }.getOrNull()

    /**
     * Ключ переписки. Идентификаторы участников подмешиваются в отсортированном
     * порядке, чтобы обе стороны получили одинаковый результат независимо от того,
     * кто кому пишет.
     */
    fun dmKey(myPrivate: PrivateKey, peerPublic: PublicKey, idA: Int, idB: Int): ByteArray {
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(myPrivate)
        ka.doPhase(peerPublic, true)
        val shared = ka.generateSecret()

        val lo = minOf(idA.toLong() and 0xFFFFFFFFL, idB.toLong() and 0xFFFFFFFFL)
        val hi = maxOf(idA.toLong() and 0xFFFFFFFFL, idB.toLong() and 0xFFFFFFFFL)

        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(shared, "HmacSHA256"))
        return mac.doFinal("EFIRNET/DM|$lo|$hi".toByteArray(Charsets.UTF_8))
    }

    /**
     * Отпечаток пары ключей — то, что участники сверяют между собой.
     * Совпал у обоих — посредника в переписке нет.
     */
    fun fingerprint(pubA: ByteArray, pubB: ByteArray): String {
        val first = if (compare(pubA, pubB) <= 0) pubA else pubB
        val second = if (compare(pubA, pubB) <= 0) pubB else pubA
        val h = MessageDigest.getInstance("SHA-256").digest(first + second)
        return (0 until 6).joinToString(" ") { i ->
            val v = ((h[i * 2].toInt() and 0xFF) shl 8) or (h[i * 2 + 1].toInt() and 0xFF)
            "%05d".format(v % 100000)
        }
    }

    private fun compare(a: ByteArray, b: ByteArray): Int {
        for (i in 0 until minOf(a.size, b.size)) {
            val d = (a[i].toInt() and 0xFF) - (b[i].toInt() and 0xFF)
            if (d != 0) return d
        }
        return a.size - b.size
    }

    private fun put32(v: BigInteger, out: ByteArray, off: Int) {
        val b = v.toByteArray()
        // BigInteger добавляет ведущий ноль для знака и убирает незначащие нули —
        // выравниваем в фиксированные 32 байта, иначе точка не соберётся обратно.
        val src = if (b.size > 32) b.copyOfRange(b.size - 32, b.size) else b
        java.util.Arrays.fill(out, off, off + 32, 0)
        System.arraycopy(src, 0, out, off + 32 - src.size, src.size)
    }
}
