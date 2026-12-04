const fs = require("fs");
const os = require("os");
const _ = require('lodash');
const path = require("path");
const debug = require('electron-debug');
const isDev = require("electron-is-dev");
// TODO: implement autoupdater to check for new versions of pnl viewer
// const { autoUpdater } = require("electron-updater");
const { app, dialog, ipcMain, nativeImage, BrowserWindow, Menu, Tray } = require("electron");

const appPath = app.getAppPath();
const { rpcMessages } = require("../src/nodeConstants");
const messageTypes = require('../src/nodeConstants').messageTypes;
const appState = require('./appState').appStateFactory.getInstance();
const stateTransitions = require('../src/nodeConstants').stateTransitions;
const rpcAPIMessageTypes = require('../src/nodeConstants').rpcAPIMessageTypes;
const adjustedAppPath = appPath;
const grpcClient = require('../src/client/grpc/grpcClient').grpcClientFactory.getInstance();
const psyneulinkHandler = require('../src/client/interfaces/psyneulinkHandler').psyneulinkHandlerFactory.getInstance();
const { logStage, logStalls } = require('../src/client/interfaces/utils');

logStage('main', `PsyNeuLink Viewer ${app.getVersion()} starting (${process.platform} ${process.arch}, Electron ${process.versions.electron})`);
logStalls('main');

const {
  default: installExtension,
  REDUX_DEVTOOLS,
  REACT_DEVELOPER_TOOLS
} = require("electron-devtools-installer");

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let win;
let debounceCheck = true;
let inputFile = undefined;
let fileWatcher = undefined;
let updateInProgress = false;


function watch(filepath, callback = (e) => {}) {
  if (filepath.startsWith('~')) {
      filepath = path.join(os.homedir(), filepath.slice(1, filepath.length))
  }
  if (fileWatcher !== undefined) {
      fileWatcher.close()
  }
  fileWatcher = fs.watch(filepath, _.debounce((e) => {
    if (updateInProgress === false) {
      if (debounceCheck === true) {
        debounceCheck = false;
      } else {
        callback(e);
      }
    }
  }, 500))
}

// Runs fn and logs how long it took, to find which window call blocks the main process.
function timed(what, fn) {
  const start = Date.now();
  const result = fn();
  logStage('main', `${what} took ${((Date.now() - start) / 1000).toFixed(1)} s`);
  return result;
}

async function createWindow() {
  // Create the browser window.
  win = timed('creating the main window', () => new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    icon: path.join(__dirname, 'logo.png'),
    webPreferences: {
      sandbox: false,
      nodeIntegration: true,
      contextIsolation: false,
      enableRemoteModule: false,
      preload: path.join(isDev ? __dirname : `${adjustedAppPath}/build/`, 'preload.js')
    }
  }));

  // TODO: https://github.com/electron/electron/issues/21445
  let trayIcon = timed('creating the tray icon',
    () => new Tray(nativeImage.createFromPath(path.join(__dirname, 'trayIcon.png'))));
  const trayMenuTemplate = [
    {
      label: 'PsyNeuLink Documentation',
      click: async () => {
        const { shell } = require('electron')
        await shell.openExternal('https://princetonuniversity.github.io/PsyNeuLink/')
      }
    },
    {
      label: 'Open an issue',
      click: async () => {
        const { shell } = require('electron')
        await shell.openExternal('https://github.com/MetaCell/PsyNeuLinkView/issues/new')
      }
    },
    {
      label: 'Close PsyNeuLink Viewer',
      click: function () {
        if (process.platform !== "darwin") {
          app.quit();
        }
      }
    }
  ]

  let trayMenu = Menu.buildFromTemplate(trayMenuTemplate);
  timed('setting the tray menu', () => trayIcon.setContextMenu(trayMenu));

  // Opaque, and the same size and grey as splash.gif: a transparent window makes every frame of
  // the animation get blended with the desktop. Closing the splash waits until the GPU process
  // has drawn everything queued, which on Macs without a GPU (CI runners) froze the app for
  // 20-46 s while the splash was expensive to draw.
  var splash = timed('creating the splash window', () => new BrowserWindow({
    width: 800,
    height: 450,
    backgroundColor: '#f1f1f1',
    frame: false,
    alwaysOnTop: true,
    center: true,
  }));

  timed('loading the splash page', () => splash.loadURL(`file://${__dirname}/splash.html`));
  timed('centering the splash window', () => splash.center());

  win.once('ready-to-show', () => {
    logStage('main', 'window ready to show');
    timed('closing the splash window', () => splash.close());
    timed('showing the main window', () => win.show());
  });
  win.webContents.on('did-finish-load', () => logStage('main', 'window loaded'));
  win.on('unresponsive', () => logStage('main', 'window not responding'));
  win.on('responsive', () => logStage('main', 'window responding again'));
  win.webContents.on('render-process-gone', (event, details) =>
    logStage('main', `window process gone: ${details.reason} (exit code ${details.exitCode})`));

  // and load the index.html of the app.
  // win.loadFile("index.html");
  win.loadURL(
    isDev
      ? "http://localhost:3000"
      : `file://${path.join(__dirname, "../build/index.html")}`
  );

  // Open the DevTools.
  if (isDev) {
    debug();
    win.webContents.once("dom-ready", async () => {
      await installExtension([REDUX_DEVTOOLS, REACT_DEVELOPER_TOOLS])
          .then((name) => console.log(`Added Extension:  ${name}`))
          .catch((err) => console.log("An error occurred: ", err))
          .finally(() => {
              win.webContents.openDevTools({mode: "detach"});
          });
      }
    );
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  logStage('main', 'Electron ready, opening the window');
  createWindow();
  const isMac = process.platform === 'darwin';

  const template = [
    ...(isMac ? [{
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    }] : []),
    {
      label: 'File',
      submenu: [
        {
          id: 'open-dialog',
          label: 'Open model',
          enabled: false,
          accelerator: 'CmdOrCtrl+O',
          click: () => {
          const files = dialog.showOpenDialogSync(win, {
            properties: ['openFile'],
            filters: [
              { name: 'Python files', extensions: ['py'] },
            ]
          });

          const openFiles = (file) => {
            // Send to the renderer the path of the file to open/
            win.webContents.send("fromMain", {type: messageTypes.OPEN_FILE, payload: file});
            // GRPC call
            watch(file, (e) => {
              win.webContents.send("fromMain", {type: messageTypes.FILE_UPDATED, payload: file});
            })
          }

          if (files) { openFiles(files[0]); }
        }},
        {
          id: 'save-dialog',
          label: 'Save model',
          enabled: true,
          accelerator: 'CmdOrCtrl+S',
          click: () => {
            let files = dialog.showSaveDialogSync(win, {
              title: 'Save to File…',
              filters: [
                { name: 'All Files', extensions: ['py'] }
              ]
            });
            if(files) {
              win.webContents.send("fromMain", {type: messageTypes.SAVE_FILE_AS, payload: files});
            }
          }
        },
        isMac ? { role: 'close', label: 'Close viewer' } : { role: 'quit', label: 'Close PsyNeuLink Viewer' },
      ]
    },
    {
      label: 'PNL Settings',
      submenu: [
        {
          id: 'select-conda-env',
          label: 'Select Conda Environment', accelerator: 'CmdOrCtrl+K', click: () => {

            win.webContents.send("fromMain", {type: messageTypes.SELECT_CONDA_ENV, payload: undefined});
        }},
        {
          id: 'select-pnl-folder',
          label: 'Select PsyNeuLink local repository', accelerator: 'CmdOrCtrl+U', click: async () => {
          const dir = dialog.showOpenDialogSync(win, {
            properties: ['openDirectory'],
          });

          const openPNLFolder = async (dir) => {
            // Send to the renderer the path of the file to open
            appState.resetAfterCondaSelection();
            await psyneulinkHandler.installPsyneulinkDev(dir);
            await checkDependenciesAndStartServer();
          }

          if (dir) {
            await openPNLFolder(dir[0]);
          }
        }},
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    // { role: 'windowMenu' }
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [
          { type: 'separator' },
          { role: 'front' },
          { type: 'separator' },
          { role: 'window' }
        ] : [
          { role: 'close' }
        ])
      ]
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'PsyNeuLink Documentation',
          click: async () => {
            const { shell } = require('electron')
            await shell.openExternal('https://princetonuniversity.github.io/PsyNeuLink/')
          }
        },
        {
          label: 'Open an issue',
          click: async () => {
            const { shell } = require('electron')
            await shell.openExternal('https://github.com/MetaCell/PsyNeuLinkView/issues/new')
          }
        }
      ]
    }
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)

  let myItem = Menu.getApplicationMenu().getMenuItemById('open-dialog');
  if (appState.getState() < 2) {
    myItem.enabled = false;
  }
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
    psyneulinkHandler.stopServer();
  }
});

app.on('close', () => {
  psyneulinkHandler.stopServer();
});

// Stop the Python server before the app exits (including Cmd+Q on macOS), so it doesn't keep
// running in the background holding port 50051.
let serverShutDown = false;
app.on('before-quit', async (event) => {
  if (serverShutDown) {
    return;
  }
  event.preventDefault();
  try {
    await psyneulinkHandler.shutdownServer();
  } finally {
    serverShutDown = true;
    app.quit();
  }
});

app.on("activate", () => {
  // On macOS it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (isDev) {
    // Packaged builds use the app bundle's icon (package/macos/assets/PsyNeuLinkViewer.icns).
    app.dock.setIcon(path.join(__dirname, 'logo.png'));
  }
  app.dock.bounce();
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.

// ### PsyNeuLinkView specific code ###

async function checkDependenciesAndStartServer() {
  let counter = 0;
  let transitions = [stateTransitions.FOUND_PNL, stateTransitions.INSTALL_VIEWER_DEP, stateTransitions.START_SERVER];

  while (counter < transitions.length) {
    const stepStart = Date.now();
    logStage('main', `${transitions[counter]}: starting`);
    let conditionMet = await appState.transitions[transitions[counter]].next();
    logStage('main', `${transitions[counter]}: ${conditionMet ? 'done' : 'failed'} in ${((Date.now() - stepStart) / 1000).toFixed(1)} s`);
    switch (transitions[counter]) {
      case stateTransitions.FOUND_PNL:
        if (conditionMet) {
          win.webContents.send("fromMain", {type: messageTypes.PNL_FOUND, payload: psyneulinkHandler.getCondaEnv()});
        } else {
          win.webContents.send("fromMain", {type: messageTypes.PNL_NOT_FOUND, payload: undefined});
        }
        break;
      case stateTransitions.INSTALL_VIEWER_DEP:
        if (conditionMet) {
          win.webContents.send("fromMain", {type: messageTypes.INSTALL_VIEWER_DEP, payload: undefined});
        } else {
          win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: {
            message: 'Viewer dependencies installation error',
            stack: 'There has been an error installing the viewer dependencies, please check the logs in your home folder.'
          }});
        }
        break;
      case stateTransitions.START_SERVER:
        if (conditionMet) {
          const request = {
            'method': rpcAPIMessageTypes.GET_INITIAL_VALUES,
            'params': undefined,
          }
          const askedAt = Date.now();
          logStage('main', 'asking the backend for the initial values');
          // eslint-disable-next-line no-loop-func
          grpcClient.apiCall(request, (response) => {
              logStage('main', `initial values received after ${((Date.now() - askedAt) / 1000).toFixed(1)} s`);
              const parsedResponse = JSON.parse(response.getGenericjson())
              win.webContents.send("fromMain", {type: messageTypes.SERVER_STARTED, payload: parsedResponse});
              Menu.getApplicationMenu().getMenuItemById('open-dialog').enabled = true;
          // eslint-disable-next-line no-loop-func
          }, (error) => {
            logStage('main', `initial values failed after ${((Date.now() - askedAt) / 1000).toFixed(1)} s: ${error.code} ${error.details || error.message}`);
            win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: error});
          // Wait for the (possibly just restarted) server to accept the call, but never forever:
          // without a deadline a stalled call left the window on its loading overlay. Generous,
          // because on a slow Mac's first launch computing the initial values alone can take
          // well over a minute.
          }, { waitForReady: true, deadline: Date.now() + 5 * 60 * 1000 });
        } else {
          // Without this the startup spinner would run forever.
          win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: {
            message: 'PsyNeuLink could not be started',
            stack: 'The Python backend of the viewer stopped before it was ready. Details are in ' +
              'psyneulinkviewer.log in your home folder. If another copy of the viewer is open, ' +
              'quit it and try again.'
          }});
        }
        break;
      default:
        break;
      }
    counter++;
  }
}

// Events from the renderer process that needs to be handled by the main thread.
ipcMain.on("toMain", async (event, args) => {
  switch (args.type) {
    case messageTypes.RELOAD_APPLICATION:
      // Message from the frontend, specifically the App component that instantiate the entire frontend application
      // a reload event is set in the componentDidMount method of the App component to capture that event and propagate it to the main thread.
      appState.resetState();
      break;
    case messageTypes.INSTALL_PSYNEULINK:
      appState.resetAfterCondaSelection();
      await psyneulinkHandler.installPsyneulink();
      await checkDependenciesAndStartServer();
      break;
    case messageTypes.FRONTEND_READY:
      logStage('main', 'window reported ready');
      await appState.transitions[stateTransitions.FRONTEND_READY].next();
      await checkDependenciesAndStartServer();
      break;
    case messageTypes.CONDA_ENV_SELECTED:
      if (args.payload !== psyneulinkHandler.getCondaEnv()) {
        appState.resetAfterCondaSelection();
        await psyneulinkHandler.setCondaEnv(args.payload);
        await checkDependenciesAndStartServer();
      }
      break;
    case messageTypes.OPEN_INPUT_FILE:
      const input_files = dialog.showOpenDialogSync(win, {
        properties: ['openFile'],
        filters: [
          { name: 'Python files', extensions: ['py'] },
        ]
      });

      const openInputFiles = (file) => {
        inputFile = file;
        win.webContents.send("fromMain", {type: messageTypes.INPUT_FILE_SELECTED, payload: file});
      }

      if (input_files) { openInputFiles(input_files[0]); }
      break;
    default:
      break;
  }
});

// Events from the renderer process that needs to be handled by the main thread.
ipcMain.on("toRPC", async (event, args) => {
  switch (args.type) {
    case rpcMessages.LOAD_MODEL:
      grpcClient.loadModel(args.payload, (response) => {
        const model = response.getModeljson();
        win.webContents.send("fromRPC", {type: rpcMessages.MODEL_LOADED, payload: model});
      }, (error) => {
        win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: error});
      });
      break;
    case rpcMessages.UPDATE_PYTHON_MODEL:
      updateInProgress = true;
      grpcClient.updateModel(args.payload, (response) => {
        updateInProgress = false;
        debounceCheck = true;
        if (response.getResponse() === 2) {
          win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: response});
        } else {
          win.webContents.send("fromRPC", {type: rpcMessages.PYTHON_MODEL_UPDATED, payload: response});
        }
      }, (error) => {
        updateInProgress = false;
        win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: error});
      });
      break;
    case rpcMessages.RUN_MODEL:
      updateInProgress = true;
      grpcClient.runModel(args.payload, (response) => {
        updateInProgress = false;
        debounceCheck = true;
        const resultCode = response.getResponse();
        const results = response.getMessage();
        if (resultCode === 2) {
          win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: response});
        } else {
          win.webContents.send("fromRPC", {type: rpcMessages.SEND_RUN_RESULTS, payload: results});
        }
      }, (error) => {
        win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: error});
      });
      break;
    case rpcMessages.SAVE_MODEL_AS:
      grpcClient.saveModel(args.payload, (response) => {
        const resultCode = response.getResponse();
        if (resultCode === 2) {
          win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: response});
        } else {
          win.webContents.send("fromRPC", {type: rpcMessages.PYTHON_MODEL_UPDATED, payload: response});
        }
      }, (error) => {
        win.webContents.send("fromRPC", {type: rpcMessages.BACKEND_ERROR, payload: error});
      });
      break;
    default:
      break;
  }
});
