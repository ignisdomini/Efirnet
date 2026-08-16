/* ЭФИРНЕТ — админка: повторяющиеся строки в редакторе блоков.
   Никаких библиотек: клонируем <template> и подставляем индекс в имена полей. */
(function () {
  function reindex(rep) {
    const key = rep.dataset.key;
    rep.querySelectorAll('.rep__rows > .rep__row').forEach((row, i) => {
      row.querySelectorAll('[name]').forEach((el) => {
        // ключ[индекс][подполе] — меняем только индекс
        el.name = el.name.replace(
          new RegExp('^' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\[[^\\]]*\\]'),
          key + '[' + i + ']'
        );
      });
    });
  }

  document.addEventListener('click', (ev) => {
    const add = ev.target.closest('.rep__add');
    if (add) {
      const rep = add.closest('.rep');
      const tpl = rep.querySelector('.rep__tpl');
      const rows = rep.querySelector('.rep__rows');
      const node = tpl.content.firstElementChild.cloneNode(true);
      // Индексы всё равно пересчитаются, __I__ из шаблона просто не должен утечь в имя.
      node.querySelectorAll('[name]').forEach((el) => { el.name = el.name.replace('__I__', '0'); el.value = ''; });
      rows.appendChild(node);
      reindex(rep);
      const first = node.querySelector('input,textarea,select');
      if (first) first.focus();
      return;
    }

    const del = ev.target.closest('.rep__del');
    if (del) {
      const rep = del.closest('.rep');
      del.closest('.rep__row').remove();
      reindex(rep);
    }
  });

  // Раскрытая форма редактора не должна теряться при случайном уходе со страницы.
  let dirty = false;
  document.addEventListener('input', (ev) => { if (ev.target.closest('.frm')) dirty = true; });
  document.addEventListener('submit', () => { dirty = false; });
  window.addEventListener('beforeunload', (ev) => {
    if (!dirty) return;
    ev.preventDefault();
    ev.returnValue = '';
  });
})();
