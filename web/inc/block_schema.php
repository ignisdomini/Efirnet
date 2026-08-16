<?php
// ЭФИРНЕТ — описание полей каждого типа блока. Редактор в админке строит формы
// автоматически из этой схемы, поэтому новый тип блока = функция block_<тип>()
// в blocks.php плюс запись здесь. Больше нигде править не нужно.
declare(strict_types=1);

/**
 * Типы полей: text, textarea, html, bool, select, repeat.
 * repeat — повторяющиеся строки, подполя в ключе `sub`.
 */
function blockSchema(): array {
    return [
        'hero' => ['title' => 'Шапка (герой)', 'fields' => [
            ['k' => 'tag',       't' => 'text',     'label' => 'Надзаголовок'],
            ['k' => 'title',     't' => 'text',     'label' => 'Заголовок'],
            ['k' => 'subtitle',  't' => 'textarea', 'label' => 'Подзаголовок', 'hint' => 'Перенос строки сохраняется'],
            ['k' => 'btn1_text', 't' => 'text',     'label' => 'Кнопка 1: текст'],
            ['k' => 'btn1_url',  't' => 'text',     'label' => 'Кнопка 1: ссылка'],
            ['k' => 'btn2_text', 't' => 'text',     'label' => 'Кнопка 2: текст'],
            ['k' => 'btn2_url',  't' => 'text',     'label' => 'Кнопка 2: ссылка'],
            ['k' => 'mesh',      't' => 'bool',     'label' => 'Анимация графа сети'],
            ['k' => 'stats',     't' => 'repeat',   'label' => 'Счётчики (можно не заполнять)', 'sub' => [
                ['k' => 'value',  't' => 'text',   'label' => 'Значение'],
                ['k' => 'label',  't' => 'text',   'label' => 'Подпись'],
                ['k' => 'metric', 't' => 'select', 'label' => 'Живая метрика', 'opts' => [
                    '' => '— статичное значение —',
                    'nodes_online' => 'узлов онлайн',
                    'nodes_total'  => 'узлов всего',
                    'messages_24h' => 'сообщений за сутки',
                    'flashed_total'=> 'успешных прошивок',
                ]],
            ]],
        ]],

        'text' => ['title' => 'Текст', 'fields' => [
            ['k' => 'kicker', 't' => 'text', 'label' => 'Надзаголовок'],
            ['k' => 'title',  't' => 'text', 'label' => 'Заголовок'],
            ['k' => 'html',   't' => 'html', 'label' => 'Текст', 'hint' => 'Допустимы теги p, h3, strong, ul, li, a'],
        ]],

        'features' => ['title' => 'Возможности (карточки)', 'fields' => [
            ['k' => 'title', 't' => 'text',     'label' => 'Заголовок'],
            ['k' => 'lead',  't' => 'textarea', 'label' => 'Подводка'],
            ['k' => 'items', 't' => 'repeat',   'label' => 'Карточки', 'sub' => [
                ['k' => 'icon',  't' => 'text',     'label' => 'Иконка (эмодзи)'],
                ['k' => 'title', 't' => 'text',     'label' => 'Заголовок'],
                ['k' => 'text',  't' => 'textarea', 'label' => 'Описание'],
            ]],
        ]],

        'scenarios' => ['title' => 'Сценарии применения', 'fields' => [
            ['k' => 'title', 't' => 'text',     'label' => 'Заголовок'],
            ['k' => 'lead',  't' => 'textarea', 'label' => 'Подводка'],
            ['k' => 'items', 't' => 'repeat',   'label' => 'Сценарии', 'sub' => [
                ['k' => 'icon',     't' => 'text',     'label' => 'Иконка'],
                ['k' => 'title',    't' => 'text',     'label' => 'Название'],
                ['k' => 'problem',  't' => 'textarea', 'label' => 'Проблема'],
                ['k' => 'solution', 't' => 'textarea', 'label' => 'Что делает ЭФИРНЕТ'],
            ]],
        ]],

        'steps' => ['title' => 'Шаги / инструкция', 'fields' => [
            ['k' => 'title', 't' => 'text',   'label' => 'Заголовок'],
            ['k' => 'items', 't' => 'repeat', 'label' => 'Шаги', 'sub' => [
                ['k' => 'title', 't' => 'text',     'label' => 'Название шага'],
                ['k' => 'text',  't' => 'textarea', 'label' => 'Описание'],
            ]],
        ]],

        'numbers' => ['title' => 'Цифры', 'fields' => [
            ['k' => 'title', 't' => 'text',   'label' => 'Заголовок'],
            ['k' => 'items', 't' => 'repeat', 'label' => 'Плитки', 'sub' => [
                ['k' => 'value',  't' => 'text',   'label' => 'Значение'],
                ['k' => 'label',  't' => 'text',   'label' => 'Подпись'],
                ['k' => 'metric', 't' => 'select', 'label' => 'Живая метрика', 'opts' => [
                    '' => '— статичное значение —',
                    'nodes_online' => 'узлов онлайн',
                    'nodes_total'  => 'узлов всего',
                    'messages_24h' => 'сообщений за сутки',
                    'flashed_total'=> 'успешных прошивок',
                ]],
            ]],
        ]],

        'specs' => ['title' => 'Таблица характеристик', 'fields' => [
            ['k' => 'title', 't' => 'text',   'label' => 'Заголовок'],
            ['k' => 'rows',  't' => 'repeat', 'label' => 'Строки', 'sub' => [
                ['k' => 'k', 't' => 'text', 'label' => 'Параметр'],
                ['k' => 'v', 't' => 'text', 'label' => 'Значение'],
            ]],
        ]],

        'faq' => ['title' => 'Вопросы и ответы', 'fields' => [
            ['k' => 'title', 't' => 'text',   'label' => 'Заголовок'],
            ['k' => 'items', 't' => 'repeat', 'label' => 'Вопросы', 'sub' => [
                ['k' => 'q', 't' => 'text',     'label' => 'Вопрос'],
                ['k' => 'a', 't' => 'textarea', 'label' => 'Ответ'],
            ]],
        ]],

        'gallery' => ['title' => 'Галерея', 'fields' => [
            ['k' => 'title', 't' => 'text',   'label' => 'Заголовок'],
            ['k' => 'items', 't' => 'repeat', 'label' => 'Изображения', 'sub' => [
                ['k' => 'src',     't' => 'text', 'label' => 'Файл (из медиатеки)'],
                ['k' => 'alt',     't' => 'text', 'label' => 'Альт-текст'],
                ['k' => 'caption', 't' => 'text', 'label' => 'Подпись'],
            ]],
        ]],

        'cta' => ['title' => 'Призыв к действию', 'fields' => [
            ['k' => 'title',   't' => 'text',     'label' => 'Заголовок'],
            ['k' => 'text',    't' => 'textarea', 'label' => 'Текст'],
            ['k' => 'buttons', 't' => 'repeat',   'label' => 'Кнопки', 'sub' => [
                ['k' => 'text', 't' => 'text', 'label' => 'Надпись'],
                ['k' => 'url',  't' => 'text', 'label' => 'Ссылка'],
            ]],
        ]],

        'rangesim' => ['title' => 'Симулятор дальности', 'fields' => [
            ['k' => 'title', 't' => 'text',     'label' => 'Заголовок'],
            ['k' => 'lead',  't' => 'textarea', 'label' => 'Подводка'],
            ['k' => 'note',  't' => 'textarea', 'label' => 'Примечание под калькулятором'],
        ]],

        'html' => ['title' => 'Произвольный HTML', 'fields' => [
            ['k' => 'html', 't' => 'html', 'label' => 'Код'],
        ]],
    ];
}

/** Разбор данных блока из POST по схеме: наружу выходит только то, что описано в схеме. */
function blockDataFromPost(string $type, array $post): array {
    $schema = blockSchema()[$type] ?? null;
    if (!$schema) return [];
    $out = [];
    foreach ($schema['fields'] as $f) {
        $k = $f['k'];
        if ($f['t'] === 'repeat') {
            $rows = $post[$k] ?? [];
            if (!is_array($rows)) { $out[$k] = []; continue; }
            $clean = [];
            foreach ($rows as $row) {
                if (!is_array($row)) continue;
                $r = [];
                foreach ($f['sub'] as $sf) $r[$sf['k']] = trim((string)($row[$sf['k']] ?? ''));
                // Пустые строки повторителя выбрасываем: иначе на сайте появятся пустые карточки.
                if (implode('', $r) !== '') $clean[] = $r;
            }
            $out[$k] = $clean;
        } elseif ($f['t'] === 'bool') {
            $out[$k] = !empty($post[$k]) ? 1 : 0;
        } else {
            $out[$k] = (string)($post[$k] ?? '');
        }
    }
    return $out;
}
