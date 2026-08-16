<?php
// ============================================================================
//  ЭФИРНЕТ — зеркало firmware/include/efirnet_proto.h на PHP.
//  Любое изменение протокола обязано быть повторено здесь и в Kotlin-зеркале,
//  иначе сервер начнёт молча выбрасывать пакеты как «битые».
//  Все многобайтовые поля — little-endian ('V' = uint32 LE, 'v' = uint16 LE).
// ============================================================================
declare(strict_types=1);

const EFIR_MAGIC       = 0xE7;
const EFIR_VERSION     = 0x01;
const EFIR_HDR_SIZE    = 16;
const EFIR_TAIL_SIZE   = 2;
const EFIR_MAX_PAYLOAD = 200;
const EFIR_FRAME_MAX   = EFIR_HDR_SIZE + EFIR_MAX_PAYLOAD + EFIR_TAIL_SIZE;
const EFIR_BROADCAST   = 0xFFFFFFFF;

const EFIR_CH_SYSTEM = 0;
const EFIR_CH_SOS    = 1;
const EFIR_CH_MAX    = 25;
const EFIR_CH_GROUP  = 26;

/**
 * Каналы, которым разрешён выход в интернет. Остальные живут только в эфире:
 * шлюз их наружу не выносит, веб-чат их не показывает, приложение через сервер
 * в них не пишет. Через сеть ходит только то, где это действительно нужно —
 * тревога и координация поиска.
 *
 * Канал 0 служебный: через него идут маяки, без них не построить карту узлов.
 */
const ONLINE_CHANNELS = [EFIR_CH_SYSTEM, EFIR_CH_SOS, 7];

function efirChannelOnline(int $ch): bool {
    return in_array($ch, ONLINE_CHANNELS, true);
}

const EFIR_T_BEACON = 0x0, EFIR_T_TEXT = 0x1, EFIR_T_ACK = 0x2, EFIR_T_NODEINFO = 0x3,
      EFIR_T_CHANINFO = 0x4, EFIR_T_ADMIN = 0x5, EFIR_T_OTA_NOTE = 0x6, EFIR_T_PING = 0x7,
      EFIR_T_PONG = 0x8, EFIR_T_GEO = 0x9, EFIR_T_SOS = 0xA, EFIR_T_RAW = 0xF;

const EFIR_FLAG_ENC = 0x01, EFIR_FLAG_ACK_REQ = 0x02, EFIR_FLAG_GW = 0x04,
      EFIR_FLAG_NORELAY = 0x08, EFIR_FLAG_NOGW = 0x10;

const EFIR_TTL_DEFAULT = 3;

final class EfirPacket
{
    public int    $type    = EFIR_T_TEXT;
    public int    $channel = 2;
    public int    $ttl     = EFIR_TTL_DEFAULT;
    public int    $flags   = 0;
    public int    $src     = 0;
    public int    $dst     = EFIR_BROADCAST;
    public int    $msgId   = 0;
    public int    $hops    = 0;
    public string $payload = '';

    public static function isGroupAddr(int $a): bool {
        return ($a & 0x80000000) !== 0 && $a !== EFIR_BROADCAST;
    }

    /** CRC16-CCITT (0x1021, init 0xFFFF) — тот же алгоритм, что в прошивке. */
    public static function crc16(string $d): int {
        $crc = 0xFFFF;
        $n = strlen($d);
        for ($i = 0; $i < $n; $i++) {
            $crc ^= (ord($d[$i]) << 8);
            for ($b = 0; $b < 8; $b++) {
                $crc = ($crc & 0x8000) ? ((($crc << 1) ^ 0x1021) & 0xFFFF) : (($crc << 1) & 0xFFFF);
            }
        }
        return $crc & 0xFFFF;
    }

    public function serialize(): string {
        $len = strlen($this->payload);
        if ($len > EFIR_MAX_PAYLOAD) {
            throw new InvalidArgumentException('payload длиннее ' . EFIR_MAX_PAYLOAD . ' байт');
        }
        $hdr = pack('CCCCVVvCC',
            EFIR_MAGIC,
            (EFIR_VERSION << 4) | ($this->type & 0x0F),
            $this->channel,
            (($this->ttl & 0x07) << 5) | ($this->flags & 0x1F),
            $this->src,
            $this->dst,
            $this->msgId,
            $len,
            $this->hops
        );
        $body = $hdr . $this->payload;
        return $body . pack('v', self::crc16($body));
    }

    /** Возвращает null, если кадр не наш или битый — исключений тут не бросаем: мусор в эфире норма. */
    public static function parse(string $raw): ?self {
        $n = strlen($raw);
        if ($n < EFIR_HDR_SIZE + EFIR_TAIL_SIZE || $n > EFIR_FRAME_MAX) return null;

        $h = unpack('Cmagic/CverType/Cchannel/CttlFlags/Vsrc/Vdst/vmsgId/Clen/Chops', $raw);
        if ($h['magic'] !== EFIR_MAGIC) return null;
        if (($h['verType'] >> 4) !== EFIR_VERSION) return null;
        if ($h['len'] > EFIR_MAX_PAYLOAD) return null;
        if (EFIR_HDR_SIZE + $h['len'] + EFIR_TAIL_SIZE !== $n) return null;

        $got  = unpack('v', substr($raw, -2))[1];
        $calc = self::crc16(substr($raw, 0, $n - EFIR_TAIL_SIZE));
        if ($got !== $calc) return null;

        $p = new self();
        $p->type    = $h['verType'] & 0x0F;
        $p->channel = $h['channel'];
        $p->ttl     = ($h['ttlFlags'] >> 5) & 0x07;
        $p->flags   = $h['ttlFlags'] & 0x1F;
        $p->src     = $h['src'];
        $p->dst     = $h['dst'];
        $p->msgId   = $h['msgId'];
        $p->hops    = $h['hops'];
        $p->payload = $h['len'] ? substr($raw, EFIR_HDR_SIZE, $h['len']) : '';
        return $p;
    }

    public function isEncrypted(): bool { return ($this->flags & EFIR_FLAG_ENC) !== 0; }

    /** Координата из пакета GEO/SOS: 12 байт в начале нагрузки. */
    public function geo(): ?array {
        if (!in_array($this->type, [EFIR_T_GEO, EFIR_T_SOS], true)) return null;
        if ($this->isEncrypted() || strlen($this->payload) < 12) return null;
        $g = unpack('llat/llon/salt/Cacc/Cage', substr($this->payload, 0, 12));
        return [
            'lat' => $g['lat'] / 1e7,
            'lon' => $g['lon'] / 1e7,
            'alt' => $g['alt'] === -32768 ? null : $g['alt'],
            'acc' => $g['acc'] === 255 ? null : $g['acc'],
            'age' => $g['age'],
        ];
    }

    /** Текстовая часть: у GEO и SOS она идёт после 12 байт координаты. */
    public function text(): string {
        if ($this->isEncrypted()) return '';
        if (in_array($this->type, [EFIR_T_GEO, EFIR_T_SOS], true)) {
            return strlen($this->payload) > 12 ? substr($this->payload, 12) : '';
        }
        return $this->type === EFIR_T_TEXT ? $this->payload : '';
    }

    /** Разбор маяка: батарея, версия, имя и, если есть, позиция. */
    public function beacon(): ?array {
        if ($this->type !== EFIR_T_BEACON || strlen($this->payload) < 4) return null;
        $b = unpack('Cbatt/Cmaj/Cmin/Cflags', substr($this->payload, 0, 4));
        $off = 4;
        $pos = null;
        if ($b['flags'] & 0x01) {
            if (strlen($this->payload) < $off + 12) return null;
            $g = unpack('llat/llon/salt/Cacc/Cage', substr($this->payload, $off, 12));
            $pos = ['lat' => $g['lat'] / 1e7, 'lon' => $g['lon'] / 1e7, 'age' => $g['age']];
            $off += 12;
        }
        $name = '';
        if (strlen($this->payload) > $off) {
            $nl = ord($this->payload[$off]);
            $name = substr($this->payload, $off + 1, $nl);
        }
        return [
            'batt' => $b['batt'],
            'fw'   => $b['maj'] . '.' . $b['min'],
            'name' => $name,
            'pos'  => $pos,
        ];
    }
}
