#include "crypto.h"
#include "config.h"
#include <mbedtls/aes.h>
#include <mbedtls/gcm.h>
#include <mbedtls/sha256.h>
#include <mbedtls/md.h>
#include <mbedtls/pkcs5.h>

// Односоставные вызовы mbedtls специально: в ESP-IDF 4.x и 5.x потоковые функции
// назывались по-разному (..._ret), а mbedtls_sha256() есть в обеих версиях.
static void sha256(const String &in, uint8_t out[32]) {
    mbedtls_sha256((const unsigned char *)in.c_str(), in.length(), out, 0);
}

void efirDeriveChannelKey(uint8_t channel, const char *passphrase, uint8_t key[16]) {
    uint8_t h[32];
    sha256(String("EFIRNET/1|") + String(channel) + "|" + String(passphrase ? passphrase : ""), h);
    memcpy(key, h, 16);
}

void efirDeriveGroup(const char *name, const char *passphrase,
                     uint32_t *group_id, uint8_t key[16]) {
    const String n = String(name ? name : "");
    const String p = String(passphrase ? passphrase : "");
    uint8_t h[32];

    // Разные префиксы у идентификатора и ключа: одна парольная фраза не должна
    // в двух ролях давать связанные значения.
    sha256("EFIRNET/GRP|" + n + "|" + p, h);
    uint32_t id = ((uint32_t)h[0]) | ((uint32_t)h[1] << 8) | ((uint32_t)h[2] << 16) | ((uint32_t)h[3] << 24);
    *group_id = id | 0x80000000u;                 // старший бит = адрес группы
    if (*group_id == EFIR_BROADCAST) *group_id = 0x80000000u;  // вырожденный случай

    sha256("EFIRNET/GKY|" + n + "|" + p, h);
    memcpy(key, h, 16);
}

void efirCrypt(const uint8_t key[16], const EfirHeader &h, uint8_t *data, size_t len) {
    if (!len) return;
    uint8_t nonce[16] = {0};
    memcpy(nonce + 0, &h.src, 4);
    memcpy(nonce + 4, &h.msg_id, 2);
    nonce[6] = h.channel;
    memcpy(nonce + 7, &h.dst, 4);   // dst разводит потоки разных групп на канале 26

    uint8_t stream_block[16] = {0};
    size_t  nc_off = 0;

    mbedtls_aes_context ctx;
    mbedtls_aes_init(&ctx);
    mbedtls_aes_setkey_enc(&ctx, key, 128);       // CTR всегда использует режим шифрования
    mbedtls_aes_crypt_ctr(&ctx, len, &nc_off, nonce, stream_block, data, data);
    mbedtls_aes_free(&ctx);
}

void efirHmac8(const uint8_t key[16], const uint8_t *data, size_t len, uint8_t out[8]) {
    uint8_t full[32];
    const mbedtls_md_info_t *info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    mbedtls_md_hmac(info, key, 16, data, len, full);
    memcpy(out, full, 8);
}

// ============================================================================
//  Криптосети: AES-256-GCM и тяжёлый вывод ключа
// ============================================================================

void efirNetworkKey(const char *name, const char *passphrase, uint8_t key32[32]) {
    String salt = String("EFIRNET/NET|") + String(name ? name : "");
    const mbedtls_md_info_t *info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);

    mbedtls_md_context_t ctx;
    mbedtls_md_init(&ctx);
    mbedtls_md_setup(&ctx, info, 1);          // 1 = режим HMAC
    mbedtls_pkcs5_pbkdf2_hmac(&ctx,
        (const unsigned char *)(passphrase ? passphrase : ""), strlen(passphrase ? passphrase : ""),
        (const unsigned char *)salt.c_str(), salt.length(),
        EFIR_PBKDF2_ITERS, 32, key32);
    mbedtls_md_free(&ctx);
}

static void hkdfLike(const uint8_t net[32], const String &info, uint8_t out32[32]) {
    const mbedtls_md_info_t *md = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
    mbedtls_md_hmac(md, net, 32, (const unsigned char *)info.c_str(), info.length(), out32);
}

void efirNetworkChannelKey(const uint8_t net[32], uint8_t channel, const char *pass, uint8_t out32[32]) {
    hkdfLike(net, String("CH|") + String(channel) + "|" + String(pass ? pass : ""), out32);
}

void efirNetworkGroupKey(const uint8_t net[32], const char *name, const char *pass, uint8_t out32[32]) {
    hkdfLike(net, String("GRP|") + String(name ? name : "") + "|" + String(pass ? pass : ""), out32);
}

uint16_t efirNetworkSyncword(const uint8_t net[32]) {
    return (uint16_t)((net[0] << 8) | net[1]);
}

// nonce (12 Б) = src(4) | счётчик(4) | канал(1) | младшие 3 байта dst.
// Счётчик здесь ключевой: msg_id шириной 16 бит переполнился бы и повторил nonce,
// а повтор nonce в GCM раскрывает ключевой поток.
static void gcmNonce(const EfirHeader &h, uint32_t counter, uint8_t nonce[12]) {
    memcpy(nonce + 0, &h.src, 4);
    memcpy(nonce + 4, &counter, 4);
    nonce[8]  = h.channel;
    nonce[9]  = (uint8_t)(h.dst & 0xFF);
    nonce[10] = (uint8_t)((h.dst >> 8) & 0xFF);
    nonce[11] = (uint8_t)((h.dst >> 16) & 0xFF);
}

size_t efirSealGcm(const uint8_t key32[32], const EfirHeader &h, uint32_t counter,
                   const uint8_t *plain, size_t len, uint8_t *out, size_t outCap) {
    if (outCap < EFIR_GCM_CTR + len + EFIR_GCM_TAG) return 0;

    uint8_t nonce[12];
    gcmNonce(h, counter, nonce);

    mbedtls_gcm_context gcm;
    mbedtls_gcm_init(&gcm);
    if (mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, key32, 256) != 0) {
        mbedtls_gcm_free(&gcm);
        return 0;
    }
    memcpy(out, &counter, EFIR_GCM_CTR);
    int rc = mbedtls_gcm_crypt_and_tag(&gcm, MBEDTLS_GCM_ENCRYPT, len,
                                       nonce, sizeof(nonce), nullptr, 0,
                                       plain, out + EFIR_GCM_CTR,
                                       EFIR_GCM_TAG, out + EFIR_GCM_CTR + len);
    mbedtls_gcm_free(&gcm);
    return (rc == 0) ? (EFIR_GCM_CTR + len + EFIR_GCM_TAG) : 0;
}

int efirOpenGcm(const uint8_t key32[32], const EfirHeader &h,
                const uint8_t *sealed, size_t len, uint8_t *out, uint32_t *counterOut) {
    if (len < EFIR_GCM_CTR + EFIR_GCM_TAG) return -1;

    uint32_t counter;
    memcpy(&counter, sealed, EFIR_GCM_CTR);
    const size_t ctLen = len - EFIR_GCM_CTR - EFIR_GCM_TAG;

    uint8_t nonce[12];
    gcmNonce(h, counter, nonce);

    mbedtls_gcm_context gcm;
    mbedtls_gcm_init(&gcm);
    if (mbedtls_gcm_setkey(&gcm, MBEDTLS_CIPHER_ID_AES, key32, 256) != 0) {
        mbedtls_gcm_free(&gcm);
        return -1;
    }
    int rc = mbedtls_gcm_auth_decrypt(&gcm, ctLen, nonce, sizeof(nonce), nullptr, 0,
                                      sealed + EFIR_GCM_CTR + ctLen, EFIR_GCM_TAG,
                                      sealed + EFIR_GCM_CTR, out);
    mbedtls_gcm_free(&gcm);
    if (rc != 0) return -1;                 // тег не сошёлся: подделка или чужой ключ
    if (counterOut) *counterOut = counter;
    return (int)ctLen;
}
