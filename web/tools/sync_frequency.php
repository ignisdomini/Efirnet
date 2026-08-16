<?php
// ЭФИРНЕТ — правит частоты в уже наполненной базе.
// В России для устройств малого радиуса действия открыт участок 868.7–869.2 МГц,
// а сайт был написан под прежние 869.4–869.65. Установщик такие блоки не трогает:
// он наполняет только чистую базу. Этот скрипт правит то, что уже опубликовано.
//
//   php tools/sync_frequency.php          — показать, что изменится
//   php tools/sync_frequency.php --apply  — записать
//
// Скрипт идемпотентен: повторный запуск ничего не находит.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';

$apply = in_array('--apply', $argv, true);

// Замены в любом тексте: заголовках, абзацах, подписях.
const TEXT = [
    '869.4–869.65 МГц' => '868.7–869.2 МГц',
    '869.4-869.65 МГц' => '868.7–869.2 МГц',
    '869.525 МГц'      => '868.950 МГц',
    '869.525'          => '868.950',
    'пресеты RU-433 / RU-864 / RU-868 / RU-869'
        => '868.775 / 868.950 / 869.125 МГц — внутри того же участка',
];

// Строки таблиц, которые уходят целиком: диапазоны, снятые вместе с пресетами.
const DROP_ROWS = ['RU-433', 'RU-864', 'RU-868', 'RU-869'];

// Что встаёт на их место в таблице частот криптосети.
const NEW_ROWS = [
    ['k' => 'Диапазон', 'v' => '868.7–869.2 МГц — участок, открытый в РФ для устройств малого радиуса действия'],
    ['k' => 'Несущие на выбор', 'v' => '868.775 / 868.950 / 869.125 МГц · 25 мВт · скважность 10%'],
    ['k' => 'Разнос соседних сетей', 'v' => '175 кГц при полосе сигнала 125 кГц — криптосети не мешают друг другу'],
];

// Имя функции с префиксом не для красоты: update.php включает все скрипты
// tools/ в ОДИН процесс, и две одинаково названные функции роняют страницу
// фатальной ошибкой «Cannot redeclare». Поймать её нельзя — она возникает
// при компиляции включаемого файла.
function efirWalkFrequency(mixed $v): mixed {
    if (is_string($v)) return strtr($v, TEXT);
    if (!is_array($v)) return $v;

    // Таблица характеристик: строку с исчезнувшим диапазоном не переписываем, а убираем.
    if (isset($v['rows']) && is_array($v['rows'])) {
        $rows = [];
        $replaced = false;
        foreach ($v['rows'] as $r) {
            if (is_array($r) && in_array($r['k'] ?? '', DROP_ROWS, true)) {
                if (!$replaced) { foreach (NEW_ROWS as $n) $rows[] = $n; $replaced = true; }
                continue;
            }
            $rows[] = efirWalkFrequency($r);
        }
        $v['rows'] = $rows;
        foreach ($v as $k => $x) if ($k !== 'rows') $v[$k] = efirWalkFrequency($x);
        return $v;
    }

    foreach ($v as $k => $x) $v[$k] = efirWalkFrequency($x);
    return $v;
}

$upd = db()->prepare('UPDATE blocks SET data = ? WHERE id = ?');
$hits = 0;
foreach (qall('SELECT id, page_id, type, data FROM blocks ORDER BY id') as $b) {
    // Сравниваем разобранные данные, а не JSON-строки: база хранит юникод
    // экранированным, и побайтовое сравнение объявило бы изменённым каждый блок.
    $data = json_decode((string)$b['data'], true) ?: [];
    $walked = efirWalkFrequency($data);
    if ($walked === $data) continue;
    $new = json_encode($walked, JSON_UNESCAPED_UNICODE);
    $hits++;
    echo "блок #{$b['id']} ({$b['type']}, страница {$b['page_id']})\n";
    if ($apply) $upd->execute([$new, (int)$b['id']]);
}

$us = db()->prepare('UPDATE settings SET v = ? WHERE k = ?');
foreach (qall('SELECT k, v FROM settings') as $s) {
    $new = strtr((string)$s['v'], TEXT);
    if ($new === $s['v']) continue;
    $hits++;
    echo "настройка {$s['k']}\n";
    if ($apply) $us->execute([$new, $s['k']]);
}

echo $hits === 0 ? "Частоты уже актуальны.\n"
    : ($apply ? "Обновлено записей: $hits\n" : "Найдено записей: $hits (запустите с --apply)\n");
