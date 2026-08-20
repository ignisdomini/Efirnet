<?php
// ЭФИРНЕТ — досыпает в уже опубликованные таблицы строку про новую плату.
//
// Список моделей на сайте живёт в блоке specs, то есть в массиве строк, а не
// в сплошном тексте. Заменой подстроки такую строку не добавить, поэтому здесь
// отдельный шаг: найти таблицу по её заголовку и вставить строку на нужное место.
//
//   php tools/sync_boards.php          — показать, что изменится
//   php tools/sync_boards.php --apply  — записать
//
// Идемпотентно: если строка с таким ключом уже есть, блок не трогаем. Заодно
// правим две сводные фразы «какие платы поддерживаются» — они обычный текст.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';

$apply = in_array('--apply', $argv, true);

// Куда вставлять: заголовок таблицы → список [ключ строки, после какого ключа, значение].
// Порядок в списке важен: вторая строка встаёт после первой, поэтому первой идёт та,
// на которую вторая ссылается.
$insertions = [
    'Модели модулей чрезвычайной связи' => [
        [
            'key'   => 'Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V4',
            'after' => 'Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V3',
            'value' => 'младшая V4: то же, но без PSRAM; усилитель бывает двух разных '
                     . 'микросхем, прошивка определяет его сама при включении',
        ],
        [
            'key'   => 'Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V4 (R8)',
            'after' => 'Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V4',
            'value' => 'ESP32-S3 + SX1262 с выходным усилителем, экран, батарея, 16 МБ; '
                     . 'мощность занижена, чтобы на антенне остались законные 25 мВт',
        ],
    ],
];

$phrases = [
    'Heltec V2/V3 и Stick Lite V3, LilyGO T3-S3, TTGO LoRa32 V1 и V2.1, T-Beam v1.1, самосбор'
        => 'Heltec V2, V3, V4 и Stick Lite V3, LilyGO T3-S3, TTGO LoRa32 V1 и V2.1, T-Beam v1.1, самосбор',
    'Heltec V2/V3 и Stick Lite V3, TTGO LoRa32, T-Beam, LilyGO T3-S3, самосбор'
        => 'Heltec V2, V3, V4 и Stick Lite V3, TTGO LoRa32, T-Beam, LilyGO T3-S3, самосбор',
];

$upd = db()->prepare('UPDATE blocks SET data = ? WHERE id = ?');
$n = 0;

foreach (qall('SELECT id, page_id, type, data FROM blocks ORDER BY id') as $b) {
    $data = json_decode((string)$b['data'], true) ?: [];
    $orig = $data;

    // 1. Вставка строки в таблицу моделей.
    $title = (string)($data['title'] ?? '');
    if (isset($insertions[$title]) && is_array($data['rows'] ?? null)) {
        foreach ($insertions[$title] as $ins) {
            // Ключи перечитываем на каждом шаге: предыдущая вставка сдвинула номера,
            // и якорь «после какой строки» надо искать уже в изменённом списке.
            $keys = array_column($data['rows'], 'k');
            if (in_array($ins['key'], $keys, true)) continue;
            $at = array_search($ins['after'], $keys, true);
            $at = ($at === false) ? count($data['rows']) : $at + 1;
            array_splice($data['rows'], $at, 0, [['k' => $ins['key'], 'v' => $ins['value']]]);
        }
    }

    // 2. Сводные фразы — обычная замена, как в sync_texts.php.
    $data = efirWalkBoards($data, $phrases);

    if ($data === $orig) continue;
    $n++;
    echo "блок #{$b['id']} ({$b['type']}, страница {$b['page_id']})\n";
    if ($apply) $upd->execute([json_encode($data, JSON_UNESCAPED_UNICODE), (int)$b['id']]);
}

// Префикс в имени обязателен: update.php подключает все скрипты tools/ в один
// процесс, и одноимённая функция в соседнем файле уронит страницу целиком.
function efirWalkBoards(mixed $v, array $map): mixed {
    if (is_string($v)) return strtr($v, $map);
    if (!is_array($v)) return $v;
    foreach ($v as $k => $x) $v[$k] = efirWalkBoards($x, $map);
    return $v;
}

echo $n === 0 ? "Список плат уже актуален.\n"
    : ($apply ? "Обновлено блоков: $n\n" : "Найдено блоков: $n (запустите с --apply)\n");
