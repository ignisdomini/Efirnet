package ru.efirnet.app.proto

/** Зеркало firmware/include/channels.h. Эмодзи живут только здесь: OLED их не рисует. */
data class ChannelDef(
    val n: Int,
    val icon: String,
    val title: String,
    val encrypted: Boolean = false,
    val noRelay: Boolean = false,
    val locked: Boolean = false,
    val hidden: Boolean = false,
    /**
     * Канал ходит через интернет. Таких всего два — тревога и координация поиска.
     * Остальные живут только в эфире: шлюзы их наружу не выносят, сервер их не видит,
     * и читать их можно только рядом с модулем.
     */
    val online: Boolean = false,
)

object Channels {
    val ALL = listOf(
        ChannelDef(1, "🆘", "ЧС и тревога", locked = true, online = true),
        ChannelDef(2, "💬", "Общий"),
        ChannelDef(3, "📍", "Рядом", noRelay = true),
        ChannelDef(4, "🥾", "Туризм и походы"),
        ChannelDef(5, "🎣", "Охота и рыбалка"),
        ChannelDef(6, "🌦", "Погода"),
        ChannelDef(7, "🔦", "Поиск и спасение", online = true),
        ChannelDef(8, "⛑", "Медицина"),
        ChannelDef(9, "🚗", "Дороги и транспорт"),
        ChannelDef(10, "📻", "Радиолюбители"),
        ChannelDef(11, "🛒", "Барахолка"),
        ChannelDef(12, "👨‍👩‍👧", "Семья", encrypted = true),
        ChannelDef(13, "🏡", "Дача и СНТ", encrypted = true),
        ChannelDef(14, "🏗", "Объект и вахта", encrypted = true),
        ChannelDef(15, "🚜", "Ферма"),
        ChannelDef(16, "⛰", "Горы"),
        ChannelDef(17, "🌊", "Море и реки"),
        ChannelDef(18, "🏕", "Экспедиции", encrypted = true),
        ChannelDef(19, "🛻", "Оффроуд"),
        ChannelDef(20, "🚁", "Дроны и RC"),
        ChannelDef(21, "🎯", "Игры и страйкбол"),
        ChannelDef(22, "🏫", "Школа и дети", encrypted = true),
        ChannelDef(23, "🐾", "Поиск животных"),
        ChannelDef(24, "🛠", "Поддержка"),
        ChannelDef(25, "🧪", "Тест и отладка", hidden = true),
    )

    fun byNumber(n: Int): ChannelDef? = ALL.firstOrNull { it.n == n }

    fun title(n: Int): String = byNumber(n)?.title ?: when (n) {
        Proto.CH_GROUP -> "Группа"
        Proto.CH_DM -> "Личное сообщение"
        else -> "Канал $n"
    }

    fun icon(n: Int): String = byNumber(n)?.icon ?: when (n) {
        Proto.CH_DM -> "✉️"
        else -> "🔐"
    }
}

/**
 * Разрешённые частоты для криптосетей. Свободного ввода нет намеренно:
 * так проще случайно выйти за пределы разрешённого диапазона.
 */
data class BandPreset(
    val id: String,
    val title: String,
    val freqs: List<Double>,
    val powerDbm: Int,
    val note: String,
    val needs433Chip: Boolean = false,
)

object Bands {
    /**
     * Для устройств малого радиуса действия в России открыт участок
     * 868.7–869.2 МГц. Других диапазонов в списке нет: пресеты и существуют
     * затем, чтобы за пределы разрешённого было не выйти по неосторожности.
     *
     * Полоса сигнала 125 кГц, значит несущая занимает ±62.5 кГц. Три частоты
     * разнесены на 175 кГц — соседние криптосети не залезают друг на друга, —
     * и крайние отстоят от границ участка на 75 кГц запаса.
     */
    const val RU_MIN_MHZ = 868.7
    const val RU_MAX_MHZ = 869.2
    const val RU_DEFAULT_MHZ = 868.95   // центр участка: наибольший запас до обеих границ

    val ALL = listOf(
        BandPreset(
            "RU-869", "RU 868.7–869.2 · основной",
            listOf(868.775, RU_DEFAULT_MHZ, 869.125), 14,
            "25 мВт, скважность 10% — единственный разрешённый участок в РФ",
        ),
    )

    fun byId(id: String): BandPreset = ALL.firstOrNull { it.id == id } ?: ALL.first()

    /** Влезает ли занятая полоса (несущая ±BW/2) в разрешённый участок. */
    fun allowed(freqMhz: Double, bwKhz: Double = 125.0): Boolean {
        val half = bwKhz / 2000.0
        return freqMhz - half >= RU_MIN_MHZ && freqMhz + half <= RU_MAX_MHZ
    }
}
