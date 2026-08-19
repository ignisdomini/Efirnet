<?php
// ЭФИРНЕТ — точечные правки уже опубликованных текстов.
//
// Установщик наполняет только чистую базу, поэтому исправление формулировки
// в seed_content.php само по себе не доходит до работающего сайта. Здесь лежит
// список замен «было → стало», который применяется к блокам страниц.
//
//   php tools/sync_texts.php          — показать, что изменится
//   php tools/sync_texts.php --apply  — записать
//
// Замены точные и идемпотентные: повторный запуск ничего не находит. Тексты,
// переписанные вручную в админке, не совпадут с образцом и останутся нетронутыми —
// это намеренно: правка человека важнее нашей.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';

$apply = in_array('--apply', $argv, true);

const REPO = 'https://github.com/ignisdomini/Efirnet';

$replacements = [
    // Блок «Создано в России» на главной: утверждение об открытости теперь ведёт к коду.
    'делает устройство, и собрать его сам.</p>'
        => 'делает устройство, и собрать его сам. Исходники — <a href="' . REPO
         . '" target="_blank" rel="noopener">на GitHub</a>, лицензия Apache 2.0.</p>',

    // Подсказка после успешной прошивки: человек только что собрал плату,
    // и следующий его шаг — поставить приложение.
    'Дальше поставьте приложение и подключитесь к модулю по Bluetooth.'
        => 'Дальше поставьте приложение ЭФИРНЕТ из RuStore (ru.efirnet.app) '
         . 'и подключитесь к модулю по Bluetooth.',

    // Кнопка «Как это работает» в герое вела на якорь #how, которого
    // не существует: секции получают id по типу блока, а нужный блок — steps.
    '#how' => '#steps',

    // Принцип 8 манифеста.
    'Прошивка, приложение и сервер открыты. Любой может прочитать, что именно делает устройство'
        => 'Прошивка, приложение и сервер открыты: ' . REPO . ' — лицензия Apache 2.0. '
         . 'Любой может прочитать, что именно делает устройство',
];

// Префикс обязателен: update.php включает все скрипты tools/ в один процесс,
// и одноимённая функция в соседнем файле уронит страницу «Cannot redeclare».
function efirWalkTexts(mixed $v, array $map): mixed {
    if (is_string($v)) return strtr($v, $map);
    if (!is_array($v)) return $v;
    foreach ($v as $k => $x) $v[$k] = efirWalkTexts($x, $map);
    return $v;
}

$upd = db()->prepare('UPDATE blocks SET data = ? WHERE id = ?');
$n = 0;
foreach (qall('SELECT id, page_id, type, data FROM blocks ORDER BY id') as $b) {
    // Сравниваем разобранные данные, а не строки JSON: база хранит юникод
    // экранированным, и побайтовое сравнение объявило бы изменённым каждый блок.
    $data = json_decode((string)$b['data'], true) ?: [];
    $new  = efirWalkTexts($data, $replacements);
    if ($new === $data) continue;
    $n++;
    echo "блок #{$b['id']} ({$b['type']}, страница {$b['page_id']})\n";
    if ($apply) $upd->execute([json_encode($new, JSON_UNESCAPED_UNICODE), (int)$b['id']]);
}

// Часть текстов сайта живёт не в блоках, а в настройках — их тоже обходим.
$us = db()->prepare('UPDATE settings SET v = ? WHERE k = ?');
foreach (qall('SELECT k, v FROM settings') as $row) {
    $fixed = strtr((string)$row['v'], $replacements);
    if ($fixed === $row['v']) continue;
    $n++;
    echo "настройка {$row['k']}" . PHP_EOL;
    if ($apply) $us->execute([$fixed, $row['k']]);
}

echo $n === 0 ? "Тексты уже актуальны.\n"
    : ($apply ? "Обновлено записей: $n\n" : "Найдено записей: $n (запустите с --apply)\n");
