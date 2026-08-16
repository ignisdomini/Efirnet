package ru.efirnet.app.net

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.net.HttpURLConnection
import java.net.URL

/** Сообщение, пришедшее через сервер. */
data class OnlineMessage(
    val id: Long,
    val src: Int,
    val name: String,
    val text: String,
    val type: Int,
    val hops: Int,
    val ts: Long,
    val encrypted: Boolean,
    val fromWeb: Boolean,
    val lat: Double?,
    val lon: Double?,
)

data class PollResult(val messages: List<OnlineMessage>, val last: Long, val budgetSec: Int)

/**
 * Клиент онлайн-контура. Тот же HTTPS-поллинг, что у модуля: на shared-хостинге
 * нельзя держать брокер и открытые порты, поэтому никаких сокетов — только запросы.
 *
 * Намеренно на HttpURLConnection, без OkHttp: ради двух запросов тянуть в APK
 * ещё полтора мегабайта незачем.
 */
class OnlineClient(@Volatile var baseUrl: String) {

    /**
     * Длинный опрос. Сервер держит соединение до 20 секунд и сам сообщает,
     * сколько он готов ждать: если хостинг режет время выполнения, цикл подстроится.
     */
    suspend fun poll(channel: Int, since: Long, wait: Boolean): PollResult? = withContext(Dispatchers.IO) {
        val url = "${baseUrl.trimEnd('/')}/api/poll.php?ch=$channel&since=$since" + if (wait) "&wait=1" else ""
        val json = get(url, readTimeoutMs = if (wait) 30_000 else 10_000) ?: return@withContext null
        val root = runCatching { JSONObject(json) }.getOrNull() ?: return@withContext null
        if (!root.optBoolean("ok")) return@withContext null

        val arr: JSONArray = root.optJSONArray("messages") ?: JSONArray()
        val list = ArrayList<OnlineMessage>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            list += OnlineMessage(
                id = o.optLong("id"),
                src = o.optInt("src"),
                name = o.optString("name"),
                text = o.optString("text"),
                type = o.optInt("type"),
                hops = o.optInt("hops"),
                ts = o.optLong("ts") * 1000L,
                encrypted = o.optBoolean("enc"),
                fromWeb = o.optBoolean("web"),
                lat = if (o.has("lat")) o.optDouble("lat") else null,
                lon = if (o.has("lon")) o.optDouble("lon") else null,
            )
        }
        PollResult(list, root.optLong("last", since), root.optInt("budget", 20))
    }

    /** Возвращает выданный сервером идентификатор или текст ошибки. */
    suspend fun send(channel: Int, text: String, nick: String, who: Int): Result<Int> =
        withContext(Dispatchers.IO) {
            val body = JSONObject()
                .put("ch", channel).put("text", text).put("nick", nick).put("who", who)
                .toString()
            val (code, resp) = post("${baseUrl.trimEnd('/')}/api/send.php", body)
                ?: return@withContext Result.failure(Exception("нет связи с сервером"))
            val o = runCatching { JSONObject(resp) }.getOrNull()
                ?: return@withContext Result.failure(Exception("сервер ответил непонятно"))
            if (o.optBoolean("ok")) Result.success(o.optInt("who", who))
            else Result.failure(Exception(o.optString("err", "ошибка $code")))
        }

    /** Быстрая проверка доступности сервера — для индикатора в настройках. */
    suspend fun ping(): Boolean = poll(2, Long.MAX_VALUE / 2, false) != null

    // ------------------------------------------------------------------ транспорт
    private fun get(url: String, readTimeoutMs: Int): String? = runCatching {
        (URL(url).openConnection() as HttpURLConnection).run {
            requestMethod = "GET"
            connectTimeout = 10_000
            readTimeout = readTimeoutMs
            setRequestProperty("Accept", "application/json")
            inputStream.bufferedReader().use(BufferedReader::readText).also { disconnect() }
        }
    }.getOrNull()

    private fun post(url: String, body: String): Pair<Int, String>? = runCatching {
        (URL(url).openConnection() as HttpURLConnection).run {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 15_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            // Ошибки 4xx приходят в errorStream, но текст ошибки нам нужен: в нём
            // объяснение для пользователя — «шифрованный канал», «слишком часто».
            val stream = if (responseCode in 200..299) inputStream else errorStream
            val text = stream?.bufferedReader()?.use(BufferedReader::readText) ?: ""
            (responseCode to text).also { disconnect() }
        }
    }.getOrNull()
}
