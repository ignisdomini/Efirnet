// ЭФИРНЕТ — настольное приложение. Главный процесс.
//
// Вся работа с USB идёт через Web Serial внутри окна, а не через нативный модуль:
// serialport требует сборки под каждую версию Node и ломается при обновлении
// Electron, а Web Serial уже встроен в Chromium. Тем же интерфейсом пользуется
// esptool-js при прошивке, так что порт открывается ровно одним способом.

const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

let win = null;

// Окно грузится по своей схеме app://, а не по file://. Причин две, и обе жёсткие:
// Chromium запрещает ES-модули с file:// (CORS), а Web Serial требует защищённого
// контекста, которым file:// не считается. Схема, объявленная secure и standard,
// решает и то, и другое, не поднимая внутри приложения настоящий HTTP-сервер.
protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);

// Web Serial спрашивает разрешение у главного процесса. Порт выбирает человек
// в нашем же окне, поэтому здесь мы лишь подтверждаем выбор, а список отдаём
// в интерфейс — системный диалог Chromium выглядел бы чужеродно.
function wireSerial(contents) {
  let pending = null;

  contents.session.setPermissionCheckHandler((wc, permission) => permission === 'serial');
  contents.session.setDevicePermissionHandler(({ deviceType }) => deviceType === 'serial');

  // Событие приходит СЕССИИ, а не webContents, и передаёт четыре аргумента.
  // Повесить его на webContents — тихая ошибка: обработчик просто никогда не
  // вызовется, requestPort() зависнет без исключения, и кнопка в окне будет
  // выглядеть неработающей. Именно так это и проявилось при первом запуске.
  contents.session.on('select-serial-port', (event, portList, webContents, callback) => {
    event.preventDefault();
    pending = callback;
    // Номер порта показываем обязательно: две одинаковые платы дают в списке
    // две строки «CP2102 USB to UART Bridge Controller», и выбрать нужную
    // без COM-номера невозможно.
    win.webContents.send('serial-ports', portList.map((p) => ({
      portId: p.portId,
      port: p.portName || '',
      name: p.displayName || p.portName || p.portId,
      vendorId: p.vendorId,
      productId: p.productId,
    })));
  });

  ipcMain.on('serial-choose', (_e, portId) => {
    if (!pending) return;
    pending(portId || '');     // пустая строка = человек отказался
    pending = null;
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: '#0A0E14',
    title: 'ЭФИРНЕТ',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'renderer', 'img', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  wireSerial(win.webContents);

  // Ошибки окна пишем в файл рядом с настройками пользователя. Без этого
  // сбой при загрузке скриптов выглядит как «кнопки не нажимаются»: разметка
  // на месте, а обработчики не навесились, и понять причину без DevTools нельзя.
  const logFile = path.join(app.getPath('userData'), 'efirnet-desktop.log');
  const write = (s) => { try { fs.appendFileSync(logFile, s + '\n'); } catch (e) { /* не до того */ } };
  write(`\n=== запуск ${new Date().toISOString()} ===`);

  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 2) write(`[консоль] ${message} (${source}:${line})`);
  });
  win.webContents.on('preload-error', (_e, file, err) => write(`[preload] ${file}: ${err}`));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => write(`[загрузка] ${code} ${desc} ${url}`));
  win.webContents.on('render-process-gone', (_e, d) => write(`[процесс] ${d.reason}`));

  win.loadURL('app://efirnet/index.html');

  // Внешние ссылки уводим в системный браузер: окно приложения не для веба.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// ---------------------------------------------------------------- прошивки
// Три каталога — три сети. Своя лежит там же, где и на сайте; чужие рядом,
// отдельными папками, чтобы их происхождение и лицензия были видны сразу
// и не смешивались с нашими (см. THIRD-PARTY.md).
const FW_DIRS = [
  { dir: 'fw',            network: 'efirnet'    },
  { dir: 'fw-meshtastic', network: 'meshtastic' },
  { dir: 'fw-meshcore',   network: 'meshcore'   },
];

ipcMain.handle('fw-list', async () => {
  const out = [];
  for (const { dir, network } of FW_DIRS) {
    const base = path.join(__dirname, dir);
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base)) {
      const mf = path.join(base, name, 'manifest.json');
      if (!fs.existsSync(mf)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
        // Сеть берём из манифеста, а если её там нет — из каталога:
        // старые манифесты ЭФИРНЕТа поля network не имеют.
        out.push({ id: name, dir, network, ...m });
      } catch (e) {
        // Битый манифест не должен ронять весь список: пропускаем и идём дальше.
      }
    }
  }
  const order = { efirnet: 0, meshtastic: 1, meshcore: 2 };
  return out.sort((a, b) =>
    (order[a.network] - order[b.network]) || a.name.localeCompare(b.name, 'ru'));
});

ipcMain.handle('fw-read', async (_e, id, file, dir) => {
  // Имена приходят из манифеста, но проверяем всё равно: путь наружу каталога
  // прошивок означал бы чтение произвольного файла с диска.
  if (!/^[a-z0-9_]+$/i.test(id) || !/^[a-z0-9_.-]+$/i.test(file)) throw new Error('плохое имя файла');
  // Каталог тоже только из известного списка, а не любой присланный.
  const known = FW_DIRS.some((d) => d.dir === dir);
  const p = path.join(__dirname, known ? dir : 'fw', id, file);
  return fs.readFileSync(p).buffer;
});

ipcMain.handle('save-log', async (_e, text) => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Сохранить журнал',
    defaultPath: 'efirnet-log.txt',
    filters: [{ name: 'Текст', extensions: ['txt'] }],
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, text, 'utf8');
  return filePath;
});

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    // Отдаём только содержимое renderer/. Нормализация пути обязательна:
    // «..» в адресе иначе вывели бы за каталог приложения к любому файлу на диске.
    const rel = decodeURIComponent(new URL(req.url).pathname);
    const file = path.normalize(path.join(__dirname, 'renderer', rel));
    const root = path.join(__dirname, 'renderer');
    if (!file.startsWith(root)) return new Response('нет', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
