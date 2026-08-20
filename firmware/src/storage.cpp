#include "storage.h"
#include "crypto.h"
#include "channels.h"
#include <Preferences.h>
#include <WiFi.h>

static Preferences  prefs;
static EfirSettings s;
static void loadNetwork();          // определена ниже, но нужна уже в storageBegin()
static EfirGroup    groups[GROUPS_MAX];
static uint8_t      groupCount = 0;

EfirSettings &settings() { return s; }

static void loadGroups() {
    groupCount = prefs.getUChar("gcnt", 0);
    if (groupCount > GROUPS_MAX) groupCount = 0;
    size_t need = sizeof(EfirGroup) * groupCount;
    if (need && prefs.isKey("groups") && prefs.getBytesLength("groups") == need)
        prefs.getBytes("groups", groups, need);
    else
        groupCount = 0;
}

static void saveGroups() {
    prefs.putUChar("gcnt", groupCount);
    prefs.putBytes("groups", groups, sizeof(EfirGroup) * groupCount);
}

void storageBegin() {
    prefs.begin("efirnet", false);

    // ID узла — из MAC. Старший бит гасим: пространство 0x8000'0000+ отдано группам.
    uint8_t mac[6];
    WiFi.macAddress(mac);
    s.node_id = (((uint32_t)mac[2] << 24) | ((uint32_t)mac[3] << 16) |
                 ((uint32_t)mac[4] << 8)  |  (uint32_t)mac[5]) & 0x7FFFFFFFu;

    String nm = prefs.isKey("name") ? prefs.getString("name") : String("");
    if (!nm.length()) {
        // Имя «из коробки»: пользователь ничего не вводит, устройство сразу узнаваемо.
        char buf[24];
        snprintf(buf, sizeof(buf), "Узел-%04X", (unsigned)(s.node_id & 0xFFFF));
        nm = buf;
        prefs.putString("name", nm);
    }
    strlcpy(s.name, nm.c_str(), sizeof(s.name));

    s.mode         = prefs.getUChar("mode", MODE_AUTO);
    s.channel      = prefs.getUChar("ch", DEFAULT_CHANNEL);
    s.active_group = prefs.getUInt("agrp", 0);
    s.subs         = prefs.getUInt("subs", DEFAULT_SUBS) | (1UL << EFIR_CH_SOS);  // ЧС не отключается
    s.pos_ts       = 0;

    // isKey() перед чтением — иначе Preferences печатает в лог ошибку на каждый
    // отсутствующий ключ, и первый запуск нового модуля выглядит как поломка.
    if (prefs.isKey("pos") && prefs.getBytesLength("pos") == sizeof(EfirGeo)) {
        prefs.getBytes("pos", &s.pos, sizeof(EfirGeo));
    } else {
        memset(&s.pos, 0, sizeof(EfirGeo));
        s.pos.alt_m = -32768; s.pos.acc_m = 255; s.pos.age_min = 255;
    }

    strlcpy(s.wifi_ssid, prefs.isKey("wssid") ? prefs.getString("wssid").c_str() : "", sizeof(s.wifi_ssid));
    strlcpy(s.wifi_pass, prefs.isKey("wpass") ? prefs.getString("wpass").c_str() : "", sizeof(s.wifi_pass));
    strlcpy(s.server,    prefs.isKey("srv")   ? prefs.getString("srv").c_str()   : DEFAULT_SERVER, sizeof(s.server));
    strlcpy(s.token,     prefs.isKey("tok")   ? prefs.getString("tok").c_str()   : "", sizeof(s.token));
    s.tx_power  = (int8_t)prefs.getChar("pwr", (int8_t)RF_POWER_DBM);
    s.pair_code = prefs.getUInt("paircode", 0);

    loadGroups();
    loadNetwork();
    Serial.printf("[NVS] узел %s (0x%08X), канал %u, групп %u, криптосеть: %s\n",
                  s.name, (unsigned)s.node_id, s.channel, groupCount,
                  network().enabled ? network().name : "нет");
}

void storageSaveSettings() {
    prefs.putString("name", s.name);
    prefs.putUChar("mode", s.mode);
    prefs.putUChar("ch", s.channel);
    prefs.putUInt("agrp", s.active_group);
    prefs.putUInt("subs", s.subs | (1UL << EFIR_CH_SOS));
    prefs.putBytes("pos", &s.pos, sizeof(EfirGeo));
    prefs.putString("wssid", s.wifi_ssid);
    prefs.putString("wpass", s.wifi_pass);
    prefs.putString("srv", s.server);
    prefs.putString("tok", s.token);
    prefs.putChar("pwr", s.tx_power);
    prefs.putUInt("paircode", s.pair_code);
}

// ---------------- каналы ----------------
static String chKey(uint8_t ch) { return String("chp") + String(ch); }

String storageGetChannelPass(uint8_t ch) { return prefs.getString(chKey(ch).c_str(), ""); }

void storageSetChannelPass(uint8_t ch, const String &pass) {
    prefs.putString(chKey(ch).c_str(), pass);
    // Есть ключ — можно подписаться; ключ убрали — подписка бессмысленна.
    if (pass.length()) s.subs |=  (1UL << ch);
    else               s.subs &= ~(1UL << ch);
    storageSaveSettings();
}

bool storageChannelKey(uint8_t ch, uint8_t key[16]) {
    if (ch > EFIR_CH_MAX) return false;
    if (!(channelFlags(ch) & CH_F_ENC)) return false;      // открытый канал не шифруется
    String p = storageGetChannelPass(ch);
    if (!p.length()) return false;
    efirDeriveChannelKey(ch, p.c_str(), key);
    return true;
}

// ---------------- приватные группы ----------------
uint8_t    storageGroupCount()            { return groupCount; }
EfirGroup *storageGroupAt(uint8_t i)      { return (i < groupCount) ? &groups[i] : nullptr; }

EfirGroup *storageGroupById(uint32_t id) {
    for (uint8_t i = 0; i < groupCount; i++)
        if (groups[i].id == id) return &groups[i];
    return nullptr;
}

bool storageGroupAdd(const char *name, const char *passphrase, bool ether_only) {
    uint32_t id; uint8_t key[16];
    efirDeriveGroup(name, passphrase, &id, key);

    EfirGroup *g = storageGroupById(id);            // повторный вход в ту же группу — не дубль
    if (!g) {
        if (groupCount >= GROUPS_MAX) return false; // плата помнит только GROUPS_MAX; телефон — сколько угодно
        g = &groups[groupCount++];
    }
    g->id = id;
    memcpy(g->key, key, 16);
    strlcpy(g->name, name, GROUP_NAME_MAX);
    g->flags = ether_only ? 0x01 : 0x00;
    saveGroups();
    return true;
}

bool storageGroupDel(uint32_t id) {
    for (uint8_t i = 0; i < groupCount; i++) {
        if (groups[i].id != id) continue;
        for (uint8_t j = i; j + 1 < groupCount; j++) groups[j] = groups[j + 1];
        groupCount--;
        saveGroups();
        if (s.active_group == id) { s.active_group = 0; s.channel = DEFAULT_CHANNEL; storageSaveSettings(); }
        return true;
    }
    return false;
}

// ---------------- криптосеть ----------------
static EfirNetwork net;
static void saveNetwork();

EfirNetwork &network() { return net; }

// Счётчик сообщений криптосети живёт в двух видах. В NVS лежит ВЕРХНЯЯ ГРАНИЦА —
// номер, до которого мы вправе считать, не обращаясь к флешу. Фактический номер
// живёт только в оперативной памяти и всегда меньше границы.
//
// Разница принципиальная, а не бухгалтерская. AES-GCM строит одноразовое число
// (nonce) из этого счётчика. Повтор nonce с тем же ключом — не «мелкая
// неаккуратность»: он раскрывает ключевой поток для всех записанных ранее
// пакетов и подрывает саму проверку подлинности. Если сохранять в NVS уже
// израсходованный номер, то после пропадания питания плата продолжит с него
// же — и повторит выданные ранее номера. Резервируя вперёд, мы гарантируем,
// что записанное во флеш значение НИКОГДА не меньше фактически выданного.
static uint32_t counterUsed = 0;

static void loadNetwork() {
    memset(&net, 0, sizeof(net));
    if (prefs.isKey("net") && prefs.getBytesLength("net") == sizeof(EfirNetwork)) {
        prefs.getBytes("net", &net, sizeof(EfirNetwork));
    }
    // Прыжок вперёд при каждом запуске. Он же закрывает переход со старой прошивки,
    // где во флеш попадал израсходованный номер, а не граница: там до NET_COUNTER_RESERVE
    // номеров могли остаться выданными, но незаписанными.
    if (net.enabled) {
        net.counter += NET_COUNTER_RESERVE;
        saveNetwork();
    }
    counterUsed = net.counter;
}

static void saveNetwork() { prefs.putBytes("net", &net, sizeof(EfirNetwork)); }

bool storageNetworkSet(const char *name, const char *passphrase, float freqMhz, int8_t powerDbm) {
    if (!name || !*name) return false;
    Serial.println("[NET] считаю мастер-ключ (PBKDF2, это займёт ~1.5 с)…");
    const uint32_t t0 = millis();

    uint8_t key[32];
    efirNetworkKey(name, passphrase, key);

    // Счётчик обнуляется только вместе с ключом. Если человек вводит те же имя
    // и фразу — например, вернулся в свою сеть после выхода в общую, — ключ
    // выходит прежний, и начинать нумерацию заново нельзя: пара «ключ + номер»
    // повторилась бы, а это ровно то одноразовое число, которое повторять нельзя.
    // Сравниваем именно ключ, а не флаг включения: выход в общую сеть его гасит,
    // но ключ в NVS остаётся, и возврат в ту же сеть — самый вероятный сценарий.
    const bool sameKey = memcmp(net.key, key, sizeof(key)) == 0;
    const uint32_t keepCounter = sameKey ? net.counter + NET_COUNTER_RESERVE : 0;

    memset(&net, 0, sizeof(net));
    strlcpy(net.name, name, NET_NAME_MAX);
    memcpy(net.key, key, sizeof(key));
    net.syncword  = efirNetworkSyncword(net.key);
    net.freq_mhz  = freqMhz;
    net.power_dbm = powerDbm;
    net.counter   = keepCounter;
    counterUsed   = keepCounter;
    net.enabled   = true;
    saveNetwork();

    Serial.printf("[NET] сеть «%s»: %.3f МГц, syncword 0x%04X, ключ за %lu мс\n",
                  net.name, net.freq_mhz, net.syncword, (unsigned long)(millis() - t0));
    return true;
}

void storageNetworkOff() {
    net.enabled = false;
    saveNetwork();
}

uint32_t storageNextCounter() {
    // Кончилась зарезервированная сотня — резервируем следующую. Во флеш уходит
    // граница, до которой можно считать, а не текущий номер. Запись выходит одна
    // на сотню сообщений, как и раньше: NVS живёт ограниченное число циклов.
    if (counterUsed >= net.counter) {
        net.counter = counterUsed + NET_COUNTER_RESERVE;
        saveNetwork();
    }
    return ++counterUsed;
}

void storageFactoryReset() {
    prefs.clear();
    groupCount = 0;
    ESP.restart();
}
