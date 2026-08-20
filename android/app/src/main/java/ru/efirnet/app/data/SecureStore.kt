package ru.efirnet.app.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONArray
import org.json.JSONObject
import ru.efirnet.app.proto.Bands
import ru.efirnet.app.proto.DmCrypto
import ru.efirnet.app.proto.EfirCrypto
import ru.efirnet.app.proto.Passphrase

/** Приватная группа: живёт в общем эфире, чужие узлы её ретранслируют, но не читают. */
data class EfirGroup(
    val id: Int,
    val name: String,
    val passphrase: String,
    val etherOnly: Boolean = true,
) {
    val key: ByteArray get() = EfirCrypto.groupKey(name, passphrase)
    fun inviteUri(): String =
        "efirnet://join?t=g&n=${enc(name)}&k=${enc(passphrase)}&e=${if (etherOnly) 1 else 0}"
}

/**
 * Криптосеть: отдельная сеть на своей частоте со своим синхрословом и AES-256-GCM.
 * Чужие модули её не слышат вообще — не только не читают.
 */
data class CryptoNetwork(
    val name: String,
    val passphrase: String,
    val bandId: String,
    val freqIndex: Int,
) {
    val band get() = Bands.byId(bandId)
    val frequency: Double get() = band.freqs.getOrElse(freqIndex) { band.freqs.first() }
    fun inviteUri(): String =
        "efirnet://join?t=n&n=${enc(name)}&k=${enc(passphrase)}&b=$bandId&f=$freqIndex"
}

private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8")

/**
 * Ключи никогда не покидают телефон и не уходят на сервер, поэтому лежат
 * в EncryptedSharedPreferences, а не в обычных настройках.
 */
class SecureStore(context: Context) {

    private val prefs: SharedPreferences = EncryptedSharedPreferences.create(
        context,
        "efirnet_secure",
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    // ------------------------------------------------------------- личное
    var nickname: String
        get() = prefs.getString("nick", "") ?: ""
        set(v) = prefs.edit().putString("nick", v).apply()

    var lastDeviceAddress: String?
        get() = prefs.getString("dev", null)
        set(v) = prefs.edit().putString("dev", v).apply()

    /** Мощность передатчика в дБм. По умолчанию — предел диапазона 868 МГц. */
    var txPower: Int
        get() = prefs.getInt("txpwr", 14)
        set(v) = prefs.edit().putInt("txpwr", v).apply()

    // ---------------------------------------------------------- прочитанное
    // Отметка «досюда просмотрено» у каждого чата своя. Хранится здесь, а не
    // в базе сообщений: это состояние интерфейса, а не часть переписки,
    // и чистка старых сообщений не должна его сбрасывать.
    fun seenAt(channel: Int, groupId: Int): Long =
        prefs.getLong("seen_${channel}_$groupId", 0L)

    fun markSeen(channel: Int, groupId: Int, ts: Long = System.currentTimeMillis()) {
        prefs.edit().putLong("seen_${channel}_$groupId", ts).apply()
    }

    /** Самая ранняя отметка — порог для одного общего запроса свежих сообщений. */
    fun earliestSeen(): Long {
        var min = Long.MAX_VALUE
        for ((k, v) in prefs.all) {
            if (k.startsWith("seen_") && v is Long && v < min) min = v
        }
        return if (min == Long.MAX_VALUE) 0L else min
    }

    // ------------------------------------------------------------- уведомления
    /**
     * Беззвучные разговоры. Канал остаётся в списке и продолжает принимать —
     * молчит только уведомление. Ключ на пару канал+группа, потому что группы
     * живут в одном канале 26 и глушить их скопом было бы неверно.
     *
     * Канал ЧС в этот список не попадает никогда: беззвучная тревога
     * противоречит самому смыслу устройства.
     */
    fun isMuted(channel: Int, groupId: Int = 0): Boolean =
        channel != ru.efirnet.app.proto.Proto.CH_SOS &&
            prefs.getBoolean("mute_${channel}_$groupId", false)

    fun setMuted(channel: Int, groupId: Int, muted: Boolean) {
        if (channel == ru.efirnet.app.proto.Proto.CH_SOS) return
        prefs.edit().putBoolean("mute_${channel}_$groupId", muted).apply()
    }

    // ------------------------------------------------------------- список каналов
    /**
     * Убранные из списка каналы. Именно убранные, а не удалённые: подписка
     * на модуле снимается, но переписка остаётся в базе, и канал возвращается
     * из настроек. Настоящее удаление истории — отдельное действие, и путать
     * их нельзя: человек, прячущий «Барахолку» с главного экрана, не ожидает
     * потерять переписку.
     */
    fun hiddenChannels(): Set<Int> =
        (prefs.getStringSet("hidden_ch", emptySet()) ?: emptySet())
            .mapNotNull { it.toIntOrNull() }.toSet()

    fun setChannelHidden(n: Int, hidden: Boolean) {
        // Канал ЧС спрятать нельзя. Это не забота о порядке в списке:
        // человек, убравший тревогу с глаз, узнает о беде последним.
        if (n == ru.efirnet.app.proto.Proto.CH_SOS) return
        val cur = hiddenChannels().toMutableSet()
        if (hidden) cur.add(n) else cur.remove(n)
        prefs.edit().putStringSet("hidden_ch", cur.map { it.toString() }.toSet()).apply()
    }

    fun showAllChannels() {
        prefs.edit().remove("hidden_ch").apply()
    }

    // ------------------------------------------------------------- маяк
    /**
     * Период маяка в секундах, 0 — выключен. Хранится и здесь тоже, чтобы
     * экран настроек показывал выбранное значение до того, как модуль ответит.
     */
    var beaconSec: Int
        get() = prefs.getInt("bcn", 60)
        set(v) = prefs.edit().putInt("bcn", v).apply()

    /** Монотонный счётчик сообщений криптосети: защита от повтора записанного. */
    fun nextCounter(): Int {
        val v = prefs.getInt("ctr", 0) + 1
        prefs.edit().putInt("ctr", v).apply()
        return v
    }

    // ------------------------------------------------------------- ключи переписки
    /**
     * Постоянная пара ключей узла для шифрования личных сообщений.
     * Приватная часть не покидает телефон и лежит в защищённом хранилище.
     */
    fun identityKeyPair(): java.security.KeyPair {
        val stored = prefs.getString("idpriv", null)
        val storedPub = prefs.getString("idpub", null)
        if (stored != null && storedPub != null) {
            val priv = DmCrypto.decodePrivate(android.util.Base64.decode(stored, android.util.Base64.NO_WRAP))
            val pub = DmCrypto.decodePublic(android.util.Base64.decode(storedPub, android.util.Base64.NO_WRAP))
            if (priv != null && pub != null) return java.security.KeyPair(pub, priv)
        }
        val kp = DmCrypto.generateKeyPair()
        prefs.edit()
            .putString("idpriv", android.util.Base64.encodeToString(kp.private.encoded, android.util.Base64.NO_WRAP))
            .putString("idpub", android.util.Base64.encodeToString(DmCrypto.encodePublic(kp.public), android.util.Base64.NO_WRAP))
            .apply()
        return kp
    }

    fun myPublicKeyBytes(): ByteArray = DmCrypto.encodePublic(identityKeyPair().public)

    // ------------------------------------------------------------- чёрный список
    /**
     * Заблокированные узлы. Их сообщения не показываются и не сохраняются.
     * Ретрансляцию это НЕ отключает: пересылкой занимается сам модуль, и отказ
     * переносить чужие пакеты сломал бы сеть для всех остальных, а не только
     * для того, кого вы заблокировали.
     */
    fun blocked(): Set<Int> =
        (prefs.getStringSet("blocked", emptySet()) ?: emptySet())
            .mapNotNull { it.toIntOrNull() }.toSet()

    fun block(nodeId: Int) {
        prefs.edit().putStringSet("blocked", (blocked() + nodeId).map(Int::toString).toSet()).apply()
    }

    fun unblock(nodeId: Int) {
        prefs.edit().putStringSet("blocked", (blocked() - nodeId).map(Int::toString).toSet()).apply()
    }

    fun isBlocked(nodeId: Int): Boolean = nodeId in blocked()

    // ------------------------------------------------------------- каналы
    fun channelPass(ch: Int): String = prefs.getString("chp$ch", "") ?: ""
    fun setChannelPass(ch: Int, pass: String) = prefs.edit().putString("chp$ch", pass).apply()

    // ------------------------------------------------------------- группы
    fun groups(): List<EfirGroup> {
        val raw = prefs.getString("groups", "[]") ?: "[]"
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val name = o.optString("n")
            val pass = o.optString("p")
            if (name.isEmpty()) null
            else EfirGroup(EfirCrypto.groupId(name, pass), name, pass, o.optBoolean("e", true))
        }
    }

    fun addGroup(name: String, passphrase: String, etherOnly: Boolean): EfirGroup {
        val g = EfirGroup(EfirCrypto.groupId(name, passphrase), name, passphrase, etherOnly)
        val list = groups().filter { it.id != g.id } + g
        saveGroups(list)
        return g
    }

    fun removeGroup(id: Int) = saveGroups(groups().filter { it.id != id })

    private fun saveGroups(list: List<EfirGroup>) {
        val arr = JSONArray()
        list.forEach { arr.put(JSONObject().put("n", it.name).put("p", it.passphrase).put("e", it.etherOnly)) }
        prefs.edit().putString("groups", arr.toString()).apply()
    }

    // ------------------------------------------------------------- криптосети
    fun networks(): List<CryptoNetwork> {
        val raw = prefs.getString("nets", "[]") ?: "[]"
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val n = o.optString("n")
            if (n.isEmpty()) null
            else CryptoNetwork(n, o.optString("p"), o.optString("b", "RU-869"), o.optInt("f", 1))
        }
    }

    fun addNetwork(net: CryptoNetwork) {
        val list = networks().filter { it.name != net.name } + net
        val arr = JSONArray()
        list.forEach {
            arr.put(JSONObject().put("n", it.name).put("p", it.passphrase)
                .put("b", it.bandId).put("f", it.freqIndex))
        }
        prefs.edit().putString("nets", arr.toString()).apply()
    }

    fun removeNetwork(name: String) {
        val list = networks().filter { it.name != name }
        val arr = JSONArray()
        list.forEach {
            arr.put(JSONObject().put("n", it.name).put("p", it.passphrase)
                .put("b", it.bandId).put("f", it.freqIndex))
        }
        prefs.edit().putString("nets", arr.toString()).apply()
        if (activeNetwork == name) activeNetwork = null
    }

    /** Активна максимум одна криптосеть: модуль физически не может слушать две частоты. */
    var activeNetwork: String?
        get() = prefs.getString("activeNet", null)
        set(v) = prefs.edit().putString("activeNet", v).apply()

    fun activeNetworkObj(): CryptoNetwork? = activeNetwork?.let { n -> networks().firstOrNull { it.name == n } }

    /** Мастер-ключ считается долго (PBKDF2), поэтому держим его в памяти процесса. */
    private val netKeyCache = HashMap<String, ByteArray>()

    fun networkKey(net: CryptoNetwork): ByteArray = netKeyCache.getOrPut(net.name) {
        EfirCrypto.networkKey(net.name, net.passphrase)
    }

    companion object {
        fun suggestPassphrase(): String = Passphrase.generate(6)
    }
}
