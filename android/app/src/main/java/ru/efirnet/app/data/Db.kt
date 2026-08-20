package ru.efirnet.app.data

import android.content.Context
import androidx.room.*
import kotlinx.coroutines.flow.Flow

/** Статус доставки — то, что в мессенджере показывается галочками. */
enum class Delivery {
    PENDING, SENT_AIR, ACKED, FAILED,
    /** Осталось от прежнего онлайн-контура: в старой переписке такие записи есть. */
    ONLINE,
}

@Entity(
    tableName = "messages",
    indices = [Index(value = ["channel", "id"]), Index(value = ["src", "msgId"], unique = true)],
)
data class MessageEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val channel: Int,
    val groupId: Int = 0,           // если канал 26 — адрес приватной группы
    val src: Int,
    val dst: Int,
    val type: Int,
    val msgId: Int,
    val hops: Int = 0,
    val text: String = "",
    val encrypted: Boolean = false,
    val readable: Boolean = true,   // false — ключа нет, содержимое недоступно
    val lat: Double? = null,
    val lon: Double? = null,
    val accM: Int? = null,
    val rssi: Int = 0,
    val snr: Float = 0f,
    val mine: Boolean = false,
    val delivery: Delivery = Delivery.PENDING,
    val ts: Long = System.currentTimeMillis(),
)

@Entity(tableName = "nodes")
data class NodeEntity(
    @PrimaryKey val id: Int,
    val name: String = "",
    val battery: Int = 0,
    val rssi: Int = 0,
    val snr: Float = 0f,
    val fw: String = "",
    val lat: Double? = null,
    val lon: Double? = null,
    val lastSeen: Long = System.currentTimeMillis(),
    /** Публичный ключ узла для шифрования личных сообщений. Приходит в эфире открыто. */
    val pubKey: ByteArray? = null,
) {
    // ByteArray ломает автоматические equals/hashCode — переопределяем по идентификатору.
    override fun equals(other: Any?): Boolean = other is NodeEntity && other.id == id &&
        other.lastSeen == lastSeen && other.battery == battery
    override fun hashCode(): Int = id
}

@Dao
interface MessageDao {
    @Query("SELECT * FROM messages WHERE channel = :ch AND groupId = :grp ORDER BY ts ASC LIMIT 500")
    fun byChannel(ch: Int, grp: Int = 0): Flow<List<MessageEntity>>

    @Query("SELECT * FROM messages WHERE channel = :ch AND groupId = :grp ORDER BY ts DESC LIMIT 1")
    fun lastOf(ch: Int, grp: Int = 0): Flow<MessageEntity?>

    @Query("SELECT COUNT(*) FROM messages WHERE channel = :ch AND groupId = :grp AND ts > :since AND mine = 0")
    fun unreadCount(ch: Int, grp: Int, since: Long): Flow<Int>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insert(m: MessageEntity): Long

    @Query("UPDATE messages SET delivery = :d WHERE src = :src AND msgId = :msgId")
    suspend fun setDelivery(src: Int, msgId: Int, d: Delivery)

    @Query("SELECT * FROM messages WHERE type = 10 ORDER BY ts DESC LIMIT 20")
    fun alarms(): Flow<List<MessageEntity>>

    @Query("DELETE FROM messages WHERE channel = :ch AND groupId = :grp")
    suspend fun clear(ch: Int, grp: Int)

    /** Список личных переписок: по одной строке на собеседника, с последним сообщением. */
    @Query(
        """
        SELECT m.* FROM messages m
        WHERE m.channel = 27 AND m.id IN (
            SELECT MAX(id) FROM messages WHERE channel = 27 GROUP BY groupId
        )
        ORDER BY m.ts DESC
        """
    )
    fun dmThreads(): Flow<List<MessageEntity>>

    @Query("DELETE FROM messages WHERE src = :nodeId AND mine = 0")
    suspend fun purgeFrom(nodeId: Int)

    /**
     * Последнее сообщение каждого чата — для подписи в списке каналов.
     * MAX(ts) с «голыми» колонками в SQLite берёт значения именно из той строки,
     * где найден максимум; на других СУБД так делать нельзя, но Room — это SQLite.
     */
    @Query("SELECT channel, groupId, MAX(ts) AS ts, text, mine, readable FROM messages GROUP BY channel, groupId")
    fun lastPerChat(): Flow<List<ChatBrief>>

    /**
     * Свежие чужие сообщения одним запросом. Порог общий и заведомо ранний —
     * точное «прочитано» у каждого чата своё, и разделить их дешевле в коде,
     * чем городить подзапрос на каждый из двадцати пяти каналов.
     */
    @Query("SELECT channel, groupId, ts FROM messages WHERE mine = 0 AND ts > :cutoff")
    fun incomingSince(cutoff: Long): Flow<List<IncomingStamp>>
}

/** Проекция для списка чатов: сама сущность сообщения тут избыточна. */
data class ChatBrief(
    val channel: Int,
    val groupId: Int,
    val ts: Long,
    val text: String,
    val mine: Boolean,
    val readable: Boolean,
)

data class IncomingStamp(val channel: Int, val groupId: Int, val ts: Long)

@Dao
interface NodeDao {
    @Query("SELECT * FROM nodes ORDER BY lastSeen DESC")
    fun all(): Flow<List<NodeEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(n: NodeEntity)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIfAbsent(n: NodeEntity)

    /**
     * Обновление по маяку — точечное, а не заменой всей строки.
     *
     * Замена строки затирала публичный ключ узла: он приходит отдельным пакетом,
     * а в свежесобранной записи это поле пустое. Ключ жил до первого маяка,
     * то есть меньше минуты, и переписка «то работала, то нет».
     */
    @Query(
        """
        UPDATE nodes SET
            name = CASE WHEN :name != '' THEN :name ELSE name END,
            battery = :battery, rssi = :rssi, snr = :snr, fw = :fw,
            lat = COALESCE(:lat, lat), lon = COALESCE(:lon, lon),
            lastSeen = :lastSeen
        WHERE id = :id
        """
    )
    suspend fun updateFromBeacon(
        id: Int, name: String, battery: Int, rssi: Int, snr: Float,
        fw: String, lat: Double?, lon: Double?, lastSeen: Long,
    )

    @Query("SELECT * FROM nodes WHERE id = :id")
    suspend fun byId(id: Int): NodeEntity?

    /** Ключ приходит отдельно от маяка, поэтому обновляем его точечно. */
    @Query("UPDATE nodes SET pubKey = :key WHERE id = :id")
    suspend fun setPubKey(id: Int, key: ByteArray)

    @Query("DELETE FROM nodes WHERE id = :id")
    suspend fun forget(id: Int)
}

class Converters {
    @TypeConverter fun toDelivery(v: String): Delivery = runCatching { Delivery.valueOf(v) }.getOrDefault(Delivery.PENDING)
    @TypeConverter fun fromDelivery(d: Delivery): String = d.name
}

@Database(entities = [MessageEntity::class, NodeEntity::class], version = 2, exportSchema = false)
@TypeConverters(Converters::class)
abstract class AppDb : RoomDatabase() {
    abstract fun messages(): MessageDao
    abstract fun nodes(): NodeDao

    companion object {
        @Volatile private var instance: AppDb? = null
        fun get(ctx: Context): AppDb = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(ctx.applicationContext, AppDb::class.java, "efirnet.db")
                .fallbackToDestructiveMigration()
                .build().also { instance = it }
        }
    }
}
