package ru.efirnet.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import ru.efirnet.app.data.EfirRepository
import ru.efirnet.app.data.MessageEntity
import ru.efirnet.app.proto.Channels
import ru.efirnet.app.proto.Proto

/**
 * Держит связь с модулем в фоне.
 *
 * Без переднего плана Android убивает процесс через несколько минут, и сообщения
 * перестают приходить с погашенным экраном — для приложения, которое должно
 * доставить тревогу, это неприемлемо. Постоянное уведомление здесь не назойливость,
 * а единственный способ остаться в живых.
 */
class EfirService : LifecycleService() {

    private val channelId = "efirnet_link"
    private val msgChannelId = "efirnet_messages"
    private val sosChannelId = "efirnet_sos"

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(1, buildNotification("Модуль не подключён", false))

        val repo = EfirRepository.get(this)

        // Уведомления о сообщениях. Без них приложение бесполезно с погашенным
        // экраном: человек узнаёт о тревоге, только когда сам откроет чат.
        lifecycleScope.launch {
            repo.incoming.collect { m ->
                val sameThreadOpen = repo.appVisible &&
                    repo.openThread == (m.channel to m.groupId)
                val isSos = m.type == Proto.T_SOS
                // Тревога показывается всегда, даже если этот чат открыт:
                // её нельзя пропустить из-за того, что человек смотрел в экран.
                if (sameThreadOpen && !isSos) return@collect
                // Приглушённый разговор молчит, но продолжает копиться: человек
                // увидит счётчик, когда откроет приложение сам. Тревоги это
                // не касается — её приглушить нельзя в принципе.
                if (!isSos && repo.store.isMuted(m.channel, m.groupId)) return@collect

                val who = repo.nodes.byId(m.src)?.name?.takeIf { it.isNotEmpty() }
                    ?: "%08X".format(m.src)
                notifyMessage(m, who, isSos)
            }
        }

        lifecycleScope.launch {
            repo.status.collect { st ->
                val text = if (st.connected) {
                    "${st.name.ifEmpty { "Модуль" }} · батарея ${st.battery}% · соседей ${st.neighbors}"
                } else {
                    "Модуль не подключён"
                }
                val mgr = getSystemService(NotificationManager::class.java)
                mgr.notify(1, buildNotification(text, st.connected))
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        return START_STICKY
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = getSystemService(NotificationManager::class.java)

        mgr.createNotificationChannel(
            NotificationChannel(channelId, "Связь с модулем", NotificationManager.IMPORTANCE_LOW)
                .apply { description = "Постоянное соединение с модулем чрезвычайной связи" }
        )
        mgr.createNotificationChannel(
            NotificationChannel(msgChannelId, "Сообщения", NotificationManager.IMPORTANCE_HIGH)
                .apply { description = "Новые сообщения в каналах и личной переписке" }
        )
        // Тревога — отдельный канал с максимальной важностью: человек должен
        // услышать её, даже когда остальные уведомления приглушены.
        mgr.createNotificationChannel(
            NotificationChannel(sosChannelId, "Тревога ЧС", NotificationManager.IMPORTANCE_HIGH)
                .apply {
                    description = "Сигналы бедствия из канала «ЧС и тревога»"
                    enableVibration(true)
                    vibrationPattern = longArrayOf(0, 400, 200, 400, 200, 600)
                    setBypassDnd(true)
                }
        )
    }

    /** Уведомление о новом сообщении. Отдельный идентификатор на разговор,
     *  чтобы сообщения из разных чатов не затирали друг друга. */
    private fun notifyMessage(m: MessageEntity, who: String, isSos: Boolean) {
        val pi = PendingIntent.getActivity(
            this, m.channel * 1000 + m.groupId.hashCode() % 1000,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val where = when (m.channel) {
            Proto.CH_DM -> "Личное сообщение"
            Proto.CH_GROUP -> "Приватная группа"
            else -> Channels.title(m.channel)
        }
        val body = when {
            isSos -> "🆘 ТРЕВОГА от $who" + (if (m.text.isNotEmpty()) ": ${m.text}" else "")
            !m.readable -> "$who: зашифровано"
            m.lat != null -> "$who прислал координаты"
            else -> "$who: ${m.text}"
        }

        val n = NotificationCompat.Builder(this, if (isSos) sosChannelId else msgChannelId)
            .setContentTitle(if (isSos) "ЭФИРНЕТ · ТРЕВОГА" else "ЭФИРНЕТ · $where")
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setCategory(if (isSos) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()

        val id = if (isSos) 900 else (1000 + m.channel * 31 + (m.groupId and 0xFF))
        getSystemService(NotificationManager::class.java).notify(id, n)
    }

    private fun buildNotification(text: String, connected: Boolean): android.app.Notification {
        val pi = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, channelId)
            .setContentTitle("ЭФИРНЕТ")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(pi)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }
}
