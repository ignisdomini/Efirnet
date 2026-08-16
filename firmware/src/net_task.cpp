#include "net_task.h"
#include "config.h"
#include "storage.h"
#include "radio_task.h"
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>
#include <mbedtls/base64.h>

// ЭФИРНЕТ — онлайн-контур. Вместо MQTT-брокера обычный HTTPS-поллинг:
// shared-хостинг не даёт держать демоны и открытые порты. Плата за это —
// задержка в единицы секунд вместо сотен миллисекунд. Для чата приемлемо.

static QueueHandle_t qUplink = nullptr;
static volatile bool online  = false;
static char  stateText[16]   = "OFFLINE LoRa";
static uint32_t lastSync = 0, lastTry = 0, lastActivity = 0;

bool        netOnline()    { return online; }
const char *netStateText() { return stateText; }

void netBegin() { qUplink = xQueueCreate(12, sizeof(EfirPacket)); }

void netEnqueueUplink(const EfirPacket &p) {
    if (!qUplink) return;
    const uint8_t flags = EFIR_FLAGS(p.h.ttl_flags);
    if (flags & EFIR_FLAG_NOGW) return;      // «только эфир» — наружу не выпускаем
    if (flags & EFIR_FLAG_GW)   return;      // уже был у шлюза: так рвётся петля LoRa<->сервер
    xQueueSend(qUplink, &p, 0);
}

static String b64(const uint8_t *d, size_t n) {
    size_t out_len = 0;
    uint8_t buf[((EFIR_FRAME_MAX + 2) / 3) * 4 + 8];
    if (mbedtls_base64_encode(buf, sizeof(buf) - 1, &out_len, d, n) != 0) return String();
    buf[out_len] = 0;
    return String((char *)buf);
}

static bool wifiConnect() {
    EfirSettings &s = settings();
    if (!strlen(s.wifi_ssid)) return false;

    WiFi.mode(WIFI_STA);
    WiFi.begin(s.wifi_ssid, s.wifi_pass);
    const uint32_t t0 = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - t0 < WIFI_TIMEOUT_MS)
        vTaskDelay(pdMS_TO_TICKS(200));      // vTaskDelay, а не delay: приём LoRa не должен вставать
    return WiFi.status() == WL_CONNECTED;
}

static bool syncOnce() {
    EfirSettings &s = settings();

    JsonDocument req;
    req["node"]  = s.node_id;
    req["name"]  = s.name;
    req["fw"]    = String(EFIRNET_FW_MAJOR) + "." + String(EFIRNET_FW_MINOR);
    req["token"] = s.token;              // пустой при самой первой синхронизации
    JsonArray arr = req["packets"].to<JsonArray>();

    EfirPacket p;
    uint8_t sent = 0;
    while (sent < 8 && xQueueReceive(qUplink, &p, 0) == pdTRUE) {
        EfirHeader h = p.h;
        h.ttl_flags = EFIR_TTLFLAGS(EFIR_TTL(h.ttl_flags), EFIR_FLAGS(h.ttl_flags) | EFIR_FLAG_GW);
        uint8_t frame[EFIR_FRAME_MAX];
        size_t n = efirSerialize(h, p.payload, frame);
        if (n) { arr.add(b64(frame, n)); sent++; }
    }

    WiFiClientSecure cli;
    // Сертификат не проверяем: на shared-хостинге он меняется вместе с Let's Encrypt,
    // а зашить в прошивку весь путь доверия и обновлять его по воздуху — отдельная история.
    // Содержимое сообщений это не раскрывает: полезная нагрузка уже зашифрована ключом канала.
    cli.setInsecure();

    HTTPClient http;
    http.setTimeout(SYNC_TIMEOUT_MS);
    if (!http.begin(cli, String(s.server) + "/api/sync.php")) return false;
    http.addHeader("Content-Type", "application/json");

    String body; serializeJson(req, body);
    int code = http.POST(body);
    if (code != 200) {
        // 403 значит «токен не тот». Сам себя узел вылечить не может: сброс токена
        // по инициативе клиента открыл бы дорогу подмене. Сбрасывает администратор
        // кнопкой «Забыть узел» — после этого регистрация пройдёт заново.
        if (code == 403) Serial.println("[NET] сервер отклонил токен — забудьте узел в админке");
        http.end();
        return false;
    }

    JsonDocument resp;
    DeserializationError err = deserializeJson(resp, http.getString());
    http.end();
    if (err) return false;

    const char *tok = resp["token"] | "";
    if (tok[0] && strcmp(tok, s.token) != 0) {
        strlcpy(s.token, tok, sizeof(s.token));
        storageSaveSettings();           // токен переживает перезагрузку
    }

    for (JsonVariant v : resp["packets"].as<JsonArray>()) {
        const char *s64 = v;
        uint8_t frame[EFIR_FRAME_MAX];
        size_t  n = 0;
        if (mbedtls_base64_decode(frame, sizeof(frame), &n,
                                  (const uint8_t *)s64, strlen(s64)) != 0) continue;

        EfirPacket in;
        if (!efirParse(frame, n, in)) continue;
        if (in.h.src == settings().node_id) continue;
        if (radioSeen(in.h.src, in.h.msg_id, true)) continue;   // общий дедуп с эфиром

        EfirHeader h = in.h;
        h.ttl_flags = EFIR_TTLFLAGS(EFIR_TTL(h.ttl_flags), EFIR_FLAGS(h.ttl_flags) | EFIR_FLAG_GW);
        uint8_t out[EFIR_FRAME_MAX];
        size_t  m = efirSerialize(h, in.payload, out);
        if (m) radioEnqueueRaw(out, m, efirType(h) == EFIR_T_SOS);

        in.from_radio = false;
        xQueueSend(qUp, &in, 0);                                 // и наверх, телефону
        lastActivity = millis();
    }
    return true;
}

void netTask(void *arg) {
    for (;;) {
        EfirSettings &s = settings();

        if (s.mode == MODE_OFFLINE) {
            if (online) { WiFi.disconnect(true); WiFi.mode(WIFI_OFF); online = false; }
            strlcpy(stateText, "OFFLINE LoRa", sizeof(stateText));
            vTaskDelay(pdMS_TO_TICKS(1000));
            continue;
        }

        if (!online) {
            if (millis() - lastTry < NET_RETRY_MS) {
                strlcpy(stateText, (s.mode == MODE_AUTO) ? "AUTO>OFFLINE" : "WiFi ошибка", sizeof(stateText));
                vTaskDelay(pdMS_TO_TICKS(500));
                continue;
            }
            lastTry = millis();
            strlcpy(stateText, "WiFi...", sizeof(stateText));
            if (wifiConnect() && syncOnce()) {
                online = true;
                strlcpy(stateText, "ONLINE WiFi", sizeof(stateText));
            } else {
                WiFi.disconnect(true); WiFi.mode(WIFI_OFF);
                strlcpy(stateText, (s.mode == MODE_AUTO) ? "AUTO>OFFLINE" : "нет сети", sizeof(stateText));
            }
            continue;
        }

        if (WiFi.status() != WL_CONNECTED) { online = false; continue; }

        // Адаптивный период: в активном чате чаще, в покое реже — это и батарея,
        // и лимиты хостинга на число запросов.
        const uint32_t period = (millis() - lastActivity < 120000UL) ? SYNC_FAST_MS : SYNC_IDLE_MS;
        if (millis() - lastSync >= period) {
            lastSync = millis();
            if (!syncOnce()) online = false;
        }
        vTaskDelay(pdMS_TO_TICKS(200));
    }
}
